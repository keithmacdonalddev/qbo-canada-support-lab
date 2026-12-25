'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { existsSync } = require('node:fs');
const { consult } = require('../src/accountant-agent/specialists');

const model = 'claude-opus-5-6';
const input = { task: 'Review', period: 'December', asOf: '2026-12-25', sources: 'register', omissions: 'settlement', evidence: 'CAD 555 due' };
const report = { items: [{ finding: 'Review', evidence: 'Register', action: 'Check', verify: 'Use receipt' }], missing: 'Receipt' };
function fixture(change = () => {}, hold = false) {
  const ctrl = new AbortController(), state = {};
  const events = [
    { type: 'system', subtype: 'init', model, tools: [], mcp_servers: [], permissionMode: 'dontAsk' },
    { type: 'assistant', message: { model, content: [{ type: 'text' }] } },
    { type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', num_turns: 1,
      permission_denials: [], modelUsage: { [model]: {} }, result: JSON.stringify(report) },
  ].map(event => ({ session_id: 'session', ...event }));
  change(events);
  const child = Object.assign(new EventEmitter(), { pid: 100, stdin: new PassThrough(), stdout: new PassThrough() });
  const options = { model, role: 'reviewer', effort: 'high', input, executable: 'fixture', signal: ctrl.signal,
    spawnProcess(_file, args, options) {
      Object.assign(state, { args, options });
      child.stdin.on('data', chunk => { state.packet = String(chunk); });
      if (!hold) setImmediate(() => {
        child.stdout.write(events.map(e => JSON.stringify(e)).join('\n'));
        child.emit('close', 0);
      });
      return child;
    },
    terminate(pid) { state.terminated = pid; setImmediate(() => child.emit('close', 1)); },
  };
  return { state, options, ctrl, child };
}
test('both specialists receive evidence only over stdin in an isolated directory and have no tools', async () => {
  for (const role of ['reviewer', 'bookkeeper']) {
    const { state, options } = fixture();
    const value = await consult({ ...options, role });
    assert.equal(value.role, role);
    assert.deepEqual(value.items, report.items);
    assert.deepEqual(JSON.parse(state.packet), input);
    assert.equal(state.args.join(' ').includes(input.evidence), false);
    assert.equal(state.args[state.args.indexOf('--tools') + 1], '');
    assert.ok(state.args.includes('--strict-mcp-config'));
    assert.equal(state.options.shell, false);
    assert.equal(state.options.windowsHide, true);
    assert.equal(existsSync(state.options.cwd), false);
    assert.equal(state.options.env.ACCOUNTANT_KEY, undefined);
    assert.equal(state.options.env.ACCOUNTANT_PORT, undefined);
  }
});
test('bad roles, oversized evidence and secrets are rejected before launching', async () => {
  for (const override of [{ role: 'chief' }, { role: '__proto__' }, { input: { ...input, evidence: 'x'.repeat(12001) } },
    { input: { ...input, evidence: 'ACCOUNTANT_KEY' } }, { input: { ...input, task: 'Bearer private' } }]) {
    const { state, options } = fixture();
    await assert.rejects(consult({ ...options, ...override }), { code: 'ACCOUNTANT_SPECIALIST' });
    assert.equal(state.options, undefined);
  }
});
test('reject tools, credentials, unexpected providers or incomplete responses without echoing provider text', async () => {
  for (const change of [e => e[0].tools.push('Bash'), e => e[0].mcp_servers.push('server'),
    e => { e[1].message.model = 'other'; }, e => { e[1].message.content[0].type = 'tool_use'; },
    e => { e[2].result = 'bad'; }, e => { e[2].result = JSON.stringify({ ...report, missing: 'Bearer private' }); },
    e => { e[2].num_turns++; }, e => { e[2].session_id = 'another'; }]) {
    await assert.rejects(consult(fixture(change).options), /unverifiable/);
  }
});
test('timeout and session cancellation terminate the child tree and release temporary storage', async () => {
  for (const abort of [false, true]) {
    const { state, options, child, ctrl } = fixture(undefined, true);
    if (abort) child.stdin.once('finish', () => ctrl.abort());
    await assert.rejects(consult({ ...options, timeout: abort ? 5000 : 10 }), /unverifiable/);
    assert.equal(state.terminated, child.pid);
    assert.equal(existsSync(state.options.cwd), false);
  }
});
