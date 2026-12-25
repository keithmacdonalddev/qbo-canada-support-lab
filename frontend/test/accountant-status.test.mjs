import test from 'node:test'
import assert from 'node:assert/strict'
import { canStop, describeState, describeSync } from '../src/lib/accountant.mjs'

const now = Date.parse('2026-12-25T12:00Z')
const late = { status: 'waiting', next: { at: '2026-12-24T09:57Z' } }
test('old schedules, pauses and offline streams are distinct', () => {
  assert.equal(describeState(late, now).title, 'Overdue')
  assert.equal(describeState({ ...late, status: 'paused' }, now).title, 'Paused')
  assert.equal(describeState({ ...late, health: { status: 'stalled' } }, now).title, 'Stalled')
  assert.equal(describeState({ status: 'working' }, now, false).title, 'Offline')
  assert.equal(describeState({ ...late, health: { status: 'working' } }, now).title, 'Recovering')
})
test('a lost stream cannot report a fresh mirror, exhausted budget and pending saves remain visible', () => {
  const view = { status: 'budget', pending: true, total: 9, current: 4, budget: { sync: 23, meteredMonth: 200, allowance: 200 } }
  assert.equal(describeSync({ status: 'current' }, false).title, 'Offline')
  const result = describeSync(view, true)
  assert.match(result.title, /limit/)
  assert.match(result.pending, /waiting/)
  assert.match(result.coverage, /4 of 9/)
  assert.match(result.requests, /23 .*200 of 200/)
  assert.equal(describeSync(null, true).title, 'Unavailable')
})

test('recovery can be stopped even when no conversation turn is active', () => {
  assert.equal(canStop({ ...late, health: { status: 'working' } }), true)
  assert.equal(canStop({ ...late, health: { status: 'stalled' }, recovering: true }), true)
  assert.equal(canStop(late), false)
})
