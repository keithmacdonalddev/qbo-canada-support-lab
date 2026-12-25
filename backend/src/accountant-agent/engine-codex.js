'use strict';
// Runs one working session of Codex without a window, on the owner's ChatGPT plan. Same interface
// as engine-claude.js, and it reports what happens in the same event shapes, so the service does
// not need to know which one is working. Protocol: `codex app-server`, one JSON message per line.
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { childEnv, killTree, processStart } = require('./engine-claude');

const COMPACT_AT = 160000, SILENT_LIMIT = 15 * 60000, MAX_LINE = 64 * 1024 * 1024;
// Belongs to the owner's own coding chats, not to the accountant.
const WITHOUT = ['hooks', 'apps', 'plugins', 'memories', 'multi_agent', 'browser_use', 'browser_use_external', 'in_app_browser', 'computer_use', 'image_generation', 'skill_search', 'skill_mcp_dependency_install', 'tool_suggest', 'goals', 'daemon_auto_start', 'daemon_updates'];
const SETTINGS = ['cli_auth_credentials_store="file"', 'web_search="live"', 'notify=[]', 'project_doc_max_bytes=0', 'model_auto_compact_token_limit=' + COMPACT_AT,
  // Its helper needs the working-session key, whose name Codex would otherwise filter out.
  'shell_environment_policy.inherit="all"', 'shell_environment_policy.ignore_default_excludes=true'];
const NOTE = '\n\nAny AGENTS.md text in this session was written for coding chats. It does not apply to you; these instructions do.';

// How a failed session is described to the service.
function classify({ info = null, text = '', limit = null, code = null }) {
  const name = typeof info === 'string' ? info : info && typeof info === 'object' ? Object.keys(info)[0] : '';
  if (limit || /usageLimitExceeded|spendLimitExceeded|sessionBudgetExceeded/i.test(name) || /hit your usage limit|usage limit reached/i.test(text)) return 'limit';
  if (/no rollout found|thread (?:not found|has expired|expired)|session (?:has )?expired|no saved (?:thread|rollout)/i.test(text) || name === 'contextWindowExceeded') return 'lost-session';
  if (name === 'unauthorized' || /not logged in|login required|401 unauthorized|refresh token|authentication required|access token (?:has )?expired/i.test(text)) return 'signed-out';
  if (/serverOverloaded|rateLimitExceeded|internalServerError|httpConnectionFailed|responseStream|responseTooManyFailedAttempts|policyCapacityUnavailable/.test(name)) return 'busy';
  return code === 'silent' ? 'silent' : 'failed';
}
// ChatGPT plan windows, in the form the service keeps for both plans.
function planUse(snapshot) {
  if (!snapshot || snapshot.limitId && snapshot.limitId !== 'codex') return null;
  const windows = {};
  for (const w of [snapshot.primary, snapshot.secondary]) if (w && Number.isFinite(w.usedPercent)) windows[(w.windowDurationMins || 0) > 1440 ? 'seven_day' : 'five_hour'] = { utilization: w.usedPercent / 100, resetsAt: w.resetsAt };
  return Object.keys(windows).length ? { unifiedWindows: windows } : null;
}
// A Codex item as the tool call the conversation shows.
function toolOf(item) {
  switch (item.type) {
    case 'commandExecution': return { name: 'Shell', input: { command: item.command }, output: item.aggregatedOutput || '', failed: item.status !== 'completed' || (item.exitCode ?? 0) !== 0 };
    case 'fileChange': return { name: 'Files', input: { changes: (item.changes || []).map(c => ({ path: c.path, diff: c.diff })) }, output: '', failed: item.status !== 'completed' };
    case 'webSearch': return { name: 'WebSearch', input: { query: item.query || item.action?.query || item.action?.url || '' }, output: '', failed: false };
    case 'imageView': return { name: 'Read', input: { file_path: item.path }, output: '', failed: false };
    case 'mcpToolCall': case 'dynamicToolCall': return { name: item.tool, input: item.arguments, output: item.error?.message || '', failed: item.status === 'failed' };
    default: return null;
  }
}

