'use strict';
// The accountant's QuickBooks browser: the existing dedicated profile and sign-in. The server
// signs in, checks who and which company, and holds the shared browser lock until it is released.
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const fail = (message, code = 'ACCOUNTANT_BROWSER', status = 409) => Object.assign(new Error(message), { code, status });
// Options that would point the command at another browser, and commands that expose the sign-in or end the shared browser.
const FORBIDDEN_OPTIONS = /^--(session|session-name|profile|cdp|auto-connect|executable-path|extension|args|proxy|state|headers|user-agent|provider|config|allow-file-access)(=|$)|^-p$/;
const FORBIDDEN_COMMANDS = ['close', 'quit', 'exit', 'connect', 'cookies', 'storage', 'state', 'auth', 'install', 'session', 'network', 'set', 'record', 'stream', 'batch', 'confirm', 'deny'];
const MOVES = ['open', 'goto', 'navigate', 'back', 'forward', 'reload'];
const LOOKS = ['dialog', 'snapshot', 'screenshot', 'get', 'is', 'wait', 'scroll', 'scrollintoview', 'console', 'errors', 'tab', 'pdf', 'frame', 'hover', 'focus', 'highlight'];

function createBrowser({ cwd, realmId, environment = 'production', authorize = async () => {}, coordinator = null, recoverLocks = null, run = null }) {
  let lastRenewal = null;
  let held = null, finishing = null, pending = null, wanted = false;
  const executable = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'npm', 'node_modules', 'agent-browser', 'bin', 'agent-browser-win32-' + process.arch + '.exe');
  const profile = path.join(os.homedir(), '.qbo-automation-profile').split(path.sep).join('/');
  const execute = run || ((args, { input = null, timeoutMs = 120000, onChild = () => {} } = {}) => new Promise((resolve, reject) => {
    const child = execFile(executable(), ['--session', 'qbo-ops', '--profile', profile, ...args], { cwd, windowsHide: true, timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && error.killed) return reject(fail('The browser did not answer in time. Look at the page again before repeating the step.'));
      resolve({ ok: !error, text: (String(stdout || '') + (error ? '\n' + String(stderr || error.message) : '')).trim() });
    });
    if (child.pid) onChild(child.pid, path.basename(executable()));
    if (input !== null) child.stdin.end(input);
  }));

  async function start() {
    await authorize();
    if (held) return { ready: true, company: 'My Business', note: 'The QuickBooks browser is already open for you.' };
    wanted = true;
    await (pending ||= signIn().finally(() => { pending = null; }));
    if (!held) throw fail('The browser was closed before sign-in finished.');
    return { ready: true, company: 'My Business' };
  }
  async function signIn() {
    const recovery = await (recoverLocks || require('../modules/banking-operator-recovery').recoverBankingLocks)().catch(() => ({ busy: true }));
    if (recovery.busy) throw fail('Another chat is using the QuickBooks browser. Do something else and try again later.');
    await authorize();
    const sessions = coordinator || require('../modules/qbo-browser-session').createSessionCoordinator();
    await new Promise((resolve, reject) => {
      finishing = sessions.withSession({ actor: 'accountant', scope: { realmId, environment } }, lease => {
        resolve();
        return wanted ? new Promise(release => { held = { lease, release }; }) : null; // stopped while signing in: give the lock back
      })
        .then(() => { held = null; }, error => { held = null; reject(fail(error.message || 'QuickBooks sign-in did not finish.', error.code || 'ACCOUNTANT_BROWSER')); });
    });
  }
  async function stop() {
    wanted = false;
    if (!held) return { ready: false };
    held.release();
    await finishing;
    return { ready: false };
  }
  // The page itself says which company is open; anything that acts on a page is refused in another one.
  async function assertCompany() {
    const { pageAction } = require('../modules/qbo-browser-transport');
    const answer = await execute(['eval', '--stdin', '--json'], { input: '(async()=>({host:location.host,page:await (' + pageAction.toString() + ')("company","")}))()', timeoutMs: 20000 }).catch(() => null);
    let result = null; try { result = JSON.parse(answer.text).data.result; } catch { /* refused below */ }
    if (!result?.host) throw fail('Could not check which page is open, so nothing was done. Take a snapshot and try again.');
    if (result.host === 'accounts.intuit.com') {
      // Reacquire through the dedicated identity/company check. Never carry a click
      // or a form submission across a redirect, even after successful sign-in.
      if (lastRenewal !== null && Date.now() - lastRenewal < 60000) throw fail('The sign-in page is still open. No action was sent. Check the sign-in before continuing.');
      lastRenewal = Date.now();
      await stop();
      await start();
      throw fail('The QuickBooks session was renewed. No action was sent. Take a new snapshot and verify the saved work before continuing.', 'ACCOUNTANT_BROWSER_RENEWED');
    }
    if (result.host !== 'qbo.intuit.com') throw fail('This is not the QuickBooks company page. No action was sent.', 'ACCOUNTANT_COMPANY');
    const seen = result.page;
    if (!seen?.realmId) throw fail('This page does not say which company is open, so nothing was done. Let it finish loading, or open https://qbo.intuit.com/app/homepage first.', 'ACCOUNTANT_COMPANY');
    if (String(seen.realmId) !== String(realmId)) throw fail('The browser is showing another company (' + (seen.name || seen.realmId) + '). Go back to My Business before doing anything.', 'ACCOUNTANT_COMPANY');
  }
  async function command(args) {
    if (!held) throw fail('Open the QuickBooks browser first: browser start.');
    if (!Array.isArray(args) || !args.length || args.length > 40 || args.some(a => typeof a !== 'string' || a.length > 20000)) throw fail('Give an agent-browser command, such as: browser snapshot -i', 'ACCOUNTANT_REQUEST', 400);
    if (args.some(a => FORBIDDEN_OPTIONS.test(a))) throw fail('The browser session is already chosen for you; leave out session, profile and connection options.', 'ACCOUNTANT_REQUEST', 400);
    const name = args[0];
    if (name.startsWith('-')) throw fail('Put the command first, then its options: browser snapshot -i', 'ACCOUNTANT_REQUEST', 400);
    if (/^\s*(javascript|file|data|chrome|about):/i.test(args[1] || '') && MOVES.includes(name)) throw fail('Open a web address.', 'ACCOUNTANT_REQUEST', 400);
    if (!name || FORBIDDEN_COMMANDS.includes(name)) throw fail('"' + name + '" is not available in the shared QuickBooks browser.', 'ACCOUNTANT_REQUEST', 400);
    const original = held;
    if (name === 'snapshot' || !LOOKS.includes(name) && !MOVES.includes(name)) await assertCompany();
    await authorize();
    if (!held || held !== original) throw fail('The browser session changed. Check the page again.');
    return execute(args, { onChild: held.lease.trackChild });
  }
  return { start, stop, command, open: () => Boolean(held) };
}
module.exports = { createBrowser };
