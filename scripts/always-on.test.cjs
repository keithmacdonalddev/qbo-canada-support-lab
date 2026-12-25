'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { inspect, supervisor, launch, watchReload } = require('./always-on.cjs');

const context = { apiPort: 3001, webPort: 5173 };
const offline = { api: 'offline', web: 'offline', accountant: 'offline' };
function harness() {
  const h = { state: { ...offline }, clock: 0, enabled: true, launches: [], probes: 0 };
  h.check = supervisor({
    inspectStack: async () => { h.probes++; h.onProbe?.(h.probes); return { ...h.state }; }, clock: () => h.clock, enabled: () => h.enabled,
    start(name) {
      h.launches.push(name);
      return h.child = new EventEmitter();
    },
  });
  h.confirm = async () => { await h.check(); await h.check(); return h.check(); };
  return h;
}

test('cold startup waits for the API and database, concurrent checks launch only once', async () => {
  const h = harness();
  await Promise.all([h.check(), h.check()]);
  await h.check();
  assert.equal(h.launches.length, 0);
  assert.equal(h.probes, 2);
  await h.check();
  assert.equal(h.probes, 4);
  assert.deepEqual(h.launches, ['api']);
  h.state.api = 'database unavailable';
  assert.equal((await h.check()).recovery, 'blocked');
  h.state.api = 'ready';
  await h.confirm();
  h.state.web = 'ready';
  await h.check();
  assert.deepEqual(h.launches, ['api', 'web']);
});

test('an offline child is retried with bounded backoff, never while paused or still starting', async () => {
  const h = harness();
  await h.confirm();
  h.clock += 120000;
  assert.equal((await h.check()).recovery, 'stalled startup');
  h.child.emit('exit', 1);
  assert.equal((await h.check()).recovery, 'backoff');
  h.clock += 30000;
  h.enabled = false;
  assert.equal((await h.check()).recovery, 'paused');
  assert.equal(h.launches.length, 1);
  h.enabled = true;
  for (let n = 0; n < 8; n++) {
    // The previous retry observation also counts when not interrupted by a pause.
    if (!n) await h.check();
    await h.check();
    assert.equal((await h.check()).recovery, 'starting api');
    h.child.emit('error', Error('missing'));
    const retry = await h.check();
    assert.equal(+retry.retryAt - h.clock, Math.min(900000, 60000 * 2 ** n));
    h.clock = +retry.retryAt;
  }
});

test('only the missing service is started, occupied or uncertain ports block all launches', async () => {
  for (const state of ['conflict', 'unknown', 'unresponsive', 'database unavailable']) {
    const h = harness();
    h.state.web = state;
    assert.equal((await h.check()).recovery, 'blocked');
    assert.equal(h.launches.length, 0);
  }
  const h = harness();
  h.state.web = 'ready';
  await h.confirm();
  assert.deepEqual(h.launches, ['api']);
});

test('a paused or overdue accountant is distinct from an unreachable server', async () => {
  const open = (_, host) => host === '::1' ? 'free' : 'open';
  for (const accountant of ['paused', 'overdue', 'working', 'stalled']) {
    const state = await inspect(context, open, async url => ({ status: 200,
      body: url.includes('/api/') ? JSON.stringify({ app: 'test-data-lab', status: 'ok', database: 'connected', accountant }) : '<title>Test Data Lab</title>' }));
    assert.deepEqual(state, { api: 'ready', web: 'ready', accountant });
  }
  assert.deepEqual(await inspect(context, () => 'free'), offline);
  assert.equal((await inspect(context, () => 'unknown')).api, 'unknown');
  assert.equal((await inspect(context, open, async () => ({ status: 200, body: '{}' }))).api, 'conflict');
  assert.equal((await inspect(context, open, async () => { throw Error(); })).web, 'unresponsive');
});

