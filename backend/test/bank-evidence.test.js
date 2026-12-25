'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBankBook } = require('../src/accountant-agent/bank-book');

const spacer = () => ({ type: 'Data', ColData: Array.from({ length: 6 }, () => ({ value: '' })) });
const first = '2026-01-05', second = '2026-01-26';
const entry = (id, date, cents, mark = 'R') => ({ id, date, cents, mark });
const deposits = [entry('41', first, 12000), entry('42', second, -1705)];
const money = cents => (cents / 100).toFixed(2);

// A General Ledger filtered to one account. Only supply columns actually requested,
// and keep the independent ledger movements separate from the bank statement.
function reportFor(query, entries, card) {
  const keys = ['tx_date', 'txn_type', 'is_cleared', 'debt_amt', 'credit_amt', 'rbal_nat_amount_home_nt'];
  const types = ['Date', 'String', 'String', 'Money', 'Money', 'Money'];
  assert.deepEqual(new Set(query.columns.split(',')), new Set(keys));
  const sign = card ? -1 : 1;
  let balance = 0;
  const rows = entries.map(({ id, date, cents, mark }) => {
    balance += sign * cents;
    const cells = {
      tx_date: date, txn_type: cents > 0 ? (card ? 'Credit Card Payment' : 'Deposit') : 'Expense',
      is_cleared: mark, debt_amt: cents > 0 ? money(cents) : '', credit_amt: cents < 0 ? money(-cents) : '',
      subt_nat_amount_home_nt: money(sign * cents), rbal_nat_amount_home_nt: money(balance),
    };
    return { type: 'Data', ColData: keys.map(k => k === 'txn_type' ? { value: cells[k], id } : { value: cells[k] ?? '' }) };
  });
  return {
    Header: { ReportName: 'GeneralLedger', ReportBasis: 'Accrual', Currency: 'CAD',
      StartPeriod: query.start_date, EndPeriod: query.end_date, Option: [{ Name: 'NoReportData', Value: String(!entries.length) }] },
    Columns: { Column: keys.map((key, index) => ({ ColType: types[index], MetaData: [{ Name: 'ColKey', Value: key }] })) },
    Rows: { Row: [{ type: 'Section', Header: { ColData: [{ id: '7', value: 'Fixture' }] }, Rows: { Row: rows } }] },
  };
}

function fixture({ card = false, openingMinor = 0, books = null, bank = deposits, ledger = deposits, today = '2026-02-03', amend } = {}) {
  const scope = () => ({ environment: 'sandbox', realmId: '123' });
  const account = { _id: 'sandbox:123:7', ...scope(), accountId: '7', currency: 'CAD', kind: card ? 'card' : 'bank',
    openedOn: '2026-01-01', openingMinor, lockedThrough: '2026-01-31', feeds: [], books };
  const lines = bank.map(({ date, cents }, i) => ({ _id: String(i), account: account._id, ref: 'ref-' + i,
    date, amountMinor: cents, description: 'BANK LINE ' + i }));
  const query = value => ({ sort() { return this; }, select() { return this; }, lean: async () => structuredClone(value) });
  const Accounts = {
    findById: id => query(id === account._id ? account : null),
    updateOne: async ({ _id }, update) => {
      assert.equal(_id, account._id);
      Object.assign(account, structuredClone(update.$set));
      return { matchedCount: 1 };
    },
  };
  const Lines = {
    find: ({ account: key, date }) => query(lines.filter(l => l.account === key &&
      (!date?.$gte || l.date >= date.$gte) && (!date?.$lte || l.date <= date.$lte))),
    aggregate: async () => [{ _id: '2026-01', lines: lines.length,
      inMinor: lines.reduce((n, l) => n + Math.max(0, l.amountMinor), 0),
      outMinor: lines.reduce((n, l) => n + Math.min(0, l.amountMinor), 0) }],
  };
  const broker = { async report(name, options) {
    assert.equal(name, 'GeneralLedger');
    assert.equal(options.account, '7');
    const report = reportFor(options, ledger.filter(e => e.date >= options.start_date && e.date <= options.end_date), card);
    amend?.(report);
    return report;
  } };
  return createBankBook({ scope, models: { Accounts, Lines }, today: () => today, broker });
}

async function checkJanuary(options, done) {
  const book = fixture(options);
  const checked = await book.checkBooks('7');
  const saved = await book.months('7');
  for (const result of [checked, saved]) {
    assert.equal(result.byMonth[0].month, '2026-01');
    assert.equal(result.byMonth[0].done, done);
    assert.equal(result.monthsReconciled, done ? 1 : 0);
    assert.equal(result.byMonth[1].done, false);
  }
  return saved.byMonth[0];
}

test('an issued statement agrees with unique signed, dated and reconciled postings', async () => {
  const month = await checkJanuary({}, true);
  assert.equal(month.closingMinor, 10295);
});

test('card charges increase the balance owed and payments reduce it', async () => {
  const card = [entry('81', first, -2500), entry('82', second, 1000)];
  const month = await checkJanuary({ card: true, bank: card, ledger: card }, true);
  assert.equal(month.closingMinor, 1500);
  await checkJanuary({ card: true, bank: card, ledger: card.map(r => ({ ...r, cents: -r.cents })) }, false);
});

