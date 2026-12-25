'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createQboBroker } = require('../src/accountant-agent/qbo-broker');
const { runFor, proveDirect, movesMoney } = require('../src/accountant-agent/bank-link');
const { startSession, childEnv, classify } = require('../src/accountant-agent/engine-claude');
const { createBrowser } = require('../src/accountant-agent/browser');
const { createToolServer } = require('../src/accountant-agent/tool-server');
const { createAccountantRouter } = require('../src/routes/accountant');
const { createAccountantService } = require('../src/accountant-agent/service');

const OWNER = 'a'.repeat(24), REALM = '9130357222392856', CONNECTION = 'b'.repeat(24);
const copy = value => value === undefined ? undefined : structuredClone(value);
// Enough of a Mongo model to run the real code against memory.
function memory(rows = []) {
  const get = (row, path) => path.split('.').reduce((v, k) => v?.[k], row);
  const matches = (row, filter = {}) => Object.entries(filter).every(([key, want]) => {
    if (key === '$or') return want.some(f => matches(row, f));
    const have = get(row, key);
    if (want instanceof Date) return have instanceof Date && +have === +want;
    if (want instanceof RegExp) return want.test(have || '');
    if (want && typeof want === 'object' && !(want instanceof Date)) return Object.entries(want).every(([op, v]) => op === '$in' ? v.includes(have) : op === '$ne' ? (have ?? null) !== v : op === '$gte' ? have >= v : op === '$gt' ? have > v : op === '$lt' ? have < v : op === '$lte' ? have <= v : true);
    return (have ?? null) === (want ?? null);
  });
  const put = (row, path, value) => { const keys = path.split('.'), last = keys.pop(); let at = row; for (const k of keys) at = at[k] ||= {}; at[last] = copy(value); };
  const change = (row, { $set = {}, $inc = {}, $push = {} }) => { for (const [k, v] of Object.entries($set)) put(row, k, v); for (const [k, v] of Object.entries($inc)) put(row, k, (get(row, k) || 0) + v); for (const [k, v] of Object.entries($push)) row[k] = [...(row[k] || []), copy(v)]; return row; };
  const chain = find => { let sorter = null, size = Infinity; const q = { sort: s => { sorter = s; return q; }, limit: n => { size = n; return q; }, select: () => q, session: () => q, maxTimeMS: () => q, lean: async () => run(), then: (a, b) => run().then(a, b) }; const run = async () => { let list = find(); if (sorter) { const [k, d] = Object.entries(sorter)[0]; list = [...list].sort((x, y) => (x[k] > y[k] ? 1 : x[k] < y[k] ? -1 : 0) * d); } return q.one ? copy(list[0]) ?? null : copy(list.slice(0, size)); }; return q; };
  const single = find => { const q = chain(find); q.one = true; return q; };
  return {
    rows, find: f => chain(() => rows.filter(r => matches(r, f))), findOne: f => single(() => rows.filter(r => matches(r, f))), findById: id => single(() => rows.filter(r => r._id === id)),
    create: async doc => { if (rows.some(r => r._id === doc._id)) throw Object.assign(new Error('duplicate'), { code: 11000 }); const row = { attempt: 1, sends: 0, history: [], ...copy(doc) }; rows.push(row); return { ...copy(row), toObject: () => copy(row) }; },
    findOneAndUpdate: (f, u, o = {}) => single(() => { let row = rows.find(r => matches(r, f)); if (!row && o.upsert) { row = { ...copy(f), ...copy(u.$setOnInsert) }; rows.push(row); return [row]; } return row ? [change(row, u)] : []; }),
    updateOne: async (f, u) => { const row = rows.find(r => matches(r, f)); if (row) change(row, u); }, updateMany: async (f, u) => { rows.filter(r => matches(r, f)).forEach(r => change(r, u)); },
    countDocuments: async f => rows.filter(r => matches(r, f)).length,
  };
}
function broker({ answers = [], realmId = REALM, records = {}, bank = null, changes = memory(), authorize, stoppedAt, slot = (_s, work) => work() } = {}) {
  const sent = [];
  const client = {
    realmId, apiBase: 'https://quickbooks.api.intuit.com/v3/company/' + realmId, refreshes: 0,
    async ensureFreshToken(o) { if (o?.force) this.refreshes++; }, _extractIntuitTid: h => h.intuit_tid || '', _meterRequest: () => null,
    apiCall: async (_m, path) => { const key = path.split('?')[0]; if (!records[key]) throw new Error('Object Not Found'); return records[key]; },
    oauthClient: { makeApiCall: async request => { sent.push(request); const next = answers.length > 1 ? answers.shift() : answers[0]; const answer = typeof next === 'function' ? next(request) : next; if (answer instanceof Error) throw answer; return { status: 200, headers: { intuit_tid: 'tid-1' }, ...answer }; } },
  };
  const api = createQboBroker({ agent: () => ({ environment: 'production', realmId: REALM, ownerId: OWNER, stoppedAt }), authorize, Changes: changes, Connections: { findOne: () => ({ sort: async () => ({ _id: CONNECTION, userId: OWNER, realmId, status: 'active' }) }) }, environment: () => 'production', createClient: () => client, audit: async () => {}, pause: async () => {}, slot, bank });
  return { api, sent, client, changes };
}
const invoice = (id = '501') => ({ json: { Invoice: { Id: id, SyncToken: '0', TotalAmt: 20, CustomerRef: { value: '5', name: 'Maple Ltd' } } } });
const body = { CustomerRef: { value: '5' }, Line: [{ Amount: 20 }] };
const input = (more = {}) => ({ op: 'create', entity: 'Invoice', body, key: 'service-dec', reason: 'December service', ...more });
const requestId = request => new URL(request.url).searchParams.get('requestid');

