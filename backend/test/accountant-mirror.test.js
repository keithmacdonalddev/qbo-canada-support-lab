'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mirrorStatus, syncBudget, syncWithoutMonitor } = require('../src/accountant-agent/mirror-status');
const { createBusinessAgentStore } = require('../src/modules/business-agent-store');
const { ENTITIES } = require('../src/modules/business-agent-sync');

const scope = { environment: 'sandbox', realmId: '123', connectionId: 'a'.repeat(24) };
const ownerId = 'b'.repeat(24), clock = Date.parse('2026-12-25T12:00:00Z');
const query = value => ({
  select() { return this; }, sort() { return this; }, limit() { return this; }, maxTimeMS() { return this; },
  lean: async () => structuredClone(value), then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
});
function fixture() {
  const agent = { _id: 'sandbox:123', ...scope, ownerId, enabled: true, continuing: true,
    lease: { token: 'owner', pid: process.pid, expiresAt: new Date(clock + 60000) } };
  const f = { agent, accesses: 0, ticks: [], saved: 0, requests: 500, legacy: null };
  f.Agents = {
    findOne(filter) { assert.deepEqual(filter, scope); return query(f.legacy); },
    exists(filter) {
      if (filter.connectionId) { assert.deepEqual(filter, scope); return query(f.legacy); }
      assert.deepEqual(filter, { environment: 'sandbox', realmId: '123', ownerId, 'settings.monitoring': false });
      return query(f.stopped);
    },
  };
  const held = filter => {
    assert.equal(filter.enabled, true); assert.equal(filter.continuing, true);
    assert.equal(filter['lease.pid'], process.pid); assert.equal(+filter['lease.expiresAt'].$gt, clock);
    return agent.enabled && agent.continuing && agent.lease.expiresAt > clock && agent.lease.pid === process.pid;
  };
  const mine = filter => {
    for (const [key, value] of Object.entries({ ...scope, ownerId, _id: agent._id })) assert.equal(filter[key], value);
    return held(filter) && agent.lease.token === filter['lease.token'];
  };
  f.Changes = { exists(filter) {
    assert.deepEqual(filter, { ...scope, ownerId, status: 'saved' });
    return query(f.newSave);
  } };
  f.Accountants = {
    findOne: filter => query(held(filter) ? agent : null), exists: filter => query(mine(filter)),
    async updateOne(filter, update) {
      if (!mine(filter)) return { matchedCount: 0 };
      assert.deepEqual(Object.keys(update.$set), ['mirror']);
      agent.mirror = structuredClone(update.$set.mirror); f.saved++;
      return { matchedCount: 1 };
    },
  };
  f.meter = { summary: async target => {
    assert.deepEqual(target, scope);
    const today = { attempts: { read: 0, report: 0, query: 0, sync: 8 } };
    return { persisted: true, today, month: { attempts: { ...today.attempts, sync: f.requests } } };
  } };
  f.run = () => syncWithoutMonitor({
    models: f, ownsLease: candidate => !f.lostLocalLease && candidate.lease.token === 'owner', now: () => clock, signal: new AbortController().signal, meter: f.meter,
    accessFor(identity) {
      assert.deepEqual(identity, { actorId: ownerId, ownerId });
      return {
        async authorize(target, action) { assert.deepEqual(target, scope); assert.equal(action, 'operations.read'); f.accesses++; },
        async resolveClient() { if (f.disconnected) throw Error('private upstream error'); return {}; },
      };
    },
    makeSync(options) {
      return { async tick(args) {
        f.ticks.push(args.maxRequests);
        assert.equal(options.Changes, f.Changes); assert.equal(options.ownerId, ownerId);
        f.loaded = await options.loadState();
        f.beforeSave?.();
        await options.saveState({ version: 1, sources: {} });
        return { status: 'catching-up' };
      } };
    },
  });
  return f;
}

