'use strict';

const { requestBudget } = require('../modules/business-agent-cadence');
const { ENTITIES, createBusinessAgentSync } = require('../modules/business-agent-sync');
const { scoped } = require('../modules/qbo-write-contract');
const { runAsActor } = require('../modules/actor-context');
const { createBusinessRuntimeAccess } = require('../modules/business-runtime-access');

const time = value => new Date(value).getTime();
const iso = value => value && Number.isFinite(time(value)) ? new Date(value).toISOString() : null;

// The activity guard reserves the last part of the monthly allowance for sync
// and recovery. Only that full allowance, not the activity cap, stops these reads.
async function syncBudget(scope, meter) {
  const summary = await meter.summary(scope).catch(() => null);
  const { sync, meteredMonth, allowance, unavailable } = requestBudget(summary);
  const unknown = unavailable || summary.persisted === false || !Number.isSafeInteger(meteredMonth);
  return { sync, meteredMonth, allowance, unavailable: unknown, remaining: unknown ? 0 : Math.max(0, allowance - meteredMonth) };
}

async function monitorFor(Agents, scope, ownerId) {
  const row = await Agents.findOne(scope).select('ownerId settings.monitoring settings.syncIntervalSeconds syncView nextSyncAt sync.saves sync.summaryDirty sync.summaryError').maxTimeMS(3000).lean();
  if (row && String(row.ownerId) !== ownerId) throw new Error('The company monitor belongs to a different owner.');
  return row;
}

const priorStop = (Agents, { environment, realmId }, ownerId) =>
  Agents.exists({ environment, realmId, ownerId, 'settings.monitoring': false }).maxTimeMS(3000);

async function mirrorStatus(agent, clock, {
  Agents = require('../models/BusinessAgent'), Changes = require('../models/AccountantChange'),
  meter = require('../modules/qbo-request-meter').getQboRequestMeter(),
} = {}) {
  const scope = scoped(agent), ownerId = String(agent.ownerId);
  const monitor = await monitorFor(Agents, scope, ownerId);
  const paused = monitor ? !monitor.settings?.monitoring : !agent.enabled || !agent.continuing || await priorStop(Agents, scope, ownerId);
  const own = agent.mirror?.connectionId === scope.connectionId ? agent.mirror : null;
  const row = monitor || { ...own, settings: { monitoring: !paused } };
  const view = require('../modules/business-agent-service').publicSync(row, clock);
  const cursor = row.sync?.saves?.cursor;
  const waiting = await Changes.exists({ ...scope, ownerId, status: 'saved', ...(cursor ? { $or: [
    { updatedAt: { $gt: new Date(cursor.at) } }, { updatedAt: new Date(cursor.at), _id: { $gt: cursor.id } },
  ] } : {}) }).maxTimeMS(3000);
  const pending = Boolean(view.pending || waiting || row.sync?.saves?.more || Object.keys(row.sync?.saves?.pending || {}).length);
  const budget = await syncBudget(scope, meter);
  const current = ENTITIES.filter(name => view.sources?.some(s => s.entity === name && s.status === 'current'
    && !s.error && s.lastSuccessAt && time(s.lastSuccessAt) <= clock && time(s.freshUntil) >= clock)).length;
  let status = view.status;
  if (paused) status = 'paused';
  else if (budget.unavailable) status = 'unavailable';
  else if (!budget.remaining) status = 'budget';
  else if (status === 'initializing' || status === 'current' && pending) status = 'catching-up';
  else if (status === 'current' && (current !== ENTITIES.length || !view.summaryAt || time(view.summaryAt) > clock)) status = 'stale';
  return { status, current, total: ENTITIES.length, observedAt: iso(view.summaryAt), pending, nextSyncAt: paused ? null : iso(row.nextSyncAt), budget };
}

// An accountant can exist without an old BusinessAgent after a new connection.
// Use its own lease and private progress in that case. Never create a legacy
// monitor/grant, revive a stopped one, or run two cursors for the same scope.
async function syncWithoutMonitor({ models, now, signal, meter, accessFor = createBusinessRuntimeAccess, makeSync = createBusinessAgentSync,
  ownsLease = candidate => require('./service').getAccountantService().ownsMonitorLease(candidate),
}) {
  const { Agents, Accountants, Records, Changes } = models;
  const owned = () => ({ enabled: true, continuing: true, 'lease.pid': process.pid, 'lease.expiresAt': { $gt: new Date(now()) } });
  const agent = await Accountants.findOne(owned()).select('_id environment realmId connectionId ownerId lease mirror').maxTimeMS(3000).lean();
  if (!agent?.lease?.token || !ownsLease(agent)) return;
  const scope = scoped(agent), ownerId = String(agent.ownerId);
  const progress = agent.mirror?.connectionId === scope.connectionId ? agent.mirror : { connectionId: scope.connectionId };
  if (time(progress.nextSyncAt) > now()) return;
  const filter = () => ({ ...owned(), _id: agent._id, ...scope, ownerId, 'lease.token': agent.lease.token });
  const blocked = async () => await Agents.exists(scope).maxTimeMS(3000) || await priorStop(Agents, scope, ownerId);
  if (await blocked()) return;
  const access = accessFor({ ownerId, actorId: ownerId });
  const authorize = async () => {
    signal.throwIfAborted();
    await access.authorize(scope, 'operations.read', { signal });
    if (!ownsLease(agent) || await blocked() || !await Accountants.exists(filter()).maxTimeMS(3000)) throw new Error('Accountant sync lost ownership.');
    signal.throwIfAborted();
  };
  const save = async change => {
    await authorize();
    const next = { ...progress, ...change };
    const result = await Accountants.updateOne(filter(), { $set: { mirror: next } }, { timestamps: false });
    if (result.matchedCount !== 1) throw new Error('Accountant sync lost its lease.');
    Object.assign(progress, change);
  };
  await runAsActor(ownerId, async () => {
    await authorize();
    const budget = await syncBudget(scope, meter);
    if (!budget.remaining) return save({ nextSyncAt: new Date(now() + 60000) });
    try {
      const client = await access.resolveClient(scope, { signal });
      const sync = makeSync({ client, scope, ownerId, Changes, Records, signal, authorize, now,
        loadState: async () => progress.sync, saveState: sync => save({ sync }) });
      const syncView = await sync.tick({ maxRequests: Math.min(12, budget.remaining) });
      await save({ syncView, nextSyncAt: new Date(now() + (syncView.status === 'catching-up' ? 5000 : 30000)) });
    } catch (error) {
      if (!signal.aborted) await save({ syncView: { ...progress.syncView, status: 'attention' }, nextSyncAt: new Date(now() + 60000) });
      throw error;
    }
  });
}

module.exports = { mirrorStatus, syncBudget, syncWithoutMonitor };