test('a repeated key returns the first record and sends nothing more', async () => {
  const { api, sent, changes } = broker({ answers: [invoice()] });
  const first = await api.write(input()), again = await api.write(input());
  assert.equal(first.status, 'saved'); assert.equal(again.id, '501'); assert.equal(again.repeated, true); assert.equal(sent.length, 1);
  assert.equal(changes.rows[0].reason, 'December service'); assert.equal(changes.rows[0].intuitTid, 'tid-1');
  await assert.rejects(api.write(input({ body: { ...body, DocNumber: '9' } })), { code: 'ACCOUNTANT_KEY_USED' });
});
test('parallel identical records under different keys save once unless a repeat is intended', async () => {
  const { api, sent } = broker({ answers: [invoice()] });
  const results = await Promise.all([api.write(input()), api.write(input({ key: 'service-dec-b' }))]);
  assert.deepEqual(results.map(r => r.status).sort(), ['refused', 'saved']); assert.equal(sent.length, 1);
  assert.equal((await api.write(input({ key: 'service-dec-b', allowRepeat: true }))).status, 'saved');
});
test('the same key called twice at once sends once', async () => {
  const { api, sent } = broker({ answers: [invoice()] });
  const results = await Promise.all([api.write(input()), api.write(input())]);
  assert.deepEqual(results.map(r => r.id), ['501', '501']); assert.equal(sent.length, 1);
});
test('a lost answer repeats the identical bytes and requestid, then stays uncertain without blocking others', async () => {
  const { api, sent } = broker({ answers: [new Error('timeout'), new Error('timeout'), new Error('timeout'), invoice('777'), invoice('501')] });
  const lost = await api.write(input());
  assert.equal(lost.status, 'unknown'); assert.equal(new Set(sent.map(requestId)).size, 1); assert.equal(new Set(sent.map(r => r.body)).size, 1);
  assert.equal((await api.write(input({ key: 'other', body: { ...body, DocNumber: '2' } }))).id, '777');
  assert.equal((await api.write(input())).id, '501'); assert.equal(requestId(sent.at(-1)), requestId(sent[0]));
});
test('a refusal is reported as not saved, and the corrected record goes out under a new requestid', async () => {
  const refusal = { status: 400, json: { Fault: { type: 'ValidationFault', Error: [{ code: '6000', Message: 'Business Validation Error', Detail: 'GST/HST rate' }] } } };
  const { api, sent } = broker({ answers: [refusal, invoice()] });
  const first = await api.write(input()); assert.equal(first.status, 'refused'); assert.match(first.error, /GST\/HST rate/);
  assert.equal((await api.write(input({ body: { ...body, DocNumber: '3' } }))).status, 'saved'); assert.notEqual(requestId(sent[0]), requestId(sent[1]));
});
test('an expired sign-in or throttling is not mistaken for a refusal', async () => {
  const { api, client } = broker({ answers: [{ status: 401, json: {} }, { status: 429, json: {} }, invoice()] });
  assert.equal((await api.write(input())).status, 'saved'); assert.equal(client.refreshes, 1);
});
test('a stale answer after a lost one is uncertain, and can be settled from QuickBooks', async () => {
  const stale = { status: 400, json: { Fault: { Error: [{ code: '5010', Message: 'Stale Object Error' }] } } };
  const records = { 'invoice/501': { Invoice: { Id: '501', SyncToken: '3', DocNumber: 'A1' } } };
  const { api } = broker({ answers: [new Error('reset'), stale], records });
  const result = await api.write(input({ op: 'update', body: { Id: '501', PrivateNote: 'x' } }));
  assert.equal(result.status, 'unknown');
  await assert.rejects(api.settle('service-dec', { id: '501' }), /did not confirm/);
  records['invoice/501'] = { Invoice: { Id: '501', SyncToken: '4', DocNumber: 'A1', PrivateNote: 'x' } };
  assert.equal((await api.settle('service-dec', { id: '501' })).status, 'saved');
});
test('no later answer turns a possibly saved change into a refusal', async () => {
  for (const status of [400, 403]) {
    const { api } = broker({ answers: [new Error('reset'), { status, json: status === 400 ? { Fault: { Error: [{ code: '6000', Message: 'Other' }] } } : {} }] });
    assert.equal((await api.write(input())).status, 'unknown');
  }
});
test('an upload without an answer is never sent again', async () => {
  const changes = memory(), { api } = broker({ changes }); const original = global.fetch; let uploads = 0;
  global.fetch = async () => { uploads++; throw new Error('reset'); };
  try { const file = { name: 'a.txt', type: 'text/plain', base64: 'aGk=', key: 'receipt-1', reason: 'Receipt' }; const options = await Promise.resolve(api.attach(file)).catch(e => e); assert.equal(options.status, 'unknown'); assert.equal((await api.attach(file)).status, 'unknown'); assert.ok(uploads <= 1); } finally { global.fetch = original; }
  await assert.rejects(api.settle('receipt-1'), /what you found/);
  await assert.rejects(api.write(input({ entity: 'batch', body: { BatchItemRequest: [] } })), /its own change/);
});
test('one bank item is booked once', async () => {
  const { api } = broker({ answers: [invoice()] });
  await api.write(input({ bankEventId: 'bse1_a' })); await assert.rejects(api.write(input({ key: 'fee-again', body: { ...body, DocNumber: '7' }, bankEventId: 'bse1_a' })), { code: 'ACCOUNTANT_BANK_EVENT' });
});
test('an edit keeps the record as it was and fills in its version', async () => {
  const { api, sent, changes } = broker({ answers: [invoice()], records: { 'invoice/501': { Invoice: { Id: '501', SyncToken: '3' } } } });
  await api.write(input({ op: 'void', id: '501', body: {} }));
  assert.equal(changes.rows[0].before.SyncToken, '3'); assert.equal(JSON.parse(sent[0].body).SyncToken, '3'); assert.match(sent[0].url, /operation=void/);
});
test('another company is refused before anything is sent', async () => {
  const { api, sent } = broker({ answers: [invoice()], realmId: '9130357635623236' });
  await assert.rejects(api.write(input()), { code: 'ACCOUNTANT_COMPANY' }); await assert.rejects(api.get('invoice/1'), { code: 'ACCOUNTANT_COMPANY' });
  assert.equal(sent.length, 0);
  await assert.rejects(broker().api.get('https://evil.example/x')); await assert.rejects(broker().api.get('../9130357635623236/invoice/1'));
});
test('after a crash an unanswered save is finished with the same request', async () => {
  const changes = memory(), before = broker({ answers: [invoice()], changes });
  await before.api.write(input());
  Object.assign(changes.rows[0], { status: 'sending', qboId: null, record: null });
  const after = broker({ answers: [invoice()], changes });
  assert.equal(await after.api.recover(), 1); assert.equal(changes.rows[0].status, 'saved'); assert.equal(requestId(after.sent[0]), requestId(before.sent[0]));
});

test('a saved payment proves its own bank movement; fees made by the bank are left out', async () => {
  const change = { _id: 'c'.repeat(64), environment: 'production', realmId: REALM, connectionId: CONNECTION, ownerId: OWNER, status: 'saved', op: 'create', entity: 'payment', qboId: '9', body: '{"TotalAmt":5}', requestId: 'r-1', reason: 'x', record: { Id: '9', TxnDate: '2026-12-23', TotalAmt: 5 } };
  assert.equal(movesMoney(change), true); assert.equal(movesMoney({ ...change, bankEventId: 'bse1_x' }), false); assert.equal(movesMoney({ ...change, op: 'update' }), false);
  const run = runFor(change), scope = { environment: 'production', realmId: REALM, connectionId: CONNECTION };
  const proof = await proveDirect({ scope, run, ref: 'record', Changes: memory([change]) });
  assert.equal(proof.record.Id, '9'); assert.equal(proof.source.entity, 'Payment');
  const { signature, receiptId, ...lineage } = proof.source; assert.equal(signature, require('../src/modules/bank-settlement-contract').hash(lineage)); assert.equal(receiptId, change._id);
  await assert.rejects(proveDirect({ scope, run, ref: 'record', Changes: memory([{ ...change, record: { ...change.record, TotalAmt: 6 } }]) }), /changed/);
});

