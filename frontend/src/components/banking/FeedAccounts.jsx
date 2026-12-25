import { useEffect, useState } from 'react'
import { ArrowRight, CreditCard, Download, Landmark } from 'lucide-react'
import { Button } from '../ui/button'
import { bankingApi, bankMoney } from '../../api/banking'

const count = (n) => Number(n || 0).toLocaleString('en-CA')
const monthName = (month) => new Date(month + '-15T12:00:00').toLocaleDateString('en-CA', { month: 'long', year: 'numeric' })
const failed = (error) => error?.response?.data?.error || 'The bank could not be reached. Try again.'

function useRead(read, refresh) {
  const [load, setLoad] = useState({ data: null, error: '' })
  useEffect(() => {
    let live = true
    read().then((data) => { if (live) setLoad({ data, error: '' }) }, (error) => { if (live) setLoad((old) => ({ ...old, error: ['ACCOUNTANT_FORBIDDEN', 'ACCOUNTANT_NOT_CONNECTED'].includes(error?.response?.data?.code) ? '' : failed(error) })) })
    return () => { live = false }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh])
  return load
}

const proofLabel = { unchecked: 'Not checked', legacy: 'Line check needed', unavailable: 'Check unavailable', stale: 'Check again', mismatch: 'Mismatch', pending: 'Pending' }
function proofDetail(month) {
  const p = month.proof
  if (!p || ['unchecked', 'legacy', 'stale', 'unavailable'].includes(p.status))
    return 'Check the latest QuickBooks ledger before relying on this month.'
  const differences = [p.missing && count(p.missing) + ' missing', p.extra && count(p.extra) + ' extra',
    p.duplicates && count(p.duplicates) + ' repeated', p.unmarked && count(p.unmarked) + ' without a confirmed reconciliation mark',
    p.balanceMatches === false && 'balances differ'].filter(Boolean)
  return differences.length ? differences.join(' · ') : !month.statement ? 'Waiting for the statement.' : null
}

function reconciliationSummary(account) {
  if (!account.lines) return 'No bank activity'
  if (!account.monthsReconciled && ['unchecked', 'legacy', 'stale', 'unavailable'].includes(account.proofStatus)) {
    return 'Reconciliation not verified'
  }
  return account.monthsReconciled + ' of ' + account.months + ' months reconciled'
}

function Progress({ account }) {
  if (!account.inQuickBooks && ['unchecked', 'legacy', 'stale', 'unavailable'].includes(account.proofStatus)) {
    return <div className="bank-feed-progress">
      <span>{count(account.lines)} lines at the bank</span>
      {account.lines > 0 && <span className="bank-caution">{proofLabel[account.proofStatus]} · QuickBooks counts await a ledger check.</span>}
    </div>
  }
  const share = (n) => (account.lines ? Math.min(100, (n / account.lines) * 100) : 0)
  return <div className="bank-feed-progress">
    {account.proofStatus === 'mismatch' && <span className="bank-caution">Ledger mismatch. Check the affected months before relying on these balances.</span>}
    {['legacy', 'stale', 'unavailable', 'unchecked'].includes(account.proofStatus) && <span className="bank-caution">{proofLabel[account.proofStatus]} · Only checked lines are counted against QuickBooks.</span>}
    <span className="bank-feed-bar" role="img" aria-label={count(account.reconciled) + ' of ' + count(account.lines) + ' lines marked reconciled'}><i style={{ width: share(account.inQuickBooks) + '%' }} /><b style={{ width: share(account.reconciled) + '%' }} /></span>
    <span className="bank-feed-key"><span>{count(account.lines)} lines at the bank</span><span className="is-entered">{count(account.inQuickBooks)} in QuickBooks</span><span className="is-reconciled">{count(account.reconciled)} marked reconciled</span></span>
  </div>
}

// Accounts whose activity starts at the bank: feed files go to QuickBooks, statements close each month.
export default function FeedAccounts({ refresh, onOpen }) {
  const { data, error } = useRead(() => bankingApi.feedAccounts(), refresh)
  if (error) return <p className="bank-caution" role="alert">{error}</p>
  if (!data?.length) return null
  return <section className="bank-feed-accounts" aria-labelledby="feed-accounts">
    <div className="bank-overview-heading"><h1 id="feed-accounts">Accounts on bank feeds</h1><p>Transactions start here, go to QuickBooks as feed files, and are reconciled to monthly statements.</p></div>
    <div className="bank-account-grid">{data.map((a) => <button type="button" className="bank-account-card" key={a.accountId} onClick={() => onOpen(a.accountId)}>
      <span className="bank-card-top">{a.kind === 'card' ? <CreditCard size={20} aria-hidden="true" /> : <Landmark size={20} aria-hidden="true" />}<span>{a.kind === 'card' ? 'Credit card' : 'Bank account'} · {a.currency}</span><ArrowRight size={17} aria-hidden="true" /></span>
      <h2>{a.name}</h2><span className="bank-card-balance-label">{a.kind === 'card' ? 'Amount owed' : 'Balance'}</span><strong>{bankMoney(a.balanceMinor, a.currency)}</strong>
      <span>Since {monthName(a.openedOn.slice(0, 7))} · {reconciliationSummary(a)}</span>
      <span className="bank-card-footer"><Progress account={a} /></span>
    </button>)}</div>
  </section>
}

