'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createBankBook } = require('../src/accountant-agent/bank-book');
// Small in-memory stand-ins for the two collections.
function store() {
  const accounts = new Map(), lines = new Map(), clone = v => v && JSON.parse(JSON.stringify(v)), later = v => ({ lean: async () => clone(v), sort: () => later(v), skip: n => later(v.slice(n)), limit: n => later(v.slice(0, n)) });
  const match = f => [...lines.values()].filter(l => (!f.account || l.account === f.account) && (!f._id || f._id.$in.includes(l._id)) && (!f.date || (!f.date.$gte || l.date >= f.date.$gte) && (!f.date.$lte || l.date <= f.date.$lte) && (!f.date.$gt || l.date > f.date.$gt))).sort((a, b) => a.date.localeCompare(b.date) || a._id.localeCompare(b._id));
  return {
    Accounts: { findById: id => later(accounts.get(id)), find: () => later([...accounts.values()]), create: async r => { accounts.set(r._id, { feeds: [], lockedThrough: null, books: null, ...r }); return accounts.get(r._id); }, updateOne: async ({ _id }, u) => { Object.assign(accounts.get(_id), u.$set || {}); if (u.$push) accounts.get(_id).feeds.push(u.$push.feeds); } },
    Lines: { find: f => later(match(f)), countDocuments: async f => match(f).length, insertMany: async rows => rows.forEach(r => lines.set(r._id, r)), deleteMany: async f => { const gone = match(f); gone.forEach(l => lines.delete(l._id)); return { deletedCount: gone.length }; },
    },
  };
}
const col = (...names) => ({ Column: names.map(Value => ({ MetaData: [{ Name: 'ColKey', Value }] })) });
function ledger(options, postings = [
  ['2025-01-05', -250, 'R'], ['2025-01-20', 5000, 'C'],
], opening = 1000, card = false) {
  const keys = options.columns.split(',');
  assert.equal(options.accounting_method, 'Accrual');
  let balance = opening;
  const row = (values, id) => ({ type: 'Data', ColData: keys.map(k => ({ value: values[k] ?? '', ...(id && k === 'txn_type' ? { id } : {}) })) });
  const rows = [row({ tx_date: 'Beginning Balance', rbal_nat_amount_home_nt: (balance / 100).toFixed(2) })];
  for (const [date, amount, mark, id] of postings) {
    balance += (card ? -1 : 1) * amount;
    rows.push(row({ tx_date: date, txn_type: 'Expense', debt_amt: amount > 0 ? (amount / 100).toFixed(2) : '',
      credit_amt: amount < 0 ? (-amount / 100).toFixed(2) : '', is_cleared: mark,
      rbal_nat_amount_home_nt: (balance / 100).toFixed(2) }, id || String(rows.length)));
  }
  return {
    Header: { ReportName: 'GeneralLedger', ReportBasis: 'Accrual', StartPeriod: options.start_date, EndPeriod: options.end_date, Currency: 'CAD' },
    Columns: col(...keys), Rows: { Row: [{ type: 'Section', Header: { ColData: [{ id: '7' }] }, Rows: { Row: rows } }] },
  };
}
const open = async (type = 'Bank', extra = {}) => {
  const book = createBankBook({ scope: () => ({ environment: 'production', realmId: '1' }), models: store(), otherLedger: async id => id === '9', today: () => '2025-03-10',
    broker: { get: async () => ({ Account: { Name: 'Card, "A"', AccountType: type, CurrencyRef: { value: 'CAD' } } }), report: async (_, options) => ledger(options), ...extra } });
  await book.openAccount({ accountId: '7', openedOn: '2025-01-01', openingMinor: 1000 }); return book;
};
const line = (ref, date, amountMinor, description = 'POS PURCHASE 4417') => ({ ref, date, amountMinor, description });
const refuses = (work, pattern) => assert.rejects(work, e => e.code === 'BANKING_REQUEST' && pattern.test(e.message));