function fakeChild() { const child = new EventEmitter(); Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: undefined }); child.written = []; child.stdin.on('data', d => child.written.push(...String(d).trim().split('\n').map(JSON.parse))); child.say = e => child.stdout.write(JSON.stringify(e) + '\n'); child.stdin.on('finish', () => child.emit('close', 0)); return child; }
test('a session ends only after every message was read and answered', async () => {
  const child = fakeChild(), read = []; let args;
  const session = startSession({ claude: 'claude', cwd: '.', root: 'C:/Projects/qbo', promptFile: 'p', newSessionId: 's1', model: 'm', effort: 'high', env: {}, handlers: { onDelivered: id => read.push(id) }, spawnProcess: (_f, a) => { args = a; return child; } });
  session.send('one', 'hello'); child.say({ type: 'user', isReplay: true, uuid: 'one' }); child.say({ type: 'assistant', message: { content: [] } });
  session.send('two', 'and this'); child.say({ type: 'result', is_error: false, session_id: 's1' });
  await new Promise(r => setTimeout(r, 600)); assert.equal(child.stdin.writableEnded, false);
  child.say({ type: 'user', isReplay: true, uuid: 'two' }); child.say({ type: 'result', is_error: false, session_id: 's1' });
  const result = await session.done; assert.equal(result.ok, true); assert.deepEqual(read, ['one', 'two']);
  assert.ok(args.includes('--strict-mcp-config')); assert.equal(args[args.indexOf('--setting-sources') + 1], '');
});
test('server secrets never reach the session', () => {
  const env = childEnv({ ACCOUNTANT_KEY: 'k' }, { Path: 'x', MONGODB_URI: 's', JWT_SECRET: 's', ANTHROPIC_API_KEY: 's', QBO_CLIENT_SECRET: 's' });
  assert.deepEqual(Object.keys(env).filter(k => /MONGO|JWT|ANTHROPIC|QBO/.test(k)), []); assert.equal(env.Path, 'x');
  assert.equal(classify({ text: 'No conversation found with session ID' }), 'lost-session'); assert.equal(classify({ limit: {} }), 'limit'); assert.equal(classify({ text: 'Please run /login' }), 'signed-out');
});

test('the browser stays on its own session and company', async () => {
  let shown = REALM; const ran = [];
  const browser = createBrowser({ cwd: '.', realmId: REALM, recoverLocks: async () => ({ busy: false }), coordinator: { withSession: async (_c, work) => work({ trackChild() {} }) }, run: async args => { ran.push(args[0]); return args[0] === 'eval' ? { ok: true, text: JSON.stringify({ data: { result: { host: 'qbo.intuit.com', page: { realmId: shown } } } }) } : { ok: true, text: 'done' }; } });
  await assert.rejects(browser.command(['snapshot'])); await browser.start();
  assert.equal((await browser.command(['click', '@e1'])).text, 'done');
  shown = '1'; await assert.rejects(browser.command(['click', '@e1']), /another company/);
  shown = null; await assert.rejects(browser.command(['click', '@e1']), /which company/); shown = REALM;
  await assert.rejects(browser.command(['--max-output', '50000', 'cookies', 'get'])); await assert.rejects(browser.command(['cookies', 'get'])); await assert.rejects(browser.command(['open', 'x', '--profile=y']));
  await browser.stop(); assert.equal(browser.open(), false);
});
test('stopping during sign-in gives the shared browser back', async () => {
  let signedIn, held = false;
  const browser = createBrowser({ cwd: '.', realmId: REALM, recoverLocks: async () => ({ busy: false }), run: async () => ({ ok: true, text: '' }), coordinator: { withSession: async (_c, work) => { held = true; await new Promise(r => { signedIn = r; }); try { return await work({ trackChild() {} }); } finally { held = false; } } } });
  const starting = browser.start(); await settle(); await browser.stop(); signedIn();
  await assert.rejects(starting, /closed before/); await settle(); assert.equal(held, false); assert.equal(browser.open(), false);
});
test('the helper port answers only the open session', async () => {
  const server = createToolServer({ broker: { query: async () => [1] }, browser: {}, bank: () => ({}), bankUser: () => ({}) }), port = await server.start();
  const ask = key => fetch('http://127.0.0.1:' + port, { method: 'POST', headers: { 'X-Accountant-Key': key }, body: JSON.stringify({ name: 'query', args: ['select'] }) });
  const { ACCOUNTANT_KEY: key } = server.open();
  assert.deepEqual((await (await ask(key)).json()).data, [1]); assert.equal((await ask('0'.repeat(64))).status, 403);
  server.shut(); assert.equal((await ask(key)).status, 403); server.close();
});

function living({ realTools = false, consult, agent = {}, results = [], now, recover = async () => 0 } = {}) {
  const sessions = [], environment = require('../src/config').qbo.environment, id = environment + ':' + REALM;
  const Agents = memory([{ _id: id, environment, realmId: REALM, connectionId: CONNECTION, ownerId: OWNER, enabled: true, continuing: true, paceMinutes: 30, reservePercent: 80, model: 'gpt-6.3-astra', effort: 'medium', backupModel: '', backupEffort: 'high', instructions: '', seq: 0, lastEngine: 'codex', engines: { codex: { sessionId: 's0' } }, next: { at: new Date(Date.now() + 3600000), why: 'later', by: 'pace' }, ...agent }]), Messages = memory();
  const Connections = { findOne: () => { const q = { sort: () => q, select: () => q, lean: async () => ({ _id: CONNECTION, userId: OWNER, realmId: REALM }) }; return q; } };
  const service = createAccountantService({ Agents, Messages, Connections, now, stopLeftover: async () => false, prepareWorkspace: async () => ({ home: '.', promptFile: 'p' }), broker: { counts: async () => ({}), recover, changes: async () => [] }, bankLink: { catchUp: async () => {} }, browser: { stop: async () => {}, open: () => false }, consult, tools: realTools ? undefined : { start: async () => 1, open: () => ({}), shut() {}, close() {} },
    startSession: options => { let end; const s = { options, sent: [], send: (uuid, text) => { s.sent.push({ uuid, text }); return true; }, interrupt: () => end({ ok: false, stopped: true, sessionId: 's0' }), kill: async () => end({ ok: false, stopped: true }), done: new Promise(r => { end = r; }), end: r => end(r) }; sessions.push(s); if (results.length) queueMicrotask(() => end(results.shift())); return s; } });
  return { service, sessions, Agents, Messages, user: { id: OWNER, actorId: OWNER } };
}

