'use strict';
// Runs one working session of Claude Code without a window, on the owner's Claude plan.
// The session is resumed each time, so the accountant remembers what it was doing.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const TOOLS = 'Bash,PowerShell,Read,Write,Edit,Glob,Grep,WebSearch,WebFetch,TodoWrite';
const COMPACT_AT = 160000;   // tokens before the session condenses its own history
const SILENT_LIMIT = 15 * 60000; // longer than any single command is allowed to run
const MAX_LINE = 32 * 1024 * 1024;
// Only what Windows and Claude Code need. The server's own secrets are never passed on.
const ENV = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'USERNAME', 'USERDOMAIN', 'LANG', 'TZ', 'CLAUDE_CODE_GIT_BASH_PATH'];

function childEnv(extra = {}, source = process.env) {
  const env = {};
  for (const [name, value] of Object.entries(source)) if (ENV.includes(name.toUpperCase())) env[name] = value;
  return { ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', DISABLE_AUTOUPDATER: '1', ...extra };
}
function findClaude() {
  const file = process.env.ACCOUNTANT_CLAUDE_PATH || path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
  return fs.existsSync(file) ? file : null;
}
// Files the accountant has no reason to open. Its shell is not fenced by this list; its instructions say the same.
function settings(root) {
  const drive = file => '//' + file.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => d.toLowerCase());
  const home = drive(os.homedir()), local = drive(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'));
  const secret = [drive(root) + '/**/.env*', drive(root) + '/**/.tokens.json', local + '/TestDataLab/*.json', local + '/TestDataLab/*backup*/**', home + '/.claude/**', home + '/.codex/**', home + '/.ssh/**', home + '/.qbo-automation-profile/**'];
  return { disableAllHooks: true, permissions: { deny: [...secret.map(f => 'Read(' + f + ')'), 'Edit(' + drive(root) + '/**)', 'Edit(' + home + '/.claude/**)'] } };
}
const killTree = pid => new Promise(resolve => {
  if (process.platform === 'win32') execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 }, () => resolve());
  else { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } resolve(); }
});
// Windows reuses process numbers, so a saved number is trusted only with the same name and start time.
function processStart(pid) {
  return new Promise(resolve => {
    if (process.platform !== 'win32' || !Number.isInteger(pid) || pid <= 0) return resolve(null);
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', '$p=Get-Process -Id ' + pid + ' -ErrorAction SilentlyContinue; if($p){$p.ProcessName+"|"+([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds()}'], { windowsHide: true, timeout: 15000 }, (error, out) => {
      const match = /^(.+)\|(\d+)$/.exec(String(out || '').trim());
      resolve(!error && match ? { name: match[1], startedMs: Number(match[2]) } : null);
    });
  });
}
async function stopLeftover(child) {
  if (!child?.pid || !child.startedMs) return false;
  const live = await processStart(child.pid);
  if (!live || !/^(claude|codex)/i.test(live.name) || Math.abs(live.startedMs - child.startedMs) > 1500) return false;
  await killTree(child.pid);
  return true;
}

function classify({ text = '', limit = null, code = null }) {
  if (limit || /usage limit|hit your limit|limit reached|out of (extra )?usage/i.test(text)) return 'limit';
  if (/no conversation found|session (?:not found|(?:has )?expired)|invalid session id/i.test(text)) return 'lost-session';
  if (/not logged in|please run \/login|invalid api key|oauth token|authentication_error|401/i.test(text)) return 'signed-out';
  if (/overloaded|529|temporarily|ECONN|ETIMEDOUT|network|5\d\d /i.test(text)) return 'busy';
  return code === 'silent' ? 'silent' : 'failed';
}