test('lines, files and statements agree, and the past is fixed once it left the bank', async () => {
  const book = await open();
  await refuses(book.openAccount({ accountId: '9', openedOn: '2025-01-01' }), /already has a history/);
  assert.deepEqual(await book.addLines('7', [line('a-1', '2025-01-05', -250, '=SUM(1), "x"'), line('a-2', '2025-01-20', 5000), line('b-1', '2025-02-01', -1005)]), { added: 3, alreadyThere: 0 });
  assert.deepEqual(await book.addLines('7', [line('a-2', '2025-01-20', 5000)]), { added: 0, alreadyThere: 1 });
  await refuses(book.addLines('7', [line('a-2', '2025-01-20', 5001)]), /never change/);
  await refuses(book.addLines('7', [line('z-1', '2025-04-01', 5)]), /outside the life/);
  const file = await book.feedFile('7', { from: '2025-01-01', to: '2025-01-31' });
  assert.equal(file.bytes.toString(), 'Date,Description,Amount\r\n05/01/2025,SUM(1) x,-2.50\r\n20/01/2025,POS PURCHASE 4417,50.00\r\n');
  await refuses(book.feedFile('7', { from: '2025-01-20', to: '2025-02-20' }), /doubles the books/);
  assert.equal((await book.feedFile('7', { from: '2025-01-01', to: '2025-01-31', again: true })).bytes.length, file.bytes.length);
  await refuses(book.addLines('7', [line('late', '2025-01-30', 5)]), /cannot change/);
  assert.deepEqual(await book.removeLines('7', ['a-1', 'b-1']), { removed: 1, kept: 1 });
  await refuses(book.statement('7', '2025-02'), /next one is 2025-01/); await refuses(book.statement('7', '2025-03'), /month that is over/);
  await book.addLines('7', [line('b-2', '2025-02-02', -5)]); await refuses(book.feedFile('7', { from: '2025-02-05', to: '2025-02-28' }), /1 lines from 2025-02-01/); await book.removeLines('7', ['b-2']);
  const pdf = (await book.statement('7', '2025-01')).bytes.toString('latin1'); assert.match(pdf, /^%PDF/); assert.match(pdf, /\$57\.50/);
  const checked = await book.checkBooks('7'); assert.deepEqual([checked.inQuickBooks, checked.reconciled, checked.monthsReconciled, checked.balanceMinor], [2, 1, 0, 5750]);
});
test('a card balance is what is owed', async () => {
  const book = await open('Credit Card'); await book.addLines('7', [line('c-1', '2025-01-05', -2500), line('c-2', '2025-01-06', 1000)]);
  const { byMonth } = await book.months('7'); assert.deepEqual(byMonth.map(m => m.closingMinor), [2500, 2500, 2500]);
});
test('a transfer recorded on the QuickBooks feed screen is passed to the other bank, not to another bank-first account', async () => {
  const asked = [], adopted = [], book = await open('Bank', {
    query: async text => { asked.push(text); return / Transfer /.test(text) ? [{ Id: '1', TxnDate: '2025-03-09', FromAccountRef: { value: '7' }, ToAccountRef: { value: '50' } }, { Id: '2', FromAccountRef: { value: '50' }, ToAccountRef: { value: '51' } }, { Id: '3', FromAccountRef: { value: '8' }, ToAccountRef: { value: '7' } }] : []; },
    adopt: async ({ entity, record }) => adopted.includes(record.Id) ? null : (adopted.push(record.Id), { qboId: record.Id, entity, bank: [{ accountId: '50', status: 'pending' }] }) });
  await book.openAccount({ accountId: '8', openedOn: '2025-01-01' });
  const { transfers } = await book.checkBooks('7');
  assert.deepEqual(adopted, ['1']); assert.equal(transfers[0].otherAccountId, '50'); assert.equal(asked.length, 2); assert.match(asked[0], /CreateTime >= '\d{4}-\d\d-\d\dT[\d:]{8}Z'/);
  assert.equal((await book.checkBooks('7')).transfers, undefined);
});