const team = { backupModel: 'claude-opus-5-6', backupEffort: 'high' };
const proposal = { role: 'reviewer', asOf: '2026-12-25', period: 'December', missing: 'Receipt',
  items: [{ finding: 'Cash shortfall', evidence: 'Register', action: 'Reserve funds', verify: 'Check receipt' },
    { finding: 'Other', evidence: 'File', action: 'Check', verify: 'Check balance' }] };
async function askSpecialist(session, name, ...args) {
  const env = session.options.env;
  const res = await fetch('http://127.0.0.1:' + env.ACCOUNTANT_PORT, { method: 'POST', headers: { 'X-Accountant-Key': env.ACCOUNTANT_KEY }, body: JSON.stringify({ name, args }) });
  return res.json();
}
test('chief signs off proposals, preserving decisions across sessions and pages', async t => {
  const { service, user, Messages, sessions } = living({ realTools: true, agent: team, consult: async ({ model }) => {
    assert.equal(model, team.backupModel);
    return proposal;
  } });
  t.after(() => service.close());
  await service.tick();
  await service.send(user, { id: MID, text: 'Review cash' });
  await settle();
  const first = sessions[0];
  const fakeBrief = { task: 'before' + first.options.env.ACCOUNTANT_KEY + 'after' };
  assert.match((await askSpecialist(first, 'delegate', 'reviewer', fakeBrief)).error, /credentials/);
  const { data: report } = await askSpecialist(first, 'delegate', 'reviewer', {});
  assert.equal(report.status, 'proposal');
  assert.match(Messages.rows.find(r => r._id === report.id).text, /Cash shortfall/);
  assert.ok((await askSpecialist(first, 'signOff', report.id, [])).error);
  const decisions = [{ item: 1, decision: 'accept', reason: 'Checked', followUp: 'Payment 15' },
    { item: 2, decision: 'defer', reason: 'Await statement', followUp: 'Chief tomorrow' }];
  assert.equal((await askSpecialist(first, 'signOff', report.id, decisions)).data.open, true);
  first.end({ ok: true, sessionId: 's0' }); await settle();
  await service.send(user, { id: MID.replace('1111', '2222'), text: 'Decide' }); await settle();
  const next = sessions[1];
  assert.match(next.sent[0].text, /proposals need your judgment/);
  assert.match((await askSpecialist(first, 'reports')).error, /ended/);
  assert.equal((await askSpecialist(next, 'reports')).data[0].decisions[1].decision, 'defer');
  assert.ok((await askSpecialist(next, 'signOff', report.id, [{ ...decisions[0], decision: 'reject' }, decisions[1]])).error);
  decisions[1].decision = 'reject';
  for (let i = 0; i < 2; i++) assert.equal((await askSpecialist(next, 'signOff', report.id, decisions)).data.open, false);
  assert.deepEqual((await askSpecialist(next, 'reports')).data, []);
  const row = Messages.rows.find(r => r._id === report.id);
  assert.equal(row.text.match(/Chief accountant’s decisions/g).length, 2);
  for (let i = 1; i <= 6; i++) await Messages.create({ ...row, _id: 'copy' + i, seq: 200 + i, specialist: { ...row.specialist, open: true } });
  const page = (await askSpecialist(next, 'reports')).data;
  assert.equal(page.length, 5);
  assert.equal((await askSpecialist(next, 'reports', page.at(-1).seq)).data[0].id, 'copy6');
});

test('held plans and missing providers do not start a consultation', async t => {
  const until = new Date(Date.now() + 60000);
  for (const agent of [{}, { ...team, engines: { claude: { until, why: { code: 'limit' } } } },
    { ...team, engines: { claude: { usage: { windows: { week: { percent: 80, resetsAt: until } } } } } }]) {
    let called = false;
    const { service, user, sessions } = living({ realTools: true, agent, consult: async () => { called = true; } });
    t.after(() => service.close());
    await service.tick(); await service.send(user, { id: MID, text: 'Review' }); await settle();
    assert.match((await askSpecialist(sessions[0], 'delegate', 'bookkeeper', {})).error, /independently/);
    assert.equal(called, false);
  }
});

test('concurrent assignments and stale results cannot outlive the chief', { timeout: 5000 }, async t => {
  let began, cancelled;
  const started = new Promise(resolve => { began = resolve; });
  const { service, user, sessions, Messages } = living({ realTools: true, agent: team, consult: ({ signal }) =>
    new Promise(resolve => { signal.addEventListener('abort', () => { cancelled = true; resolve(proposal); }); began(); }) });
  t.after(() => service.close());
  await service.tick(); await service.send(user, { id: MID, text: 'Review' }); await settle();
  const job = askSpecialist(sessions[0], 'delegate', 'reviewer', {});
  await started;
  assert.match((await askSpecialist(sessions[0], 'delegate', 'bookkeeper', {})).error, /already working/);
  await service.stop(user);
  assert.ok((await job).error);
  assert.equal(cancelled, true);
  assert.ok(!Messages.rows.some(r => r.specialist));
});

const settle = () => new Promise(r => setTimeout(r, 60));
const MID = '11111111-1111-4111-8111-111111111111';
test('supervised reload declines during a tick or active session and stops an idle worker immediately', async () => {
  const idle = living({ agent: { continuing: false } });
  const polling = idle.service.tick();
  assert.equal(idle.service.closeIfIdle(), false);
  await polling;
  const release = idle.service.closeIfIdle();
  assert.ok(release instanceof Promise);
  assert.equal(idle.service.closeIfIdle(), false);
  await release;
  await idle.service.tick();
  assert.equal(idle.Agents.rows[0].lease, null);

  const active = living();
  await active.service.tick();
  await active.service.send(active.user, { id: MID, text: 'Prepare a report' });
  await settle();
  assert.equal(active.sessions.length, 1);
  assert.equal(active.service.closeIfIdle(), false);
  await active.service.close();
});

