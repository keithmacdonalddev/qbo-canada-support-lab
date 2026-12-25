'use strict';

// General Ledger debit minus credit has the bank feed's sign on both kinds of
// account. The running balance of a credit card, however, is the amount owed.
const columns = 'tx_date,txn_type,is_cleared,debt_amt,credit_amt,rbal_nat_amount_home_nt';
function requireEvidence(ok, detail) {
  if (!ok) throw Object.assign(new Error('Cannot verify the General Ledger: ' + detail + '.'), { code: 'BANKING_REQUEST', status: 502 });
}
function cents(value) {
  requireEvidence(typeof value === 'string' && /^-?\d+(?:\.\d{1,2})?$/.test(value), 'an amount is missing or not exact cents');
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.');
  const n = Number(whole + fraction.padEnd(2, '0'));
  requireEvidence(Number.isSafeInteger(n), 'an amount exceeds the supported range');
  return value.startsWith('-') ? -n : n;
}

function readLedger(report, account, from, through) {
  const { Header: header, Columns, Rows } = report || {}, cols = Columns?.Column;
  requireEvidence(header?.ReportName === 'GeneralLedger' && header.ReportBasis === 'Accrual' &&
    header.StartPeriod === from && header.EndPeriod === through && header.Currency === account.currency,
  'wrong report, accounting basis, period or currency');
  requireEvidence(Array.isArray(cols) && Array.isArray(header.Option || []) && Rows && typeof Rows === 'object', 'incomplete report');
  const positions = {};
  for (const key of columns.split(',')) {
    const matches = cols.flatMap((c, i) => {
      const metadata = c?.MetaData;
      requireEvidence(!metadata || Array.isArray(metadata), 'invalid column metadata');
      const names = (metadata || []).filter(m => m?.Name === 'ColKey');
      requireEvidence(names.length <= 1, 'ambiguous column');
      return (names[0]?.Value || c?.ColType) === key ? [i] : [];
    });
    requireEvidence(matches.length === 1, 'expected one ' + key + ' column');
    positions[key] = matches[0];
  }
  requireEvidence(!(header.Option || []).some(option => /truncat|partial|warning/i.test(option?.Name) && option.Value !== 'false'), 'partial report');
  const noData = header.Option?.some(o => o?.Name === 'NoReportData' && String(o.Value) === 'true');
  const sign = account.kind === 'card' ? -1 : 1, entries = [];
  let opening = null, balance = null, sectionSeen = false;
  function walk(rows, inAccount) {
    requireEvidence(Array.isArray(rows), 'missing report rows');
    for (const row of rows) {
      if (row?.type === 'Section') {
        for (const cells of [row.Header?.ColData, row.Summary?.ColData]) {
          if (cells) requireEvidence(Array.isArray(cells) && !cells.some(c => /unable to display more data|reduce the date range/i.test(c?.value)), 'truncated report');
        }
        const id = row.Header?.ColData?.[0]?.id;
        requireEvidence(!sectionSeen && id === account.accountId && !row.ColData, 'missing, repeated or different account section');
        sectionSeen = true;
        walk(row.Rows?.Row, true);
        continue;
      }
      const cells = row?.ColData;
      requireEvidence(inAccount && row?.type === 'Data' && !row.Rows && Array.isArray(cells) && cells.length === cols.length &&
        cells.every(cell => typeof cell?.value === 'string'), 'unexpected or incomplete row');
      // QuickBooks can terminate an account section with a blank Data row.
      // Only the exact trailing spacer is harmless. Never drop a partial posting.
      if (row === rows.at(-1) && balance !== null && cells.length === 6 &&
          Object.keys(row).length === 2 && cells.every(cell => cell.value === '' && Object.keys(cell).length === 1)) continue;
      const at = key => cells[positions[key]].value;
      const date = at('tx_date'), type = at('txn_type'), id = cells[positions.txn_type].id;
      const debit = cents(at('debt_amt') || '0'), credit = cents(at('credit_amt') || '0'), mark = at('is_cleared');
      const after = cents(at('rbal_nat_amount_home_nt'));
      if (date === 'Beginning Balance') {
        requireEvidence(balance === null && !type && !id && !mark && !debit && !credit, 'ambiguous opening balance');
        opening = balance = after;
        continue;
      }
      requireEvidence(/^\d{4}-\d\d-\d\d$/.test(date) && date >= from && date <= through &&
        Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date &&
        (!entries.length || entries.at(-1).date <= date), 'invalid or unordered transaction date');
      requireEvidence(type && /^\d+$/.test(id || '') && ['', 'C', 'R'].includes(mark) &&
        debit >= 0 && credit >= 0 && Boolean(debit) !== Boolean(credit), 'transaction identity, mark or movement is unclear');
      const amountMinor = debit - credit;
      if (balance === null) opening = balance = after - sign * amountMinor;
      requireEvidence(Number.isSafeInteger(balance) && balance + sign * amountMinor === after, 'running balance does not agree with the postings');
      entries.push({ date, amountMinor, mark, identity: type + ':' + id, after });
      balance = after;
    }
  }
  walk(Rows.Row ?? (noData ? [] : null), false);
  requireEvidence((noData && !entries.length) || (!noData && sectionSeen && balance !== null), 'missing or inconsistent account data');
  return { opening, entries };
}

