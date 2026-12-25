'use strict';
// QuickBooks helper for the accountant. Use it from a script or from the command line.
//   const qbo = require('../tools/qbo.cjs');   (from work/)
//   node tools/qbo.cjs help
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const HOME = path.resolve(__dirname, '..');
const WORK = path.join(HOME, 'work');
const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', csv: 'text/csv', txt: 'text/plain', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

function call(name, ...args) {
  const { ACCOUNTANT_PORT: port, ACCOUNTANT_KEY: key } = process.env;
  if (!port || !key) return Promise.reject(new Error('This helper only works inside a working session of the accountant.'));
  const body = JSON.stringify({ name, args });
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: Number(port), method: 'POST', path: '/', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'X-Accountant-Key': key } }, response => {
      const parts = [];
      response.on('data', part => parts.push(part));
      response.on('end', () => {
        let reply; try { reply = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return reject(new Error('The app gave an unreadable answer.')); }
        if (reply.error) reject(Object.assign(new Error(reply.error), { code: reply.code, intuitTid: reply.intuitTid }));
        else resolve(reply.data);
      });
      response.on('error', reject);
    });
    request.on('error', error => reject(new Error('The app did not answer (' + error.message + '). A change that was being saved is kept; send the same key again.')));
    request.end(body);
  });
}
// A change either comes back saved or throws an error that says what happened.
function settled(outcome) {
  if (outcome.status === 'saved') return Object.assign({}, outcome.record, { _: { key: outcome.key, repeated: Boolean(outcome.repeated), summary: outcome.summary, ...(outcome.bank ? { bank: outcome.bank } : {}) } });
  throw Object.assign(new Error((outcome.status === 'unknown' ? 'UNCERTAIN: ' : 'NOT SAVED: ') + outcome.error), { status: outcome.status, key: outcome.key, intuitTid: outcome.intuitTid });
}
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };

// Keep the diagnostic available for inspection, but stop old payment scripts
// before a comparison can silently succeed with incomplete data (or NaN).
function describePartial(activity) {
  if (!activity || activity.coverage?.completeCurrentBalance === true || !Object.hasOwn(activity, 'boundedBalanceMinor')) return;
  activity.partialActivity = { boundedBalanceMinor: activity.boundedBalanceMinor };
  delete activity.boundedBalanceMinor;
  Object.defineProperty(activity, 'boundedBalanceMinor', {
    get() { throw new Error('Incomplete bank history. Use bank("cashPosition", accountId) and reference/cash-for-payments.md.'); },
  });
}