test('distinct transactions with identical dates and cents match once each, duplicate postings never do', async () => {
  const day = '2025-01-02', rows = [[day, -55, 'R', '80'], [day, -55, 'R', '81']];
  const book = await open('Bank', { report: async (_, options) => ledger(options, rows) });
  await book.addLines('7', [line('one', day, -55), line('two', day, -55)]);
  const before = await book.checkBooks('7');
  assert.equal(before.byMonth[0].proof.status, 'pending');
  await book.statement('7', '2025-01');
  assert.equal((await book.months('7')).byMonth[0].proof.status, 'stale');
  const after = await book.checkBooks('7');
  assert.equal(after.monthsReconciled, 1);
  assert.equal(after.byMonth[0].proof.closingMinor, 890);
  rows[1][3] = '80';
  const duplicate = await book.checkBooks('7');
  assert.equal(duplicate.monthsReconciled, 0);
  assert.equal(duplicate.byMonth[0].proof.duplicates, 1);
});

test('an earlier extra row cannot hide a missing later posting, even at the right final balance', async () => {
  const book = await open('Bank', { report: async (_, options) => ledger(options, [['2025-01-01', 40, 'R'], ['2025-01-30', 60, 'R']]) });
  await book.addLines('7', [line('one', '2025-01-01', 40), line('two', '2025-02-01', 60)]);
  await book.statement('7', '2025-01');
  await book.statement('7', '2025-02');
  const { byMonth, monthsReconciled } = await book.checkBooks('7');
  assert.equal(monthsReconciled, 0);
  assert.equal(byMonth[0].proof.extra, 1);
  assert.equal(byMonth[1].proof.missing, 1);
  assert.equal(byMonth[1].proof.balanceMatches, false);
});

test('the opening and running debt must agree even with all marks and exact line matches', async () => {
  let opening = 1000, corrupt = false;
  const book = await open('Credit Card', { report: async (_, options) => {
    const result = ledger(options, [['2025-01-06', -120, 'R']], opening, true);
    if (corrupt) result.Rows.Row[0].Rows.Row[1].ColData.at(-1).value = '11.21';
    return result;
  } });
  await book.addLines('7', [line('fee', '2025-01-06', -120)]);
  await book.statement('7', '2025-01');
  assert.equal((await book.checkBooks('7')).byMonth[0].done, true);
  opening = 1001;
  const wrong = (await book.checkBooks('7')).byMonth[0];
  assert.equal(wrong.done, false);
  assert.equal(wrong.proof.balanceMatches, false);
  opening = 1000;
  const saved = await book.checkBooks('7');
  corrupt = true;
  await refuses(book.checkBooks('7'), /running balance/);
  const failed = await book.months('7');
  assert.equal(failed.booksCheckedAt, saved.booksCheckedAt);
  assert.equal(failed.proofStatus, 'unavailable');
  assert.equal(failed.monthsReconciled, 0);
  assert.equal((await book.document('7', '2025-01', 'pdf')).type, 'application/pdf');
});

test('a report with an ambiguous date column, malformed amount or invalid mark never verifies', async () => {
  for (const corrupt of [
    report => { report.Rows.Row[0].Summary = { ColData: [{ value: 'Unable to display more data' }] }; },
    report => report.Columns.Column.push(col('tx_date').Column[0]),
    report => { report.Rows.Row[0].Rows.Row[1].ColData[4].value = '2.501'; },
    report => { report.Rows.Row[0].Rows.Row[1].ColData[2].value = 'RR'; },
    report => { report.Rows.Row[0].Rows.Row[1].ColData[0].value = '2025-02-30'; },
  ]) {
    const book = await open('Bank', { report: async (_, options) => {
      const result = ledger(options);
      corrupt(result);
      return result;
    } });
    await refuses(book.checkBooks('7'), /Cannot verify/);
    assert.equal((await book.months('7')).proofStatus, 'unavailable');
  }
});

