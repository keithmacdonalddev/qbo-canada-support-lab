'use strict';
// The bank-first side of the simulated bank: large, long histories that begin at the bank. The
// accountant decides what happened; the bank keeps it, makes the feed files and the statements.
const crypto = require('node:crypto');
const { verifyBooks } = require('./bank-ledger-proof');
const fail = (message, status = 400) => Object.assign(new Error(message), { code: 'BANKING_REQUEST', status });
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const isDay = value => DAY.test(value || '') && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const monthEnd = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
const nextMonth = month => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)).toISOString().slice(0, 7);
const dayAfter = day => new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
const dayBefore = day => new Date(Date.parse(day + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
const slashed = day => day.split('-').reverse().join('/');
const dollars = minor => (minor < 0 ? '-' : '') + Math.floor(Math.abs(minor) / 100) + '.' + String(Math.abs(minor) % 100).padStart(2, '0');
const grouped = minor => dollars(minor).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
// Plain bank wording: no line breaks, quotes or commas, and nothing a spreadsheet would run.
const wording = value => String(value ?? '').normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/[",]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[=+@-]+/, '').trim().slice(0, 120);
// QuickBooks takes 1000 rows in a file and counts the heading as one (seen live 2026-12-24).
const MAX_LINES = 5000, MAX_FILE_ROWS = 999, MAX_FILE_BYTES = 340000, BANK = 'Maple Harbour Bank';

function statementPdf({ account, month, rows, openingMinor, closingMinor }) {
  const card = account.kind === 'card', perPage = [30, 40], pages = [], left = [...rows];
  do pages.push(left.splice(0, perPage[pages.length ? 1 : 0])); while (left.length);
  const literal = v => '(' + String(v).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1') + ')';
  const at = (x, y, v, size = 9, font = 'F1') => 'BT /' + font + ' ' + size + ' Tf 1 0 0 1 ' + x + ' ' + y + ' Tm ' + literal(v) + ' Tj ET\n';
  const right = (x, y, v, size = 8.5) => at((x - String(v).length * size * 0.6).toFixed(2), y, v, size, 'F3');
  const total = sign => rows.reduce((sum, r) => sum + (Math.sign(r.amountMinor) === sign ? Math.abs(r.amountMinor) : 0), 0);
  const objects = [null, '<< /Type /Catalog /Pages 2 0 R >>', null, ...['Helvetica', 'Helvetica-Bold', 'Courier'].map(f => '<< /Type /Font /Subtype /Type1 /BaseFont /' + f + ' /Encoding /WinAnsiEncoding >>')], ids = [];
  let balance = openingMinor;
  pages.forEach((part, index) => {
    let y = 742, s = '0.08 0.25 0.33 rg 0 762 612 30 re f 1 1 1 rg ' + at(40, 772, BANK, 14, 'F2') + at(420, 772, card ? 'Credit card statement' : 'Account statement', 11) + '0.1 0.13 0.16 rg\n';
    if (!index) {
      s += at(40, 730, account.name, 13, 'F2') + at(40, 713, 'Account number ending ' + account.accountId.slice(-4).padStart(4, '0') + '   ' + account.currency) + at(40, 699, 'Statement period ' + month + '-01 to ' + monthEnd(month));
      [[card ? 'Previous balance owed' : 'Opening balance', openingMinor], [card ? 'Purchases and charges' : 'Money out', total(-1)], [card ? 'Payments and credits' : 'Money in', total(1)], [card ? 'New balance owed' : 'Closing balance', closingMinor]].forEach(([label, value], i) => { s += at(40 + i * 135, 668, label, 8.5) + at(40 + i * 135, 652, '$' + grouped(value), 12, 'F2'); });
      y = 622;
    }
    s += '0.9 0.93 0.95 rg 40 ' + (y - 5) + ' 532 17 re f 0.1 0.13 0.16 rg\n' + at(44, y, 'Date', 8.5, 'F2') + at(108, y, 'Description', 8.5, 'F2') + at(376, y, card ? 'Charges' : 'Money out', 8.5, 'F2') + at(450, y, card ? 'Credits' : 'Money in', 8.5, 'F2') + at(532, y, 'Balance', 8.5, 'F2');
    if (!rows.length) s += at(44, y - 18, 'No transactions this month.');
    for (const r of part) {
      y -= 16; balance += card ? -r.amountMinor : r.amountMinor;
      s += at(44, y, r.date, 8.5) + at(108, y, r.description.slice(0, 50), 8) + right(r.amountMinor < 0 ? 416 : 486, y, grouped(Math.abs(r.amountMinor))) + right(568, y, grouped(balance));
    }
    s += at(40, 34, 'Fictional bank. Simulated statement for Test Data Lab; no real money.', 7.5) + at(510, 34, 'Page ' + (index + 1) + ' of ' + pages.length, 7.5);
    ids.push(objects.length);
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ' + (objects.length + 1) + ' 0 R >>');
    objects.push('<< /Length ' + Buffer.byteLength(s, 'latin1') + ' >>\nstream\n' + s + 'endstream');
  });
  objects[2] = '<< /Type /Pages /Count ' + ids.length + ' /Kids [' + ids.map(id => id + ' 0 R').join(' ') + '] >>';
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  for (let i = 1; i < objects.length; i++) { offsets.push(pdf.length); pdf += i + ' 0 obj\n' + objects[i] + '\nendobj\n'; }
  const start = pdf.length;
  pdf += 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') + 'trailer\n<< /Size ' + objects.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}
const csvOf = rows => Buffer.from('Date,Description,Amount\r\n' + rows.map(r => [slashed(r.date), r.description, dollars(r.amountMinor)].join(',') + '\r\n').join(''), 'utf8');

// scope: () => ({ environment, realmId }); broker is needed only to open accounts and to check the books.
function createBankBook({ scope, broker = null, models = null, otherLedger = null, today = () => new Date().toLocaleDateString('en-CA') }) {
  const { Accounts, Lines } = models || require('../models/BankBook');
  const taken = otherLedger || (accountId => require('../models/BankingEvent').exists({ ...scope(), accountId, kind: 'ledger-account' }).then(row => row || require('../models/BankingPackage').exists({ ...scope(), accountId })));
  const keyOf = accountId => { const s = scope(); if (!/^\d{1,30}$/.test(String(accountId || ''))) throw fail('Give the QuickBooks account Id.'); return s.environment + ':' + s.realmId + ':' + accountId; };
  let writing = Promise.resolve();
  const oneAtATime = work => { const run = writing.then(work); writing = run.catch(() => {}); return run; };
  async function find(accountId) {
    const row = await Accounts.findById(keyOf(accountId)).lean();
    if (!row) throw fail('That account has no bank-first history. Open it first with openAccount.', 404);
    return row;
  }
  // Totals per month, with running balances, for every month from opening to now.
  const bankRows = account => Lines.find({ account: account._id }, { _id: 0, date: 1, amountMinor: 1 }).lean();
  async function monthsOf(account, rows = null) {
    // Project only dates and amounts. Recompute the fingerprint on reads so a
    // replacement with equal counts and totals cannot reuse an earlier result.
    const sums = new Map();
    for (const row of rows || await bankRows(account)) {
      const month = row.date.slice(0, 7);
      if (!sums.has(month)) sums.set(month, { lines: 0, inMinor: 0, outMinor: 0, keys: [] });
      const bucket = sums.get(month);
      bucket.lines++;
      bucket[row.amountMinor > 0 ? 'inMinor' : 'outMinor'] += row.amountMinor;
      bucket.keys.push(row.date + ':' + row.amountMinor);
    }
    const months = [], sign = account.kind === 'card' ? -1 : 1;
    let balance = account.openingMinor;
    for (let month = account.openedOn.slice(0, 7), last = today().slice(0, 7); month <= last; month = nextMonth(month)) {
      const s = sums.get(month) || { lines: 0, inMinor: 0, outMinor: 0 }, openingMinor = balance;
      balance += sign * (s.inMinor + s.outMinor);
      const statement = Boolean(account.lockedThrough && monthEnd(month) <= account.lockedThrough);
      const books = account.books, checked = books?.months?.[month];
      let proof = { status: 'unchecked' };
      if (books?.failedAt) proof = { status: 'unavailable' };
      else if (checked && books.version !== 2) proof = { status: 'legacy' };
      else if (checked) {
        // A later statement or bank edit cannot inherit an older positive result.
        proof = checked.bankHash !== sha((s.keys || []).sort().join('|')) || checked.bankLines !== s.lines || checked.bankOpeningMinor !== openingMinor ||
          checked.bankClosingMinor !== balance || checked.statement !== statement
          ? { status: 'stale' } : checked;
      }
      const done = statement && proof.status === 'verified' && proof.balanceMatches === true &&
        !proof.missing && !proof.extra && !proof.duplicates && !proof.unmarked &&
        proof.matched === s.lines && proof.reconciled === s.lines && s.lines > 0;
      months.push({ month, lines: s.lines, inMinor: s.inMinor, outMinor: -s.outMinor, openingMinor, closingMinor: balance, statement, done,
        inQuickBooks: proof.matched || 0, reconciled: proof.reconciled || 0, proof });
    }
    return months;
  }
  function overview(account, months) {
    const done = months.filter(m => m.done).length, sum = name => months.reduce((n, m) => n + m[name], 0);
    const proofStatus = ['unavailable', 'legacy', 'mismatch', 'stale', 'unchecked', 'pending', 'verified']
      .find(status => months.some(m => m.proof.status === status));
    return { proofStatus, accountId: account.accountId, name: account.name, kind: account.kind, currency: account.currency, openedOn: account.openedOn, balanceMinor: months.at(-1)?.closingMinor ?? account.openingMinor,
      lines: sum('lines'), inQuickBooks: sum('inQuickBooks'), reconciled: sum('reconciled'), months: months.length, monthsReconciled: done, statementsThrough: account.lockedThrough, feedsMade: account.feeds.length, booksCheckedAt: account.books?.at || null };
  }
  const rowsBetween = (account, from, to) => Lines.find({ account: account._id, date: { $gte: from, $lte: to } }).sort({ date: 1, amountMinor: -1, _id: 1 }).lean();
  async function monthFile(account, month) {
    const rows = await rowsBetween(account, month + '-01', monthEnd(month)), m = (await monthsOf(account)).find(x => x.month === month);
    if (!m) throw fail('The account was not open in ' + month + '.');
    return { rows, m };
  }

  // A feed line recorded as a transfer on the QuickBooks screen also moves money at the other account.
  // When that one is an older account, its bank hears of it here.
  async function otherSides(account, ensureScope) {
    if (!broker.adopt) return [];
    const since = new Date(new Date(account.books?.transfersFrom || account.createdAt || account.openedOn).getTime() - 3600000).toISOString().slice(0, 19) + 'Z', told = [];
    for (const [entity, from, to] of [['Transfer', 'FromAccountRef', 'ToAccountRef'], ['CreditCardPayment', 'BankAccountRef', 'CreditCardAccountRef']]) {
      for (let start = 1, rows; start === 1 || rows.length === 1000; start += 1000) {
        ensureScope();
        rows = await broker.query("select * from " + entity + " where MetaData.CreateTime >= '" + since + "' startposition " + start + ' maxresults 1000');
        ensureScope();
        for (const record of rows) {
          const sides = [record[from]?.value, record[to]?.value].map(String), other = sides.find(id => id !== account.accountId);
          if (!sides.includes(account.accountId) || !/^\d+$/.test(other || '') || await Accounts.findById(keyOf(other)).lean()) continue;
          ensureScope();
          const row = await broker.adopt({ entity, record, reason: 'Recorded on the QuickBooks bank feed screen for ' + account.name });
          if (row) told.push({ entity, id: row.qboId, date: record.TxnDate, otherAccountId: other, bank: row.bank || 'will be retried' });
        }
      }
    }
    return told;
  }

  const api = {
    async bankFirst() {
      const s = scope(), rows = await Accounts.find({ environment: s.environment, realmId: s.realmId }).sort({ name: 1 }).lean();
      return Promise.all(rows.map(async row => overview(row, await monthsOf(row))));
    },
    async openAccount(input = {}) {
      const { accountId, openedOn, openingMinor = 0 } = input;
      if (!isDay(openedOn) || !openedOn.endsWith('-01') || openedOn > today()) throw fail('openedOn is the first day of a month, not in the future: 2023-01-01.');
      if (!Number.isSafeInteger(openingMinor)) throw fail('openingMinor is a whole number of cents.');
      const _id = keyOf(accountId), old = await Accounts.findById(_id).lean();
      if (old) { if (old.openedOn !== openedOn || old.openingMinor !== openingMinor) throw fail('This account is already open, from ' + old.openedOn + '.', 409); return overview(old, await monthsOf(old)); }
      if (await taken(String(accountId))) throw fail('This account already has a history at the bank, made from the books. Use another account: create a new one in QuickBooks.', 409);
      const reply = await broker.get('account/' + accountId), record = reply?.Account || reply;
      const kind = { Bank: 'bank', 'Credit Card': 'card' }[record?.AccountType];
      if (!kind || record.AccountSubType === 'CashOnHand') throw fail('That is not a bank or credit card account in QuickBooks.');
      const row = await Accounts.create({ _id, ...scope(), accountId: String(accountId), name: wording(record.Name), kind, currency: record.CurrencyRef?.value || 'CAD', openedOn, openingMinor });
      const account = row.toObject ? row.toObject() : row;
      return overview(account, await monthsOf(account));
    },
    addLines: (accountId, lines) => oneAtATime(async () => {
      const account = await find(accountId);
      if (!Array.isArray(lines) || !lines.length || lines.length > MAX_LINES) throw fail('Give 1 to ' + MAX_LINES + ' lines at a time.');
      const sent = account.feeds.reduce((last, f) => f.to > last ? f.to : last, ''), closed = [account.lockedThrough || '', sent].sort().at(-1), seen = new Set();
      const rows = lines.map((l, i) => {
        const where = 'Line ' + (i + 1) + ': ', description = wording(l?.description), ref = String(l?.ref || '');
        if (!/^[\w.:-]{3,120}$/.test(ref) || seen.has(ref)) throw fail(where + 'needs its own ref (letters, digits, . : - _).');
        seen.add(ref);
        if (!isDay(l.date) || l.date < account.openedOn || l.date > today()) throw fail(where + 'the date is outside the life of the account (' + account.openedOn + ' to today).');
        if (!Number.isSafeInteger(l.amountMinor) || !l.amountMinor || Math.abs(l.amountMinor) > 1e11) throw fail(where + 'amountMinor is a whole number of cents, not zero.');
        if (description.length < 3) throw fail(where + 'needs the wording a bank would show.');
        return { _id: sha(account._id + '|' + ref), account: account._id, ref, date: l.date, description, amountMinor: l.amountMinor, about: String(l.about || '').slice(0, 300) };
      });
      const old = new Map((await Lines.find({ _id: { $in: rows.map(r => r._id) } }).lean()).map(r => [r._id, r])), fresh = rows.filter(r => !old.has(r._id));
      for (const r of rows) { const was = old.get(r._id); if (was && (was.date !== r.date || was.amountMinor !== r.amountMinor || was.description !== r.description)) throw fail('The bank already has a different line with ref ' + r.ref + '. Bank lines never change.', 409); }
      const late = fresh.find(r => closed && r.date <= closed);
      if (late) throw fail('Line ' + late.ref + ' is dated ' + late.date + ', but feed files or statements were already made up to ' + closed + '. The past at the bank cannot change.', 409);
      if (fresh.length) await Lines.insertMany(fresh, { ordered: true });
      return { added: fresh.length, alreadyThere: rows.length - fresh.length };
    }),
    // Mistakes found before anything left the bank.
    removeLines: (accountId, refs) => oneAtATime(async () => {
      const account = await find(accountId);
      if (!Array.isArray(refs) || !refs.length || refs.length > MAX_LINES) throw fail('Give the refs to remove.');
      const closed = [account.lockedThrough || '', ...account.feeds.map(f => f.to)].sort().at(-1);
      const reply = await Lines.deleteMany({ _id: { $in: refs.map(ref => sha(account._id + '|' + ref)) }, date: { $gt: closed } });
      return { removed: reply.deletedCount, kept: refs.length - reply.deletedCount };
    }),
    async lines(accountId, { from = '0000', to = '9999', search = '', offset = 0, limit = 200 } = {}) {
      const account = await find(accountId), filter = { account: account._id, date: { $gte: String(from), $lte: String(to) } };
      if (search) filter.description = { $regex: String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      const [total, rows] = await Promise.all([Lines.countDocuments(filter), Lines.find(filter).sort({ date: 1, amountMinor: -1, _id: 1 }).skip(Math.max(0, Number(offset) || 0)).limit(Math.max(1, Math.min(2000, Number(limit) || 200))).lean()]);
      return { total, lines: rows.map(({ ref, date, description, amountMinor, about }) => ({ ref, date, description, amountMinor, about })) };
    },
    async months(accountId) { const account = await find(accountId), months = await monthsOf(account); return { ...overview(account, months), feeds: account.feeds, byMonth: months }; },
    feedFile: (accountId, { from, to, again = false } = {}) => oneAtATime(async () => {
      const account = await find(accountId);
      if (!isDay(from) || !isDay(to) || from > to || to > today()) throw fail('Give from and to days, not in the future.');
      const before = account.feeds.find(f => f.from <= to && f.to >= from), same = before && before.from === from && before.to === to;
      if (before && !(again && same)) throw fail('A feed file for ' + before.from + ' to ' + before.to + ' was already made. Importing days twice doubles the books.' + (same ? ' To get the same file again: { again: true }.' : ' Start after ' + before.to + '.'), 409);
      const previous = account.feeds.filter(f => f.to < from).map(f => f.to).sort().at(-1), start = previous ? dayAfter(previous) : account.openedOn;
      const skipped = !before && start < from ? (await rowsBetween(account, start, dayBefore(from))).length : 0;
      if (skipped) throw fail(skipped + ' lines from ' + start + ' on are in no feed file yet. Start from ' + start + '.', 409);
      const rows = await rowsBetween(account, from, to), bytes = csvOf(rows);
      if (!rows.length) throw fail('The bank has no lines in those days.');
      if (rows.length > MAX_FILE_ROWS || bytes.length > MAX_FILE_BYTES) throw fail('That is ' + rows.length + ' lines; QuickBooks takes at most ' + MAX_FILE_ROWS + ' in one file. Use a shorter period.');
      if (!before) await Accounts.updateOne({ _id: account._id }, { $push: { feeds: { from, to, rows: rows.length, totalMinor: rows.reduce((n, r) => n + r.amountMinor, 0), at: new Date() } } });
      return { name: 'feed-' + account.accountId + '-' + from + '-to-' + to + '.csv', type: 'text/csv', bytes };
    }),
    statement: (accountId, month) => oneAtATime(async () => {
      const account = await find(accountId);
      if (!MONTH.test(month || '') || monthEnd(month) >= today()) throw fail('Give a month that is over, such as 2025-03.');
      const { rows, m } = await monthFile(account, month);
      const due = account.lockedThrough ? dayAfter(account.lockedThrough).slice(0, 7) : account.openedOn.slice(0, 7);
      if (month > due) throw fail('Statements are issued in order. The next one is ' + due + '.', 409);
      if (month === due) await Accounts.updateOne({ _id: account._id }, { $set: { lockedThrough: monthEnd(month) } });
      return { name: 'statement-' + account.accountId + '-' + month + '.pdf', type: 'application/pdf', bytes: statementPdf({ account, month, rows, openingMinor: m.openingMinor, closingMinor: m.closingMinor }) };
    }),
    // For the owner's page: the same documents, without issuing or marking anything.
    async document(accountId, month, kind) {
      const account = await find(accountId);
      if (!MONTH.test(month || '')) throw fail('Choose a month.');
      const { rows, m } = await monthFile(account, month);
      if (kind === 'csv') return { name: 'transactions-' + account.accountId + '-' + month + '.csv', type: 'text/csv', bytes: csvOf(rows) };
      if (!m.statement) throw fail('The statement for ' + month + ' has not been issued yet.', 404);
      return { name: 'statement-' + account.accountId + '-' + month + '.pdf', type: 'application/pdf', bytes: statementPdf({ account, month, rows, openingMinor: m.openingMinor, closingMinor: m.closingMinor }) };
    },
    checkBooks: accountId => oneAtATime(async () => {
      const account = await find(accountId), began = new Date(), through = today();
      const ensureScope = () => {
        if (account._id !== keyOf(account.accountId)) throw fail('The company changed during the bank check.', 409);
      };
      ensureScope();
      const filter = { _id: account._id, 'books.at': account.books?.at || null, lockedThrough: account.lockedThrough };
      let months, transfers;
      try {
        transfers = await otherSides(account, ensureScope);
        const bank = await bankRows(account);
        ensureScope();
        months = await verifyBooks({ account, bank, through, sha, months: await monthsOf(account, bank),
          report: (name, options) => { ensureScope(); return broker.report(name, options); } });
      } catch (error) {
        ensureScope();
        // Keep the preceding observation and transfer watermark for investigation.
        // A failed refresh must not continue to show green statements.
        await Accounts.updateOne(filter, { $set: { books: { ...account.books, failedAt: began } } });
        throw error;
      }
      ensureScope();
      const saved = await Accounts.updateOne(filter, { $set: { books: { version: 2, at: began, transfersFrom: began, months } } });
      if (saved?.matchedCount === 0) throw fail('A newer bank check or statement was saved. Check again.', 409);
      ensureScope();
      return { ...await api.months(accountId), ...(transfers.length ? { transfers } : {}) };
    }),
  };
  return api;
}
module.exports = { createBankBook, statementPdf, wording, BANK };
