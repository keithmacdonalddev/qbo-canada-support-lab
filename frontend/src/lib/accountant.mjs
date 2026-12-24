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
export function describeState(state, now = Date.now()) {
  if (!state) return { tone: 'muted', title: 'Loading', detail: '' }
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
