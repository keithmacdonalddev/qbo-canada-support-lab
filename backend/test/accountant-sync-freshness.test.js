'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createBusinessAgentService, publicSync } = require('../src/modules/business-agent-service');
const { createBusinessAgentSync } = require('../src/modules/business-agent-sync');
const { createBusinessAgentTools } = require('../src/modules/business-agent-tools');

const scope = { environment: 'sandbox', realmId: '123456', connectionId: 'a'.repeat(24) };
const entities = ['Invoice', 'Bill'];
const lastSeen = '2026-12-11T04:30:00.000Z';
const since = '2026-12-11T04:29:00.000Z';
const iso = ms => new Date(ms).toISOString();
const oldSources = () => entities.map(entity => ({
  entity, mode: 'cdc', phase: 'incremental', status: 'current', generation: 'initial-' + entity,
  startedAt: since, lastId: null, since, lastSuccessAt: lastSeen, everyMs: 300000,
  nextAt: iso(Date.parse(lastSeen) + 300000), freshUntil: iso(Date.parse(lastSeen) + 600000),
}));

function retainedWorker() {
  return {
    _id: 'b'.repeat(24), ownerId: 'c'.repeat(24), ...scope,
    settings: { monitoring: true, autonomous: true, syncIntervalSeconds: 30, specialists: [] },
    nextSyncAt: new Date(lastSeen), nextDecisionAt: new Date(lastSeen),
    sync: { version: 1, nextEntity: 0, homeCurrency: 'CAD', sources: Object.fromEntries(oldSources().map(s => [s.entity, s])) },
    syncView: { status: 'current', sources: oldSources(), lastSuccessAt: lastSeen, summaryAt: lastSeen,
      summaryFreshUntil: iso(Date.parse(lastSeen) + 600000) },
  };
}

function query(rows) {
  return {
    select() { return this; }, sort() { return this; }, limit() { return this; },
    maxTimeMS() { return this; }, lean: async () => rows,
  };
}

test('unpaid invoices and bills lose their current label when a retained sync expires during downtime', async () => {
  let clock = Date.parse(lastSeen);
  const row = retainedWorker();
  const Records = { find: filter => query([{ entity: filter.entity, qboId: '1', summary: { balanceCents: 800 } }]) };
  const tools = createBusinessAgentTools({
    row, scope, store: { models: { Records } }, guard: async () => {}, now: () => clock,
    readTools: { toolDefinitions: [] },
  });
  const obligations = async area => (await tools.execute('getObligations', { area })).data;
  assert.equal((await obligations('receivables')).provisional, false);
  clock += 600001;
  for (const area of ['receivables', 'payables']) {
    const result = await obligations(area);
    assert.equal(result.provisional, true);
    assert.equal(result.asOf, lastSeen);
    assert.equal(result.records[0].balanceCents, 800);
  }
  assert.equal(row.syncView.status, 'current', 'the stored view itself was not changed by a read');
  clock = Date.parse(lastSeen);
  row.syncView.sources.pop();
  assert.equal((await obligations('payables')).provisional, true, 'missing Bill source');
});

