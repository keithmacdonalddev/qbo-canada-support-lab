'use strict';

// The scheduled task owns this loop. It never terminates or adopts a process.
// Only a refused connection on BOTH loopback addresses is evidence of a free port.
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { readStartupContext, parseApiHealth, isWebReady } = require('./dev-launcher');
const root = path.resolve(__dirname, '..');
const statuses = new Set(['starting', 'offline', 'disabled', 'paused', 'stalled', 'overdue',
  'working', 'waiting', 'limited', 'attention', 'elsewhere', 'reserve']);

function probe(port, host) {
  return new Promise(resolve => {
    const socket = net.connect({ port, host, timeout: 1500 });
    const finish = result => { socket.destroy(); resolve(result); };
    socket.once('connect', () => finish('open'));
    socket.once('error', e => finish(e.code === 'ECONNREFUSED' ? 'free' : 'unknown'));
    socket.once('timeout', () => finish('unknown'));
  });
}

async function get(url) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) });
  let body = '';
  for await (const chunk of response.body) {
    body += Buffer.from(chunk).toString();
    if (body.length > 100000) throw Error('Oversized local response');
  }
  return { status: response.status, body };
}

async function inspect(context, connect = probe, request = get) {
  async function check(port, api) {
    const [v4, v6] = await Promise.all(['127.0.0.1', '::1'].map(host => connect(port, host)));
    if (v4 === 'free' && v6 === 'free') return { state: 'offline' };
    if ([v4, v6].includes('unknown') || (api && v4 !== 'open')) return { state: 'unknown' };
    try {
      let result;
      for (const host of [v4 === 'open' && '127.0.0.1', v6 === 'open' && '[::1]'].filter(Boolean)) {
        const response = await request('http://' + host + ':' + port + (api ? '/api/health' : '/'));
        if (!api) {
          if (!isWebReady(response)) return { state: 'conflict' };
          result = { state: 'ready' };
        } else {
          const health = parseApiHealth(response);
          if (!health.isApp || host !== '127.0.0.1') return { state: 'conflict' };
          const { accountant } = JSON.parse(response.body);
          result = { state: health.ready ? 'ready' : 'database unavailable',
            accountant: statuses.has(accountant) ? accountant : 'unknown' };
        }
      }
      return result;
    } catch { return { state: 'unresponsive' }; }
  }
  const [api, web] = await Promise.all([check(context.apiPort, true), check(context.webPort, false)]);
  return { api: api.state, web: web.state, accountant: api.accountant || 'offline' };
}

function launch(name, spawnChild = spawn) {
  const backend = name === 'api';
  const args = backend ? [__filename, 'serve-api'] : [
    path.join(path.dirname(require.resolve('vite/package.json', { paths: [path.join(root, 'frontend')] })), 'bin/vite.js'),
    '--host', '127.0.0.1', '--port', '5173', '--strictPort',
  ];
  // No console, parent-owned pipes or IPC channel. A watchdog exit is not a stop request.
  const child = spawnChild(process.execPath, args, {
    cwd: path.join(root, backend ? 'backend' : 'frontend'), windowsHide: true, shell: false,
    detached: true, stdio: 'ignore',
  });
  child.unref();
  return child;
}

// Only the supervised API process observes its own reload trigger. No intermediary
// watcher stays alive after a crash or clean exit and masks it from the supervisor.
function watchReload(server, enabled, {
  watch = fs.watchFile, exit = code => process.exit(code),
  sleep = () => new Promise(resolve => setTimeout(resolve, 500)),
} = {}) {
  const active = new Set();
  server.prependListener('request', (_, res) => {
    active.add(res);
    res.once('close', () => active.delete(res));
  });
  server.once('close', async () => {
    const results = await server.workersClosed;
    exit(results.some(item => item.status === 'rejected') ? 1 : 0);
  });

  let pending = false;
  watch(path.join(root, 'backend', 'reload.trigger'), { persistent: false, interval: 500 }, async (current, previous) => {
    if (pending || !current.nlink || current.mtimeMs === previous.mtimeMs) return;
    pending = true;
    // A tick or HTTP request can have started since the reload helper checked.
    // Let it finish, or leave the API running for a later explicit trigger.
    for (let attempt = 0; attempt < 20; attempt++) {
      if (!server.listening || !enabled()) break;
      const streams = [...active];
      if (streams.every(res => res.headersSent && /^text\/event-stream\b/i.test(res.getHeader('content-type'))) &&
          server.closeAccountantIfIdle()) {
        await server.drainWorkers();
        server.close();
        for (const res of streams) if (!res.writableEnded) res.end();
        return;
      }
      await sleep();
    }
    pending = false;
  });
}

function missing(snapshot) {
  if (![snapshot.api, snapshot.web].every(state => ['ready', 'offline'].includes(state))) return 'blocked';
  return ['api', 'web'].find(key => snapshot[key] === 'offline');
}