test('a message starts work, a second one joins it, and the next session is scheduled', async () => {
  const { service, sessions, Agents, Messages, user } = living();
  await service.tick(); assert.equal(sessions.length, 0);
  await service.send(user, { id: MID, text: 'Pay the rent' }); await settle();
  assert.match(sessions[0].sent[0].text, /Pay the rent/); assert.equal(sessions[0].options.sessionId, 's0');
  sessions[0].options.handlers.onDelivered(MID); await settle(); assert.equal(Messages.rows[0].delivered, true);
  await service.send(user, { id: MID.replace(/1/g, '2'), text: 'From chequing' }); assert.equal(sessions.length, 1); assert.equal(sessions[0].sent.length, 2);
  sessions[0].options.handlers.onDelivered(MID.replace(/1/g, '2')); sessions[0].end({ ok: true, sessionId: 's0' }); await settle();
  assert.equal(sessions.length, 1); assert.ok(new Date(Agents.rows[0].next.at) > Date.now() + 25 * 60000); await service.close();
});
test('it carries on by itself when due, but not when paused or when the plan reserve is reached', async () => {
  const due = { next: { at: new Date(0), why: 'Chase late payers', by: 'accountant' } };
  const a = living({ agent: due }); await a.service.tick(); await settle(); assert.match(a.sessions[0].sent[0].text, /Chase late payers/); await a.service.close();
  const b = living({ agent: { ...due, continuing: false } }); await b.service.tick(); assert.equal(b.sessions.length, 0); await b.service.close();
  const c = living({ agent: { ...due, model: 'claude-opus-5-6', engines: { claude: { usage: { windows: { five_hour: { percent: 85, resetsAt: new Date(Date.now() + 3600000) } } } } } } }); await c.service.tick(); assert.equal(c.sessions.length, 0); await c.service.close();
});
test('work cut off by a restart is taken up again, and a plan limit waits for its reset', async () => {
  const until = new Date(Date.now() + 3600000);
  const { service, sessions, Agents, Messages } = living({ agent: { turn: { id: 'x', kind: 'owner' } }, results: [{ ok: false, kind: 'limit', resetsAt: until, sessionId: 's0' }] });
  await service.tick(); await settle(); assert.equal(sessions.length, 1); assert.match(sessions[0].sent[0].text, /cut off/);
  assert.equal(+Agents.rows[0].engines.codex.until, +until); assert.ok(Messages.rows.some(m => m.kind === 'notice')); await service.tick(); assert.equal(sessions.length, 1); await service.close();
});
test('stop ends the work; another account cannot use the accountant', async () => {
  const { service, sessions, Agents, Messages, user } = living({ agent: { next: { at: new Date(0), by: 'pace' } } });
  await service.tick(); await settle(); await service.stop(user); await settle();
  assert.equal(sessions.length, 1); assert.equal(Agents.rows[0].next.stopped, true); assert.ok(Messages.rows.some(m => /You stopped this/.test(m.text)));
  for (const other of [{ id: OWNER, actorId: 'c'.repeat(24), sharedCompany: true }, { id: 'c'.repeat(24) }]) { await assert.rejects(service.send(other, { id: MID, text: 'hi' }), { status: 403 }); await assert.rejects(service.subscribe(other, () => {}), { status: 403 }); await assert.rejects(service.history(other), { status: 403 }); }
  await service.close(); assert.equal(typeof createAccountantRouter(), 'function');
});
test('work now runs even when paused, and saving settings does not start work', async () => {
  const { service, sessions, Agents, user } = living({ agent: { continuing: false } });
  await service.configure(user, { enabled: true, instructions: 'Be brief' }); await settle(); assert.equal(sessions.length, 0); assert.ok(new Date(Agents.rows[0].next.at) > Date.now());
  await service.wake(user); await settle(); assert.equal(sessions.length, 1); await service.close();
});
test('its own interrupted work respects a pause; the owner’s does not wait', async () => {
  const mine = living({ agent: { continuing: false, turn: { id: 'x', kind: 'continue' } } }); await mine.service.tick(); await settle(); assert.equal(mine.sessions.length, 0); await mine.service.close();
  const theirs = living({ agent: { continuing: false, turn: { id: 'x', kind: 'owner' } } }); await theirs.service.tick(); await settle(); assert.equal(theirs.sessions.length, 1); await theirs.service.close();
});
test('stop also drops what was not read yet', async () => {
  const { service, sessions, Messages, user } = living();
  await service.send(user, { id: MID, text: 'Do this' }); await settle(); await service.stop(user); await settle(); await settle();
  assert.equal(sessions.length, 1); assert.equal(Messages.rows[0].cancelled, true); await service.close();
});
test('a storage failure while closing a session does not wedge the accountant', async () => {
  const { service, sessions, Agents, user } = living(), save = Agents.findOneAndUpdate; let broken = false;
  Agents.findOneAndUpdate = (f, u, o) => { if (broken && u.$set && 'engines.codex.sessionId' in u.$set) { broken = false; throw new Error('storage'); } return save(f, u, o); };
  await service.send(user, { id: MID, text: 'Do this' }); await settle(); sessions[0].options.handlers.onDelivered(MID); await settle();
  broken = true; sessions[0].end({ ok: true, sessionId: 's0' }); await settle(); await service.tick(); await settle();
  assert.equal(sessions.length, 2); await service.close();
});
test('the backup takes over when the first plan runs out, knows the conversation, and hands back', async () => {
  const until = new Date(Date.now() + 3600000), { service, sessions, Agents, Messages, user } = living({ agent: { backupModel: 'claude-opus-5-6' } });
  await service.send(user, { id: MID, text: 'Pay the rent' }); await settle();
  assert.equal(sessions[0].options.model, 'gpt-6.3-astra'); assert.equal(sessions[0].options.effort, 'medium');
  sessions[0].options.handlers.onDelivered(MID); await settle(); sessions[0].end({ ok: false, kind: 'limit', resetsAt: until, sessionId: 's0' }); await settle(); await settle();
  assert.equal(sessions[1].options.model, 'claude-opus-5-6'); assert.match(sessions[1].sent[0].text, /Pay the rent/); assert.ok(Messages.rows.some(m => /Opus 5.6 is taking over/.test(m.text)));
  sessions[1].options.handlers.onDelivered(sessions[1].sent[0].uuid); await settle(); sessions[1].end({ ok: true, sessionId: 'c1' }); await settle(); Agents.rows[0].engines.codex.until = new Date(0);
  await service.send(user, { id: MID.replace(/1/g, '3'), text: 'Thanks' }); await settle();
  assert.equal(sessions[2].options.model, 'gpt-6.3-astra'); assert.equal(sessions[2].options.sessionId, 's0'); assert.match(sessions[2].sent[0].text, /Another model/); await service.close();
});
test('a Codex session reads, redirects, answers and closes', async () => {
  const child = new EventEmitter(); Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
  const asked = [], read = [], events = [], say = v => child.stdout.write(JSON.stringify(v) + '\n'); let turns = 0;
  child.stdin.on('data', d => String(d).trim().split('\n').map(JSON.parse).forEach(m => {
    asked.push(m); const { id, method, params } = m; if (id === undefined) return;
    if (method === 'config/read') return say({ id, result: { config: { mcp_servers: { other: {} } } } });
    if (method === 'thread/start') return say({ id, result: { thread: { id: 't1' } } });
    if (method === 'turn/start') { const turn = { id: 'u' + ++turns, status: 'inProgress' }; say({ id, result: { turn } }); say({ method: 'turn/started', params: { threadId: 't1', turn } }); return say({ method: 'item/started', params: { threadId: 't1', item: { type: 'userMessage', id: 'i', clientId: params.clientUserMessageId } } }); }
    say({ id, result: method === 'account/rateLimits/read' ? { rateLimits: { limitId: 'codex', primary: { usedPercent: 82, windowDurationMins: 10080, resetsAt: 9 } } } : {} });
  }));
  child.stdin.on('finish', () => child.emit('close', 0));
  const session = require('../src/accountant-agent/engine-codex').startSession({ codex: 'codex', cwd: '.', promptFile: __filename, model: 'gpt-6.3-astra', effort: 'medium', env: {}, handlers: { onDelivered: id => read.push(id), onEvent: e => events.push(e), onUsage: u => events.push(u) }, spawnProcess: () => child });
  session.send('one', 'hello'); await settle(); session.send('two', 'and this'); await settle();
  assert.deepEqual(asked.find(m => m.method === 'thread/start').params.config['mcp_servers.other.enabled'], false);
  assert.equal(asked.find(m => m.method === 'turn/steer').params.expectedTurnId, 'u1');
  say({ method: 'item/completed', params: { threadId: 't1', item: { type: 'commandExecution', id: 'c', command: 'node work/x.js', status: 'completed', exitCode: 1, aggregatedOutput: 'no' } } });
  say({ method: 'item/completed', params: { threadId: 't1', item: { type: 'agentMessage', id: 'a', text: 'Done' } } });
  say({ method: 'turn/completed', params: { threadId: 't1', turn: { id: 'u1', status: 'completed' } } }); await new Promise(r => setTimeout(r, 800));
  assert.equal(turns, 2); assert.deepEqual(read, ['one', 'two']); // read too late for the first turn, so it starts the next
  say({ method: 'turn/completed', params: { threadId: 't1', turn: { id: 'u2', status: 'completed' } } });
  const result = await session.done; assert.equal(result.ok, true); assert.equal(result.sessionId, 't1');
  assert.ok(events.some(e => e.unifiedWindows?.seven_day.utilization === 0.82)); assert.ok(events.some(e => e.message?.content[0].is_error)); assert.ok(events.some(e => e.message?.content[0].text === 'Done'));
});
test('a transfer found on the QuickBooks screen is logged once and proven to the bank, never sent', async () => {
  const told = [], { api, sent, changes } = broker({ bank: { deliver: async row => { told.push(copy(row)); return [{ accountId: '50', status: 'pending' }]; } } });
  const record = { Id: '900', TxnDate: '2026-12-23', Amount: 40, CurrencyRef: { value: 'CAD' }, FromAccountRef: { value: '139' }, ToAccountRef: { value: '50' } }, found = { entity: 'Transfer', record, reason: 'Recorded on the bank feed screen' };
  const both = await Promise.all([api.adopt(found), api.adopt(found)]);
  assert.deepEqual(both.map(Boolean).sort(), [false, true]); assert.equal(sent.length, 0); assert.equal(changes.rows.length, 1); assert.equal(told.length, 1);
  assert.equal(movesMoney(told[0]), true); const run = runFor(told[0]);
  const proof = await proveDirect({ scope: { environment: 'production', realmId: REALM, connectionId: CONNECTION }, run, ref: Object.keys(run.items)[0], Changes: changes });
  assert.equal(proof.record.Id, '900');
});
test('a feed transfer undone and recorded again moves the bank once; a second real one moves it again', async () => {
  let there = []; const told = [], { api, client, changes } = broker({ bank: { deliver: async row => { told.push(row.qboId); return []; } } });
  client.apiCall = async () => ({ QueryResponse: there.length ? { Transfer: there.map(Id => ({ Id })) } : {} });
  const found = Id => ({ entity: 'Transfer', record: { Id, TxnDate: '2026-12-23', Amount: 40, FromAccountRef: { value: '139' }, ToAccountRef: { value: '50' } }, reason: 'Recorded on the bank feed screen' });
  await api.adopt(found('900')); await api.adopt(found('901')); assert.deepEqual(told, ['900']); assert.ok(changes.rows[1].bankRunId);
  there = ['901']; await api.adopt(found('902')); assert.deepEqual(told, ['900', '902']);
});