// Starts a session. handlers: onEvent(event), onDelivered(uuid), onDelta(text), onUsage(info), onStart({pid,startedMs}).
// Resolves done with { ok, sessionId, text, kind, resetsAt, stopped }.
function startSession({ claude = findClaude(), cwd, root, promptFile, sessionId = null, newSessionId = null, model, effort, env, handlers = {}, spawnProcess = spawn, silentLimit = SILENT_LIMIT }) {
  if (!claude) return { send() {}, interrupt() {}, kill: async () => {}, done: Promise.resolve({ ok: false, kind: 'missing', text: 'Claude Code was not found on this computer.' }) };
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--replay-user-messages',
    '--setting-sources', '', '--settings', JSON.stringify(settings(root)), '--strict-mcp-config', '--no-chrome', '--permission-mode', 'bypassPermissions',
    '--tools', TOOLS, '--append-system-prompt-file', promptFile, '--autocompact', String(COMPACT_AT), '--model', model, '--effort', effort,
    ...(sessionId ? ['--resume', sessionId] : ['--session-id', newSessionId])];
  const child = spawnProcess(claude, args, { cwd, env: childEnv(env), windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  const waiting = new Set();
  let buffer = '', errors = '', last = null, limit = null, stopped = false, closing = false, silent = false, ended = false, seen = Date.now(), idleTimer = null, session = sessionId || newSessionId;
  const write = value => { if (!ended && child.stdin.writable) child.stdin.write(JSON.stringify(value) + '\n'); };
  // Finished only when Claude has answered and has read everything it was sent.
  const maybeClose = () => {
    clearTimeout(idleTimer);
    if (!last || waiting.size && !last.is_error) return;
    idleTimer = setTimeout(() => { if (last && (!waiting.size || last.is_error)) { closing = true; try { child.stdin.end(); } catch { /* closed */ } setTimeout(() => { if (!ended) void killTree(child.pid); }, 15000).unref?.(); } }, 400);
  };
  function handle(event) {
    seen = Date.now();
    if (event.session_id) session = event.session_id;
    if (event.type === 'rate_limit_event') {
      const info = event.rate_limit_info || {};
      if (info.status === 'rejected') limit = { resetsAt: info.resetsAt ? new Date(info.resetsAt * 1000) : null };
      handlers.onUsage?.(info);
      return;
    }
    if (event.type === 'stream_event') { const delta = event.event?.delta; if (delta?.type === 'text_delta' && !event.parent_tool_use_id) handlers.onDelta?.(delta.text); return; }
    if (event.type === 'user' && event.isReplay) { if (waiting.delete(event.uuid)) handlers.onDelivered?.(event.uuid); last = null; return; }
    if (event.type === 'assistant') last = null;
    if (event.type === 'result') { last = event; maybeClose(); }
    handlers.onEvent?.(event);
  }
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim(); buffer = buffer.slice(at + 1);
      if (!line) continue;
      let event; try { event = JSON.parse(line); } catch { continue; }
      try { handle(event); } catch (error) { console.error('[accountant] event handler:', error.message); }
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
    const finish = (code, failure) => {
      if (ended) return;
      ended = true; clearInterval(watch); clearTimeout(idleTimer);
      const text = [last?.is_error ? String(last.result || (last.errors || []).join('; ') || last.subtype || '') : '', !last || last.is_error ? errors : '', failure?.message || ''].filter(Boolean).join(' ').trim();
      const ok = Boolean(last) && !last.is_error;
      resolve({ ok, stopped, sessionId: session, unread: [...waiting], text, kind: ok ? null : stopped ? 'stopped' : classify({ text, limit, code: silent ? 'silent' : code }), resetsAt: limit?.resetsAt || null, usage: last?.usage || null });
    };
    child.once('error', error => finish(null, error));
    child.once('close', code => finish(code));
  });
  return {
    send(uuid, text) { waiting.add(uuid); clearTimeout(idleTimer); if (closing || ended) return false; write({ type: 'user', uuid, message: { role: 'user', content: text } }); return true; },
    // Anything it has not read yet stays unread and starts the next session.
    interrupt() { stopped = true; waiting.clear(); write({ type: 'control_request', request_id: 'stop-' + Date.now(), request: { subtype: 'interrupt' } }); setTimeout(() => { if (!ended) void killTree(child.pid); }, 6000).unref?.(); },
    kill: async () => { stopped = true; if (!ended && child.pid) await killTree(child.pid); },
    done,
  };
}
module.exports = { startSession, childEnv, settings, classify, stopLeftover, findClaude, killTree, processStart };
