'use strict';

const C = require('./bank-settlement-contract');
const dayAfter = date => new Date(Date.parse(C.date(date)) + 86400000).toISOString().slice(0, 10);
const previousDay = date => new Date(Date.parse(C.date(date)) - 86400000).toISOString().slice(0, 10);
function ensure(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { code: 'BANKING_CASH_EVIDENCE', status: 409 });
}

// Both histories are authenticated by the workspace. The retained chain replaces
// the original opening balance. A statement is evidence only through its cutoff.
function cashPosition({ ledger, outstanding, events, through, adopted, today, reviewPeriod }) {
  const { accountId, accountCurrency, accountType } = ledger.account;
  ensure(accountType === 'Bank', 'A credit or liability balance is not cash.');
  const anchor = ledger.packages.at(-1);
  C.date(today); C.date(adopted); C.date(through);
  ensure(through < today && adopted <= today, 'Cash evidence has an invalid cutoff.');
  const settled = new Map(ledger.events.map(item => [item.eventId, item]));
  const open = new Map(), seen = new Set();
  for (const item of outstanding) {
    ensure(item.accountId === accountId && item.currency === accountCurrency && item.eventId &&
      !settled.has(item.eventId) && !open.has(item.eventId), 'Outstanding evidence conflicts with this account or history.');
    open.set(item.eventId, C.integer(item.amountMinor));
  }
  let lastPosted = null, postedMinor = 0, pendingDebitMinor = 0, pendingCreditMinor = 0, pendingCount = 0;
  let unmatchedEarlier = 0, unmatchedDebitMinor = 0, unmatchedCreditMinor = 0;
  for (const event of events) {
    const { eventId, state, postingDate, amountMinor } = event;
    ensure(event.accountId === accountId && event.accountCurrency === accountCurrency &&
      eventId && !seen.has(eventId), 'Duplicate or foreign cash movement.');
    seen.add(eventId);
    C.integer(amountMinor);
    if (state === 'reversed' || event.disposition === 'excluded') continue;
    ensure(state === 'pending' || state === 'posted', 'Unresolved cash movement state.');
    if (state === 'posted') C.date(postingDate);
    if (settled.has(eventId)) {
      const prior = settled.get(eventId);
      ensure(state === 'posted' && prior.state === state && prior.disposition !== 'excluded' && prior.amountMinor === amountMinor &&
        prior.postingDate === postingDate && postingDate <= through, 'Conflicting statement clearing.');
      continue;
    }
    if (open.has(eventId)) {
      ensure(open.get(eventId) === amountMinor && (state !== 'posted' || postingDate > through),
        'Clearing differs from the outstanding item.');
      open.delete(eventId); // superseded by the actual posting or reserved below
    }
    if (state === 'pending' || postingDate > today) {
      pendingCount++;
      if (amountMinor < 0) pendingDebitMinor = C.sum([pendingDebitMinor, amountMinor]);
      else pendingCreditMinor = C.sum([pendingCreditMinor, amountMinor]);
    } else if (postingDate > through) {
      postedMinor = C.sum([postedMinor, amountMinor]);
      if (!lastPosted || postingDate > lastPosted) lastPosted = postingDate;
    } else {
      unmatchedEarlier++;
      if (amountMinor < 0) unmatchedDebitMinor = C.sum([unmatchedDebitMinor, amountMinor]);
      else unmatchedCreditMinor = C.sum([unmatchedCreditMinor, amountMinor]);
    }
  }
  const outstandingDebitMinor = C.sum([...open.values()].filter(n => n < 0));
  const from = dayAfter(through), monthStart = today.slice(0, 7) + '-01';
  const coverage = {
    completeCurrentBalance: false, statementThrough: through, instructionsFrom: adopted, lastPosted, asOf: today,
    gap: from < adopted ? { from, to: previousDay(adopted) } : null,
    missingStatementCoverage: from < monthStart ? { from, to: previousDay(monthStart) } : null,
    reviewPeriod, unmatchedEarlier, unmatchedDebitMinor, unmatchedCreditMinor,
    limitation: 'Received instructions and bank advice can omit book payments and other bank movements. No confirmed available balance.',
  };
  const knownPostedBalanceMinor = unmatchedEarlier ? null : C.sum([anchor.closingMinor, postedMinor]);
  return {
    accountId, accountCurrency, status: 'partial', availableMinor: null, coverage,
    partialEvidence: {
      statementCount: ledger.packages.length, packageId: anchor.id, closingMinor: anchor.closingMinor,
      postedMinor, knownPostedBalanceMinor, pendingCount, pendingDebitMinor, pendingCreditMinor,
      outstandingCount: open.size, outstandingDebitMinor,
      afterKnownDebitsMinor: unmatchedEarlier ? null : C.sum([knownPostedBalanceMinor, pendingDebitMinor, outstandingDebitMinor]),
    },
    next: 'Compare the dated statement, book register, later settlements and missing dates. See reference/cash-for-payments.md.',
    qboCalls: 0,
  };
}

module.exports = { cashPosition };