test('disabled, paused and manually stopped work cannot trigger automatic recovery', async () => {
  for (const [agent, status] of [[{ enabled: false }, 'disabled'], [{ continuing: false }, 'paused'], [{ next: { at: new Date(Date.now() + 3600000), stopped: true } }, 'waiting']]) {
    let repairs = 0;
    const f = living({ agent, recover: async () => ++repairs });
    await f.service.tick();
    assert.equal(repairs, 0);
    assert.equal(f.sessions.length, 0);
    assert.equal(f.service.health().status, status);
    await f.service.close();
  }
});

test('stop is durable before the provider exits, including queued messages and a restart', async () => {
  const f = living();
  await f.service.send(f.user, { id: MID, text: 'Do this' });
  await settle();
  f.sessions[0].interrupt = () => {};
  await f.service.stop(f.user);
  assert.equal(f.Agents.rows[0].turn, null);
  assert.equal(f.Agents.rows[0].next.stopped, true);
  assert.ok(f.Agents.rows[0].stopThrough >= f.Messages.rows[0].seq);
  await f.service.close();
  const restarted = living({ agent: f.Agents.rows[0] });
  restarted.Messages.rows.push({ ...f.Messages.rows[0], cancelled: false });
  await restarted.service.tick();
  assert.equal(restarted.sessions.length, 0);
  await restarted.service.close();
});

test('worker losing the lease cannot clear its successor’s turn or deliver a late callback', async () => {
  const f = living();
  await f.service.send(f.user, { id: MID, text: 'Check the receipt' });
  await settle();
  const row = f.Agents.rows[0];
  row.lease = { token: 'other', expiresAt: new Date(Date.now() + 60000) };
  row.turn = { id: 'other-turn', kind: 'owner' };
  await f.service.tick();
  f.sessions[0].options.handlers.onDelivered(MID);
  await settle();
  assert.equal(row.turn.id, 'other-turn');
  assert.equal(f.Messages.rows[0].delivered, false);
  await assert.rejects(f.service.stop(f.user), { code: 'ACCOUNTANT_ELSEWHERE' });
  assert.equal(f.service.health().status, 'elsewhere');
  await f.service.close();
});