const qbo = {
  today,
  /** Rows for one query (QuickBooks returns at most 1000). */
  query: text => call('query', text),
  /** Every row, page by page. Leave out orderby, startposition and maxresults. */
  async queryAll(text) {
    if (/\b(startposition|maxresults|orderby|order\s+by)\b/i.test(text)) throw new Error('queryAll adds its own order and paging; leave those out.');
    const rows = [];
    for (let start = 1; ; start += 1000) {
      const page = await call('query', text.trim() + ' orderby Id startposition ' + start + ' maxresults 1000');
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  },
  /** One record or any other company address: get('invoice/123'). */
  get: address => call('get', address),
  report: (name, params) => call('report', name, params || {}),
  create: async (entity, body, options = {}) => settled(await call('write', { ...options, op: 'create', entity, body })),
  /** Only the fields you give change. Line, when given, replaces every line. */
  update: async (entity, body, options = {}) => settled(await call('write', { ...options, op: 'update', entity, body })),
  void: async (entity, id, options = {}) => settled(await call('write', { ...options, op: 'void', entity, id: String(id) })),
  remove: async (entity, id, options = {}) => settled(await call('write', { ...options, op: 'delete', entity, id: String(id) })),
  /** Up to 200 changes, five at a time. Each has its own result; nothing is thrown. */
  async many(list) {
    if (!Array.isArray(list) || list.length > 200) throw new Error('Give a list of up to 200 changes.');
    const results = new Array(list.length); let next = 0;
    await Promise.all(Array.from({ length: Math.min(5, list.length) }, async () => {
      while (next < list.length) { const i = next++; try { results[i] = await call('write', { op: 'create', ...list[i] }); } catch (error) { results[i] = { status: 'refused', key: list[i].key, error: error.message }; } }
    }));
    return results;
  },
  async attach(file, { entity, id, key, reason, type, note } = {}) {
    const name = path.basename(file), extension = path.extname(name).slice(1).toLowerCase();
    return settled(await call('attach', { name, type: type || TYPES[extension] || 'application/octet-stream', base64: fs.readFileSync(file).toString('base64'), entity, id: id === undefined ? undefined : String(id), key, reason, note }));
  },
  /** What you changed: { limit, search, status, turnId, before }. */
  changes: options => call('changes', options || {}),
  /** Close an uncertain change after looking in QuickBooks: { id } if it is there, { notSaved: true } if not. */
  settle: (key, outcome) => call('settle', key, outcome || {}),
  /** Advice only. Read reference/delegation.md before assigning a specialist. */
  delegate: (role, input) => call('delegate', role, input),
  reports: (after = 0) => call('reports', after),
  signOff: (id, decisions) => call('signOff', id, decisions),
  /** The simulated online bank. Files are saved in work/ and come back as { file }. */
  async bank(method, ...args) {
    const reply = await call('bank', method, ...args);
    if (method === 'activity') describePartial(reply);
    if (method === 'accountDetail') describePartial(reply?.independentActivity);
    if (method === 'accounts') for (const account of reply?.accounts || []) describePartial(account.independentActivity);
    if (!reply || reply.base64 === undefined) return reply;
    fs.mkdirSync(WORK, { recursive: true });
    const file = path.join(WORK, path.basename(reply.name));
    fs.writeFileSync(file, Buffer.from(reply.base64, 'base64'));
    return { file, type: reply.type };
  },
  browser: (...args) => call('browser', ...args.map(String)),
  /** When to continue by yourself: next({ minutes: 45, why: '...' }). */
  next: options => call('next', options),
};
module.exports = qbo;

const HELP = `node tools/qbo.cjs <command>
  query "select * from Invoice where Balance > '0' maxresults 20"
  queryAll "select Id, DisplayName from Customer"
  get invoice/123
  report ProfitAndLoss start_date=2026-01-01 end_date=2026-01-31
  create Invoice body.json --key K --reason "why" [--allow-repeat] [--bank-event ID]
  update Invoice body.json --key K --reason "why"
  void Invoice 123 --key K --reason "why"
  remove Bill 123 --key K --reason "why"
  many changes.json                (a list of { op, entity, body, key, reason })
  attach file.pdf --entity Bill --id 123 --key K --reason "why"
  changes [text]                   what you have changed
  settle KEY --id 123 | --not-saved
  delegate reviewer|bookkeeper brief.json    (advice only, see reference/delegation.md)
  reports [afterSeq] | signOff REPORT_ID decisions.json
  bank accounts                    (method, then JSON arguments)
  browser start | stop | <agent-browser command>
  next --minutes 45 --why "..."
Use - instead of a file name to read JSON from standard input.`;

async function main(argv) {
  const options = {}, plain = [], [command, ...rest] = argv;
  if (command === 'browser') return qbo.browser(...rest);
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith('--')) { plain.push(rest[i]); continue; }
    const name = rest[i].slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    options[name] = rest[i + 1] === undefined || rest[i + 1].startsWith('--') ? true : rest[++i];
  }
  const json = file => JSON.parse(fs.readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, ''));
  const why = { key: options.key, reason: options.reason, allowRepeat: options.allowRepeat === true, bankEventId: options.bankEvent || options.bankEventId };
  switch (command) {
    case 'query': return qbo.query(plain.join(' '));
    case 'queryAll': return qbo.queryAll(plain.join(' '));
    case 'get': return qbo.get(plain[0]);
    case 'report': return qbo.report(plain[0], Object.fromEntries(plain.slice(1).map(p => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])));
    case 'create': return qbo.create(plain[0], json(plain[1]), why);
    case 'update': return qbo.update(plain[0], json(plain[1]), why);
    case 'void': return qbo.void(plain[0], plain[1], why);
    case 'remove': return qbo.remove(plain[0], plain[1], why);
    case 'many': return qbo.many(json(plain[0]));
    case 'attach': return qbo.attach(plain[0], { ...why, entity: options.entity, id: options.id, note: options.note });
    case 'changes': return qbo.changes({ search: plain.join(' '), limit: options.limit, status: options.status });
    case 'settle': return qbo.settle(plain[0], { id: options.id, notSaved: options.notSaved === true });
    case 'delegate': return qbo.delegate(plain[0], json(plain[1]));
    case 'reports': return qbo.reports(Number(plain[0] || 0));
    case 'signOff': return qbo.signOff(plain[0], json(plain[1]));
    case 'bank': return qbo.bank(plain[0], ...plain.slice(1).map(p => { try { return /^[{[]/.test(p) ? JSON.parse(p) : p; } catch { throw new Error('That is not valid JSON: ' + p); } }));
    case 'next': return qbo.next({ minutes: Number(options.minutes), why: options.why });
    default: return HELP;
  }
}
if (require.main === module) main(process.argv.slice(2)).then(
  value => { process.stdout.write((typeof value === 'string' ? value : JSON.stringify(value, null, 1)) + '\n'); },
  error => { process.stderr.write(error.message + (error.intuitTid ? ' [intuit_tid ' + error.intuitTid + ']' : '') + '\n'); process.exitCode = 1; });
