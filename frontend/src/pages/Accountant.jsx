import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, CircleAlert, ExternalLink, LoaderCircle, Pause, Play, Settings2, Square, X } from 'lucide-react'
import Layout from '../components/Layout'
import { Button } from '../components/ui/button'
import { Markdown } from '../components/ui/markdown'
import { useConnection } from '../context/ConnectionContext'
import { useAccountant } from '../lib/useAccountant'
import { canStop, describeState, describeSync, groupMessages, quickBooksLink, took } from '../lib/accountant.mjs'
import { dayLabel, timeOfDay } from '../lib/format'
import '../styles/accountant.css'

const DRAFT = 'tdl.accountant.draft'
const readDraft = () => { try { return sessionStorage.getItem(DRAFT) || '' } catch { return '' } }
const keepDraft = (text) => { try { sessionStorage.setItem(DRAFT, text) } catch { /* storage is optional */ } }
const MODEL_NAMES = { 'gpt-6.3-astra': 'Astra 6.3 (ChatGPT plan)', 'claude-opus-5-6': 'Opus 5.6 (Claude plan)', 'claude-sonnet-5-6': 'Sonnet 5.6 (Claude plan)', 'claude-fable-5-2': 'Fable 5.2 (Claude plan)' }
const EFFORT_NAMES = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Very high', max: 'Maximum' }
const PACES = [[10, '10 minutes'], [20, '20 minutes'], [30, '30 minutes'], [60, 'Hour'], [120, '2 hours'], [240, '4 hours'], [720, '12 hours']]
const RESERVES = [50, 60, 70, 80, 90, 100]
const IDEAS = ['What needs my attention in the books right now?', 'Who owes us money, and what are you doing about it?', 'Bring the bank reconciliation up to date.']

export default function Accountant() {
  const connection = useConnection()
  return <Layout fill><Conversation key={connection?.status?.realmId || 'none'} ready={connection?.ready === true} /></Layout>
}

function Step({ step }) {
  const body = [step.detail, step.result].some(Boolean)
  const line = (
    <>
      <span className="acc-step-mark" aria-hidden="true">{step.running ? <LoaderCircle className="acc-spin" /> : step.ok ? '' : <CircleAlert />}</span>
      <span className="acc-step-label">{step.label}</span>
      {!step.running && !step.ok && <span className="acc-step-note">did not work</span>}
      <span className="acc-step-time">{took(step.ms)}</span>
    </>
  )
  if (!body) return <li className="acc-step"><div className="acc-step-line">{line}</div></li>
  return (
    <li className="acc-step">
      <details>
        <summary className="acc-step-line">{line}</summary>
        {step.detail && <pre>{step.detail}</pre>}
        {step.result && <><span className="acc-step-caption">Result</span><pre>{step.result}</pre></>}
      </details>
    </li>
  )
}

function Steps({ steps }) {
  const running = steps.find((s) => s.step.running), count = steps.length
  return (
    <details className="acc-steps">
      <summary>
        <ChevronRight className="acc-chevron" aria-hidden="true" />
        {running ? <><LoaderCircle className="acc-spin" aria-hidden="true" /><span>{running.step.label}</span></> : <span>{count === 1 ? steps[0].step.label : count + ' steps'}</span>}
      </summary>
      <ul>{steps.map((s) => <Step key={s.id} step={s.step} />)}</ul>
    </details>
  )
}

function Entry({ item }) {
  if (item.kind === 'steps') return <Steps steps={item.steps} />
  if (item.kind === 'owner') return (
    <div className="acc-owner">
      <p>{item.text}</p>
      <span>{item.cancelled && !item.delivered ? 'Stopped before it was read' : item.delivered ? timeOfDay(item.at) : 'Not read yet'}</span>
    </div>
  )
  if (item.kind === 'wake') return <div className="acc-wake"><span>{timeOfDay(item.at)}</span>{item.text}</div>
  if (item.kind === 'notice') return <p className="acc-notice"><CircleAlert aria-hidden="true" />{item.text}</p>
  return <div className="acc-text"><Markdown text={item.text} /></div>
}

