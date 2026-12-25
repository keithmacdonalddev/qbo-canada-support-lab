'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { start } = require('../src/server');
const config = require('../src/config');

function fixture() {
  const calls = [];
  const server = new EventEmitter();
  server.listen = options => {
    calls.push('bind');
    assert.deepEqual(options, { host: config.host, port: config.port, exclusive: true });
  };
  server.close = () => { calls.push('close'); setImmediate(() => server.emit('close')); };
  function request(url) {
    const response = {
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { this.body = JSON.parse(body); },
    };
    server.emit('request', { url }, response);
    return response;
  }
  const worker = name => ({
    start: () => calls.push(name),
    close: () => calls.push('close ' + name),
  });
  const workers = {
    execution: worker('execution'),
    population: { startWorker: () => calls.push('population'), close: () => calls.push('close population') },
    businessAgent: worker('businessAgent'),
    accountant: { ...worker('accountant'), health: () => ({ status: 'working' }) },
  };
  workers.execution.idle = workers.population.drain = workers.businessAgent.drain = async () => {};
  const deps = {
    validate: () => calls.push('validate'),
    createServer: handler => server.on('request', handler),
    connect: () => calls.push('connect'),
    maintenance: () => calls.push('maintenance'),
    workers: () => { calls.push('workers'); return workers; },
    makeApp: ({ accountantHealth }) => (req, res) => {
      calls.push(req.url);
      res.writeHead(200);
      res.end(JSON.stringify({ accountant: accountantHealth() }));
    },
  };
  return { calls, server, request, workers, deps };
}

test('application model registration precedes worker composition', async () => {
  const { server, deps } = fixture();
  let registered = false;
  const make = deps.makeApp, load = deps.workers;
  deps.makeApp = options => { registered = true; return make(options); };
  deps.workers = () => { assert.ok(registered); return load(); };
  const pending = start(deps);
  server.emit('listening');
  await pending;
  server.close();
  await server.workersClosed;
});

test('invalid security settings reject before even attempting the bind', async () => {
  const { calls, deps } = fixture();
  deps.validate = () => { throw Error('invalid settings'); };
  await assert.rejects(start(deps), /invalid settings/);
  assert.deepEqual(calls, []);
});

test('a second launcher loses the bind without database, maintenance or worker activity', async () => {
  const { calls, server, deps } = fixture();
  const pending = start(deps);
  server.emit('error', Object.assign(Error('port in use'), { code: 'EADDRINUSE' }));
  await assert.rejects(pending, { code: 'EADDRINUSE' });
  assert.deepEqual(calls, ['validate', 'bind']);
});

test('the same listener rejects all routes until initialization completes and forwards fresh health', async () => {
  const { calls, server, request, workers, deps } = fixture();
  function checkUnavailable() {
    for (const url of ['/api/health', '/api/company', '/api/auth/login']) {
      const res = request(url);
      assert.equal(res.status, 503);
      assert.equal(res.headers['Cache-Control'], 'no-store');
      assert.equal(res.body.app, 'test-data-lab');
      assert.equal(res.body.status, 'starting');
    }
  }
  const startAccountant = workers.accountant.start;
  workers.accountant.start = async () => { startAccountant(); await Promise.resolve(); checkUnavailable(); };
  const pending = start(deps);
  assert.deepEqual(calls, ['validate', 'bind']);
  server.emit('listening');
  checkUnavailable();
  assert.equal(await pending, server);
  assert.deepEqual(calls, ['validate', 'bind', 'connect', 'maintenance', 'workers',
    'execution', 'population', 'businessAgent', 'accountant']);
  assert.equal(request('/api/health').body.accountant, 'working');
  workers.accountant.health = () => ({ status: 'waiting' });
  assert.equal(request('/api/health').body.accountant, 'waiting');
  server.close();
  assert.deepEqual((await server.workersClosed).map(r => r.status), Array(4).fill('fulfilled'));
  assert.deepEqual(calls.slice(-4), ['close accountant', 'close businessAgent', 'close population', 'close execution']);
});

test('failed initialization closes the bound port without exposing the app', async () => {
  for (const stage of ['connect', 'maintenance', 'worker']) {
    const { calls, server, request, workers, deps } = fixture();
    const fail = async () => { throw Error('failed ' + stage); };
    if (stage === 'worker') workers.population.startWorker = fail;
    else deps[stage] = fail;
    const pending = start(deps);
    server.emit('listening');
    await assert.rejects(pending, { message: 'failed ' + stage });
    assert.equal(calls.includes('close'), true);
    assert.equal(calls.includes('accountant'), false);
    assert.equal(calls.includes('workers'), stage === 'worker');
    assert.equal(calls.includes('close execution'), stage === 'worker');
    assert.equal(request('/api/health').status, 503);
  }
});

test('a late startup failure waits for dispatched work before releasing the port and rejecting', async () => {
  const { calls, server, request, workers, deps } = fixture();
  let finish;
  workers.execution.idle = () => new Promise(resolve => { finish = resolve; });
  workers.accountant.start = async () => { throw Error('accountant startup failed'); };
  const pending = start(deps);
  server.emit('listening');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof finish, 'function');
  assert.equal(request('/api/health').status, 503);
  assert.equal(calls.includes('close'), false);
  finish();
  await assert.rejects(pending, /accountant startup failed/);
  assert.equal(calls.at(-1), 'close');
  await server.workersClosed;
  assert.equal(calls.filter(call => call === 'close execution').length, 1);
});

test('idle reload respects a busy accountant and shares the eventual lease release with HTTP shutdown', async () => {
  const { calls, server, request, workers, deps } = fixture();
  const pending = start(deps);
  server.emit('listening');
  await pending;
  workers.accountant.closeIfIdle = () => false;
  assert.equal(server.closeAccountantIfIdle(), false);
  assert.equal(request('/api/health').status, 200);
  const drained = [];
  workers.execution.idle = async () => drained.push('execution');
  workers.population.drain = async () => drained.push('population');
  workers.businessAgent.drain = async () => drained.push('businessAgent');
  let release;
  const closing = new Promise(resolve => { release = resolve; });
  workers.accountant.closeIfIdle = () => closing;
  assert.equal(server.closeAccountantIfIdle(), closing);
  assert.equal(request('/api/company').status, 503);
  const waiting = server.drainWorkers();
  assert.deepEqual(drained.sort(), ['businessAgent', 'execution', 'population']);
  assert.equal(calls.includes('close'), false);
  release('released');
  await waiting;
  server.close();
  assert.equal(drained.length, 3);
  const [accountant] = await server.workersClosed;
  assert.deepEqual(accountant, { status: 'fulfilled', value: 'released' });
  assert.equal(calls.includes('close accountant'), false);
});

test('a clean shutdown waits for metered attempts recorded by draining workers', async () => {
  for (const unavailable of [false, true]) {
    const { server, workers, deps } = fixture();
    let pending = 0, attempts = 0;
    workers.businessAgent.drain = async () => { await Promise.resolve(); pending = 2; };
    deps.meter = () => ({
      pendingSize: () => pending,
      close: () => {},
      flush: async () => { attempts++; if (!unavailable) pending = 0; },
    });
    const started = start(deps);
    server.emit('listening');
    await started;
    await server.drainWorkers();
    server.close();
    const results = await server.workersClosed;
    assert.equal(attempts, 1, 'never repeat a possibly applied increment during shutdown');
    assert.equal(results.some(row => row.status === 'rejected'), unavailable);
  }
});