test('ambiguity, configuration errors, pause or a different missing service break the streak', async () => {
  for (const interruption of ['unknown', 'ready', 'switch', 'pause', 'error']) {
    const h = harness();
    await h.check();
    await h.check();
    if (interruption === 'switch') h.state.api = 'ready';
    else if (interruption === 'pause') h.enabled = false;
    else if (interruption === 'error') h.onProbe = () => { throw Error('configuration'); };
    else h.state = { api: interruption, web: 'ready' };
    if (interruption === 'error') await assert.rejects(h.check(), /configuration/);
    else await h.check();
    h.onProbe = null;
    h.state = { ...offline };
    h.enabled = true;
    await h.check();
    await h.check();
    assert.deepEqual(h.launches, []);
    await h.check();
    assert.deepEqual(h.launches, ['api']);
  }
});

test('a last-second listener, lost prerequisite or disabled marker cancels launch', async () => {
  for (const state of ['ready', 'unknown', 'conflict', 'pause', 'lost API']) {
    const h = harness();
    h.state.api = 'ready';
    h.onProbe = count => {
      if (count !== 4) return;
      if (state === 'pause') h.enabled = false;
      else if (state === 'lost API') h.state.api = 'offline';
      else h.state.web = state;
    };
    await h.confirm();
    assert.equal(h.probes, 4);
    assert.deepEqual(h.launches, []);
  }
});

test('both clean exit and crash permit recovery after reconfirming absence', async () => {
  for (const code of [0, 1]) {
    const h = harness();
    await h.confirm();
    h.child.emit('exit', code);
    assert.equal(h.check.hasChildren(), false);
    h.clock += 30000;
    await h.check();
    await h.check();
    assert.deepEqual(h.launches, ['api']);
    await h.check();
    assert.deepEqual(h.launches, ['api', 'api']);
  }
});

test('launches use independent hidden Node processes with no pipes back to the watchdog', () => {
  for (const name of ['api', 'web']) {
    let unreferenced = false;
    launch(name, (executable, args, options) => {
      assert.equal(executable, process.execPath);
      assert.equal(options.detached, true);
      assert.equal(options.windowsHide, true);
      assert.equal(options.shell, false);
      assert.equal(options.stdio, 'ignore');
      if (name === 'api') assert.deepEqual(args, [require.resolve('./always-on.cjs'), 'serve-api']);
      else assert.ok(args.includes('--strictPort'));
      return { unref: () => { unreferenced = true; } };
    });
    assert.equal(unreferenced, true);
  }
});

test('only a changed trigger on an enabled, idle API drains streams and waits for workers', async () => {
  const server = new EventEmitter();
  let trigger, finish, enabled = false, busy = true, ended = 0, sleeps = 0;
  const exits = [];
  server.listening = true;
  server.close = () => { server.listening = false; };
  server.workersClosed = new Promise(resolve => { finish = resolve; });
  server.closeAccountantIfIdle = () => !busy && Promise.resolve();
  let drained;
  server.drainWorkers = () => new Promise(resolve => { drained = resolve; });
  watchReload(server, () => enabled, {
    watch(file, options, callback) {
      assert.equal(file, require('node:path').resolve(__dirname, '../backend/reload.trigger'));
      assert.equal(options.persistent, false);
      trigger = (mtimeMs = 2, nlink = 1) => callback({ mtimeMs, nlink }, { mtimeMs: 1 });
    },
    sleep: async () => { sleeps++; },
    exit: code => exits.push(code),
  });
  await trigger();
  assert.equal(sleeps, 0);
  enabled = true;
  await trigger(1);
  await trigger(2, 0);
  assert.equal(sleeps, 0);
  await trigger();
  assert.ok(sleeps > 0 && sleeps <= 20);
  assert.equal(server.listening, true);
  busy = false;
  const ordinary = new EventEmitter();
  const stream = Object.assign(new EventEmitter(), {
    headersSent: true, getHeader: () => 'text/event-stream; charset=utf-8', end: () => { ended++; },
  });
  server.emit('request', {}, stream);
  server.emit('request', {}, ordinary);
  await trigger();
  assert.equal(server.listening, true);
  assert.equal(ended, 0);
  ordinary.emit('close');
  const closing = Promise.all([trigger(), trigger()]);
  assert.equal(server.listening, true);
  assert.equal(ended, 0);
  drained();
  await closing;
  assert.equal(server.listening, false);
  assert.equal(ended, 1);
  server.emit('close');
  assert.deepEqual(exits, []);
  finish([{ status: 'fulfilled' }]);
  await server.workersClosed;
  assert.deepEqual(exits, [0]);
});