function Lines({ account, month }) {
  const [offset, setOffset] = useState(0)
  const { data, error } = useRead(() => bankingApi.feedLines(account.accountId, { from: month + '-01', to: month + '-31', offset, limit: 100 }), offset)
  if (error) return <p className="bank-caution" role="alert">{error}</p>
  if (!data) return <p className="bank-loading" role="status">Reading transactions…</p>
  if (!data.total) return <p className="bank-history-note">No transactions this month.</p>
  return <><div className="bank-history-scroll"><table><thead><tr><th scope="col">Date</th><th scope="col">Description</th><th scope="col" className="bank-amount">Amount</th></tr></thead><tbody>
    {data.lines.map((l) => <tr key={l.ref}><td>{l.date}</td><td>{l.description}</td><td className="bank-amount">{bankMoney(l.amountMinor, account.currency)}</td></tr>)}
  </tbody></table></div>
  {data.total > 100 && <div className="bank-pagination"><span>{count(offset + 1)}–{count(offset + data.lines.length)} of {count(data.total)}</span><Button variant="outline" disabled={!offset} onClick={() => setOffset(offset - 100)}>Earlier</Button><Button variant="outline" disabled={offset + 100 >= data.total} onClick={() => setOffset(offset + 100)}>Later</Button></div>}</>
}

export function FeedAccount({ id, month, refresh, onMonth }) {
  const { data: account, error } = useRead(() => bankingApi.feedAccount(id), refresh), [problem, setProblem] = useState('')
  if (error) return <p className="bank-caution" role="alert">{error}</p>
  if (!account) return <p className="bank-loading" role="status">Reading the account…</p>
  const months = [...account.byMonth].reverse(), shown = month && account.byMonth.some((m) => m.month === month) ? month : months.find((m) => m.lines)?.month || months[0].month
  const explanation = proofDetail(months.find(m => m.month === shown))
  async function download(m, kind) {
    setProblem('')
    try {
      const url = URL.createObjectURL(await bankingApi.feedDocument(id, m, kind)), a = document.createElement('a')
      a.href = url; a.download = 'maple-harbour-' + id + '-' + m + '.' + kind; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { setProblem('That file could not be downloaded. Try again.') }
  }
  return <>
    <div className="bank-overview-heading"><h1>{account.name}</h1><p>{account.kind === 'card' ? 'Amount owed' : 'Balance'} {bankMoney(account.balanceMinor, account.currency)} · {reconciliationSummary(account)}{account.booksCheckedAt ? ' · QuickBooks checked ' + new Date(account.booksCheckedAt).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' }) : ' · not checked in QuickBooks yet'}</p></div>
    <Progress account={account} />
    {problem && <p className="bank-caution" role="alert">{problem}</p>}
    <div className="bank-feed-detail">
      <section className="bank-history" aria-label="Months"><div className="bank-section-heading"><h2>Months</h2></div><div className="bank-history-scroll"><table><thead><tr><th scope="col">Month</th><th scope="col" className="bank-amount">Closing</th><th scope="col" className="bank-amount">Lines</th><th scope="col">QuickBooks</th><th scope="col">Files</th></tr></thead><tbody>
        {months.map((m) => <tr key={m.month} className={m.month === shown ? 'is-selected' : ''}><td><button type="button" onClick={() => onMonth(m.month)}>{monthName(m.month)}</button></td><td className="bank-amount">{bankMoney(m.closingMinor, account.currency)}</td><td className="bank-amount">{count(m.lines)}</td>
          <td>{m.done ? <span className="bank-posted">Reconciled</span> : proofLabel[m.proof?.status] || 'Not verified'}</td>
          <td><span className="bank-download-actions">{m.lines > 0 && <button type="button" className="bank-text-link" onClick={() => download(m.month, 'csv')} aria-label={'Download ' + monthName(m.month) + ' transactions'}><Download size={13} aria-hidden="true" />CSV</button>}{m.statement && <button type="button" className="bank-text-link" onClick={() => download(m.month, 'pdf')} aria-label={'Download ' + monthName(m.month) + ' statement'}><Download size={13} aria-hidden="true" />Statement</button>}</span></td></tr>)}
      </tbody></table></div></section>
      <section className="bank-history" aria-label={monthName(shown)}><div className="bank-section-heading"><h2>{monthName(shown)}</h2></div>{explanation && <p className="bank-caution">{explanation}</p>}<Lines key={shown + refresh} account={account} month={shown} /></section>
    </div>
  </>
}
