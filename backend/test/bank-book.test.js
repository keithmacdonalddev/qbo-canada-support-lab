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
      aggregate: async ([{ $match }]) => { const by = {}; for (const l of match($match)) { const m = by[l.date.slice(0, 7)] ||= { _id: l.date.slice(0, 7), lines: 0, inMinor: 0, outMinor: 0 }; m.lines++; m[l.amountMinor > 0 ? 'inMinor' : 'outMinor'] += l.amountMinor; } return Object.values(by); } },
  };
}
const col = (...names) => ({ Column: names.map(Value => ({ MetaData: [{ Name: 'ColKey', Value }] })) });
const open = async (type = 'Bank', extra = {}) => {
  const book = createBankBook({ scope: () => ({ environment: 'production', realmId: '1' }), models: store(), otherLedger: async id => id === '9', today: () => '2025-03-10',
    broker: { ...extra, get: async () => ({ Account: { Name: 'Card, "A"', AccountType: type, CurrencyRef: { value: 'CAD' } } }), report: async () => ({ Columns: col('tx_date', 'txn_type', 'is_cleared'), Rows: { Row: [{ Rows: { Row: [['2025-01-05', 'R'], ['2025-01-20', 'C']].map(([d, c]) => ({ ColData: [{ value: d }, { value: 'Expense' }, { value: c }] })) } }] } }) } });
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