test('a stalled turn cannot stay healthy on usage events and picks up after a bounded cooldown', async () => {
  let clock = Date.now();
  const f = living({ now: () => clock, agent: { next: { at: new Date(0), by: 'pace' } } });
  await f.service.tick();
  f.sessions[0].options.handlers.onDelivered(f.sessions[0].sent[0].uuid);
  await settle();
  for (let minute = 0; minute < 15; minute++) {
    clock += 30000; await f.service.tick();
    clock += 30000; await f.service.tick();
  }
  await settle();
  assert.equal(f.Agents.rows[0].engines.codex.why.code, 'silent');
  assert.equal(f.Agents.rows[0].next.by, 'resume');
  assert.equal(f.sessions.length, 1);
  clock += 30000; await f.service.tick();
  clock += 30000; await f.service.tick();
  assert.equal(f.sessions.length, 2);
  assert.match(f.sessions[1].sent[0].text, /cut off/);
  await f.service.close();
});

test('an expired provider conversation is replaced once and fresh failure backs off', async () => {
  const f = living({ agent: { next: { at: new Date(0), by: 'pace' } }, results: [{ ok: false, kind: 'lost-session' }, { ok: false, kind: 'lost-session' }] });
  await f.service.tick();
  await f.service.tick();
  await settle();
  assert.equal(f.sessions.length, 2);
  assert.equal(f.sessions[0].options.sessionId, 's0');
  assert.equal(f.sessions[1].options.sessionId, null);
  assert.ok(f.Agents.rows[0].engines.codex.until > Date.now());
  assert.equal(require('../src/accountant-agent/engine-codex').classify({ text: 'Thread has expired' }), 'lost-session');
  assert.equal(classify({ text: 'Session expired' }), 'lost-session');
  assert.equal(classify({ text: 'OAuth token expired' }), 'signed-out');
  await f.service.close();
});

test('a Claude plan rejection before delivery ends promptly, preserving the unread message', async () => {
  const child = fakeChild();
  const session = startSession({ claude: 'claude', cwd: '.', root: 'C:/Projects/qbo', promptFile: 'p', newSessionId: 's1', model: 'm', effort: 'high', env: {}, spawnProcess: () => child });
  session.send('one', 'hello');
  child.say({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1800000000 } });
  child.say({ type: 'result', is_error: true, result: 'limit reached' });
  const result = await session.done;
  assert.equal(result.kind, 'limit');
  assert.equal(+result.resetsAt, 1800000000000);
  assert.deepEqual(result.unread, ['one']);
});

test('an expired QuickBooks page reacquires the dedicated lease, never replaying an action', async () => {
  let signed = 0, held = 0, clicks = 0;
  const browser = createBrowser({ cwd: '.', realmId: REALM, recoverLocks: async () => ({ busy: false }),
    coordinator: { withSession: async ({ scope }, work) => {
      assert.equal(scope.realmId, REALM);
      assert.equal(held++, 0);
      signed++;
      try { await work({ trackChild() {} }); } finally { held--; }
    } },
    run: async ([name]) => {
      if (name === 'click') clicks++;
      return { ok: true, text: JSON.stringify({ data: { result: { host: signed === 1 ? 'accounts.intuit.com' : 'qbo.intuit.com', page: { realmId: REALM } } } }) };
    } });
  await browser.start();
  await assert.rejects(browser.command(['click', '@save']), { code: 'ACCOUNTANT_BROWSER_RENEWED' });
  assert.equal(signed, 2);
  assert.equal(clicks, 0);
  await browser.command(['snapshot']);
  await browser.stop();
  assert.equal(held, 0);
});

test('a manual stop, changed target or damaged request ID never replays a queued change', async () => {
  for (const kind of ['stop', 'connection', 'owner', 'request']) {
    const changes = memory();
    await broker({ answers: [invoice()], changes }).api.write(input());
    const row = changes.rows[0];
    Object.assign(row, { status: 'sending', record: null, qboId: null });
    if (kind === 'connection') row.connectionId = 'different';
    if (kind === 'owner') row.ownerId = 'different';
    if (kind === 'request') row.requestId = 'different';
    const f = broker({ answers: [invoice()], changes, stoppedAt: kind === 'stop' ? new Date(+row.at + 1) : null });
    await f.api.recover();
    assert.equal(f.sent.length, 0);
    assert.equal(row.status, kind === 'owner' ? 'sending' : 'unknown');
  }
});

test('lease loss while waiting for a company request slot cancels the send', async () => {
  let authorized = true;
  const f = broker({ answers: [invoice()], authorize: async () => { if (!authorized) throw Error('lease lost'); },
    slot: (_scope, work) => { authorized = false; return work(); } });
  assert.equal((await f.api.write(input())).status, 'unknown');
  assert.equal(f.sent.length, 0);
  assert.ok(f.changes.rows[0].requestId);
});

test('the first Stop or Pause obtains control without running overdue work or replaying sends', async () => {
  for (const choice of ['stop', 'pause']) {
    let repairs = 0;
    const f = living({ agent: { turn: { id: 't', kind: 'continue' } }, recover: async () => ++repairs });
    if (choice === 'stop') await f.service.stop(f.user);
    else await f.service.configure(f.user, { continuing: false });
    await f.service.tick();
    assert.equal(f.sessions.length, 0);
    assert.equal(repairs, 0);
    await f.service.close();
  }
});

test('paused owner restart never sweeps unrelated interrupted automatic saves', async () => {
  let repairs = 0;
  const f = living({ agent: { continuing: false, turn: { id: 't', kind: 'owner' } }, recover: async () => ++repairs });
  await f.service.tick();
  assert.equal(f.sessions.length, 1);
  assert.equal(repairs, 0);
  assert.equal(f.service.ownsMonitorLease(f.Agents.rows[0]), false);
  await f.service.close();
});

test('a settlement cannot cross owners, connections or a concurrent delivery', async () => {
  const f = broker({ answers: [new Error('timeout')] });
  assert.equal((await f.api.write(input())).status, 'unknown');
  const row = f.changes.rows[0];
  for (const field of ['ownerId', 'connectionId']) {
    const before = row[field];
    row[field] = 'other';
    await assert.rejects(f.api.settle(row.key, { notSaved: true }), { code: 'ACCOUNTANT_COMPANY' });
    assert.equal(row.status, 'unknown');
    row[field] = before;
  }
  f.client.apiCall = async () => {
    row.status = 'sending';
    row.sends++;
    return { Invoice: { Id: '501' } };
  };
  assert.equal((await f.api.settle(row.key, { id: '501' })).status, 'sending');
  assert.equal(row.status, 'sending');
});

