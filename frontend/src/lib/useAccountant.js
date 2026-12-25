import { useCallback, useEffect, useRef, useState } from 'react'
import client from '../api/client'
import { AuthenticatedEventSource } from './authenticated-event-source.mjs'
import { mergeMessages } from './accountant.mjs'

const BASE = '/company/accountant'
const problem = (error) => error.response?.data?.error || 'The app did not answer. Check that it is running, then try again.'

export function useAccountant(ready) {
  const [state, setState] = useState(null)
  const [messages, setMessages] = useState([])
  const [changes, setChanges] = useState([])
  const [live, setLive] = useState('')
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState('')
  const [atStart, setAtStart] = useState(false)
  const oldest = useRef(null), revision = useRef(0)

  useEffect(() => { oldest.current = messages[0]?.seq ?? null }, [messages])

  useEffect(() => {
    if (!ready) return undefined
    let closed = false, source = null, retry = null, silent = null, wait = 1000
    // The server speaks at least every 20 seconds; a longer silence means the connection is gone.
    const heard = () => { clearTimeout(silent); silent = setTimeout(() => again(), 45000) }
    const again = () => {
      source?.close(); source = null; clearTimeout(silent); if (closed) return
      setConnected(false)
      clearTimeout(retry); retry = setTimeout(connect, wait); wait = Math.min(wait * 2, 15000)
    }
    // Listen first, then read, so nothing said in between is missed.
    const load = async (stream) => {
      const before = revision.current
      const [main, saved] = await Promise.all([client.get(BASE), client.get(BASE + '/changes', { params: { limit: 30 } })])
      if (closed || stream !== source) return
      const { state: next, messages: rows } = main.data.data
      if (before === revision.current) { setState(next); setLive(next.live || '') }
      setChanges(saved.data.data)
      // After a long gap, start over from the newest messages instead of leaving a hole.
      const first = rows[0]?.seq
      setMessages((current) => mergeMessages(rows.length && !current.some((m) => m.seq === first || m.seq === first - 1) ? current.filter((m) => m.seq > first) : current, rows))
      setAtStart((known) => rows.length < 80 || known && oldest.current !== null && rows[0].seq <= oldest.current)
      setError(''); setConnected(true); wait = 1000
    }
    const connect = () => {
      if (closed) return
      source = new AuthenticatedEventSource('/api' + BASE + '/stream')
      const on = (name, work) => source.addEventListener(name, (event) => { heard(); work(event.data ? JSON.parse(event.data) : null) })
      heard()
      // A stream heartbeat alone doesn't establish scheduler or mirror health.
      const stream = source
      let checking = false, beats = 0
      on('beat', async () => {
        if (++beats % 2 || checking) return
        const before = revision.current
        checking = true
        try {
          const { data } = await client.get(BASE + '/status', { timeout: 12000 })
          if (!closed && stream === source && before === revision.current) setState((old) => old && { ...old, ...data.data })
        } catch {
          if (!closed && stream === source) again()
        } finally { checking = false }
      })
      on('ready', () => { load(stream).catch((e) => { if (!closed && stream === source) { setError(problem(e)); again() } }) })
      on('message', (message) => setMessages((current) => mergeMessages(current, [message])))
      on('live', (part) => setLive((current) => (part.clear ? '' : current + part.text)))
      on('state', (next) => { revision.current++; setState(next) })
      on('change', (change) => setChanges((current) => [change, ...current.filter((c) => c.key !== change.key)].slice(0, 60)))
      source.addEventListener('error', () => {
        if (closed) return
        again()
        // Without a stream, the plain request says why.
        client.get(BASE).then(() => setError(''), (e) => { if (!closed) setError(problem(e)) })
      })
    }
    connect()
    return () => { closed = true; source?.close(); clearTimeout(retry); clearTimeout(silent) }
  }, [ready])

  const act = useCallback(async (request) => {
    try { const { data } = await request(); setError(''); return data.data } catch (e) { setError(problem(e)); return null }
  }, [])
  const send = useCallback(async (id, text) => {
    const saved = await act(() => client.post(BASE + '/messages', { id, text }))
    if (saved) setMessages((current) => mergeMessages(current, current.some((m) => m.id === saved.id && m.delivered) ? [] : [saved]))
    return Boolean(saved)
  }, [act])
  const command = useCallback(async (request) => { const next = await act(request); if (next) { revision.current++; setState(next) } return Boolean(next) }, [act])
  const older = useCallback(async () => {
    const rows = await act(() => client.get(BASE + '/messages', { params: { before: oldest.current } }))
    if (rows) { setMessages((current) => mergeMessages(current, rows)); if (rows.length < 80) setAtStart(true) }
  }, [act])
  return {
    state, messages, changes, live, connected, error, atStart, send, older, clearError: () => setError(''),
    stop: () => command(() => client.post(BASE + '/stop')), wake: () => command(() => client.post(BASE + '/wake')),
    configure: (settings) => command(() => client.put(BASE + '/settings', settings)),
  }
}
