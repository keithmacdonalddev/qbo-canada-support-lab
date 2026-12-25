// Pure helpers for the accountant's conversation.
const PAGES = { Invoice: 'invoice', Estimate: 'estimate', CreditMemo: 'creditmemo', SalesReceipt: 'salesreceipt', RefundReceipt: 'refundreceipt', Payment: 'recvpayment', Bill: 'bill', BillPayment: 'billpayment', VendorCredit: 'vendorcredit', PurchaseOrder: 'purchaseorder', Purchase: 'expense', Deposit: 'deposit', Transfer: 'transfer', JournalEntry: 'journal', CreditCardPayment: 'creditcardpayment' }
export function quickBooksLink({ entity, id, op }) {
  if (!id || op === 'delete') return null
  if (PAGES[entity]) return 'https://qbo.intuit.com/app/' + PAGES[entity] + '?txnId=' + encodeURIComponent(id)
  if (entity === 'Customer') return 'https://qbo.intuit.com/app/customerdetail?nameId=' + encodeURIComponent(id)
  if (entity === 'Vendor') return 'https://qbo.intuit.com/app/vendordetail?nameId=' + encodeURIComponent(id)
  return null
}
export function mergeMessages(current, incoming) {
  const byId = new Map(current.map((m) => [m.id, m]))
  for (const message of incoming) byId.set(message.id, message)
  return [...byId.values()].sort((a, b) => a.seq - b.seq)
}
// Consecutive steps read as one piece of work.
export function groupMessages(messages) {
  const groups = []
  for (const message of messages) {
    const last = groups[groups.length - 1]
    if (message.kind === 'step' && last?.kind === 'steps') last.steps.push(message)
    else if (message.kind === 'step') groups.push({ kind: 'steps', id: 'steps-' + message.id, steps: [message], at: message.at })
    else groups.push(message)
  }
  return groups
}
const time = (value) => new Date(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
export function when(value, now = Date.now()) {
  const at = new Date(value).getTime(), minutes = Math.round((at - now) / 60000)
  if (minutes <= 0) return 'in a moment'
  if (minutes < 60) return 'in ' + minutes + ' min (' + time(at) + ')'
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString()
  return sameDay ? 'at ' + time(at) : new Date(at).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + time(at)
}
const stamp = value => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
export function describeSync(sync, connected) {
  if (!connected) return { title: 'Offline', detail: 'Waiting to check QuickBooks.' }
  const titles = { current: 'Up to date', stale: 'Out of date', attention: 'Check needed', 'catching-up': 'Catching up',
    paused: 'Paused', 'not-configured': 'Not set up', budget: 'Monthly limit reached' }
  const title = titles[sync?.status] || 'Unavailable'
  const detail = sync?.observedAt ? 'Last overview ' + stamp(sync.observedAt) : 'No verified overview yet.'
  const budget = sync?.budget
  return { title, detail, coverage: Number.isInteger(sync?.total) ? sync.current + ' of ' + sync.total + ' record types current' : '',
    pending: sync?.pending ? 'Saved changes are waiting to sync.' : '',
    requests: !budget || budget.unavailable ? 'Request use unavailable.' :
      budget.sync.toLocaleString() + ' sync requests today · ' + budget.meteredMonth.toLocaleString() + ' of ' + budget.allowance.toLocaleString() + ' metered requests this month' }
}
export function canStop(state) {
  return Boolean(state && (state.status === 'working' || state.recovering || state.health?.status === 'working'))
}

export function describeState(state, now = Date.now(), connected = true) {
  if (!connected && state) return { tone: 'danger', title: 'Offline', detail: 'Last known activity shown. Reconnecting…' }
  if (!state) return { tone: 'muted', title: 'Loading', detail: '' }
  const health = state.health?.status
  if (health === 'stalled') return { tone: 'danger', title: 'Stalled', detail: 'Progress stopped. Checking for a safe restart.' }
  if (health === 'offline') return { tone: 'danger', title: 'Offline', detail: 'The accountant is unavailable.' }
  if (health === 'attention' && !state.problem) return { tone: 'attention', title: 'Check needed', detail: 'Check the company connection and recent activity.' }
  if (health === 'elsewhere') return { tone: 'muted', title: 'Another session', detail: 'Another process holds the accountant lease.' }
  if (health === 'working' && !state.turn) return { tone: 'attention', title: 'Recovering', detail: 'Checking interrupted changes.' }
  if (state.status === 'waiting' && (health === 'overdue' || !state.next?.at || now - Date.parse(state.next.at) >= 60000))
    return { tone: 'attention', title: 'Overdue', detail: state.next?.at ? 'Due ' + stamp(state.next.at) : 'No next run scheduled.' }
  const next = state.next ? (state.next.why || 'Carry on with the business') : ''
  switch (state.status) {
    case 'working': return { tone: 'ok', title: state.turn?.stopping ? 'Stopping' : 'Working', detail: (state.worker ? 'with ' + state.worker.name + (state.worker.backup ? ' (backup) ' : ' ') : '') + 'since ' + time(state.turn.startedAt) }
    case 'attention': return { tone: 'danger', title: 'Not running', detail: state.problem.message + ' Next try ' + when(state.problem.retryAt, now) + '.' }
    case 'limited': return { tone: 'attention', title: 'Waiting for your AI plans', detail: 'They are used up. Carries on ' + when(state.limitedUntil, now) + '.' }
    case 'reserve': return { tone: 'attention', title: 'Leaving you your Claude allowance', detail: 'Over ' + state.reservePercent + '% of the Claude plan is used. Carries on by itself ' + when(state.holdUntil, now) + '. You can still ask for anything now.' }
    case 'paused': return { tone: 'muted', title: 'Paused', detail: 'Answers you, but does nothing by itself.' }
    case 'off': return { tone: 'muted', title: 'Turned off', detail: state.headline || '' }
    default: return { tone: 'ok', title: 'Next ' + when(state.next?.at || now, now), detail: next }
  }
}
export function took(ms) {
  if (ms === null || ms === undefined) return ''
  return ms < 1000 ? '' : ms < 60000 ? Math.round(ms / 1000) + ' s' : Math.floor(ms / 60000) + ' min ' + Math.round((ms % 60000) / 1000) + ' s'
}