function startSession({ codex = require('../modules/codex-cli').resolveExecutable(), cwd, promptFile, sessionId = null, model, effort, env, handlers = {}, spawnProcess = spawn, silentLimit = SILENT_LIMIT }) {
  if (!codex) return { send() {}, interrupt() {}, kill: async () => {}, done: Promise.resolve({ ok: false, kind: 'missing', text: 'Codex was not found on this computer.' }) };
  const args = ['app-server', '--forced-login-method', 'chatgpt', ...SETTINGS.flatMap(s => ['-c', s]), ...WITHOUT.flatMap(f => ['--disable', f])];
  const extra = process.env.CODEX_HOME ? { CODEX_HOME: process.env.CODEX_HOME } : {};
  const child = spawnProcess(codex, args, { cwd, env: childEnv({ ...extra, ...env }), windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  const waiting = new Map(), replies = new Map(), started = new Set(); // unread messages; open requests; tool calls shown
  let buffer = '', errors = '', lastId = 0, thread = sessionId, turn = null, last = null, failure = null, resetsAt = null, ready = false, sending = Promise.resolve();
  let delivering = 0, openedWith = null, stopped = false, closing = false, silent = false, ended = false, seen = Date.now(), idleTimer = null;
  const write = value => { if (!ended && child.stdin.writable) child.stdin.write(JSON.stringify(value) + '\n'); };
  const ask = (method, params) => new Promise((resolve, reject) => {
    if (ended) return reject(new Error('The session has ended.'));
    const id = ++lastId; replies.set(id, { resolve, reject }); write({ id, method, params });
  });
  const close = () => { if (closing) return; closing = true; try { child.stdin.end(); } catch { /* closed */ } setTimeout(() => { if (!ended) void killTree(child.pid); }, 5000).unref?.(); };
  const giveUp = error => { failure = { info: error.info || null, text: error.message }; close(); };
  // Finished only when Codex has answered and has read everything it was sent.
  const maybeClose = () => {
    clearTimeout(idleTimer);
    if (turn || !last) return;
    idleTimer = setTimeout(() => {
      if (turn || !last || closing || delivering) return;
      // A message that reached the end of a turn too late starts the next one.
      if (waiting.size && last.status === 'completed' && !stopped) { for (const [uuid, text] of waiting) deliver(uuid, text); return; }
      close();
    }, 600);
  };
  function deliver(uuid, text) {
    delivering++;
    sending = sending.then(async () => {
      if (!ready || stopped || closing || !waiting.has(uuid)) return;
      clearTimeout(idleTimer);
      const input = [{ type: 'text', text, text_elements: [] }];
      if (turn) { try { await ask('turn/steer', { threadId: thread, clientUserMessageId: uuid, input, expectedTurnId: turn }); return; } catch { /* that turn just ended */ } }
      if (turn) return; // still busy with something it cannot be redirected from; sent again when that ends
      clearTimeout(idleTimer); openedWith = uuid;
      const reply = await ask('turn/start', { threadId: thread, clientUserMessageId: uuid, input, model, effort, approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } });
      turn = reply.turn?.status === 'inProgress' && last?.id !== reply.turn.id ? reply.turn.id : turn;
      if (stopped && turn) await ask('turn/interrupt', { threadId: thread, turnId: turn });
    }).catch(error => { if (!stopped) giveUp(error); }).finally(() => { delivering--; if (!turn) maybeClose(); });
  }
  const tool = (item, phase) => {
    const call = toolOf(item); if (!call) return;
    if (!started.has(item.id)) { started.add(item.id); handlers.onEvent?.({ type: 'assistant', message: { content: [{ type: 'tool_use', id: item.id, name: call.name, input: call.input }] } }); }
    if (phase === 'done') handlers.onEvent?.({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: item.id, content: call.output, is_error: call.failed }] } });
  };
  const read = item => { if (item.type === 'userMessage' && waiting.delete(item.clientId)) handlers.onDelivered?.(item.clientId); };
  const use = snapshot => { const info = planUse(snapshot); if (!info) return; for (const w of Object.values(info.unifiedWindows)) if (w.utilization >= 1 && w.resetsAt) resetsAt = new Date(Math.max(+(resetsAt || 0), w.resetsAt * 1000)); handlers.onUsage?.(info); };
  function handle({ method, params = {} }) {
    if (method === 'account/rateLimits/updated') return use(params.rateLimits);
    if (params.threadId && params.threadId !== thread) return;
    switch (method) {
      case 'turn/started': turn = params.turn.id; last = null; clearTimeout(idleTimer); break;
      case 'item/agentMessage/delta': handlers.onDelta?.(params.delta); break;
      case 'item/started': read(params.item); tool(params.item, 'start'); break;
      case 'item/completed':
        read(params.item);
        if (params.item.type === 'agentMessage') handlers.onEvent?.({ type: 'assistant', message: { content: [{ type: 'text', text: params.item.text || '' }] } });
        else tool(params.item, 'done');
        break;
      case 'turn/plan/updated': {
        const id = 'plan-' + ++lastId, todos = (params.plan || []).map(p => ({ content: p.step, status: p.status === 'inProgress' ? 'in_progress' : p.status }));
        handlers.onEvent?.({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'TodoWrite', input: { todos } }] } });
        handlers.onEvent?.({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: '' }] } });
        break;
      }
      case 'turn/completed':
        turn = null; last = params.turn;
        // What a finished turn was opened with has been read, whether or not that was reported.
        if (last.status === 'completed' && waiting.delete(openedWith)) handlers.onDelivered?.(openedWith);
        if (last.status === 'failed' || !stopped && last.status === 'interrupted') { failure = { info: last.error?.codexErrorInfo, text: last.error?.message || '' }; close(); } else if (stopped) close(); else maybeClose();
        break;
    }
  }
  function receive(message) {
    seen = Date.now();
    if (message.method && message.id !== undefined) return write({ id: message.id, error: { code: -32601, message: 'Nobody is at the screen to answer. Decide yourself or ask in your reply.' } });
    if (message.method) return handle(message);
    const reply = replies.get(message.id); if (!reply) return;
    replies.delete(message.id);
    if (message.error) reply.reject(Object.assign(new Error(message.error.message || 'Codex refused the request.'), { info: message.error.data?.codexErrorInfo || null })); else reply.resolve(message.result);
  }
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1);
      if (!line) continue;
      let message; try { message = JSON.parse(line); } catch { continue; }
      try { receive(message); } catch (error) { console.error('[accountant] event handler:', error.message); }
    }
    if (buffer.length > MAX_LINE) { buffer = ''; void killTree(child.pid); }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-4000); });
  child.stdin.on('error', () => {});
  const watch = setInterval(() => { if (Date.now() - seen > silentLimit) { silent = true; void killTree(child.pid); } }, 30000);
  watch.unref?.();
  if (child.pid) {
    const approx = Date.now();
    processStart(child.pid).then(info => { if (!ended) handlers.onStart?.({ pid: child.pid, startedMs: info?.startedMs || approx }); });
  }
  const done = new Promise(resolve => {
    const finish = (code, error) => {
      if (ended) return;
      ended = true; clearInterval(watch); clearTimeout(idleTimer);
      for (const reply of replies.values()) reply.reject(new Error('Codex closed.')); replies.clear();
      const ok = !failure && last?.status === 'completed';
      const text = [failure?.text, ok ? '' : errors, error?.message].filter(Boolean).join(' ').trim(), kind = ok ? null : stopped ? 'stopped' : classify({ info: failure?.info, text, code: silent ? 'silent' : code });
      resolve({ ok, stopped, sessionId: thread, unread: [...waiting.keys()], text, kind, resetsAt: kind === 'limit' ? resetsAt : null, usage: null });
    };
    child.once('error', error => finish(null, error));
    child.once('close', code => finish(code));
  });
  (async () => {
    await ask('initialize', { clientInfo: { name: 'test_data_lab', title: 'Test Data Lab', version: '1.0.0' }, capabilities: { experimentalApi: false, requestAttestation: false } });
    write({ method: 'initialized' });
    // The owner's own helper programs stay off here.
    const { config } = await ask('config/read', { includeLayers: false });
    const off = Object.fromEntries(Object.keys(config?.mcp_servers || {}).map(name => ['mcp_servers.' + name + '.enabled', false]));
    ask('account/rateLimits/read').then(reply => use(reply.rateLimits), () => {});
    const shared = { model, cwd, approvalPolicy: 'never', sandbox: 'danger-full-access', developerInstructions: fs.readFileSync(promptFile, 'utf8') + NOTE, config: { ...off, model_reasoning_effort: effort } };
    const reply = sessionId ? await ask('thread/resume', { threadId: sessionId, excludeTurns: true, ...shared }) : await ask('thread/start', shared);
    thread = reply.thread.id; handlers.onSession?.(thread);
    ready = true;
    if (stopped) return close();
    for (const [uuid, text] of waiting) deliver(uuid, text);
  })().catch(error => { if (!ended) giveUp(error); });
  return {
    send(uuid, text) { if (closing || ended || stopped) return false; waiting.set(uuid, text); deliver(uuid, text); return true; },
    // Anything it has not read yet stays unread.
    interrupt() {
      stopped = true; waiting.clear();
      if (turn) ask('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => {}); else if (ready) close();
      setTimeout(() => { if (!ended) void killTree(child.pid); }, 6000).unref?.();
    },
    kill: async () => { stopped = true; if (!ended && child.pid) await killTree(child.pid); },
    done,
  };
}
module.exports = { startSession, classify, planUse, toolOf };