test('the monitor resumes after handover and retries partial CDC without losing voids or replaying a save', async () => {
  // Before the nightly reconciliation window, isolate the normal two-week catch-up.
  let clock = Date.parse('2026-12-25T04:30:00Z');
  const row = retainedWorker(), requests = [], authorizations = [];
  const records = [
    { ...scope, entity: 'Invoice', qboId: '1', record: { Id: '1', TotalAmt: 50 }, lastReadStartedAt: new Date(lastSeen) },
    // A different reader wins the race for this bill during the first CDC call.
    { ...scope, entity: 'Bill', qboId: '1', summary: {}, record: { Id: '1', TotalAmt: 60 }, lastReadStartedAt: new Date(clock + 1) },
    { ...scope, realmId: '654321', entity: 'Bill', qboId: '1', record: { Id: '1', TotalAmt: 75 } },
  ];
  const matches = (r, filter) => ['environment', 'realmId', 'connectionId', 'entity', 'qboId']
    .every(key => filter[key] === undefined || filter[key] === r[key]);
  const visible = () => records.filter(r => matches(r, scope) && !r.deleted);
  const Records = {
    async bulkWrite(ops) {
      for (const { updateOne: { filter, update, upsert } } of ops) {
        for (const key of Object.keys(scope)) assert.equal(filter[key], scope[key]);
        const existing = records.find(r => matches(r, filter));
        if (existing && existing.lastReadStartedAt > filter.$or[0].lastReadStartedAt.$lte) {
          throw Object.assign(new Error('a newer scoped observation exists'), { code: 11000 });
        }
        if (existing) Object.assign(existing, update.$set);
        else if (upsert) records.push({ ...update.$setOnInsert, ...update.$set });
      }
    },
    aggregate: () => ({ option: async () => entities.map(entity => ({
      _id: entity, records: visible().filter(r => r.entity === entity).length,
    })) }),
    find: () => query(visible()),
  };
  const client = {
    query: async () => assert.fail('unexpected full read'),
    async apiCall(method, endpoint, body, retry, authRetry, control) {
      await control.beforeAttempt();
      requests.push({ method, endpoint, body });
      return { time: iso(clock), CDCResponse: [{ QueryResponse: [
        { Invoice: [{ Id: '1', TotalAmt: 0, Balance: 0, PrivateNote: 'Voided' }, { Id: '2', TotalAmt: 15, Balance: 15 }] },
        { Bill: [{ Id: '1', sparse: true, status: 'Deleted' }] },
      ] }] };
    },
  };
  const store = {
    models: { Records, Calendars: { findOne: () => query(null) } },
    claim: async () => structuredClone(row), current: async () => structuredClone(row),
    update: async (_, token, changes) => structuredClone(Object.assign(row, changes)),
    release: async (_, token, changes) => Object.assign(row, changes),
  };
  async function wake() {
    const service = createBusinessAgentService({
      now: () => clock, store, accountantInCharge: async () => true, bankingLoop: { close() {} },
      usage: {}, execution: {}, engine: {}, requestMeter: {}, resolveContext: async () => ({}),
      accessFor: () => ({
        resolveClient: async () => client,
        authorize: async (company, action) => authorizations.push({ company, action }),
      }),
      createSync: options => createBusinessAgentSync({ ...options, entities, assertClient: () => {} }),
    });
    try { await service._worker(row._id, new AbortController()); }
    finally { service.close(); }
  }

  assert.equal(publicSync(row, clock).status, 'stale');
  await wake();
  assert.equal(row.syncView.status, 'attention');
  for (const entity of entities) assert.equal(row.sync.sources[entity].since, since);
  assert.equal(records[1].record.TotalAmt, 60, 'the older response cannot overwrite the later read');
  assert.equal(records[3].qboId, '2', 'the first source was persisted before the conflict');

  clock += 31000;
  await wake();
  assert.equal(row.syncView.status, 'current');
  assert.equal(row.syncView.company.counts.records, 2);
  assert.equal(records.length, 4, 'retry updated the same rows');
  assert.equal(records[0].deleted, false);
  assert.equal(records[0].record.TotalAmt, 0);
  assert.equal(records[1].deleted, true);
  assert.equal(records[2].record.TotalAmt, 75);
  assert.equal(records[2].deleted, undefined);
  for (const entity of entities) assert.ok(row.sync.sources[entity].since > since);
  assert.equal(+row.nextWakeAt, +row.nextSyncAt, 'the legacy model review stays handed over');
  assert.ok(+row.nextWakeAt > clock);
  assert.ok(authorizations.length > 0);
  for (const auth of authorizations) assert.deepEqual(auth, { company: scope, action: 'operations.read' });
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.method, 'GET');
    assert.equal(request.body, undefined);
    assert.match(request.endpoint, /^cdc[?]/);
    const params = new URLSearchParams(request.endpoint.split('?')[1]);
    assert.equal(params.get('entities'), 'Invoice,Bill');
    assert.equal(params.get('changedSince'), since);
  }
});