const lineKey = row => row.date + ':' + row.amountMinor;
function compare(month, bank, posted, openingMinor, closingMinor) {
  const wanted = new Map(), available = new Map(), identities = new Set(), repeated = new Set(), examples = [];
  for (const row of bank) wanted.set(lineKey(row), (wanted.get(lineKey(row)) || 0) + 1);
  let duplicates = 0, missing = 0, extra = 0, matched = 0, reconciled = 0, cleared = 0;
  for (const row of posted) {
    const key = lineKey(row), identity = row.identity + ':' + key;
    if (identities.has(identity)) { duplicates++; repeated.add(key); }
    identities.add(identity);
    if (!available.has(key)) available.set(key, []);
    available.get(key).push(row.mark);
  }
  for (const key of new Set([...wanted.keys(), ...available.keys()])) {
    const count = wanted.get(key) || 0, marks = available.get(key) || [];
    missing += Math.max(0, count - marks.length);
    extra += Math.max(0, marks.length - count);
    matched += Math.min(count, marks.length);
    // Never choose the R row over a competing, equally plausible uncleared row.
    if (marks.length <= count && !repeated.has(key)) {
      reconciled += marks.filter(mark => mark === 'R').length;
      cleared += marks.filter(mark => mark === 'C').length;
    }
    if (examples.length < 3 && (count !== marks.length || repeated.has(key) || marks.some(mark => mark !== 'R'))) {
      const [date, amount] = key.split(':');
      examples.push({ date, amountMinor: Number(amount), bank: count, ledger: marks.length, marked: marks.filter(m => m === 'R').length });
    }
  }
  const balanceMatches = openingMinor === null || closingMinor === null ? null
    : openingMinor === month.openingMinor && closingMinor === month.closingMinor;
  const unmarked = matched - reconciled;
  const status = balanceMatches === null ? 'unavailable'
    : missing || extra || duplicates || !balanceMatches ? 'mismatch'
    : unmarked || !month.statement || !bank.length ? 'pending' : 'verified';
  return { status, missing, extra, duplicates, unmarked, balanceMatches, openingMinor, closingMinor,
    bankOpeningMinor: month.openingMinor, bankClosingMinor: month.closingMinor, statement: month.statement,
    matched, reconciled, cleared, lines: posted.length, bankLines: bank.length, examples };
}

function byMonth(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

// One report per calendar year. A malformed response never contributes partial proof.
async function verifyBooks({ account, months, bank, through, report, sha }) {
  const groups = byMonth(bank), results = {}, dates = new Map();
  let from = account.openedOn;
  while (from <= through) {
    const year = from.slice(0, 4), end = year === through.slice(0, 4) ? through : year + '-12-31';
    const raw = await report('GeneralLedger', { account: account.accountId, start_date: from, end_date: end, accounting_method: 'Accrual', columns });
    const ledger = readLedger(raw, account, from, end), entries = byMonth(ledger.entries);
    // Split postings can share a transaction. That transaction cannot have
    // different dates, even when the postings are in separate annual reports.
    for (const { identity, date } of ledger.entries) {
      requireEvidence(!dates.has(identity) || dates.get(identity) === date, 'one transaction has conflicting dates');
      dates.set(identity, date);
    }
    let balance = ledger.opening;
    for (const month of months.filter(m => m.month.startsWith(year))) {
      const rows = groups.get(month.month) || [], posted = entries.get(month.month) || [];
      const closing = posted.at(-1)?.after ?? balance;
      results[month.month] = { ...compare(month, rows, posted, balance, closing),
        bankHash: sha(rows.map(lineKey).sort().join('|')) };
      balance = closing;
    }
    from = String(Number(year) + 1) + '-01-01';
  }
  return results;
}

module.exports = { verifyBooks };
