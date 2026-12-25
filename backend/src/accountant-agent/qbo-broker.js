'use strict';
// QuickBooks access for the accountant. Three rules live here and nowhere else:
//   1. Right company: the server picks the connection; the accountant never sees a token.
//   2. No duplicate saves: a key fixes the exact request, so a repeat returns the first result.
//   3. Every change is recorded before it is sent.
// Anything else QuickBooks accepts is allowed. One failed or uncertain change never blocks another.
const crypto = require('node:crypto');
const C = require('../modules/bank-settlement-contract');
const { redactLogSecrets } = require('../modules/log-diagnostic');

const DAY = 86400000;
const REPLAY_WITHIN = 12 * 3600000; // how long an unanswered request is safely repeated by itself
const MINOR = 'minorversion=75';
const OPS = ['create', 'update', 'void', 'delete'];
// QuickBooks names one record type differently in its replies than in its address.
const REPLY_NAMES = { creditcardpayment: 'CreditCardPaymentTxn' };
const MAX_BODY = 4000000;

const fail = (message, code = 'ACCOUNTANT_REQUEST', status = 400, extra = {}) => Object.assign(new Error(message), { code, status, ...extra });
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const isPlain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const clone = value => JSON.parse(JSON.stringify(value));

function payloadOf(response) {
  let value = null;
  try { value = typeof response?.getJson === 'function' ? response.getJson() : null; } catch { /* read the body instead */ }
  if (!value) value = response?.json || null;
  if (!value) { try { value = JSON.parse(response?.body || 'null'); } catch { value = null; } }
  return isPlain(value) ? value : null;
}
function faultOf(payload) {
  const fault = payload?.Fault || payload?.fault;
  const errors = fault?.Error || fault?.error;
  if (!Array.isArray(errors) || !errors.length) return null;
  return {
    codes: errors.map(e => String(e.code || '')),
    text: errors.map(e => [e.code && 'code ' + e.code, e.Message || e.message, e.Detail || e.detail, e.element && 'field ' + e.element].filter(Boolean).join(': ')).join('; ').slice(0, 1500),
  };
}
// The saved record inside a reply, whatever QuickBooks called it.
function recordIn(entity, payload, allowTaxCode = true) {
  if (!payload) return null;
  const wanted = (REPLY_NAMES[entity.toLowerCase()] || entity.split('/').pop()).toLowerCase();
  const hits = Object.entries(payload).filter(([key]) => key.toLowerCase() === wanted);
  if (hits.length) return hits.length === 1 && isPlain(hits[0][1]) ? hits[0][1] : null;
  return allowTaxCode && entity.toLowerCase() === 'taxservice/taxcode' && usableId(payload.TaxCodeId)
    ? { ...payload, Id: String(payload.TaxCodeId) } : null;
}
function usableId(id) {
  return typeof id === 'string' ? /^[1-9]\d{0,29}$/.test(id) : Number.isSafeInteger(id) && id > 0;
}
function confirms(row, record) {
  if (!isPlain(record) || !usableId(record.Id)) return false;
  if (row.op === 'delete' ? record.status !== 'Deleted' : record.status === 'Deleted') return false;
  if (row.op === 'create' || row.op === 'attach') return true;
  try {
    const payload = JSON.parse(row.body);
    if (!usableId(payload.Id) || String(record.Id) !== String(payload.Id)) return false;
    if (row.op === 'delete') return true;
    // Looking up the same Id proves identity only. Confirm the new version
    // and the operation itself before closing an interrupted edit.
    const { matchesVoid, matchesRequest } = require('../modules/general-write-recovery');
    const versions = [row.before?.SyncToken, payload.SyncToken, record.SyncToken];
    const validVersion = value => typeof value === 'string'
      ? /^(0|[1-9]\d{0,63})$/.test(value) : Number.isSafeInteger(value) && value >= 0;
    if (!versions.every(validVersion) ||
        BigInt(record.SyncToken) <= BigInt(payload.SyncToken) || BigInt(record.SyncToken) <= BigInt(row.before.SyncToken)) return false;
    if (row.op === 'void') return matchesVoid({ payload, before: row.before }, record);
    return row.op === 'update' &&
      Object.keys(payload).some(key => !['Id', 'SyncToken', 'sparse'].includes(key)) &&
      matchesRequest(payload, record, row.entity);
  } catch { return false; }
}
function summarize(entity, record) {
  if (!record) return entity;
  const name = record.CustomerRef?.name || record.VendorRef?.name || record.EntityRef?.name || record.DisplayName || record.FullyQualifiedName || record.Name || '';
  const amount = record.TotalAmt ?? record.Amount ?? record.PaymentAmount;
  const number = record.DocNumber || record.PaymentRefNum || '';
  return [entity + (number ? ' ' + number : ''), name, amount !== undefined ? Number(amount).toFixed(2) + ' ' + (record.CurrencyRef?.value || 'CAD') : ''].filter(Boolean).join(' · ').slice(0, 240);
}
const publicChange = row => ({
  key: row.key, op: row.op, entity: row.entity, id: row.qboId, status: row.status, summary: row.summary, reason: row.reason,
  at: row.at, turnId: row.turnId, error: row.error, intuitTid: row.intuitTid, ...(row.bankEventId ? { bankEventId: row.bankEventId } : {}),
});