function Composer({ working, disabled, stopping, onSend, onStop }) {
  const [text, setText] = useState(readDraft), [sending, setSending] = useState(false)
  const box = useRef(null), draft = useRef({ id: '', text: '' })
  useLayoutEffect(() => { const node = box.current; node.style.height = 'auto'; node.style.height = Math.min(node.scrollHeight, 260) + 'px' }, [text])
  const change = (value) => { setText(value); keepDraft(value) }
  const submit = async (event) => {
    event?.preventDefault()
    const written = text, message = text.trim()
    if (!message || sending || disabled) return
    setSending(true)
    // The same words keep their id until they are sent, so trying again cannot say them twice.
    if (draft.current.text !== message) draft.current = { id: crypto.randomUUID(), text: message }
    if (await onSend(draft.current.id, message)) { draft.current = { id: '', text: '' }; setText((current) => { const left = current === written ? '' : current; keepDraft(left); return left }) }
    setSending(false); box.current?.focus()
  }
  return (
    <form className="acc-composer" onSubmit={submit}>
      <textarea
        ref={box} rows={1} value={text} aria-label="Message to your accountant" disabled={disabled}
        placeholder={working ? 'Add something while it works' : 'Ask or tell your accountant anything'}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e) }}
      />
      {working && <Button type="button" variant="outline" size="icon-lg" aria-label="Stop" title="Stop" disabled={stopping} onClick={onStop}><Square /></Button>}
      <Button type="submit" size="icon-lg" aria-label="Send" title="Send" disabled={disabled || sending || !text.trim()}>{sending ? <LoaderCircle className="acc-spin" /> : <ArrowUp />}</Button>
    </form>
  )
}

function SettingsDialog({ state, onClose, onSave }) {
  const dialog = useRef(null), [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ paceMinutes: state.paceMinutes, reservePercent: state.reservePercent, model: state.model, effort: state.effort, backupModel: state.backupModel, backupEffort: state.backupEffort, instructions: state.instructions, enabled: state.enabled })
  useEffect(() => { const node = dialog.current; node.showModal(); return () => node.close() }, [])
  // The backup has to be on the other plan, or it would run out together with the main one.
  const isGpt = (m) => m.startsWith('gpt-')
  const setModel = (model) => setForm({ ...form, model, backupModel: form.backupModel && isGpt(form.backupModel) === isGpt(model) ? state.models.find((m) => isGpt(m) !== isGpt(model)) || '' : form.backupModel })
  const field = (name, number) => ({ value: form[name], onChange: (e) => setForm({ ...form, [name]: number ? Number(e.target.value) : e.target.value }) })
  const withCurrent = (list, value, label) => (list.some(([v]) => v === value) ? list : [...list, [value, label]].sort((a, b) => a[0] - b[0]))
  const save = async (event) => { event.preventDefault(); setBusy(true); if (await onSave(form)) onClose(); else setBusy(false) }
  return (
    <dialog ref={dialog} className="acc-dialog" aria-labelledby="acc-settings" onCancel={(e) => { e.preventDefault(); onClose() }}>
      <form onSubmit={save}>
        <header><h2 id="acc-settings">Accountant settings</h2><Button type="button" variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}><X /></Button></header>
        <div className="acc-fields">
          <label>Carry on by itself every
            <select {...field('paceMinutes', true)}>{withCurrent(PACES, state.paceMinutes, state.paceMinutes + ' minutes').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <small>It can choose another time when that suits the work better.</small>
          </label>
          <label>Stop using the Claude plan for its own work when it is
            <select {...field('reservePercent', true)}>{withCurrent(RESERVES.map((v) => [v, v + '% used']), state.reservePercent, state.reservePercent + '% used').map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            <small>Keeps the rest for you. Your own messages are always answered while a plan has room.</small>
          </label>
          <label>Main model<select value={form.model} onChange={(e) => setModel(e.target.value)}>{state.models.map((m) => <option key={m} value={m}>{MODEL_NAMES[m] || m}</option>)}</select></label>
          <label>Thinking effort<select {...field('effort')}>{state.efforts.map((m) => <option key={m} value={m}>{EFFORT_NAMES[m] || m}</option>)}</select></label>
          <label>Backup model<select {...field('backupModel')}><option value="">None</option>{state.models.filter((m) => isGpt(m) !== isGpt(form.model)).map((m) => <option key={m} value={m}>{MODEL_NAMES[m] || m}</option>)}</select>
            <small>Takes over when the main one is unavailable or has run out.</small>
          </label>
          <label>Backup thinking effort<select {...field('backupEffort')}>{state.efforts.map((m) => <option key={m} value={m}>{EFFORT_NAMES[m] || m}</option>)}</select></label>
          <label className="acc-wide">Standing instructions
            <textarea rows={6} maxLength={20000} placeholder="Anything it should always keep in mind. You can also just tell it in the conversation." {...field('instructions')} />
          </label>
          <label className="acc-wide acc-check"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /><span>Accountant is on<small>Turning it off hands the company back to the previous accountant.</small></span></label>
        </div>
        <footer><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>Save</Button></footer>
      </form>
    </dialog>
  )
}

