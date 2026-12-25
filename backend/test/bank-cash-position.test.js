'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cashPosition } = require('../src/modules/bank-cash-position');
const { createToolServer } = require('../src/accountant-agent/tool-server');
const qbo = require('../src/accountant-agent/tools/qbo.cjs');

const account = { accountId: '10', accountCurrency: 'CAD', accountType: 'Bank' };
const movement = (eventId, amountMinor, postingDate = null, extra = {}) =>
  ({ ...account, eventId, amountMinor, postingDate, state: postingDate ? 'posted' : 'pending', ...extra });
const cleared = movement('old', 150, '2026-10-31');
const read = (events, extras = {}) => cashPosition({
  ledger: { account, packages: [{ closingMinor: 100 }, { closingMinor: 1000 }], events: [cleared] },
  outstanding: [{ eventId: 'check', accountId: '10', currency: 'CAD', amountMinor: -70 }],
  events, through: '2026-10-31', adopted: '2026-11-04', today: '2026-12-25', ...extras,
});

test('latest closing replaces old opening, only later posts count and credits cannot fund payments', () => {
  const result = read([cleared, movement('late', 90, '2026-11-01', { bookDate: '2026-10-30' }),
    movement('payment', -300), movement('credit', 700), movement('future', 800, '2026-12-26'),
    movement('return', 500, null, { state: 'reversed' }), movement('excluded', 10, null, { disposition: 'excluded' })]);
  assert.equal(result.partialEvidence.knownPostedBalanceMinor, 1090);
  assert.equal(result.partialEvidence.afterKnownDebitsMinor, 720);
  assert.equal(result.status, 'partial');
  assert.equal(result.availableMinor, null);
  assert.deepEqual(result.coverage.gap, { from: '2026-11-01', to: '2026-11-03' });
  assert.equal(result.coverage.missingStatementCoverage.to, '2026-11-30');
  assert.equal(result.coverage.lastPosted, '2026-11-01');
  assert.equal(read([]).coverage.lastPosted, null);
});

test('reserve or clear each outstanding withdrawal once and reject conflicting evidence', () => {
  for (const date of [null, '2026-11-30']) {
    const result = read([movement('check', -70, date)]);
    assert.equal(result.partialEvidence.afterKnownDebitsMinor, 930);
    assert.equal(result.partialEvidence.outstandingCount, 0);
  }
  for (const rows of [[movement('check', -20)], [cleared, cleared], [movement('old', 150, '2026-11-02')],
    [movement('other', 1, null, { accountCurrency: 'USD' })], [movement('wrong', 1, null, { accountId: '11' })],
    [movement('invalid', 1.2)], [movement('overflow', Number.MAX_SAFE_INTEGER, '2026-11-30')]]) {
    assert.throws(() => read(rows));
  }
  assert.throws(() => read([], { ledger: { account: { ...account, accountType: 'Credit Card' } } }), /cash/);
});

test('unexplained earlier postings suppress estimates and excluded rows cannot prove a clearing', () => {
  const result = read([movement('unknown', -900, '2026-10-01'), movement('credit', 10, '2026-10-02')]);
  assert.equal(result.coverage.unmatchedEarlier, 2);
  assert.equal(result.coverage.unmatchedDebitMinor, -900);
  assert.equal(result.partialEvidence.afterKnownDebitsMinor, null);
  assert.equal(result.partialEvidence.knownPostedBalanceMinor, null);
  assert.throws(() => read([cleared], { ledger: { account, packages: [{}], events: [{ ...cleared, disposition: 'excluded' }] } }), /Conflicting/);
});

test('private helper stops the legacy comparison before a batch while leaving diagnostics readable', async t => {
  const activity = { coverage: { completeCurrentBalance: false }, boundedBalanceMinor: 99999, pendingNativeMinor: -20 };
  let sent = false;
  const server = createToolServer({ bankUser: () => ({}), bank: () => ({
    cashPosition: () => read([]), activity: () => activity, accounts: () => ({ accounts: [{ independentActivity: activity }] }),
    accountDetail: () => ({ independentActivity: activity }),
  }), book: () => ({ bankFirst: () => [] }) });
  await server.start();
  const saved = process.env;
  process.env = { ...saved, ...server.open() };
  t.after(() => { process.env = saved; server.close(); });
  const bank = await qbo.bank('activity', '10', { state: 'all', limit: 50 });
  assert.throws(() => {
    if (500 > bank.boundedBalanceMinor + bank.pendingNativeMinor) throw Error('refresh');
    sent = true;
  }, /cashPosition/);
  assert.equal(sent, false);
  assert.equal(JSON.parse(JSON.stringify({ ...bank })).partialActivity.boundedBalanceMinor, 99999);
  for (const item of [(await qbo.bank('accounts')).accounts[0], await qbo.bank('accountDetail', '10')])
    assert.throws(() => item.independentActivity.boundedBalanceMinor, /cashPosition/);
  assert.equal((await qbo.bank('cashPosition', '10')).availableMinor, null);
});