for (const [reason, ledger] of [
  ['a missing withdrawal', [deposits[0]]],
  ['an extra reconciled withdrawal', [...deposits, entry('43', second, -1705)]],
  ['a duplicate deposit replacing the withdrawal', [deposits[0], entry('43', first, 12000)]],
  ['the wrong sign', [deposits[0], entry('42', second, 1705)]],
  ['a one-cent difference', [deposits[0], entry('42', second, -1704)]],
  ['offsetting errors with the same closing balance', [entry('41', first, 12001), entry('42', second, -1706)]],
  ['the right amount weeks away from the bank date', [entry('41', second, 12000), deposits[1]]],
  ['a cleared line', [deposits[0], entry('42', second, -1705, 'C')]],
  ['an outstanding line', [deposits[0], entry('42', second, -1705, '')]],
]) test('no completed statement for ' + reason, () => checkJanuary({ ledger }, false));

test('a reconciled extra cannot replace a cleared bank line', async () => {
  await checkJanuary({ ledger: [deposits[0], entry('42', second, -1705, 'C'), entry('43', second, -900)] }, false);
});

test('historical monthly counts alone cannot certify a statement', async () => {
  const books = { at: new Date('2026-02-01'), months: { '2026-01': { lines: 2, reconciled: 2, cleared: 0 } } };
  const result = await fixture({ books }).months('7');
  assert.equal(result.byMonth[0].done, false);
  assert.equal(result.monthsReconciled, 0);
});

test('an extra R mark cannot stand in for an opening balance of a different amount', async () => {
  await checkJanuary({ openingMinor: 10000, ledger: [entry('40', '2026-01-01', 9999), ...deposits] }, false);
});

test('an additional posting on a multi-line transaction cannot be silently discarded', async () => {
  await checkJanuary({ ledger: [...deposits, entry('42', second, -500)] }, false);
});

test('ambiguous candidates with different marks do not prove which line was reconciled', async () => {
  await checkJanuary({ ledger: [...deposits, entry('43', second, -1705, 'C')] }, false);
});

test('a six-cell blank footer after the last ledger posting carries no money or identity', async () => {
  await checkJanuary({ amend: report => report.Rows.Row[0].Rows.Row.push(spacer()) }, true);
});

test('a quiet new year with only an opening and footer preserves the previous proof', async () => {
  const book = fixture({ today: '2027-01-01', amend(report) {
    if (report.Header.StartPeriod !== '2027-01-01') return;
    const opening = spacer();
    opening.ColData[0].value = 'Beginning Balance';
    opening.ColData[5].value = '102.95';
    report.Rows.Row[0].Rows.Row = [opening, spacer()];
  } });
  const result = await book.checkBooks('7');
  assert.equal(result.byMonth[0].done, true);
  assert.equal(result.byMonth.at(-1).proof.status, 'pending');
  assert.equal(result.byMonth.at(-1).proof.balanceMatches, true);
});

test('no report data without a balance is unknown, not a proven difference', async () => {
  const book = fixture({ today: '2027-01-01' });
  const result = await book.checkBooks('7');
  assert.equal(result.byMonth[0].done, true);
  assert.equal(result.byMonth.at(-1).proof.status, 'unavailable');
  assert.equal(result.byMonth.at(-1).proof.balanceMatches, null);
});

for (const [problem, amend] of [
  ['a blank interior row', r => r.Rows.Row[0].Rows.Row.splice(1, 0, spacer())],
  ['a footer with an ID', r => {
    const row = spacer();
    row.ColData[1].id = '45';
    r.Rows.Row[0].Rows.Row.push(row);
  }],
  ['a partial final posting', r => {
    const row = spacer();
    row.ColData[3].value = '0.01';
    r.Rows.Row[0].Rows.Row.push(row);
  }],
  ['a truncation warning', r => { r.Rows.Row[0].Summary = { ColData: [{ value: 'Unable to display more data' }] }; }],
  ['a different account', r => { r.Rows.Row[0].Header.ColData[0].id = '8'; }],
  ['a different currency', r => { r.Header.Currency = 'USD'; }],
  ['cash basis', r => { r.Header.ReportBasis = 'Cash'; }],
  ['a stale period', r => { r.Header.EndPeriod = '2025-12-31'; }],
  ['missing amount columns', r => {
    const keep = r.Columns.Column.map(c => ['tx_date', 'txn_type', 'is_cleared'].includes(c.MetaData[0].Value));
    r.Columns.Column = r.Columns.Column.filter((_, i) => keep[i]);
    for (const row of r.Rows.Row[0].Rows.Row) row.ColData = row.ColData.filter((_, i) => keep[i]);
  }],
]) test('a report with ' + problem + ' cannot certify the statement', async () => {
  const book = fixture({ amend });
  // A rejected report and a saved, explicitly unverified result are both safe.
  const result = await book.checkBooks('7').catch(error => {
    assert.equal(error.code, 'BANKING_REQUEST');
    assert.equal(error.status, 502);
    return null;
  });
  if (result) assert.equal(result.byMonth[0].done, false);
  assert.equal((await book.months('7')).byMonth[0].done, false);
});