function supervisor({ inspectStack, enabled, start = launch, clock = Date.now }) {
  const children = new Map(), retry = new Map();
  let checking, candidate, observations = 0;
  async function check() {
    const snapshot = await inspectStack();
    const result = { ...snapshot, recovery: enabled() ? 'watching' : 'paused' };
    const name = missing(snapshot);
    if (result.recovery === 'paused' || !name || name === 'blocked' || children.has(name)) observations = 0;
    if (result.recovery === 'paused') return result;
    for (const name of ['api', 'web']) {
      if (snapshot[name] !== 'ready') continue;
      const entry = retry.get(name);
      if (entry && (clock() - entry.started >= 120000)) retry.delete(name);
    }
    if (name === 'blocked') return { ...result, recovery: 'blocked' };
    if (!name) return result;
    if (children.has(name)) return { ...result, recovery: clock() - children.get(name).at > 90000 ? 'stalled startup' : 'starting ' + name };
    observations = candidate === name ? observations + 1 : 1;
    candidate = name;
    const prior = retry.get(name);
    if (prior?.after > clock()) return { ...result, recovery: 'backoff', retryAt: new Date(prior.after) };
    if (observations < 3) return { ...result, recovery: 'confirming ' + name };
    observations = 0;
    const fresh = await inspectStack();
    if (!enabled()) return { ...fresh, recovery: 'paused' };
    const confirmed = missing(fresh);
    if (confirmed !== name) return { ...fresh, recovery: confirmed === 'blocked' ? 'blocked' : 'watching' };
    const delay = Math.min(900000, prior ? prior.delay * 2 : 30000);
    const entry = { started: clock(), delay, after: clock() + delay };
    retry.set(name, entry);
    try {
      const child = start(name);
      children.set(name, { child, at: clock() });
      const finished = () => {
        if (children.get(name)?.child !== child) return;
        children.delete(name);
        if (retry.get(name) === entry) entry.after = clock() + delay;
      };
      child.once('exit', finished);
      child.once('error', finished);
      return { ...result, recovery: 'starting ' + name };
    } catch { return { ...result, recovery: 'launch failed' }; }
  }
  const tick = () => checking ||= check().catch(error => { observations = 0; throw error; }).finally(() => { checking = null; });
  tick.hasChildren = () => children.size > 0;
  return tick;
}

async function main(command) {
  if (!['status', 'watch', 'serve-api'].includes(command)) throw Error('Expected status or watch');
  const directory = path.join(process.env.LOCALAPPDATA, 'TestDataLab', 'supervisor');
  const marker = path.join(directory, 'enabled');
  const heartbeat = path.join(directory, 'health.json');
  const enabled = () => {
    try { return fs.readFileSync(marker, 'utf8').trim() === root; } catch { return false; }
  };
  if (command === 'serve-api') {
    if (!enabled()) return;
    const server = await require('../backend/src/server').start();
    watchReload(server, enabled);
    return;
  }
  const inspectStack = async () => {
    const context = readStartupContext({ env: process.env });
    // Vite proxies /api to this specific loopback endpoint.
    if (context.apiPort !== 3001 || context.webPort !== 5173) throw Error('Unsupported proxy ports');
    return inspect(context);
  };
  if (command === 'status') {
    let last;
    try { last = JSON.parse(fs.readFileSync(heartbeat, 'utf8')); } catch { /* no observation yet */ }
    const age = Date.now() - Date.parse(last?.checkedAt);
    const recovery = !enabled() ? 'paused or not installed' : age >= 0 && age < 90000 ? last.recovery : 'watchdog offline';
    console.log(JSON.stringify({ ...await inspectStack(), recovery, lastCheck: last?.checkedAt, retryAt: last?.retryAt }));
    return;
  }
  const check = supervisor({ inspectStack, enabled });
  // Never exit a scheduled job with running children just because recovery was paused.
  const tick = async () => {
    if (!enabled() && !check.hasChildren()) return;
    try {
      const observation = await check().catch(() => ({ recovery: 'configuration error' }));
      const temp = heartbeat + '.tmp';
      fs.writeFileSync(temp, JSON.stringify({ ...observation, checkedAt: new Date() }));
      fs.renameSync(temp, heartbeat);
    } catch { /* A stale heartbeat is visible to Status. Keep supervising owned children. */ }
    setTimeout(tick, 20000);
  };
  await tick();
}

if (require.main === module) main(process.argv[2]).catch(() => {
  console.error('Could not check Test Data Lab. Check the local ports and supervisor configuration.');
  // Failure after MongoDB connects must not keep a dead API process alive.
  if (process.argv[2] === 'serve-api') process.exit(1);
  process.exitCode = 1;
});
module.exports = { inspect, supervisor, launch, watchReload };
