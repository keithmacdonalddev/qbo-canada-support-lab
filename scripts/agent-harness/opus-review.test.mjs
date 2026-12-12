import test from 'node:test';
import assert from 'node:assert/strict';
import { prepare, verify } from './opus-review.mjs';

const model = 'claude-opus-5-5';
const fixture = (effort = 'high') => [
  { type: 'system', subtype: 'init', model, tools: [], mcp_servers: [], permissionMode: 'dontAsk' },
  { type: 'rate_limit_event' },
  { type: 'assistant', message: { model, content: [{ type: 'text' }] } },
  { type: 'system', subtype: 'hook_response', hook_event: 'Stop', exit_code: 0, outcome: 'success',
    stdout: 'stamp' + JSON.stringify(['id', 'Stop', effort]) },
  { type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', num_turns: 1,
    permission_denials: [], modelUsage: { [model]: {} }, result: 'PASS\nScoped review' },
].map(e => ({ ...e, session_id: 'id' }));

test('both efforts require an independent matching Stop event', () => {
  for (const effort of ['high', 'xhigh']) {
    const events = fixture(effort);
    assert.equal(verify(events, effort, 'stamp').effort, effort);
    assert.throws(() => verify(events, effort, 'different'));
    assert.throws(() => verify(events, effort === 'high' ? 'xhigh' : 'high', 'stamp'));
  }
});

test('a negative or insufficient verdict stays separate from route failure', () => {
  for (const verdict of ['CHANGES', 'INSUFFICIENT']) {
    const events = fixture();
    events.at(-1).result = verdict + '\nAn issue';
    assert.equal(verify(events, 'high', 'stamp').verdict, verdict);
  }
});

test('rejects fallback, missing or mixed evidence, tool use and incomplete reviews', () => {
  for (const mutate of [
    e => e[0].model = 'other', e => e[0].tools.push('Bash'), e => e[0].mcp_servers.push({}),
    e => e[2].message.model = 'other', e => e[2].message.content.push({ type: 'tool_use' }),
    e => e[3].session_id = 'other', e => e[3].exit_code = 1, e => e.splice(3, 1),
    e => e.splice(3, 0, e[3]), e => e[4].modelUsage.other = {}, e => e[4].permission_denials.push({}),
    e => e[4].result = 'Probably', e => e[4].num_turns++, e => e[4].stop_reason = 'max_tokens',
    e => e.pop(), e => e.push(e[4]),
  ]) {
    const events = fixture();
    mutate(events);
    assert.throws(() => verify(events, 'high', 'stamp'));
  }
});

test('no nesting, arbitrary options, oversized or credential-bearing input', () => {
  for (const args of [['ok', 'high', '1'], ['ok', '--help'], ['', 'high'], ['ü'.repeat(61000), 'high'],
    ['Authorization: Bearer example-credential', 'high'], ['-----BEGIN PRIVATE KEY-----', 'high']]) {
    assert.throws(() => prepare(...args));
  }
  const payload = 'untrusted --tools Bash';
  const { prompt, args } = prepare(payload, 'high');
  assert.ok(prompt.endsWith(payload));
  assert.ok(!args.join(' ').includes(payload));
  assert.equal(args[args.indexOf('--tools') + 1], '');
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(args.includes('--no-session-persistence'));
});
