'use strict';
// The accountant's only way into the app: a server on this computer, on a random port, that
// answers only the session it was opened for.
const http = require('node:http');
const crypto = require('node:crypto');
const { redactLogSecrets } = require('../modules/log-diagnostic');
const MAX = 40 * 1024 * 1024;
// Simulated bank methods it may use. Setup and evidence bookkeeping of the old operator are left out.
const BANK = ['accounts', 'accountDetail', 'activity', 'cashPosition', 'currentFeeds', 'publishCurrentFeed', 'publishCumulativeFeed', 'monthlyStatements', 'issueMonthlyStatements', 'originPolicy', 'configureOriginPolicy', 'addOriginAdvice', 'list', 'detail'];
// Accounts whose activity starts at the bank and reaches QuickBooks through feed files.
const BOOK = ['openAccount', 'addLines', 'removeLines', 'lines', 'months', 'checkBooks'], BOOK_FILES = ['feedFile', 'statement'];
const BANK_FILES = ['downloadCurrentFeed', 'downloadMonthlyStatement', 'download'];
const bad = message => Object.assign(new Error(message), { code: 'ACCOUNTANT_REQUEST', status: 400 });

function createToolServer({ delegate, reports, signOff, broker, browser, bank, book, bankUser, linkedBankEvents = async () => new Map(), onNext = () => {}, turnId = () => null, asOwner = work => work() }) {
  let key = null, server = null, port = null;
  let consultation;
  function shut() { key = null; consultation?.abort(); }
  async function bankCall(method, ...args) {
    if (BOOK.includes(method)) return book()[method](...args);
    if (BOOK_FILES.includes(method)) { const file = await book()[method](...args); return { name: file.name, type: file.type, base64: file.bytes.toString('base64') }; }
    if (BANK_FILES.includes(method)) {
      const value = await bank()[method](bankUser(), ...args);
      if (!value?.bytes) throw new Error('That bank file could not be read.');
      const extension = value.kind === 'statement' ? 'pdf' : value.kind === 'csv' ? 'csv' : 'json';
      const label = method === 'downloadCurrentFeed' ? 'bank-feed' : 'bank-statement';
      return { name: [label, args[0], value.period, String(value.fileId || args.at(-1)).slice(-12)].filter(Boolean).join('-').replace(/[^\w.-]/g, '_') + '.' + extension, type: { pdf: 'application/pdf', csv: 'text/csv', json: 'application/json' }[extension], base64: Buffer.from(value.bytes).toString('base64') };
    }
    if (!BANK.includes(method)) throw bad('Bank methods: ' + [...BOOK, ...BOOK_FILES, ...BANK, ...BANK_FILES].join(', ') + '.');
    const reply = await bank()[method](bankUser(), ...args);
    if (method === 'accounts') return { bankFirst: await book().bankFirst(), ...reply };
    if (method !== 'originPolicy') return reply;
    // Show which bank-made items (fees, interest) the accountant has already put in the books.
    const linked = await linkedBankEvents();
    const mark = value => Array.isArray(value) ? value.map(mark) : value && typeof value === 'object' ? { ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mark(v)])), ...(linked.has(value.eventId) ? { bookkeeping: { status: 'booked', ...linked.get(value.eventId) } } : {}) } : value;
    return mark(JSON.parse(JSON.stringify(reply)));
  }
  const functions = {
    query: text => broker.query(text),
    get: address => broker.get(address),
    report: (name, params) => broker.report(name, params),
    write: input => broker.write(input, { turnId: turnId() }),
    attach: input => broker.attach(input || {}, { turnId: turnId() }),
    changes: options => broker.changes(options || {}),
    settle: (name, outcome) => broker.settle(name, outcome || {}),
    bank: bankCall,
    reports: after => reports(after),
    signOff: (id, decisions) => signOff(id, decisions),
    delegate: async (role, input) => {
      if (!key || JSON.stringify([role, input]).includes(key)) throw bad('Keep session credentials out of assignments.');
      if (consultation) throw bad('A specialist is already working. Continue independently.');
      consultation = new AbortController();
      try { return await delegate(role, input, consultation.signal); }
      finally { consultation = null; }
    },
    browser: async (first, ...rest) => {
      if (first === 'start') return browser.start();
      if (first === 'stop') return browser.stop();
      const reply = await browser.command([first, ...rest]);
      if (!reply.ok) throw Object.assign(new Error(reply.text || 'The browser could not do that.'), { code: 'ACCOUNTANT_BROWSER' });
      return reply.text;
    },
    next: async options => {
      const minutes = Number(options?.minutes);
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) throw bad('minutes is between 1 and 1440.');
      if (typeof options.why !== 'string' || !options.why.trim()) throw bad('Say what you will do next in "why". The owner sees it.');
      onNext({ minutes, why: options.why.trim().slice(0, 300) });
      return { ok: true };
    },
  };
  const allowed = given => Boolean(key) && typeof given === 'string' && given.length === key.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(key));
  function handle(req, res) {
    const reply = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
    if (req.method !== 'POST' || !allowed(req.headers['x-accountant-key'])) { req.resume(); return reply(403, { error: 'This working session has ended.' }); }
    const parts = []; let size = 0;
    req.on('data', part => { size += part.length; if (size > MAX) { req.destroy(); return; } parts.push(part); });
    req.on('end', async () => {
      // A slow upload can outlive the turn that began it.
      if (!allowed(req.headers['x-accountant-key'])) return reply(403, { error: 'This working session has ended.' });
      let input; try { input = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return reply(400, { error: 'Unreadable request.' }); }
      if (typeof input?.name !== 'string' || !Object.hasOwn(functions, input.name) || !Array.isArray(input.args)) return reply(400, { error: 'Unknown helper command.' });
      try { reply(200, { data: await asOwner(() => functions[input.name](...input.args)) ?? null }); }
      catch (error) { reply(200, { error: redactLogSecrets(error.message || 'The request failed.').slice(0, 3000), code: typeof error.code === 'string' ? error.code : null, intuitTid: error.intuit_tid || null }); }
    });
    req.on('error', () => {});
  }
  return {
    async start() {
      if (server) return port;
      server = http.createServer(handle); server.requestTimeout = 0; server.headersTimeout = 30000;
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
      server.unref(); port = server.address().port;
      return port;
    },
    open() { shut(); key = crypto.randomBytes(32).toString('hex'); return { ACCOUNTANT_PORT: String(port), ACCOUNTANT_KEY: key }; },
    shut,
    close() { shut(); server?.close(); server?.closeAllConnections?.(); server = null; },
  };
}
module.exports = { createToolServer };