function Usage({ name, usage, credits }) {
  const names = { five_hour: '5 hours', seven_day: 'Week' }
  const rows = Object.entries(usage?.windows || {}).filter(([key]) => names[key])
  if (!rows.length) return null
  return (
    <section>
      <h2>{name} plan used</h2>
      {rows.map(([key, w]) => (
        <div key={key} className="acc-meter"><span>{names[key]}</span><meter min="0" max="100" value={w.percent} aria-label={name + ' plan used, ' + names[key]} /><b>{w.percent}%</b></div>
      ))}
      <p className="acc-quiet">Includes your own chats.{credits ? ' Carries on with extra credits when used up.' : ''} As of {timeOfDay(usage.at)}.</p>
    </section>
  )
}

function Changes({ changes, counts }) {
  return (
    <section className="acc-changes">
      <h2>Saved in QuickBooks{counts && <span>{counts.today} today</span>}</h2>
      {!changes.length && <p className="acc-quiet">Records it creates or changes will be listed here.</p>}
      <ul>
        {changes.map((c) => {
          const link = c.status === 'saved' ? quickBooksLink(c) : null
          const verb = { create: '', update: 'Changed ', void: 'Voided ', delete: 'Deleted ', attach: 'Attached ' }[c.op]
          return (
            <li key={c.key} title={c.reason}>
              <span className="acc-change-main">{link ? <a href={link} target="_blank" rel="noreferrer">{verb}{c.summary}<ExternalLink aria-label="(opens QuickBooks)" /></a> : verb + c.summary}</span>
              <span className={'acc-change-sub' + (c.status === 'saved' ? '' : ' acc-change-bad')}>{c.status === 'saved' ? c.reason : c.status === 'unknown' ? 'No clear answer yet' : c.status === 'refused' ? 'Not saved: ' + c.error : 'Saving'}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function SyncStatus({ sync, connected }) {
  const view = describeSync(sync, connected)
  return (
    <section className="acc-sync" aria-label="QuickBooks sync">
      <h2>QuickBooks sync <span>{view.title}</span></h2>
      <p>{view.detail}</p>
      {view.coverage && <p>{view.coverage}</p>}
      {view.pending && <p className="acc-notice">{view.pending}</p>}
      {view.requests && <p>{view.requests}</p>}
    </section>
  )
}

function Conversation({ ready }) {
  const acc = useAccountant(ready), { state, messages, live } = acc
  const [settings, setSettings] = useState(false), [now, setNow] = useState(() => Date.now()), [away, setAway] = useState(false)
  const scroller = useRef(null), following = useRef(true), anchor = useRef(null)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 20000); return () => clearInterval(timer) }, [])
  const groups = useMemo(() => groupMessages(messages), [messages])
  const toEnd = useCallback(() => { const node = scroller.current; if (node) node.scrollTop = node.scrollHeight; following.current = true; setAway(false) }, [])
  // Follow the newest line unless the reader has scrolled up; keep their place when older lines are added above.
  useLayoutEffect(() => {
    const node = scroller.current; if (!node) return
    if (anchor.current !== null) { node.scrollTop = node.scrollHeight - anchor.current; anchor.current = null } else if (following.current) node.scrollTop = node.scrollHeight
  }, [messages, live])
  const onScroll = () => { const node = scroller.current, end = node.scrollHeight - node.scrollTop - node.clientHeight < 80; following.current = end; setAway(!end) }
  const older = async () => { const node = scroller.current; anchor.current = node.scrollHeight - node.scrollTop; following.current = false; await acc.older() }
  const working = canStop(state)
  const view = !ready ? { title: 'Waiting for connection', tone: 'muted' } : !state && acc.error ? { title: 'Offline', tone: 'danger' } : describeState(state, now, acc.connected)
  const off = state?.status === 'off'
  return (
    <div className="acc">
      <section className="acc-main" aria-label="Conversation with your accountant">
        <header className="acc-head">
          <div className="acc-state" role="status">
            <span className={'acc-dot acc-dot--' + view.tone + (working && acc.connected && view.tone === 'ok' ? ' acc-dot--live' : '')} aria-hidden="true" />
            <h1>Accountant</h1><strong>{view.title}</strong><span className="acc-state-detail">{view.detail}</span>
          </div>
          <div className="acc-actions">
            {state && !off && !working && <Button variant="ghost" size="sm" onClick={acc.wake}><Play />{state.status === 'attention' ? 'Try now' : 'Work now'}</Button>}
            {state && !off && <Button variant="ghost" size="sm" onClick={() => acc.configure({ continuing: !state.continuing })}>{state.continuing ? <><Pause />Pause</> : <><Play />Let it carry on</>}</Button>}
            {state && <Button variant="ghost" size="icon-sm" aria-label="Accountant settings" title="Settings" disabled={!state.models} onClick={() => setSettings(true)}><Settings2 /></Button>}
          </div>
        </header>
        <div className="acc-scroll" ref={scroller} onScroll={onScroll} tabIndex={0} aria-label="Messages">
          <div className="acc-thread">
            {messages.length > 0 && !acc.atStart && <Button variant="ghost" size="sm" className="acc-older" onClick={older}>Show earlier</Button>}
            {state && !messages.length && !working && (
              <div className="acc-empty">
                <p>Talk to your accountant the way you would to a person. It works directly in QuickBooks, keeps going between your messages, and tells you what it did.</p>
                <div>{IDEAS.map((idea) => <button key={idea} type="button" onClick={() => acc.send(crypto.randomUUID(), idea)}>{idea}</button>)}</div>
              </div>
            )}
            {groups.map((item, index) => {
              const day = dayLabel(item.at), previous = groups[index - 1]
              return <div key={item.id} className="acc-item">{(!previous || dayLabel(previous.at) !== day) && <h2 className="acc-day">{day}</h2>}<Entry item={item} /></div>
            })}
            {live && <div className="acc-text"><Markdown text={live} /></div>}
            {state?.turn && acc.connected && !live && !messages.at(-1)?.step?.running && <p className="acc-thinking"><LoaderCircle className="acc-spin" aria-hidden="true" />Thinking</p>}
          </div>
        </div>
        <div className="acc-foot">
          {away && <Button variant="outline" size="sm" className="acc-latest" onClick={toEnd}><ArrowDown />Latest</Button>}
          {(acc.error || (state && !acc.connected)) && <p className="acc-error" role="alert"><CircleAlert aria-hidden="true" />{acc.error || 'Reconnecting to the app.'}</p>}
          <Composer working={working} stopping={state?.turn?.stopping} disabled={!state || off} onSend={async (id, text) => { following.current = true; return acc.send(id, text) }} onStop={acc.stop} />
        </div>
      </section>
      <aside className="acc-side" aria-label="What the accountant has done">
        {working && state.next?.why && <section><h2>Next</h2><p>{state.next.why}</p></section>}
        {state && !off && <SyncStatus sync={state.sync} connected={acc.connected} />}
        <Changes changes={acc.changes} counts={state?.counts} />
        {state?.plans?.map((plan) => <Usage key={plan.name} name={plan.name} usage={plan.usage} credits={plan.credits} />)}
      </aside>
      {settings && state && <SettingsDialog state={state} onClose={() => setSettings(false)} onSave={acc.configure} />}
    </div>
  )
}