function createQboBroker({
  agent, Changes = require('../models/AccountantChange'), Connections = require('../models/Connection'),
  environment = () => require('../config').qbo.environment, createClient = connection => new (require('../modules/qbo-client').QBOClient)(connection),
  bank = null, bankEvent = async () => true, audit = require('../middleware/auditLogger').createAuditEntry, onChange = () => {}, now = () => Date.now(), pause = wait,
  slot = require('../modules/business-writer-fence').withCompanyRequestSlot, authorize = async () => {},
} = {}) {
  const inflight = new Map();
  let admission = Promise.resolve();
  const serially = work => { const next = admission.then(work, work); admission = next.catch(() => {}); return next; };
  const caller = work => require('../modules/qbo-request-meter').runWithCaller('accountant-agent', work);

  // Rule 1. Read again for every request, so a disconnected or changed company stops at once.
  async function company() {
    await authorize();
    const { realmId, ownerId, environment: expected, connectionId } = agent();
    if (environment() !== expected) throw fail('The app is now set to a different QuickBooks environment.', 'ACCOUNTANT_COMPANY', 409);
    const connection = await Connections.findOne({ userId: ownerId, status: 'active' }).sort({ updatedAt: -1 });
    if (!connection) throw fail('QuickBooks is not connected. The owner needs to reconnect it in Settings.', 'ACCOUNTANT_COMPANY', 409);
    if (String(connection.realmId) !== realmId || connectionId && String(connection._id) !== connectionId) throw fail('The connected QuickBooks company is not the one this accountant works for.', 'ACCOUNTANT_COMPANY', 409);
    const client = createClient(connection);
    if (String(client.realmId) !== realmId || !client.apiBase.endsWith('/v3/company/' + realmId)) throw fail('The QuickBooks client points at another company.', 'ACCOUNTANT_COMPANY', 409);
    return { client, scope: { environment: expected, realmId, connectionId: String(connection._id) }, ownerId };
  }

  function checkPath(path) {
    if (typeof path !== 'string' || !path || path.length > 6000 || /^[a-z]+:|^\/|\\|\.\.|#|\s/i.test(path.split('?')[0])) throw fail('Use a path inside the company, such as invoice/123 or reports/ProfitAndLoss?start_date=2026-01-01.');
    return path;
  }
  const withMinor = path => path + (path.includes('?') ? '&' : '?') + (/[?&]minorversion=/.test(path) ? '' : MINOR);
  async function read(path) {
    checkPath(path);
    const { client } = await company();
    return caller(() => client.apiCall('GET', withMinor(path).replace(/[?&]$/, '')));
  }
  async function get(path) {
    const payload = await read(path);
    const keys = Object.keys(payload).filter(key => key !== 'time');
    return keys.length === 1 && isPlain(payload[keys[0]]) ? payload[keys[0]] : payload;
  }
  async function byId(entity, id) {
    const payload = await read(entity.toLowerCase() + '/' + id);
    const record = recordIn(entity, payload, false);
    if (!usableId(record?.Id) || String(record.Id) !== id) {
      throw fail('QuickBooks did not confirm the requested record type and Id.', 'ACCOUNTANT_NOT_FOUND', 404);
    }
    return record;
  }
  async function query(text) {
    if (typeof text !== 'string' || !/^\s*select\s/i.test(text)) throw fail('A query starts with "select".');
    const reply = (await read('query?query=' + encodeURIComponent(text.trim()))).QueryResponse || {};
    if (/^\s*select\s+count\s*\(/i.test(text)) return [{ count: Number(reply.totalCount || 0) }];
    const key = Object.keys(reply).find(name => Array.isArray(reply[name]));
    return key ? reply[key] : [];
  }
  async function report(name, params = {}) {
    if (!/^[A-Za-z]{2,60}$/.test(name || '')) throw fail('Give the report name, such as ProfitAndLoss.');
    const search = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString();
    return read('reports/' + name + (search ? '?' + search : ''));
  }

  const idFor = key => { const a = agent(); return sha(['accountant-change', a.environment, a.realmId, key].join('|')); };
  function checkWrite(input) {
    if (!isPlain(input)) throw fail('Describe the change as an object.');
    const { op, entity, body = {}, key, reason } = input;
    if (!OPS.includes(op)) throw fail('op is one of: ' + OPS.join(', ') + '.');
    if (typeof entity !== 'string' || !/^[A-Za-z]{2,40}(\/[A-Za-z]{2,40})?$/.test(entity)) throw fail('Name the QuickBooks record type, such as Invoice.');
    if (typeof key !== 'string' || key.trim().length < 3 || key.length > 200) throw fail('Give every change its own key, for example "rent-2026-12-main-street". The same key never saves twice.');
    if (typeof reason !== 'string' || reason.trim().length < 3) throw fail('Say why in "reason". It is kept with the change.');
    if (!isPlain(body)) throw fail('The record must be an object.');
    if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY) throw fail('That record is too large for one request.');
    const id = input.id ?? body.Id;
    if (op === 'create' && (body.Id !== undefined || input.id !== undefined)) throw fail('A new record has no Id. Use update to change an existing one.');
    if (entity.toLowerCase() === 'batch') throw fail('Send each record as its own change; use many() for a list.');
    const single = ['preferences', 'companyinfo'].includes(entity.toLowerCase());
    if (op !== 'create' && !single && !/^\d{1,30}$/.test(String(id ?? ''))) throw fail('Give the Id of the record to ' + op + '.');
    return { op, entity, body: clone(body), id: id === undefined ? null : String(id), key: key.trim(), reason: reason.trim().slice(0, 1000), allowRepeat: input.allowRepeat === true, bankEventId: typeof input.bankEventId === 'string' ? input.bankEventId.slice(0, 200) : null };
  }

  // Turn the request into the exact bytes QuickBooks will receive.
  async function build(input) {
    const path = input.entity.toLowerCase();
    if (input.op === 'create') return { endpoint: path, body: input.body, before: null };
    const { realmId } = agent();
    const before = await (path === 'preferences' ? get(path) : path === 'companyinfo' ? get('companyinfo/' + realmId) : byId(input.entity, input.id));
    if (before?.SyncToken === undefined) throw fail('QuickBooks did not return that record, so nothing was changed.', 'ACCOUNTANT_NOT_FOUND', 404);
    const identity = { Id: String(before.Id ?? input.id), SyncToken: String(input.body.SyncToken ?? before.SyncToken) };
    if (input.op === 'update') return { endpoint: path, body: { sparse: true, ...input.body, ...identity }, before };
    if (input.op === 'delete') return { endpoint: path + '?operation=delete', body: identity, before };
    const rule = Object.entries(require('../modules/qbo-entity-schema').VOID_SUPPORT).find(([name]) => name.toLowerCase() === path)?.[1];
    if (!rule?.enabled) throw fail('QuickBooks cannot void a ' + input.entity + ' this way. Reverse it, or delete it.');
    return { endpoint: path + '?' + rule.query, body: { ...identity, ...(rule.query.includes('update') ? { sparse: true } : {}) }, before };
  }

  // A saved change stays saved, whatever a later answer says.
  const set = async (row, changes) => await Changes.findOneAndUpdate(delivery(row), { $set: changes }, { new: true }).lean() || Changes.findById(row._id).lean();
  function result(row, repeated = false) {
    if (row.status === 'saved') return { status: 'saved', key: row.key, id: row.qboId, entity: row.entity, record: row.record, summary: row.summary, ...(repeated ? { repeated: true } : {}), ...(row.bank ? { bank: row.bank } : {}) };
    return { status: row.status, key: row.key, entity: row.entity, error: row.error, intuitTid: row.intuitTid };
  }

  async function admit(input, turnId) {
    const id = idFor(input.key), inputHash = C.hash({ op: input.op, entity: input.entity.toLowerCase(), id: input.id, body: input.body, file: input.file?.sha || null });
    return serially(async () => {
      const { scope, ownerId } = await company();
      let row = await Changes.findById(id).lean();
      if (row && (row.ownerId !== ownerId || row.realmId !== scope.realmId || row.environment !== scope.environment)) throw fail('This change belongs to another accountant.', 'ACCOUNTANT_COMPANY', 409);
      if (row && row.inputHash !== inputHash && row.status !== 'refused') throw fail('The key "' + input.key + '" already belongs to a different change (' + row.status + (row.qboId ? ', ' + row.entity + ' ' + row.qboId : '') + '). Use a new key for a new change.', 'ACCOUNTANT_KEY_USED', 409);
      if (row && ['saved', 'sending', 'unknown'].includes(row.status)) return { row, fresh: false };
      if (input.bankEventId) {
        const booked = await Changes.findOne({ environment: scope.environment, realmId: scope.realmId, bankEventId: input.bankEventId, _id: { $ne: id }, op: 'create', status: { $ne: 'refused' } }).lean();
        if (booked) throw fail('That bank item is already in the books: ' + booked.summary + ' (key "' + booked.key + '", ' + booked.status + ').', 'ACCOUNTANT_BANK_EVENT', 409);
        if (!await bankEvent(scope, input.bankEventId)) throw fail('The bank has no item with that bankEventId. Leave it out for money you moved yourself.', 'ACCOUNTANT_BANK_EVENT', 400);
      }
      const fields = { connectionId: scope.connectionId, ownerId, reason: input.reason, op: input.op, entity: input.entity, input: input.body, inputHash, allowRepeat: input.allowRepeat, bankEventId: input.bankEventId, status: 'preparing', error: null, httpStatus: null, intuitTid: null, turnId, at: new Date(now()), summary: summarize(input.entity, input.body) };
      if (!row) row = (await Changes.create({ _id: id, environment: scope.environment, realmId: scope.realmId, key: input.key, ...fields })).toObject();
      else row = await Changes.findOneAndUpdate(delivery(row), { $set: { ...fields, sends: 0, sentAt: null, requestId: null, body: null, endpoint: null }, $inc: { attempt: 1 }, $push: { history: { at: row.at, status: row.status, error: row.error, inputHash: row.inputHash } } }, { new: true }).lean();
      if (!row) throw fail('Another worker updated this change. Check its saved status first.', 'ACCOUNTANT_CHANGED', 409);
      if (input.op === 'create' && !input.allowRepeat) {
        const twin = await Changes.findOne({ environment: scope.environment, realmId: scope.realmId, inputHash, op: 'create', _id: { $ne: id }, status: { $in: ['preparing', 'sending', 'saved', 'unknown'] }, at: { $gte: new Date(now() - DAY) } }).lean();
        if (twin) row = await set(row, { status: 'refused', error: 'The same ' + input.entity + ' was already sent today with key "' + twin.key + '" (' + twin.status + (twin.qboId ? ', Id ' + twin.qboId : '') + '). If a second identical one is really intended, send it again with allowRepeat: true.' });
      }
      return { row, fresh: row.status === 'preparing' };
    });
  }

  // at belongs to the original attempt. sentAt changes on every delivery and must
  // never extend the window, even if the process restarts between deliveries.
  const expired = Symbol('expired');
  function withinWindow(row, time) {
    const start = row.at instanceof Date ? row.at.getTime() : NaN;
    const last = row.sentAt instanceof Date ? row.sentAt.getTime() : NaN;
    return start <= last && last <= time && time - start < REPLAY_WITHIN;
  }
  const delivery = row => ({ _id: row._id, ownerId: row.ownerId, connectionId: row.connectionId, environment: row.environment, realmId: row.realmId, status: row.status, attempt: row.attempt, requestId: row.requestId, sends: row.sends });
  const unresolved = async row => await Changes.findOneAndUpdate(delivery(row), {
    $set: { status: 'unknown', error: 'The original request cannot be safely repeated. Check QuickBooks for the record, then settle this key.' },
  }, { new: true }).lean() || Changes.findById(row._id).lean();

  async function transmit(row, client, scope, upload) {
    const url = client.apiBase + '/' + row.endpoint + (row.endpoint.includes('?') ? '&' : '?') + MINOR + '&requestid=' + row.requestId;
    await client.ensureFreshToken();
    return slot({ environment: scope.environment, realmId: scope.realmId }, () => caller(async () => {
      // A lease can expire or the owner can press Stop while the request waits.
      try { await authorize(); } catch { return expired; }
      // Token refresh and the company request queue can both cross the deadline.
      if (!withinWindow(row, now())) return expired;
      const kind = client._meterRequest?.('POST', row.endpoint, 'attempts', undefined, 'accountant-agent');
      const response = upload
        ? await upload(url, client)
        : await client.oauthClient.makeApiCall({ url, method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: row.body, timeout: 60000, maxRetries: 1 });
      if (kind && response?.status >= 200 && response.status < 300) client._meterRequest('POST', row.endpoint, 'succeeded', kind, 'accountant-agent');
      return response;
    }));
  }

  // Send, and repeat only the identical request, until QuickBooks gives a definite answer.
  async function send(row, upload = null) {
    if (!['preparing', 'sending', 'unknown'].includes(row.status)) return row;
    let unanswered = row.sends > 0, refreshed = false, throttled = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      const { client, scope, ownerId } = await company();
      if (row.ownerId !== ownerId || row.realmId !== scope.realmId || row.environment !== scope.environment) throw fail('The change belongs to another accountant.', 'ACCOUNTANT_COMPANY', 409);
      const { stoppedAt } = agent();
      if (row.connectionId !== scope.connectionId || stoppedAt && row.at <= stoppedAt ||
          row._id !== idFor(row.key) || row.requestId !== row._id.slice(0, 40) + '-' + row.attempt) return unresolved(row);
      const time = now();
      if (row.status !== 'preparing' && (!withinWindow(row, time) || !row.endpoint || !row.requestId || (!upload && !row.body))) return unresolved(row);
      const next = await Changes.findOneAndUpdate(delivery(row), { $set: { status: 'sending', sentAt: new Date(time) }, $inc: { sends: 1 } }, { new: true }).lean();
      if (!next) return Changes.findById(row._id).lean();
      row = next;
      let response, lost = null;
      try { response = await transmit(row, client, scope, upload); } catch (error) { lost = error; }
      if (response === expired) return unresolved(row);
      const status = Number(response?.status) || null, payload = payloadOf(response), fault = faultOf(payload);
      const headers = response?.headers || {}, tid = client._extractIntuitTid?.(headers, response?.intuit_tid) || null;
      if (!lost && status === 401 && !refreshed) { refreshed = true; await client.ensureFreshToken({ force: true }); continue; }
      if (!lost && status === 429 && throttled < 4) { throttled++; await pause(Math.min(60000, (Number(headers['retry-after']) || 10) * 1000 * throttled)); continue; }
      const uploadFault = row.op === 'attach' ? faultOf(payload?.AttachableResponse?.[0]) : null;
      const refusal = fault || uploadFault;
      if (!lost && status >= 200 && status < 300) {
        const record = row.op === 'attach' ? payload?.AttachableResponse?.[0]?.Attachable : recordIn(row.entity, payload);
        if (!refusal && confirms(row, record)) return saved(row, record, status, tid);
        if (!refusal || record) return set(row, { status: 'unknown', httpStatus: status, intuitTid: tid, error: 'QuickBooks did not confirm the expected record and operation. Check the record before settling this key.' });
      }
      if (!lost && (status >= 400 && status < 500 || refusal)) {
        // Only the first answer can prove that nothing was saved.
        if (unanswered) return set(row, { status: 'unknown', httpStatus: status, intuitTid: tid, error: 'An earlier copy of this request got no answer and QuickBooks now says: ' + (refusal?.text || 'HTTP ' + status) + '. It may already be saved. Look it up, then settle this key.' });
        return set(row, { status: 'refused', httpStatus: status, intuitTid: tid, error: refusal?.text || 'QuickBooks refused the request (HTTP ' + status + ').' });
      }
      // No definite answer. The same requestid makes QuickBooks return the first result instead of saving again.
      unanswered = true;
      if (row.op === 'attach') return set(row, { status: 'unknown', httpStatus: status, intuitTid: tid, error: 'QuickBooks gave no clear answer to the upload. Query Attachable for the file name, then settle this key.' });
      if (attempt < 2) { await pause(attempt ? 8000 : 2000); continue; }
      return set(row, { status: 'unknown', httpStatus: status, intuitTid: tid, error: 'QuickBooks gave no clear answer' + (lost ? ' (' + redactLogSecrets(lost.message).slice(0, 200) + ')' : '') + '. Send the same key again to finish it; that cannot save it twice.' });
    }
    return set(row, { status: 'unknown', error: 'QuickBooks is limiting requests. Send the same key again shortly; that cannot save it twice.' });
  }

  async function saved(row, record, httpStatus, intuitTid) {
    const changes = { status: 'saved', record, qboId: record.Id === undefined ? null : String(record.Id), httpStatus, intuitTid, error: null, summary: summarize(row.entity, row.op === 'delete' ? row.before : record) };
    let next = null;
    // QuickBooks has it. Keep trying to write that down; if storage stays down, the unanswered request is replayed later.
    for (let n = 0; !next; n++) {
      try {
        next = await Changes.findOneAndUpdate(delivery(row), { $set: changes }, { new: true }).lean();
        if (!next) return Changes.findById(row._id).lean(); // a newer attempt or another settlement won
      } catch (error) { if (n >= 4) throw error; await pause(500 * 2 ** n); }
    }
    try {
      await audit(next.ownerId, next.realmId, 'Accountant: ' + next.op + ' ' + next.summary, { actionType: 'ai_executed', tool: 'accountant', inputParams: { key: next.key, reason: next.reason, entity: next.entity, op: next.op }, beforeState: next.before || undefined, afterState: record, aiDriven: true });
    } catch { /* the change itself is already recorded */ }
    if (bank) try { next.bank = await bank.deliver(next); } catch { /* the bank link retries by itself */ }
    onChange(publicChange(next));
    return next;
  }

  async function perform(input, turnId, upload = null) {
    let { row, fresh } = await admit(input, turnId);
    if (row.status === 'saved') return result(row, true);
    if (row.status === 'refused') return result(row);
    if (!fresh) {
      if (row.op === 'attach') return result({ ...row, status: 'unknown', error: 'This upload got no answer. Query Attachable for the file name, then settle this key.' });
      return result(await send(row, upload));
    }
    try {
      const built = input.op === 'attach' ? { endpoint: 'upload', body: null, before: null } : await build(input);
      const prepared = await Changes.findOneAndUpdate(delivery(row), { $set: {
        endpoint: built.endpoint, body: built.body === null ? null : JSON.stringify(built.body),
        before: built.before, requestId: row._id.slice(0, 40) + '-' + row.attempt,
      } }, { new: true }).lean();
      if (!prepared) return result(await Changes.findById(row._id).lean(), true);
      row = prepared;
    } catch (error) {
      const refused = await Changes.findOneAndUpdate(delivery(row), { $set: {
        status: 'refused', error: 'Nothing was sent. ' + redactLogSecrets(error.message).slice(0, 800),
      } }, { new: true }).lean();
      return result(refused || await Changes.findById(row._id).lean());
    }
    return result(await send(row, upload));
  }
  // One caller at a time per key; the next one then sees the outcome of the first.
  const once = (input, turnId, upload) => alone(idFor(input.key), () => perform(input, turnId, upload));
  function alone(id, work) {
    const previous = inflight.get(id) || Promise.resolve();
    const run = previous.catch(() => {}).then(work);
    inflight.set(id, run);
    return run.finally(() => { if (inflight.get(id) === run) inflight.delete(id); });
  }
  const write = async (input, { turnId = null } = {}) => once(checkWrite(input), turnId);

  async function attach({ name, type = 'application/octet-stream', base64, entity, id, key, reason, note = '' }, { turnId = null } = {}) {
    if (typeof name !== 'string' || !/^[^\\/:*?"<>|\r\n]{1,150}$/.test(name)) throw fail('Give a plain file name.');
    if (!/^[\w.+-]+\/[\w.+-]+$/.test(type)) throw fail('Unknown file type.');
    const bytes = Buffer.from(String(base64 || ''), 'base64');
    if (!bytes.length || bytes.length > 25000000) throw fail('The file must be between 1 byte and 25 MB.');
    const link = entity ? checkWrite({ op: 'update', entity, id, key, reason }) : checkWrite({ op: 'create', entity: 'Attachable', key, reason });
    const metadata = { FileName: name, ContentType: type, ...(note ? { Note: String(note).slice(0, 2000) } : {}), ...(entity ? { AttachableRef: [{ EntityRef: { type: entity, value: link.id } }] } : {}) };
    const upload = async (url, client) => {
      const form = new FormData();
      form.append('file_metadata_0', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
      form.append('file_content_0', new Blob([bytes], { type }), name);
      const response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + client.oauthClient.getToken().access_token, Accept: 'application/json' }, body: form, signal: AbortSignal.timeout(120000) });
      if (response.status >= 500) throw new Error('HTTP ' + response.status);
      return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
    };
    return once({ ...link, op: 'attach', entity: 'Attachable', id: null, body: metadata, file: { sha: sha(bytes) } }, turnId, upload);
  }

  // The accountant looked in QuickBooks and now knows what happened to an unanswered change.
  async function settle(key, { id = null, notSaved = false } = {}) {
    return alone(idFor(String(key || '')), () => settleNow(key, { id, notSaved }));
  }
  async function settleNow(key, { id, notSaved }) {
    const row = await Changes.findById(idFor(String(key || ''))).lean();
    if (!row) throw fail('No change has that key.', 'ACCOUNTANT_NOT_FOUND', 404);
    const { scope, ownerId } = await company();
    if (row.ownerId !== ownerId || row.connectionId !== scope.connectionId || row.realmId !== scope.realmId || row.environment !== scope.environment) throw fail('The change belongs to another accountant or connection.', 'ACCOUNTANT_COMPANY', 409);
    if (row.status !== 'unknown') return result(row);
    if (typeof notSaved !== 'boolean' || (notSaved && id !== null)) throw fail('Give either the confirmed Id or notSaved: true, never both.');
    if (notSaved) return result(await set(row, { status: 'refused', error: 'Checked in QuickBooks: it was not saved.' }));
    const target = ['string', 'number'].includes(typeof id) ? String(id) : '';
    if (!/^\d{1,30}$/.test(target)) throw fail('Say what you found: the Id if the change is there, or notSaved: true.');
    const own = row.op === 'create' || row.op === 'attach' ? null : JSON.parse(row.body || '{}').Id;
    if (own && own !== target) throw fail('This change was to ' + row.entity + ' ' + own + '.');
    const record = await byId(row.entity, target);
    if (!confirms(row, record)) throw fail('QuickBooks did not confirm the expected record and operation. The change is still unresolved.', 'ACCOUNTANT_NOT_FOUND', 404);
    await authorize();
    return result(await saved(row, record, null, null));
  }

  // A record QuickBooks made on its own screen, found afterwards. It goes in the log like any other
  // change, and to the bank. Null when it is already there.
  async function adopt({ entity, record, reason }) {
    const id = String(record?.Id || ''), prefix = 'quickbooks-screen:' + entity.toLowerCase() + ':', key = prefix + id;
    if (!/^\d{1,30}$/.test(id)) throw fail('That record has no Id.');
    return alone(idFor(prefix), async () => {
      const { scope, ownerId } = await company(), at = new Date(now());
      const same = { environment: scope.environment, realmId: scope.realmId, op: 'create', entity: { $in: [entity, entity.toLowerCase()] } };
      if (await Changes.findOne({ ...same, qboId: id }).lean()) return null;
      const again = await undone(entity, record, same);
      const row = (await Changes.create({ _id: idFor(key), environment: scope.environment, realmId: scope.realmId, key, connectionId: scope.connectionId, ownerId, reason: again ? reason + ' (again, after it was undone)' : reason, op: 'create', entity, input: record, inputHash: C.hash({ found: key }), body: JSON.stringify(record), requestId: idFor(key).slice(0, 40), status: 'saved', record, qboId: id, summary: summarize(entity, record), ...(again ? { bankRunId: again } : {}), at })).toObject();
      if (again) row.bank = 'already there from the first time it was recorded';
      else if (bank) try { row.bank = await bank.deliver(row); } catch { /* the bank link retries by itself */ }
      onChange(publicChange(row));
      return row;
    });
  }
  // Undo on the feed screen deletes the record, and recording the line again makes a new one. The bank
  // moved the money once: find the movement whose QuickBooks records are all gone.
  async function undone(entity, record, same) {
    const facts = r => JSON.stringify([r?.TxnDate, Number(r?.Amount), r?.CurrencyRef?.value || null, ...['FromAccountRef', 'ToAccountRef', 'BankAccountRef', 'CreditCardAccountRef'].map(name => r?.[name]?.value || null)]);
    const rows = (await Changes.find({ ...same, status: 'saved', key: new RegExp('^quickbooks-screen:' + entity.toLowerCase() + ':') }).lean()).filter(row => facts(row.record) === facts(record));
    if (!rows.length) return null;
    const there = new Set((await query('select Id from ' + entity + " where Id in ('" + rows.map(row => row.qboId).join("','") + "')")).map(r => String(r.Id))), runs = new Map();
    for (const row of rows) { const run = row.bankRunId || require('./bank-link').runIdFor(row._id); runs.set(run, runs.get(run) || there.has(row.qboId)); }
    return [...runs].find(([, exists]) => !exists)?.[0] || null;
  }

  async function changes({ limit = 50, search = '', status = null, turnId = null, before = null } = {}) {
    const { environment: env, realmId } = agent(), filter = { environment: env, realmId };
    if (search) { const text = new RegExp(String(search).slice(0, 200).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); filter.$or = [{ key: text }, { summary: text }, { reason: text }, { entity: text }, { qboId: String(search) }]; }
    if (['preparing', 'sending', 'saved', 'refused', 'unknown'].includes(status)) filter.status = status;
    if (turnId) filter.turnId = String(turnId);
    if (before && Number.isFinite(Date.parse(before))) filter.at = { $lt: new Date(before) };
    return (await Changes.find(filter).sort({ at: -1 }).limit(Math.max(1, Math.min(500, Number(limit) || 50))).lean()).map(publicChange);
  }
  async function counts() {
    const { environment: env, realmId } = agent(), base = { environment: env, realmId };
    const start = new Date(now()); start.setHours(0, 0, 0, 0);
    const [today, total, unsettled] = await Promise.all([Changes.countDocuments({ ...base, status: 'saved', at: { $gte: start } }), Changes.countDocuments({ ...base, status: 'saved' }), Changes.countDocuments({ ...base, status: 'unknown' })]);
    return { today, total, unsettled };
  }

  // After a restart: finish what was in the air. Repeating the same request cannot save it twice.
  async function recover() {
    await authorize();
    const { environment, realmId, ownerId } = agent(), base = { environment, realmId, ownerId }, began = new Date(now());
    await Changes.updateMany({ ...base, status: 'preparing', at: { $lt: began } }, { $set: { status: 'refused', error: 'The app stopped before this was sent. Nothing was saved; send it again.' } });
    const open = await Changes.find({ ...base, status: 'sending' }).sort({ at: 1 }).limit(500).lean();
    for (const { _id } of open) await alone(_id, async () => {
      const row = await Changes.findById(_id).lean();
      if (row?.status !== 'sending' || row.ownerId !== ownerId || row.realmId !== realmId || row.environment !== environment) return;
      await authorize();
      if (row.op === 'attach') await unresolved(row);
      else await send(row).catch(() => unresolved(row));
    });
    return open.length;
  }
  return { company, get, query, report, write, attach, settle, adopt, changes, counts, recover };
}
module.exports = { createQboBroker, publicChange, summarize, recordIn };
