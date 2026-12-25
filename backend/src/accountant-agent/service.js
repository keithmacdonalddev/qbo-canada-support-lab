'use strict';
// The accountant's conversation and working life: answers the owner, carries on by itself
// between messages, waits when the Claude plan is nearly used up, and picks up after a restart.
const crypto = require('node:crypto');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { redactLogSecrets } = require('../modules/log-diagnostic');
const specialists = require('./specialists');
const { runAsActor } = require('../modules/actor-context');

const ROOT = path.resolve(__dirname, '../../..');
const MODELS = ['gpt-6.3-astra', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2'];
const NAMES = { 'gpt-6.3-astra': 'Astra 6.3', 'claude-opus-5-6': 'Opus 5.6', 'claude-sonnet-5-6': 'Sonnet 5.6', 'claude-fable-5-2': 'Fable 5.2' };
const engineOf = model => /^gpt-/.test(model) ? 'codex' : 'claude';
const PROGRAMS = { codex: { name: 'Codex', plan: 'ChatGPT', signIn: 'codex login', credits: true }, claude: { name: 'Claude', plan: 'Claude', signIn: 'claude' } };
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const LEASE_MS = 60000, MINUTE = 60000, STEP_TEXT = 6000, STEP_DAYS = 30;
const LONGEST_REST = 120 * MINUTE; // the business runs around the clock
const BACKOFF = [1, 5, 15, 60];
// Work it started by itself: pausing and the plan reserve apply to it, never to what the owner asked for.
const SELF = ['continue', 'resume'];
const PROBLEMS = {
  'missing': p => p.name + ' is not installed for this Windows account.',
  'signed-out': p => p.name + ' is signed out on this computer. To fix it, open a terminal, run "' + p.signIn + '" and sign in.',
  'busy': p => p.name + ' is not reachable right now.',
  'silent': p => p.name + ' stopped responding.',
  'failed': p => 'The last working session with ' + p.name + ' ended unexpectedly.',
};
const fail = (message, status = 400, code = 'ACCOUNTANT_REQUEST') => Object.assign(new Error(message), { status, code });
const clip = (text, size = STEP_TEXT) => { const value = redactLogSecrets(text); return value.length > size ? value.slice(0, size) + '\n… (' + (value.length - size) + ' more characters)' : value; };
const STALL_MS = 15 * MINUTE;
const clock = at => new Date(at).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

// One readable line per tool the accountant uses.
function describeStep(name, input = {}) {
  const file = value => String(value || '').replace(/\\/g, '/').split('/accountant/').pop();
  switch (name) {
    case 'Bash': case 'PowerShell': return { label: input.description || String(input.command || '').split('\n')[0].slice(0, 120), detail: input.command };
    case 'Shell': return describeCommand(input.command);
    case 'Files': return { label: 'Wrote ' + ((input.changes || []).map(c => file(c.path)).join(', ') || 'a file'), detail: (input.changes || []).map(c => file(c.path) + '\n' + (c.diff || '')).join('\n\n') };
    case 'Read': return { label: 'Read ' + file(input.file_path), detail: '' };
    case 'Write': return { label: 'Wrote ' + file(input.file_path), detail: input.content };
    case 'Edit': return { label: 'Edited ' + file(input.file_path), detail: input.new_string };
    case 'Glob': case 'Grep': return { label: 'Searched files for ' + (input.pattern || ''), detail: '' };
    case 'WebSearch': return { label: 'Searched the web: ' + (input.query || ''), detail: '' };
    case 'WebFetch': return { label: 'Read ' + (input.url || 'a web page'), detail: input.prompt };
    case 'TodoWrite': return { label: 'Updated its plan', detail: (input.todos || []).map(t => (t.status === 'completed' ? '✓ ' : t.status === 'in_progress' ? '→ ' : '· ') + t.content).join('\n') };
    default: return { label: name, detail: JSON.stringify(input) };
  }
}
// Codex gives no description with a command, so say what it does where that is clear.
function describeCommand(raw = '') {
  const command = String(raw).replace(/^\s*"?[^"\s]*(?:[\\/][^"]*)?(?:pwsh|powershell|bash|cmd)(?:\.exe)?"?\s+(?:-\w+\s+)*?(?:-Command|-c|-lc|\/c)\s+/i, '').replace(/^(['"])([\s\S]*)\1$/, '$2').replace(/\\"/g, '"').trim();
  const helper = /qbo\.cjs\s+([a-z]+)/i.exec(command)?.[1]?.toLowerCase(), script = /\bnode\s+(?:\.?[\\/])?(work[\\/][\w.\\/-]+)/i.exec(command)?.[1]?.replace(/\\/g, '/');
  const known = { query: 'Read QuickBooks', get: 'Read QuickBooks', report: 'Ran a QuickBooks report', create: 'Saved a record in QuickBooks', update: 'Changed a record in QuickBooks', void: 'Voided a record in QuickBooks', remove: 'Deleted a record in QuickBooks', many: 'Saved records in QuickBooks', attach: 'Attached a file in QuickBooks', changes: 'Checked its saved changes', settle: 'Settled an uncertain save', bank: 'Used the online bank', browser: 'Used the QuickBooks browser', next: 'Planned what to do next', help: 'Read its helper’s guide' };
  return { label: known[helper] || (script ? 'Ran ' + script : /\b(cat|type|Get-Content|gc|sed|rg)\b.*\bnotes\b/i.test(command) ? 'Read its notes' : /\b(cat|type|Get-Content|gc|sed|rg)\b.*\breference\b/i.test(command) ? 'Read its reference notes' : /\bnode\b.*\s(-e|-p|-)(\s|$)|^@['"]/.test(command) ? 'Worked with its saved data' : command.split('\n')[0].slice(0, 120)), detail: command };
}
const resultText = content => typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => part.type === 'text' ? part.text : '[' + part.type + ']').join('\n') : '';

function createAccountantService(options = {}) {
  const Agents = options.Agents || require('../models/AccountantAgent'), Messages = options.Messages || require('../models/AccountantMessage');
  const now = options.now || (() => Date.now()), startSession = (engine, input) => (options.startSession || require('./engine-' + engine).startSession)(input), stopLeftover = options.stopLeftover || require('./engine-claude').stopLeftover;
  const events = new EventEmitter(); events.setMaxListeners(200);
  let token, checkedAt = null, lastProgressAt = null, fault = false, disconnected = false, needsRecovery = true, recovering = null;
  const startedAt = now();
  let recoveryRetryAt = null, stopGeneration = 0, stopping = 0;
  const stopFence = () => ({ stopThrough: agent.stopThrough ?? null, stoppedAt: agent.stoppedAt ?? null });
  const context = new (require('node:async_hooks').AsyncLocalStorage)();
  function owned() {
    return { _id: agent._id, ownerId: agent.ownerId, realmId: agent.realmId, environment: agent.environment, 'lease.token': token, 'lease.expiresAt': { $gt: new Date(now()) } };
  }
  const unavailable = () => fail('This accountant session is no longer active.', 409, 'ACCOUNTANT_ELSEWHERE');
  let agent = null, leased = false, closed = false, timer = null, ticking = null, session = null, run = null, tools = null, broker = null, browser = null, bankLink = null, bankService = null, bankBook = null, lastCatchUp = 0, companyName = 'My Business', writing = Promise.resolve();

  const emit = (type, data) => events.emit('event', { type, data });
  async function update(set, extra = {}, guard = {}) {
    if (!leased || closed) throw unavailable();
    const owner = token;
    const row = await Agents.findOneAndUpdate({ ...owned(), ...guard }, { $set: set, ...extra }, { new: true }).lean();
    if (!row || owner !== token || !leased || closed) throw unavailable();
    agent = row;
    return row;
  }
  // Saved in order, one at a time, so the conversation reads the way it happened.
  const inOrder = work => { const next = writing.then(work); writing = next.catch(error => console.error('[accountant] conversation:', error.message)); return next; };
  async function insert(kind, text, extra = {}) {
    const sequence = await Agents.findOneAndUpdate(owned(), { $inc: { seq: 1 } }, { new: true }).select('seq').lean();
    if (!sequence) throw unavailable();
    const { seq } = sequence;
    const row = { _id: crypto.randomUUID(), agentId: agent._id, seq, at: new Date(now()), kind, text, turnId: run?.id || null, ...extra };
    await Messages.create(row);
    emit('message', view(row));
    return row;
  }
  const say = (kind, text, extra) => inOrder(() => insert(kind, text, extra));
  const view = row => ({ id: row._id, seq: row.seq, at: row.at, kind: row.kind, text: row.text, turnId: row.turnId, ...(row.kind === 'owner' ? { delivered: row.delivered !== false, ...(row.cancelled ? { cancelled: true } : {}) } : {}), ...(row.step ? { step: row.step } : {}) });

  // ---- which company, and only one worker for it ----
  // The name was stored when the company was connected; QuickBooks' own, from the last sync, replaces it.
  async function currentName(connection, environment) {
    if (!connection || options.Connections) return connection?.companyName;
    const info = await require('../models/CompanySyncRecord').findOne({ environment, realmId: connection.realmId, entity: 'CompanyInfo', deleted: false }).select('record.CompanyName').lean();
    const name = info?.record?.CompanyName;
    if (!name || name === connection.companyName) return connection.companyName;
    await require('../models/Connection').updateOne({ _id: connection._id, status: 'active' }, { $set: { companyName: name } }, { timestamps: false });
    return name;
  }
  async function find() {
    const environment = require('../config').qbo.environment;
    const Connections = options.Connections || require('../models/Connection');
    const newest = filter => Connections.findOne({ status: 'active', ...filter }).sort({ updatedAt: -1 }).select('_id userId realmId companyName').lean();
    const existing = await Agents.findOne({ environment }).sort({ createdAt: 1 }).lean();
    if (existing) {
      // It stays with its company and owner, whatever is connected later and by whom.
      const connection = await newest({ realmId: existing.realmId, userId: existing.ownerId });
      companyName = await currentName(connection, environment) || companyName;
      if (connection && String(connection._id) !== existing.connectionId) return Agents.findOneAndUpdate({ _id: existing._id }, { $set: { connectionId: String(connection._id) } }, { new: true }).lean();
      return existing;
    }
    // It takes over the company the previous accountant was authorized to run by itself. Anywhere else it waits to be asked.
    const previous = await require('../models/BusinessAgent').findOne({ environment, 'settings.autonomous': true }).sort({ updatedAt: -1 }).select('realmId ownerId').lean();
    const connection = await newest(previous ? { realmId: previous.realmId, userId: previous.ownerId } : {});
    if (!connection) return null;
    companyName = connection.companyName || companyName;
    const _id = environment + ':' + connection.realmId;
    return Agents.findOneAndUpdate({ _id }, { $setOnInsert: { environment, realmId: connection.realmId, connectionId: String(connection._id), ownerId: String(connection.userId), continuing: Boolean(previous), next: { at: new Date(now()), why: 'Start running the business', by: 'app' } } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  }
  async function takeLease() {
    const current = await Agents.findById(agent._id).lean(), held = current?.lease;
    if (!current || held && new Date(held.expiresAt).getTime() > now()) return false;
    token = crypto.randomUUID();
    // Compare expiration too, so a concurrent renewal cannot be stolen.
    const available = held ? { 'lease.token': held.token, 'lease.expiresAt': { $lte: new Date(now()) } } : { lease: null };
    const mine = await Agents.findOneAndUpdate({ _id: agent._id, ownerId: agent.ownerId, ...available }, { $set: { lease: { token, pid: process.pid, expiresAt: new Date(now() + LEASE_MS) } } }, { new: true }).lean();
    if (!mine) return false;
    agent = mine;
    return true;
  }
  async function renewLease() {
    const mine = await Agents.findOneAndUpdate(owned(), { $set: { 'lease.expiresAt': new Date(now() + LEASE_MS) } }, { new: true }).lean();
    if (mine) agent = mine;
    return Boolean(mine);
  }

  async function connected() {
    if (require('../config').qbo.environment !== agent.environment) return false;
    const Connections = options.Connections || require('../models/Connection');
    const latest = await Connections.findOne({ status: 'active', userId: agent.ownerId }).sort({ updatedAt: -1 }).select('_id realmId userId').lean();
    return Boolean(latest && String(latest.userId) === agent.ownerId && String(latest.realmId) === agent.realmId && String(latest._id) === agent.connectionId);
  }

  // Recheck the original turn after queue waits, not whichever turn is live now.
  async function authorize() {
    const task = context.getStore();
    const active = () => task && leased && !closed && !task.stopped && !task.finishing && !task.stalled &&
      (task === run || task === recovering);
    if (!active()) throw unavailable();
    const filter = { ...owned(), enabled: true, connectionId: agent.connectionId };
    if (task === run) filter['turn.id'] = task.id;
    if (SELF.includes(task.kind)) filter.continuing = true;
    if (!await connected() || !await Agents.findOne(filter).select('_id').lean() || !active()) throw unavailable();
  }
  const inTurn = work => context.run(run, async () => {
    await authorize();
    lastProgressAt = now();
    return runAsActor(agent.ownerId, work);
  });
  async function abandon() {
    const active = run;
    leased = false; run = null; session = null; recovering = null; needsRecovery = true;
    tools?.close();
    await Promise.allSettled([active?.session?.kill(), browser?.stop()]);
  }

  const book = () => bankBook ||= require('./bank-book').createBankBook({ scope: () => ({ environment: agent.environment, realmId: agent.realmId }), broker: broker && { get: path => broker.get(path), report: (name, params) => broker.report(name, params), query: text => broker.query(text), adopt: input => broker.adopt(input) } });
  const reportScope = () => ({ agentId: agent._id, 'specialist.ownerId': String(agent.ownerId), 'specialist.open': true });
  const plain = text => text.replace(/[\r\n]+/g, ' ').replace(/[\\*_[\]<>~|`]/g, '\\$&');
  const summaryOf = row => {
    const { role, period, asOf, items, missing, decisions } = row.specialist;
    return { id: row._id, seq: row.seq, role, period, asOf, items, missing, decisions, status: 'proposal' };
  };
  async function reports(after = 0) {
    if (!Number.isSafeInteger(after) || after < 0) throw specialists.unavailable('Invalid report cursor.');
    const rows = await Messages.find({ ...reportScope(), seq: { $gt: after } }).sort({ seq: 1 }).limit(5).lean();
    return rows.map(summaryOf);
  }
  async function delegate(role, input, signal) {
    const task = context.getStore();
    const choice = choices().find(c => c.engine === 'claude' && MODELS.includes(c.model));
    if (!choice || downUntil('claude') || planHold('claude') || task.wrapUp || task.planFull || (task.consults || 0) >= 3)
      throw specialists.unavailable('No specialist allowance available.');
    task.consults = (task.consults || 0) + 1;
    const result = await (options.consult || specialists.consult)({
      role, input, signal, model: choice.model, effort: choice.effort,
      onUsage: info => noteUsage('claude', info),
    });
    const heading = role === 'reviewer' ? 'Business review and action report' : 'Bookkeeper draft';
    const text = ['**' + heading + '** · ' + plain(result.period) + ' · evidence as of ' + plain(result.asOf),
      'Proposal for the chief accountant to verify and decide.',
      ...result.items.map((item, i) => '**' + (i + 1) + '. ' + plain(item.finding) + '**\n\n' +
        plain(item.evidence) + '\n\n' + plain(item.action) + '\n\nCheck — ' + plain(item.verify)),
      '**Evidence gaps** — ' + plain(result.missing)].join('\n\n');
    return inOrder(async () => {
      await authorize();
      if (signal.aborted) throw unavailable();
      const specialist = { ...result, open: true, ownerId: String(agent.ownerId), decisions: [] };
      return summaryOf(await insert('accountant', text, { specialist }));
    });
  }
  async function signOff(id, decisions) {
    return inOrder(async () => {
      if (typeof id !== 'string' || !Array.isArray(decisions)) throw specialists.unavailable('Supply a report ID and decisions.');
      const filter = { ...reportScope(), _id: id };
      const row = await Messages.findOne({ ...filter, 'specialist.open': { $in: [true, false] } }).lean();
      if (!row || decisions.length !== row.specialist.items.length) throw specialists.unavailable('Check open reports and decide each item.');
      const checked = decisions.map((d, i) => {
        if (d?.item !== i + 1 || !['accept', 'reject', 'defer'].includes(d.decision))
          throw specialists.unavailable('Number each decision in order and use accept, reject or defer.');
        return { item: d.item, decision: d.decision, reason: specialists.field(d.reason), followUp: specialists.field(d.followUp) };
      });
      const prior = row.specialist.decisions;
      if (JSON.stringify(checked) === JSON.stringify(prior)) return { id, open: row.specialist.open };
      if (prior.some((d, i) => d.decision !== 'defer' && JSON.stringify(d) !== JSON.stringify(checked[i])))
        throw specialists.unavailable('Preserve decisions and references for completed items.');
      const open = checked.some(d => d.decision === 'defer');
      const text = row.text + '\n\n**Chief accountant’s decisions** · ' + clock(now()) + '\n\n' +
        checked.map(d => d.item + '. **' + d.decision + '** — ' + plain(d.reason) + ' ' + plain(d.followUp)).join('\n\n');
      await authorize();
      const updated = await Messages.findOneAndUpdate(filter, { $set: { text, 'specialist.decisions': checked, 'specialist.open': open } }, { new: true }).lean();
      if (!updated) throw unavailable();
      emit('message', view(updated));
      return { id, open };
    });
  }

  async function setUp() {
    const describe = () => ({ environment: agent.environment, realmId: agent.realmId, ownerId: agent.ownerId, connectionId: agent.connectionId, stoppedAt: agent.stoppedAt });
    bankLink = options.bankLink || require('./bank-link').createBankLink();
    broker = options.broker || require('./qbo-broker').createQboBroker({ agent: describe, authorize, bank: bankLink, bankEvent: async (scope, id) => Boolean(await require('../models/BankingEvent').exists({ environment: scope.environment, realmId: scope.realmId, eventId: { $in: [id, '@origin:' + id] } })), onChange: change => { emit('change', change); void publish(); } });
    bankBook = null;
    browser = options.browser || require('./browser').createBrowser({ cwd: require('./workspace').defaultHome(), realmId: agent.realmId, environment: agent.environment, authorize });
    tools = options.tools || require('./tool-server').createToolServer({
      delegate, reports, signOff, broker, browser, bank: () => bankService ||= require('../modules/banking-workspace-service').createBankingWorkspaceService(), book,
      bankUser: () => ({ id: agent.ownerId, actorId: agent.ownerId, role: 'supervisor',
        expectedBankScope: { environment: agent.environment, realmId: agent.realmId, connectionId: agent.connectionId } }),
      linkedBankEvents: async () => new Map((await require('../models/AccountantChange').find({ environment: agent.environment, realmId: agent.realmId, status: 'saved', bankEventId: { $ne: null } }).lean()).map(row => [row.bankEventId, { qboEntity: row.entity, qboId: row.qboId }])),
      onNext: choice => { if (run) run.next = choice; }, turnId: () => run?.id || null, asOwner: inTurn,
    });
    await tools.start();
    if (await stopLeftover(agent.child)) console.log('[accountant] stopped a working session left over from the previous server process');
    // Work that was cut off by a restart is picked up again, whoever asked for it.
    await update({ child: null });
    await takeUpAgain('Carry on after the app restarted');
    await Messages.updateMany({ agentId: agent._id, kind: 'step', 'step.running': true }, { $set: { 'step.running': false, 'step.ok': false, 'step.result': 'Interrupted when the app restarted.' } });
    needsRecovery = true;
  }

  // A saved turn that nobody is working on was cut off.
  async function takeUpAgain(why) {
    if (run || !agent.turn) return;
    await update({ turn: null, next: cutOff(agent.turn.kind, why) }, {}, { 'turn.id': agent.turn.id });
  }
  const cutOff = (kind, why) => ({ at: new Date(now()), why, by: SELF.includes(kind) ? 'resume' : 'restart' });

  // ---- deciding what to do now ----
  const later = at => at && new Date(at).getTime() > now() ? new Date(at) : null;
  const latest = dates => dates.length ? new Date(Math.max(...dates.map(Number))) : null, soonest = dates => dates.length ? new Date(Math.min(...dates.map(Number))) : null;
  const known = engine => agent.engines?.[engine] || {};
  const fullUntil = (engine, percent) => latest(Object.values(known(engine).usage?.windows || {}).filter(w => w.percent >= percent && later(w.resetsAt)).map(w => new Date(w.resetsAt)));
  // Not usable at all: failed lately, or the plan is used up. The ChatGPT plan carries on with its extra credits
  // (owner decision, 2026-12-23), so only Codex itself says when that is over, and it has no reserve.
  const downUntil = engine => latest([later(known(engine).until), PROGRAMS[engine].credits ? null : fullUntil(engine, 100)].filter(Boolean));
  const planHold = engine => PROGRAMS[engine].credits ? null : fullUntil(engine, agent.reservePercent);
  const choices = () => [{ model: agent.model, effort: agent.effort }, ...(agent.backupModel && engineOf(agent.backupModel) !== engineOf(agent.model) ? [{ model: agent.backupModel, effort: agent.backupEffort || 'high', backup: true }] : [])].map(c => ({ ...c, engine: engineOf(c.model) }));
  // The first choice, or the backup while the first cannot work. Its own work also leaves the owner's reserve alone.
  const choose = (own = false) => choices().find(c => !downUntil(c.engine) && !(own && planHold(c.engine))) || null;
  function health() {
    const current = now(), nextAt = agent?.next?.at || null;
    const retryAt = later(recoveryRetryAt) || (agent && !choose(true) ? soonest(choices().map(c => latest([downUntil(c.engine), planHold(c.engine)].filter(Boolean))).filter(Boolean)) : null);
    const overdue = !nextAt || !Number.isFinite(+new Date(nextAt)) || current - new Date(nextAt) >= MINUTE;
    const stale = current - (checkedAt ?? startedAt) >= LEASE_MS || recovering && current - recovering.startedAt >= STALL_MS;
    const status = closed ? 'offline' : stale || run?.stalled || run && current - lastProgressAt >= STALL_MS ? 'stalled'
      : fault || disconnected || later(recoveryRetryAt) ? 'attention' : checkedAt === null ? 'starting' : !agent ? 'offline'
      : !agent.enabled ? 'disabled' : !leased ? 'elsewhere' : run || recovering ? 'working'
      : !agent.continuing && !['restart', 'owner'].includes(agent.next?.by) ? 'paused'
      : retryAt ? 'limited' : overdue ? 'overdue' : 'waiting';
    return { status, checkedAt: checkedAt === null ? null : new Date(checkedAt), lastProgressAt: lastProgressAt === null ? null : new Date(lastProgressAt), nextAt, retryAt };
  }

  async function recover(kind) {
    recoveryRetryAt = null;
    const task = recovering = { kind, startedAt: now() };
    void publish();
    const work = context.run(task, () => runAsActor(agent.ownerId, () => broker.recover()))
      .then(count => { if (recovering === task) needsRecovery = count >= 500; })
      .catch(() => { if (recovering === task && !task.stopped) recoveryRetryAt = new Date(now() + MINUTE); })
      .finally(() => { if (recovering === task) { recovering = null; void publish(); } });
    // A slow QuickBooks reply must not block the next lease renewal.
    let timeout;
    try { await Promise.race([work, new Promise(resolve => { timeout = setTimeout(resolve, 100); })]); }
    finally { clearTimeout(timeout); }
  }

  async function tick({ leaseOnly = false } = {}) {
    if (closed || ticking) return ticking;
    const generation = stopGeneration;
    const interrupted = () => closed || stopping || generation !== stopGeneration;
    ticking = (async () => {
      if (!agent || disconnected && !run) agent = await find();
      if (!agent) return;
      if (!leased) {
        if (!await takeLease()) { agent = await find(); return; }
        leased = true;
        await setUp();
      } else if (!await renewLease()) { await abandon(); return; }
      disconnected = !await connected();
      if (disconnected || closed) { if (run || recovering) await abandon(); return; }
      if (leaseOnly || interrupted()) return;
      if (run) {
        if (!run.finishing && !run.stopped && !run.stalled && now() - lastProgressAt >= STALL_MS) {
          run.stalled = true;
          run.stalledAt = now();
          tools.shut();
          await run.session?.kill();
        } else if (run.stalled && now() - run.stalledAt >= LEASE_MS) {
          // A broken provider may never emit its exit. Close access, leave the durable
          // turn for takeover, and let the next lease owner check the leftover PID.
          await abandon();
        }
        return;
      }
      if (recovering && now() - recovering.startedAt >= STALL_MS) {
        recovering.stopped = true;
        await abandon();
        void publish();
        return;
      }
      if (!agent.enabled || recovering) return;
      await takeUpAgain('Finish what was interrupted');
      if (interrupted()) return;
      if (needsRecovery && !agent.next?.stopped && agent.continuing) {
        if (later(recoveryRetryAt)) return;
        await recover('resume');
        if (needsRecovery || recovering || closed || !leased || !agent.enabled) return;
      }
      if (agent.continuing && now() - lastCatchUp > MINUTE) { lastCatchUp = now(); void runAsActor(agent.ownerId, () => bankLink.catchUp({ environment: agent.environment, realmId: agent.realmId })).catch(() => {}); }
      if (!choose()) return;
      const fence = stopFence();
      const waiting = await unread();
      if (interrupted()) return;
      const due = !agent.next?.at || !later(agent.next.at), by = agent.next?.by;
      if (waiting.length) return begin('owner', waiting, fence);
      if (due && by === 'restart') return begin('restart', [], fence);
      if (due && by === 'owner') return begin('asked', [], fence);
      if (due && agent.continuing && choose(true)) return begin(by === 'resume' ? 'resume' : 'continue', [], fence);
    })().then(() => { checkedAt = now(); fault = false; }).catch(async error => {
      fault = true;
      console.error('[accountant]', clip(error.message, 300));
      if (leased) await abandon();
    }).finally(() => { ticking = null; });
    return ticking;
  }

  const unread = () => Messages.find({ agentId: agent._id, seq: { $gt: agent.stopThrough || 0 }, kind: 'owner', delivered: false, cancelled: { $ne: true } }).sort({ seq: 1 }).limit(50).lean();
  // Hands an owner message to the working session, once.
  function pass(row, intro = '') {
    if (!run?.session || row.seq <= (agent.stopThrough || 0) || run.stopped || run.stalled || run.finishing || run.sent.has(row._id)) return;
    run.sent.add(row._id);
    run.session.send(row._id, intro + '[' + clock(row.at) + '] ' + row.text);
  }
  function wakeText(kind) {
    const why = agent.next?.why ? ' You planned: ' + agent.next.why + '.' : '';
    if (kind === 'restart' || kind === 'resume') return '[' + clock(now()) + '] Your last working session was cut off before you finished. Check where you were (your notes, and `node tools/qbo.cjs changes`), then finish it. Anything already saved is safe: the same key returns the first result.';
    return '[' + clock(now()) + '] ' + (kind === 'asked' ? 'The owner pressed "Work now": carry on running the business.' : 'No new message from the owner. Carry on running the business.') + why + (agent.next?.stopped ? ' The owner stopped your last piece of work, so do not take that one up again unless they ask.' : '');
  }
  async function recap(first) {
    const rows = await Messages.find({ agentId: agent._id, kind: { $in: ['owner', 'accountant'] }, 'specialist.role': null, delivered: { $ne: false } }).sort({ seq: -1 }).limit(24).lean();
    if (!rows.length) return '';
    // The owner's latest words in full: the one taking over may have to finish them.
    let room = 60000;
    const said = r => { if (r.kind === 'owner' && r.text.length <= room) { room -= r.text.length; return r.text; } return r.text.length > 1200 ? r.text.slice(0, 1200) + ' […shortened]' : r.text; };
    return first + ' Your notes and saved changes are up to date. The end of the conversation, for context:\n\n' + rows.map(r => (r.kind === 'owner' ? 'Owner: ' : 'You: ') + said(r)).reverse().join('\n\n') + '\n\n---\n\n';
  }

  async function begin(kind, waiting, fence) {
    const id = crypto.randomUUID();
    lastProgressAt = now();
    run = { id, kind, startedAt: now(), next: null, live: '', steps: new Map(), wrapUp: null, session: null, uuid: null, sent: new Set(), choice: choose(SELF.includes(kind)) || choices()[0] };
    const { engine, model, effort } = run.choice, sessionId = known(engine).sessionId || null, standing = agent.instructions || '';
    Object.assign(run, { before: agent.next, resumed: Boolean(sessionId), begun: false });
    try {
      const handover = agent.lastEngine ? null : await previousNote();
      const { home, promptFile } = await (options.prepareWorkspace || require('./workspace').prepareWorkspace)({ instructions: require('./instructions').buildInstructions({ companyName, root: ROOT, standing: agent.instructions }), handover });
      const fresh = sessionId ? null : crypto.randomUUID();
      let intro = agent.lastEngine && agent.lastEngine !== engine ? await recap('Another model did your work since your last session, with the same notes and tools.') : fresh ? await recap('Your earlier session is no longer available.') : '';
      if (await Messages.findOne(reportScope()).select('_id').lean())
        intro += 'Specialist proposals need your judgment. Read reference/delegation.md and qbo.reports(). Follow up on deferred items when due.\n\n';
      const why = agent.next?.why || '';
      const opening = wakeText(kind);
      if (sessionId && (known(engine).standing ?? standing) !== standing) intro += 'The owner changed their standing instructions. They are now:\n\n' + (standing || '(none)') + '\n\n---\n\n';
      if (kind === 'owner' && ['restart', 'resume'].includes(agent.next?.by)) intro += wakeText('restart') + ' The owner has also written:\n\n';
      else if (kind === 'owner' && agent.next?.stopped) intro += '(The owner stopped your last piece of work. Take it up again only if they ask.)\n\n';
      if (run?.id !== id || run.stopped || closed) return finish(id, { ok: false, stopped: true, sessionId });
      const claim = { ...fence, turn: null, enabled: true, ...(SELF.includes(kind) ? { continuing: true } : {}) };
      await update({ turn: { id, kind: run.kind, startedAt: new Date(now()) }, next: null }, {}, claim);
      run.persisted = true;
      if (run.stopped || closed) return await finish(id, { ok: false, stopped: true, sessionId });
      const env = tools.open();
      session = startSession(engine, {
        cwd: home, root: ROOT, promptFile, sessionId, newSessionId: fresh, model, effort, env,
        handlers: {
          onStart: child => { if (run?.id === id) void Agents.updateOne({ ...owned(), 'turn.id': id }, { $set: { child } }).catch(() => {}); },
          onDelivered: uuid => {
            if (run?.id !== id || run.stopped || run.finishing) return;
            lastProgressAt = now();
            // It has read the opening, so it is now the one that knows where things stand.
            if (run?.id === id && !run.begun) { run.begun = true; const mine = 'engines.' + engine + '.'; void update({ lastEngine: engine, [mine + 'sessionId']: run.sessionId || sessionId || fresh, [mine + 'standing']: standing }).catch(() => {}); }
            if (uuid === run.uuid) return;
            void inOrder(async () => {
              // A callback can race takeover even before the next heartbeat notices it.
              if (run?.id !== id || !await Agents.findOne({ ...owned(), 'turn.id': id }).select('_id').lean()) return;
              const row = await Messages.findOneAndUpdate({ _id: uuid, agentId: agent._id, cancelled: { $ne: true } }, { $set: { delivered: true, turnId: id } }, { new: true }).lean();
              if (row) emit('message', view(row));
            }).catch(() => {});
          },
          onDelta: text => { if (run?.id !== id) return; lastProgressAt = now(); run.live = (run.live + text).slice(-20000); emit('live', { text }); },
          onSession: value => { if (run?.id === id) run.sessionId = value; },
          onUsage: info => { if (run?.id === id) void noteUsage(engine, info).catch(() => {}); },
          onEvent: event => handle(id, event),
        },
      });
      run.session = session;
      const active = session;
      active.done.then(result => finish(id, result)).catch(error => { console.error('[accountant] finish:', error.message); });
      if (kind === 'owner') waiting.forEach((message, index) => pass(message, index ? '' : intro));
      else {
        run.uuid = crypto.randomUUID();
        await say('wake', kind === 'restart' || kind === 'resume' ? 'Picking up where it was cut off' : why || 'Carrying on with the business');
        if (run?.id === id && !run.stopped) active.send(run.uuid, intro + opening);
      }
      // Anything written while the session was starting.
      for (const row of await unread()) if (run?.id === id) pass(row);
      await publish();
    } catch (error) {
      // A concurrent Stop, Pause or lease takeover won. Leave its schedule untouched.
      if (error.code === 'ACCOUNTANT_ELSEWHERE' && run?.id === id && !run.session) { run = null; return; }
      console.error('[accountant] could not start:', error.message);
      const active = run?.id === id ? run.session : null;
      if (active) { await active.kill(); return; } // its end is handled like any other
      await finish(id, { ok: false, kind: 'failed', text: error.message, sessionId });
    }
  }
  async function previousNote() {
    try { const old = await require('../models/BusinessAgent').findOne({ environment: agent.environment, realmId: agent.realmId }).select('memory settings.instructions').lean(); const memory = typeof old?.memory === 'string' ? old.memory : old?.memory ? JSON.stringify(old.memory, null, 1) : '', told = old?.settings?.instructions || ''; return [told && 'What the owner had told it (their wishes still count; its tools, limits and tasks do not):\n\n' + told, memory && 'Its own last note:\n\n' + memory].filter(Boolean).join('\n\n').slice(0, 20000) || null; } catch { return null; }
  }

  function handle(id, event) {
    if (run?.id !== id || event.parent_tool_use_id) return;
    if (['assistant', 'user'].includes(event.type)) lastProgressAt = now();
    if (event.type === 'assistant') for (const part of event.message?.content || []) {
      if (part.type === 'text' && part.text.trim()) { run.live = ''; emit('live', { clear: true }); void say('accountant', redactLogSecrets(part.text.trim())); }
      if (part.type === 'tool_use') {
        const { label, detail } = describeStep(part.name, part.input), step = { tool: part.name, label: clip(label, 300), detail: clip(detail || ''), running: true, ok: null, result: '', ms: null };
        run.steps.set(part.id, { step, at: now(), row: say('step', '', { step, expiresAt: new Date(now() + STEP_DAYS * 86400000) }) });
      }
    }
    if (event.type === 'user') for (const part of Array.isArray(event.message?.content) ? event.message.content : []) {
      const open = part.type === 'tool_result' && run.steps.get(part.tool_use_id);
      if (!open) continue;
      run.steps.delete(part.tool_use_id);
      const step = { ...open.step, running: false, ok: part.is_error !== true, result: clip(resultText(part.content)), ms: now() - open.at };
      void open.row.then(row => inOrder(async () => { await Messages.updateOne({ _id: row._id }, { $set: { step } }); emit('message', view({ ...row, step })); })).catch(() => {});
    }
  }

  async function noteUsage(engine, info) {
    const windows = {};
    for (const [name, value] of Object.entries(info.unifiedWindows || {})) if (Number.isFinite(value?.utilization)) windows[name] = { percent: Math.round(value.utilization * 100), resetsAt: value.resetsAt ? new Date(value.resetsAt * 1000) : null };
    if (!Object.keys(windows).length) return;
    await update({ ['engines.' + engine + '.usage']: { at: new Date(now()), windows: { ...known(engine).usage?.windows, ...windows } } });
    // Self-started work stops short of the owner's own allowance; the owner's requests are never cut.
    const current = run?.choice.engine === engine && !run.finishing ? run : null;
    if (current && !current.stopped && !current.planFull && !PROGRAMS[engine].credits && fullUntil(engine, 100)) { current.planFull = fullUntil(engine, 100); current.session?.interrupt(); }
    else if (current && SELF.includes(current.kind) && !current.wrapUp && planHold(engine)) {
      current.uuid = crypto.randomUUID();
      current.wrapUp = setTimeout(() => { if (run === current && SELF.includes(current.kind)) current.session?.interrupt(); }, 5 * MINUTE);
      current.session?.send(current.uuid, 'The owner keeps the rest of the ' + PROGRAMS[engine].plan + ' plan for themselves, and it is nearly reached. Finish the step you are on, update your notes and stop within a few minutes. You will carry on when the plan renews.');
    }
    await publish();
  }

  // Whatever goes wrong while closing a session, the accountant is free to start the next one.
  async function finish(id, result) {
    const ended = run;
    if (ended?.id !== id || ended.finishing) return;
    ended.finishing = true;
    try { await conclude(ended, result); } finally { if (run === ended) { run = null; session = null; } }
    if (closed) return;
    await publish();
    setImmediate(() => void tick());
  }
  async function conclude(ended, result) {
    clearTimeout(ended.wrapUp); tools?.shut();
    await browser?.stop().catch(() => {});
    await writing;
    for (const open of ended.steps.values()) { const row = await open.row.catch(() => null); if (row) { const step = { ...open.step, running: false, ok: false, result: ended.stopped ? 'Stopped.' : 'Interrupted.', ms: now() - open.at }; await Messages.updateOne({ _id: row._id }, { $set: { step } }); emit('message', view({ ...row, step })); } }
    const set = { turn: null, child: null };
    if (closed || run !== ended || !leased) return; // keeps the saved turn, so the next start carries on
    const { engine, model } = ended.choice, mine = 'engines.' + engine + '.';
    if (ended.stalled) result = { ...result, ok: false, stopped: false, kind: 'silent' };
    if (ended.planFull && !ended.stopped) result = { ...result, ok: false, stopped: false, kind: 'limit', resetsAt: ended.planFull };
    const pace = agent.paceMinutes * MINUTE, plan = ended.next, continueAt = now() + (plan ? Math.min(plan.minutes * MINUTE, Math.max(pace, LONGEST_REST)) : pace);
    if (result.ok || ended.stopped) {
      Object.assign(set, { [mine + 'sessionId']: result.sessionId || known(engine).sessionId || null, [mine + 'failures']: 0, [mine + 'until']: null, [mine + 'why']: null, next: ended.stopped ? stoppedNext() : { at: new Date(continueAt), why: plan?.why || '', by: plan ? 'accountant' : 'pace' } });
      if (ended.stopped) await insert('notice', 'You stopped this. Anything already saved in QuickBooks stays saved.');
    } else {
      // Whatever cut the work off, it is taken up again.
      // One that never got going leaves the plan as it was.
      set.next = ended.begun ? cutOff(ended.kind, 'Finish what was interrupted') : ended.before || { at: new Date(now() + pace), why: '', by: 'pace' };
      const lost = result.kind === 'lost-session';
      set[mine + 'sessionId'] = lost ? null : ended.begun && result.sessionId || known(engine).sessionId || null;
      if (lost && !ended.resumed) result = { ...result, kind: 'failed' };
      if (result.kind !== 'lost-session') {
        const failures = (known(engine).failures || 0) + 1, limit = result.kind === 'limit';
        const until = limit && later(result.resetsAt) || new Date(now() + (limit ? 30 : result.kind === 'signed-out' ? 5 : BACKOFF[Math.min(failures, BACKOFF.length) - 1]) * MINUTE);
        const message = limit ? 'The ' + PROGRAMS[engine].plan + ' plan is used up until ' + clock(until) + '.' : (PROBLEMS[result.kind] || PROBLEMS.failed)(PROGRAMS[engine]);
        const other = choices().find(c => c.engine !== engine && !downUntil(c.engine) && !(SELF.includes(ended.kind) && planHold(c.engine)));
        Object.assign(set, { [mine + 'failures']: limit ? 0 : failures, [mine + 'until']: until, [mine + 'why']: { code: result.kind, message } });
        if (limit || failures === 1 || known(engine).why?.code !== result.kind) await insert('notice', message + (other ? ' ' + NAMES[other.model] + ' is taking over.' : ' The work carries on by itself as soon as it can.'));
        if (!limit) console.error('[accountant] session ended:', model, result.kind, clip(result.text || '', 300));
      }
    }
    if (run === ended && leased) await update(set, {}, ended.stopped || !ended.persisted ? { turn: null } : { 'turn.id': ended.id });
    emit('live', { clear: true });
  }

  // ---- what the page shows ----
  async function state() {
    if (!agent) return { status: 'off', headline: 'Connect a QuickBooks company to start the accountant.' };
    const all = choices(), usable = choose(), own = choose(true), back = usable ? null : soonest(all.map(c => downUntil(c.engine)).filter(Boolean));
    const trouble = usable ? null : all.map(c => known(c.engine)).find(e => later(e.until) && e.why && e.why.code !== 'limit');
    const status = !agent.enabled ? 'off' : run ? 'working' : trouble ? 'attention' : !usable ? 'limited' : !agent.continuing ? 'paused' : !own ? 'reserve' : 'waiting';
    const hold = own ? null : soonest(all.map(c => latest([downUntil(c.engine), planHold(c.engine)].filter(Boolean))).filter(Boolean));
    const counts = broker ? await broker.counts().catch(() => null) : null;
    return {
      recovering: Boolean(recovering), health: health(), sync: options.Agents ? null : await require('./mirror-status').mirrorStatus(agent, now()).catch(() => ({ status: 'unavailable' })),
      company: companyName, status, enabled: agent.enabled, continuing: agent.continuing, paceMinutes: agent.paceMinutes, reservePercent: agent.reservePercent, model: agent.model, effort: agent.effort, backupModel: agent.backupModel || '', backupEffort: agent.backupEffort, instructions: agent.instructions,
      worker: run ? { name: NAMES[run.choice.model] || run.choice.model, backup: Boolean(run.choice.backup) } : null,
      models: MODELS, efforts: EFFORTS, turn: run ? { id: run.id, kind: run.kind, startedAt: new Date(run.startedAt), stopping: Boolean(run.stopped) } : null, live: run?.live || '',
      next: agent.next, limitedUntil: back, holdUntil: hold, problem: trouble ? { ...trouble.why, retryAt: back } : null,
      plans: [...new Set(all.map(c => c.engine))].map(e => ({ name: PROGRAMS[e].plan, credits: Boolean(PROGRAMS[e].credits), usage: known(e).usage || null })), counts, browser: Boolean(browser?.open?.()),
    };
  }
  let publishing = null;
  const publish = () => publishing ||= new Promise(resolve => setTimeout(resolve, 150)).then(async () => { publishing = null; emit('state', await state()); }).catch(() => { publishing = null; });

  async function forUser(user, { write = false } = {}) {
    if (!agent) agent = await find();
    if (!agent) throw fail('Connect a QuickBooks company first.', 409, 'ACCOUNTANT_NOT_CONNECTED');
    // Only the company's owner account: this accountant can use this computer.
    if (user.sharedCompany || String(user.id) !== agent.ownerId || user.actorId && String(user.actorId) !== agent.ownerId) throw fail('Only the owner of this company can talk to its accountant.', 403, 'ACCOUNTANT_FORBIDDEN');
    if (write && !leased) await tick({ leaseOnly: true });
    if (write && leased) {
      const captured = token;
      if (!await Agents.findOne(owned()).select('_id').lean() && captured === token) await abandon();
    }
    if (write && !leased) throw fail('The accountant is running in another copy of the app. Close that one, or wait a minute.', 409, 'ACCOUNTANT_ELSEWHERE');
  }
  async function history(user, { before = null, after = null, limit = 80 } = {}) {
    await forUser(user);
    const filter = { agentId: agent._id }, size = Math.max(1, Math.min(300, Number(limit) || 80));
    if (Number(after) > 0) return (await Messages.find({ ...filter, seq: { $gt: Number(after) } }).sort({ seq: 1 }).limit(300).lean()).map(view);
    if (Number(before) > 0) filter.seq = { $lt: Number(before) };
    return (await Messages.find(filter).sort({ seq: -1 }).limit(size).lean()).reverse().map(view);
  }
  async function send(user, { id, text } = {}) {
    await forUser(user, { write: true });
    if (typeof text !== 'string' || !text.trim() || text.length > 50000) throw fail('Write a message first.');
    if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) throw fail('The message needs its own id.');
    if (!agent.enabled) throw fail('The accountant is turned off. Turn it on in its settings first.', 409, 'ACCOUNTANT_OFF');
    const known = await Messages.findById(id).lean();
    if (known) { if (known.agentId !== agent._id || known.kind !== 'owner') throw fail('That id is already used.', 409); return view(known); }
    const row = await inOrder(() => insert('owner', text.trim(), { _id: id, delivered: false, turnId: null }));
    await tryAgain();
    if (run && !run.stopped && run.kind !== 'owner') { run.kind = 'owner'; clearTimeout(run.wrapUp); if (agent.turn) await update({ 'turn.kind': 'owner' }); }
    if (run?.session && !run.stopped) pass(row); else void tick();
    return view(row);
  }
  // The owner is here: try a program that failed lately again at once, except one whose plan is used up.
  async function tryAgain() {
    const set = Object.fromEntries(Object.keys(PROGRAMS).filter(e => later(known(e).until) && known(e).why?.code !== 'limit').map(e => ['engines.' + e + '.until', null]));
    if (Object.keys(set).length) await update(set);
  }
  async function halt() {
    stopGeneration++; stopping++;
    const active = run;
    if (active) active.stopped = true;
    if (recovering) recovering.stopped = true;
    recoveryRetryAt = null;
    tools?.shut();
    try {
      await inOrder(async () => {
        const current = await Agents.findOne(owned()).select('seq').lean();
        if (!current) throw unavailable();
        // Stop survives a crash before either the provider exits or messages are cancelled.
        const stopThrough = current.seq, stoppedAt = new Date(now());
        await update({ turn: null, stoppedAt, stopThrough, next: stoppedNext() });
        const filter = { agentId: agent._id, seq: { $lte: stopThrough }, kind: 'owner', delivered: false, cancelled: { $ne: true } };
        const pending = await Messages.find(filter).lean();
        await Messages.updateMany(filter, { $set: { cancelled: true } });
        for (const row of pending) emit('message', view({ ...row, cancelled: true }));
      });
    } finally { stopping--; active?.session?.interrupt(); }
  }
  const stoppedNext = () => ({ at: new Date(now() + agent.paceMinutes * MINUTE), why: 'Choose other work after you stopped the last piece', by: 'app', stopped: true });
  async function stop(user) {
    await forUser(user, { write: true });
    await halt(); await publish();
    return state();
  }
  async function configure(user, input = {}) {
    await forUser(user, { write: true });
    const set = {}, whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
    for (const [name, value] of Object.entries(input)) {
      if (['enabled', 'continuing'].includes(name) && typeof value === 'boolean') set[name] = value;
      else if (name === 'paceMinutes' && whole(value, 5, 1440)) set[name] = value;
      else if (name === 'reservePercent' && whole(value, 10, 100)) set[name] = value;
      else if (name === 'model' && MODELS.includes(value) || name === 'backupModel' && (value === '' || MODELS.includes(value))) set[name] = value;
      else if (['effort', 'backupEffort'].includes(name) && EFFORTS.includes(value)) set[name] = value;
      else if (name === 'instructions' && typeof value === 'string' && value.length <= 20000) set[name] = value;
      else throw fail('That setting or value is not available: ' + name + '.');
    }
    if (set.continuing === true && !agent.continuing || set.enabled === true && !agent.enabled) set.next = { why: '', ...(agent.next || {}), at: new Date(now()), by: ['restart', 'resume'].includes(agent.next?.by) ? agent.next.by : 'app' };
    else if (set.paceMinutes && agent.next?.by === 'pace') set.next = { ...agent.next, at: new Date(Math.min(new Date(agent.next.at).getTime(), now() + set.paceMinutes * MINUTE)) };
    await update(set);
    if ((run || recovering) && (set.enabled === false || set.continuing === false && SELF.includes((run || recovering).kind))) await halt();
    void tick(); await publish();
    return state();
  }
  // "Start now" and "Try again".
  async function wake(user) {
    await forUser(user, { write: true });
    if (!run && !stopping) {
      const fence = stopFence(), generation = stopGeneration;
      await tryAgain();
      if (generation === stopGeneration && !run) {
        await update({ next: { ...(agent.next || {}), at: new Date(now()), by: ['restart', 'resume'].includes(agent.next?.by) ? 'restart' : 'owner' } }, {}, { ...fence, turn: null, enabled: true });
        void tick();
      }
    }
    return state();
  }

  function start() {
    if (timer || closed) return;
    timer = setInterval(() => void tick(), 5000); timer.unref?.();
    void tick();
  }
  async function close() {
    if (closed) return; closed = true;
    clearInterval(timer);
    const active = run;
    tools?.close(); await active?.session?.kill(); await browser?.stop().catch(() => {}); await writing;
    if (leased) await Agents.updateOne({ _id: agent._id, 'lease.token': token }, { $set: { lease: null } }).catch(() => {});
    leased = false;
  }
  return {
    start, close, tick, health, history, send, stop, configure, wake,
    // Synchronous decision: close() sets closed before yielding, so another tick
    // cannot claim a turn between this check and a supervised reload.
    closeIfIdle: () => closed || run || recovering || ticking ? false : close(),
    ownsMonitorLease: candidate => Boolean(leased && !closed && !disconnected && agent?.enabled && agent.continuing &&
      agent._id === candidate?._id && agent.connectionId === candidate.connectionId && candidate.lease?.token === token &&
      new Date(candidate.lease.expiresAt).getTime() > now()),
    state: async user => { await forUser(user); return state(); },
    changes: async (user, query) => { await forUser(user); if (!broker) return []; return broker.changes(query); },
    bankAccounts: async user => { await forUser(user); return book().bankFirst(); },
    bankAccount: async (user, accountId) => { await forUser(user); return book().months(accountId); },
    bankLines: async (user, accountId, query) => { await forUser(user); return book().lines(accountId, query); },
    bankDocument: async (user, accountId, month, kind) => { await forUser(user); return book().document(accountId, month, kind); },
    subscribe: async (user, listener) => { await forUser(user); events.on('event', listener); return () => events.off('event', listener); },
  };
}

let singleton = null, cache = null;
const getAccountantService = () => singleton ||= createAccountantService();
// The previous accountant steps aside for a company this one runs. No row yet means this one is about to start.
async function accountantInCharge({ environment, realmId }) {
  if (cache && cache.key === environment + realmId && Date.now() - cache.at < 5000) return cache.value;
  const row = await require('../models/AccountantAgent').findOne({ environment, realmId }).select('enabled').lean();
  cache = { key: environment + realmId, at: Date.now(), value: row ? row.enabled !== false : true };
  return cache.value;
}
// The last known answer, for code that cannot wait.
const accountantActive = () => cache ? cache.value : true;
module.exports = { accountantActive, createAccountantService, getAccountantService, accountantInCharge, describeStep, MODELS, EFFORTS };