test('only the continuing accountant with a live lease can replace an absent monitor', async () => {
  for (const setup of [
    f => { f.lostLocalLease = true; }, f => { f.agent.enabled = false; }, f => { f.agent.continuing = false; },
    f => { f.agent.lease.expiresAt = new Date(clock); }, f => { f.agent.lease.pid++; },
    f => { f.legacy = { settings: { monitoring: true } }; }, f => { f.stopped = true; },
  ]) {
    const f = fixture(); setup(f); await f.run();
    assert.equal(f.accesses, 0); assert.equal(f.saved, 0); assert.deepEqual(f.ticks, []);
  }
  const f = fixture(); f.agent.mirror = { connectionId: 'old', sync: { old: true }, nextSyncAt: new Date(clock + 60000) };
  await f.run(); await f.run();
  assert.equal(f.loaded, undefined); assert.deepEqual(f.ticks, [12]); assert.equal(f.saved, 2);
  assert.equal(f.agent.mirror.connectionId, scope.connectionId); assert.equal(+f.agent.mirror.nextSyncAt, clock + 5000);
  f.agent.mirror.nextSyncAt = new Date(clock); await f.run();
  assert.deepEqual(f.loaded, { version: 1, sources: {} });
});
test('fallback cannot save progress after an owner pause, lease loss, or legacy activation', async () => {
  for (const mutate of [f => { f.lostLocalLease = true; }, f => { f.agent.continuing = false; }, f => { f.agent.lease.token = 'other'; }, f => { f.legacy = {}; }]) {
    const f = fixture(); f.beforeSave = () => mutate(f); await assert.rejects(f.run(), /lost ownership/); assert.equal(f.saved, 0);
  }
});
test('the monthly cap bounds each read slice and inaccessible meters hold sync', async () => {
  const f = fixture(); f.requests = 499999; await f.run(); assert.deepEqual(f.ticks, [1]);
  const full = fixture(); full.requests = 500000; await full.run();
  assert.deepEqual(full.ticks, []); assert.equal(+full.agent.mirror.nextSyncAt, clock + 60000);
  const failed = fixture(); failed.meter.summary = async () => { throw Error('unavailable'); };
  await failed.run(); assert.deepEqual(failed.ticks, []);
  assert.equal((await syncBudget(scope, failed.meter)).unavailable, true);
});
test('provider errors keep the last progress and defer another connection attempt', async () => {
  const f = fixture(); f.disconnected = true; f.agent.mirror = { connectionId: scope.connectionId, sync: { saved: true } };
  await assert.rejects(f.run()); await f.run();
  assert.equal(f.saved, 1); assert.equal(f.agent.mirror.sync.saved, true);
  assert.equal(f.agent.mirror.syncView.status, 'attention');
  assert.equal(JSON.stringify(f.agent.mirror).includes('private upstream error'), false);
});
test('owner sees scoped freshness, pending saves, expired sources and budget without private records', async () => {
  const f = fixture(), observed = new Date(clock - 1000).toISOString();
  f.legacy = { ownerId, settings: { monitoring: true, syncIntervalSeconds: 30 }, syncView: {
    status: 'current', company: { recent: ['private'] }, summaryAt: observed, lastSuccessAt: observed,
    sources: ENTITIES.map(entity => ({ entity, status: 'current', lastSuccessAt: observed, freshUntil: new Date(clock + 60000).toISOString() })),
  } };
  const view = await mirrorStatus(f.agent, clock, f);
  assert.equal(view.current, ENTITIES.length); assert.equal(view.status, 'current');
  assert.equal(view.observedAt, observed); assert.equal(view.budget.sync, 8);
  assert.equal(JSON.stringify(view).includes('private'), false);
  f.legacy.sync = { saves: { pending: { Invoice: { ids: ['private'] } } } };
  const interrupted = await mirrorStatus(f.agent, clock, f);
  assert.equal(interrupted.status, 'catching-up'); assert.equal(JSON.stringify(interrupted).includes('private'), false);
  delete f.legacy.sync;
  f.newSave = true; assert.equal((await mirrorStatus(f.agent, clock, f)).status, 'catching-up');
  f.newSave = false; assert.equal((await mirrorStatus(f.agent, clock + 60001, f)).status, 'stale');
  f.requests = 500000; assert.equal((await mirrorStatus(f.agent, clock, f)).status, 'budget');
  f.legacy.settings.monitoring = false; assert.equal((await mirrorStatus(f.agent, clock, f)).status, 'paused');
  f.legacy.ownerId = 'someone-else'; await assert.rejects(mirrorStatus(f.agent, clock, f), /different owner/);
});
test('scan and atomic claim both allow a missing wake or overdue sync but require monitoring and lease expiry', async () => {
  let scanned, claimed;
  const store = createBusinessAgentStore({ now: () => clock, connection: {}, transaction: async work => work({}),
    models: { Agents: { find(filter) { scanned = filter; return query([]); },
      findOneAndUpdate(filter) { claimed = filter; return query(null); } } } });
  await store.due(); await store.claim('agent', 'token', 60000);
  assert.deepEqual(claimed, { _id: 'agent', ...scanned });
  assert.equal(scanned['settings.monitoring'], true);
  assert.ok(scanned.$and[0].$or.some(q => q.nextWakeAt === null));
  assert.ok(scanned.$and[0].$or.some(q => +q.nextSyncAt?.$lte === clock));
  assert.deepEqual(scanned.$and[1].$or, [{ leaseToken: null }, { leaseExpiresAt: { $lte: new Date(clock) } }]);
});