test('a replacement date with identical counts and totals invalidates the saved bank proof', async () => {
  const models = store(), scope = () => ({ environment: 'sandbox', realmId: '2' });
  const book = createBankBook({ scope, models, today: () => '2025-03-10', otherLedger: async () => false,
    broker: { get: async () => ({ AccountType: 'Bank', Name: 'Bank' }),
      report: async (_, options) => ledger(options, [['2025-01-02', -55, 'R']], 0) } });
  await book.openAccount({ accountId: '7', openedOn: '2025-01-01' });
  await book.addLines('7', [line('one', '2025-01-02', -55)]);
  await book.statement('7', '2025-01');
  assert.equal((await book.checkBooks('7')).monthsReconciled, 1);
  const [row] = await models.Lines.find({ account: 'sandbox:2:7' }).lean();
  await models.Lines.insertMany([{ ...row, date: '2025-01-03' }]);
  const changed = await book.months('7');
  assert.equal(changed.byMonth[0].proof.status, 'stale');
  assert.equal(changed.monthsReconciled, 0);
});

test('annual checks cover only elapsed periods and preserve prior statement evidence', async () => {
  const models = store(), calls = [], scope = () => ({ environment: 'sandbox', realmId: '2' });
  const book = createBankBook({ scope, models, today: () => '2026-02-01', otherLedger: async () => false,
    broker: { get: async () => ({ AccountType: 'Bank', Name: 'Bank' }), report: async (_, options) => {
      calls.push([options.start_date, options.end_date]);
      return options.start_date === '2025-12-01' ? ledger(options, [['2025-12-30', 55, 'R']], 0)
        : ledger(options, [['2026-01-03', -55, 'C', '2']], 55);
    } } });
  await book.openAccount({ accountId: '7', openedOn: '2025-12-01' });
  await book.addLines('7', [line('one', '2025-12-30', 55), line('two', '2026-01-03', -55)]);
  await book.statement('7', '2025-12');
  await book.statement('7', '2026-01');
  const checked = await book.checkBooks('7');
  assert.deepEqual(calls, [['2025-12-01', '2025-12-31'], ['2026-01-01', '2026-02-01']]);
  assert.deepEqual(checked.byMonth.map(m => m.done), [true, false, false]);
  assert.equal(checked.byMonth[1].proof.unmarked, 1);
});

test('a company change during transfer scanning never adopts the other company’s transfer', async () => {
  let realmId = '2', adopted = false;
  const book = createBankBook({ scope: () => ({ environment: 'sandbox', realmId }), models: store(), today: () => '2025-03-10', otherLedger: async () => false,
    broker: { get: async () => ({ AccountType: 'Bank', Name: 'Bank' }), query: async () => {
      realmId = '3';
      return [{ Id: '8', FromAccountRef: { value: '7' }, ToAccountRef: { value: '50' } }];
    }, adopt: async () => { adopted = true; } } });
  await book.openAccount({ accountId: '7', openedOn: '2025-01-01' });
  await refuses(book.checkBooks('7'), /company changed/);
  assert.equal(adopted, false);
});

test('one transaction cannot certify two dates across the annual report boundary', async () => {
  const book = createBankBook({ scope: () => ({ environment: 'sandbox', realmId: '2' }), models: store(),
    today: () => '2026-02-01', otherLedger: async () => false,
    broker: { get: async () => ({ AccountType: 'Bank', Name: 'Bank' }),
      report: async (_, options) => options.start_date === '2025-12-01'
        ? ledger(options, [['2025-12-30', 55, 'R', '81']], 0)
        : ledger(options, [['2026-01-03', 55, 'R', '81']], 55) } });
  await book.openAccount({ accountId: '7', openedOn: '2025-12-01' });
  await book.addLines('7', [line('one', '2025-12-30', 55), line('two', '2026-01-03', 55)]);
  await book.statement('7', '2025-12');
  await book.statement('7', '2026-01');
  await refuses(book.checkBooks('7'), /conflicting dates/);
  assert.equal((await book.months('7')).monthsReconciled, 0);
});