test('a failed recovery reports its retry time and waits a minute without losing the task', async () => {
  let now = Date.now(), calls = 0;
  const f = living({ now: () => now, agent: { turn: { id: 't', kind: 'owner' } }, recover: async () => {
    if (++calls === 1) throw Error('storage unavailable');
    return 0;
  } });
  await f.service.tick();
  assert.equal(f.service.health().status, 'attention');
  assert.equal(+f.service.health().retryAt, now + 60000);
  now += 30000;
  await f.service.tick();
  assert.equal(calls, 1);
  assert.equal(f.sessions.length, 0);
  now += 30000;
  await f.service.tick();
  assert.equal(calls, 2);
  assert.match(f.sessions[0].sent[0].text, /cut off/);
  await f.service.close();
});

test('Stop wins over owner work selected before a delayed unread query returns', async () => {
  const f = living({ agent: { seq: 1 } });
  await f.service.tick();
  const row = { _id: MID, agentId: f.Agents.rows[0]._id, kind: 'owner', seq: 1, delivered: false, text: 'Pending instructions' };
  f.Messages.rows.push(row);
  let release, selected;
  const ready = new Promise(resolve => { selected = resolve; });
  const wait = new Promise(resolve => { release = resolve; });
  const find = f.Messages.find;
  f.Messages.find = filter => {
    const query = find(filter), lean = query.lean;
    if (filter.seq?.$gt === 0) query.lean = async () => {
      const rows = await lean();
      selected();
      await wait;
      return rows;
    };
    return query;
  };
  const pending = f.service.tick();
  await ready;
  await f.service.stop(f.user);
  release();
  await pending;
  assert.equal(row.cancelled, true);
  assert.equal(f.sessions.length, 0);
  assert.equal(f.Agents.rows[0].next.stopped, true);
  assert.equal(f.Agents.rows[0].turn, null);
  await f.service.send(f.user, { id: MID.replace(/1/g, '8'), text: 'New work' });
  await settle();
  assert.equal(f.sessions.length, 1);
  assert.equal(f.sessions[0].sent.length, 1);
  assert.match(f.sessions[0].sent[0].text, /New work/);
  await f.service.close();
});

test('an ambiguous 2xx never books a change or sends the request again', async () => {
  for (const json of [{ Invoice: { Id: null } }, { Invoice: { Id: [] } }, { Invoice: { Id: ' ' } }, { TaxCodeId: '501' }, { Bill: { Id: '501' } }]) {
    const f = broker({ answers: [{ json }] });
    assert.equal((await f.api.write(input())).status, 'unknown');
    assert.equal(f.sent.length, 1);
  }
  const tax = broker({ answers: [{ json: { TaxCodeId: '84' } }] });
  assert.equal((await tax.api.write(input({ entity: 'TaxService/TaxCode' }))).id, '84');
});

test('edits, voids and deletes need a receipt for the original target', async () => {
  for (const op of ['update', 'void', 'delete']) {
    const f = broker({ records: { 'invoice/501': invoice().json }, answers: [{ json: { Invoice: { Id: '502', status: op === 'delete' ? 'Deleted' : undefined } } }] });
    assert.equal((await f.api.write(input({ op, id: '501', body: {} }))).status, 'unknown');
    assert.equal(f.sent.length, 1);
  }
});

test('only a matching QuickBooks deletion marker confirms a delete, including settlement', async () => {
  const removal = input({ op: 'delete', id: '501', body: {} });
  const records = { 'invoice/501': invoice().json }, deleted = { Invoice: { Id: '501', status: 'Deleted' } };
  const good = broker({ records, answers: [{ json: deleted }] });
  assert.equal((await good.api.write(removal)).status, 'saved');
  const f = broker({ records, answers: [invoice()] });
  assert.equal((await f.api.write(removal)).status, 'unknown');
  await assert.rejects(f.api.settle(removal.key, { id: '501' }), /did not confirm/);
  delete records['invoice/501'];
  await assert.rejects(f.api.settle(removal.key, { id: '501' }), /Not Found/);
  assert.equal(f.changes.rows[0].status, 'unknown');
  records['invoice/501'] = deleted;
  assert.equal((await f.api.settle(removal.key, { id: '501' })).status, 'saved');
  assert.equal(f.sent.length, 1);
});

test('an interrupted edit or void requires a newer version proving the requested effect', async () => {
  for (const op of ['update', 'void']) {
    const records = { 'invoice/501': invoice().json };
    const f = broker({ records, answers: [invoice()] });
    const request = input({ op, id: '501', body: op === 'update' ? { DocNumber: 'changed' } : {} });
    assert.equal((await f.api.write(request)).status, 'unknown');
    await assert.rejects(f.api.settle(request.key, { id: '501' }), /did not confirm/);
    records['invoice/501'] = { Invoice: { Id: '501', SyncToken: '1', TotalAmt: 20, DocNumber: 'unrelated' } };
    await assert.rejects(f.api.settle(request.key, { id: '501' }), /did not confirm/);
    assert.equal(f.changes.rows[0].status, 'unknown');
    Object.assign(records['invoice/501'].Invoice, op === 'update' ? { DocNumber: 'changed' } : { PrivateNote: 'Voided', TotalAmt: 0 });
    assert.equal((await f.api.settle(request.key, { id: '501' })).status, 'saved');
    assert.equal(f.sent.length, 1);
  }
});

test('a void must advance both the pre-read version and the version sent', async () => {
  const prior = invoice().json;
  const unchanged = { Invoice: { Id: '501', PrivateNote: 'Voided', TotalAmt: 0, SyncToken: '3' } };
  const records = { 'invoice/501': prior };
  const f = broker({ records, answers: [{ json: unchanged }] });
  const request = input({ op: 'void', id: '501', body: { SyncToken: '3' } });
  assert.equal((await f.api.write(request)).status, 'unknown');
  records['invoice/501'] = unchanged;
  await assert.rejects(f.api.settle(request.key, { id: '501' }), /did not confirm/);
  records['invoice/501'] = { Invoice: { ...unchanged.Invoice, SyncToken: ['4'] } };
  await assert.rejects(f.api.settle(request.key, { id: '501' }), /did not confirm/);
  records['invoice/501'] = { Invoice: { ...unchanged.Invoice, SyncToken: '4' } };
  assert.equal((await f.api.settle(request.key, { id: '501' })).status, 'saved');
  assert.equal(f.sent.length, 1);
});
