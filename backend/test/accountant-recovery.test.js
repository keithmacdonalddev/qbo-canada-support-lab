'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createQboBroker } = require('../src/accountant-agent/qbo-broker');

const START = Date.UTC(2026, 0, 10);
const EXPIRY = START + 12 * 3600000;
const input = { op: 'create', entity: 'Invoice', key: 'invoice-41', reason: 'Service', body: { DocNumber: '41' } };
const accepted = { status: 200, json: { Invoice: { Id: '501' } } };

// A single durable change, shared across broker restarts. All transport is in memory.
function fixture() {
  const scope = { environment: 'sandbox', realmId: '1234', ownerId: 'owner' };
  const f = { now: START, sent: [], reads: [], row: null, reply: null, wait: false };
  const query = value => ({ lean: async () => structuredClone(value) });
  const Changes = {
    findById: id => query(f.row?._id === id ? f.row : null),
    findOne: () => query(null), // no other keys in this fixture
    async create(doc) {
      assert.equal(f.row, null);
      f.row = { attempt: 1, sends: 0, history: [], ...structuredClone(doc) };
      return { toObject: () => structuredClone(f.row) };
    },
    findOneAndUpdate(filter, { $set, $inc = {}, $push = {} }) {
      f.beforeUpdate?.($set);
      const matches = Object.entries(filter).every(([key, value]) =>
        value?.$ne !== undefined ? f.row[key] !== value.$ne : f.row[key] === value);
      if (!matches) return query(null);
      Object.assign(f.row, structuredClone($set));
      for (const [key, n] of Object.entries($inc)) f.row[key] += n;
      for (const [key, value] of Object.entries($push)) f.row[key].push(structuredClone(value));
      return query(f.row);
    },
    async updateMany(filter) { assert.equal(filter.status, 'preparing'); assert.notEqual(f.row.status, 'preparing'); },
    find(filter) {
      const rows = filter.status === f.row.status ? [f.row] : [];
      return { sort: () => ({ limit: n => query(rows.slice(0, n)) }) };
    },
  };
  f.restart = () => createQboBroker({
    agent: () => scope, environment: () => scope.environment, Changes, now: () => f.now,
    Connections: { findOne: () => ({ sort: async () => ({ _id: 'connection', realmId: scope.realmId }) }) },
    createClient: () => ({
      realmId: scope.realmId, apiBase: 'https://example.invalid/v3/company/' + scope.realmId,
      ensureFreshToken: async () => {},
      oauthClient: { makeApiCall: async ({ url, body }) => {
        f.sent.push({ url, body });
        if (!f.reply) throw new Error('lost response');
        return f.reply;
      } },
      apiCall: async (method, path) => {
        f.reads.push([method, path.split('?')[0]]);
        return { [f.type || 'Invoice']: f.record };
      },
    }),
    slot: (_scope, work) => { f.now += f.queueMs || 0; return work(); },
    pause: async ms => { if (f.wait) f.now += ms; }, audit: async () => {},
  });
  f.api = f.restart();
  return f;
}

test('a missing or different lookup identity cannot redirect an update, void or deletion', async () => {
  for (const op of ['update', 'void', 'delete']) {
    for (const [type, record] of [['Invoice', { SyncToken: '0' }], ['Invoice', { Id: '502', SyncToken: '0' }], ['Bill', { Id: '501', SyncToken: '0' }]]) {
      const f = fixture();
      f.type = type;
      f.record = record;
      const result = await f.api.write({ ...input, op, id: '501' });
      assert.equal(result.status, 'refused');
      assert.deepEqual(f.reads, [['GET', 'invoice/501']]);
      assert.equal(f.sent.length, 0);
    }
  }
});

test('conflicting or mistyped settlement cannot reopen an unresolved key', async () => {
  const f = await unanswered();
  const count = f.sent.length;
  f.now = EXPIRY;
  for (const outcome of [{ notSaved: 'false' }, { id: '501', notSaved: true }, { id: ['501'] }]) {
    await assert.rejects(f.api.settle(input.key, outcome));
    assert.equal(f.row.status, 'unknown');
  }
  f.type = 'Bill';
  f.record = { Id: '501' };
  await assert.rejects(f.api.settle(input.key, { id: '501' }));
  assert.equal((await f.api.write(input)).status, 'unknown');
  assert.equal(f.sent.length, count);
  assert.equal((await f.api.settle(input.key, { notSaved: true })).status, 'refused');
});

test('another worker finishing the save during preparation or dispatch is never overwritten', async () => {
  for (const phase of ['preparation', 'dispatch']) {
    const f = fixture();
    f.beforeUpdate = changes => {
      if (phase === 'preparation' ? changes.endpoint : changes.status === 'sending') {
        Object.assign(f.row, { status: 'saved', qboId: '501', record: accepted.json.Invoice, sentAt: new Date(START), sends: 1 });
      }
    };
    const result = await f.api.write(input);
    assert.equal(result.status, 'saved');
    assert.equal(result.id, '501');
    assert.equal(f.row.status, 'saved');
    assert.equal(f.sent.length, 0);
  }
});

async function unanswered() {
  const f = fixture();
  assert.equal((await f.api.write(input)).status, 'unknown');
  assert.ok(f.sent.length > 0);
  return f;
}

test('an unanswered retry keeps the same request but never renews its twelve hours', async () => {
  const f = await unanswered();
  const count = f.sent.length;
  f.now = EXPIRY - 1;
  assert.equal((await f.api.write(input)).status, 'unknown');
  assert.ok(f.sent.length > count);
  assert.ok(new URL(f.sent[0].url).searchParams.get('requestid'));
  assert.equal(f.sent[0].body, JSON.stringify(input.body));
  for (const request of f.sent) assert.deepEqual(request, f.sent[0]);

  const before = f.sent.length;
  f.now = EXPIRY;
  f.reply = accepted;
  assert.equal((await f.api.write(input)).status, 'unknown');
  assert.equal(f.sent.length, before);
  f.row.status = 'sending';
  assert.equal(await f.restart().recover(), 1);
  assert.equal(f.row.status, 'unknown');
  assert.equal(f.sent.length, before);
});

test('a delay between attempts cannot carry an unanswered save past the deadline', async () => {
  const f = await unanswered();
  const count = f.sent.length;
  f.now = EXPIRY - 1;
  f.wait = true;
  assert.equal((await f.api.write(input)).status, 'unknown');
  assert.ok(f.now >= EXPIRY);
  assert.equal(f.sent.length, count + 1);
});

test('the request slot must still be inside the replay window when it opens', async () => {
  const f = await unanswered();
  const count = f.sent.length;
  f.now = EXPIRY - 1;
  f.queueMs = 1;
  f.reply = accepted;
  assert.equal((await f.api.write(input)).status, 'unknown');
  assert.ok(f.now >= EXPIRY);
  assert.equal(f.sent.length, count);
});

test('a clock reversal, invalid dates or missing request data prevent replay on retry and restart', async () => {
  for (const bad of [
    { at: new Date(START + 1) }, { sentAt: new Date(START + 1) },
    { at: new Date(NaN) }, { sentAt: new Date(NaN) }, { at: null }, { sentAt: null },
    { sentAt: new Date(START - 1) },
    { requestId: null }, { body: null }, { endpoint: null },
  ]) {
    const f = await unanswered();
    Object.assign(f.row, bad);
    f.reply = accepted;
    const count = f.sent.length;
    const field = Object.keys(bad)[0];
    assert.equal((await f.api.write(input)).status, 'unknown', field);
    assert.equal(f.sent.length, count, field);
    f.row.status = 'sending';
    assert.equal(await f.restart().recover(), 1, field);
    assert.equal(f.row.status, 'unknown', field);
    assert.equal(f.sent.length, count, field);
  }
});

test('an expired save can be confirmed by its record ID without sending it again', async () => {
  const f = await unanswered();
  const count = f.sent.length;
  f.now = EXPIRY;
  for (const record of [{}, { Id: '502' }]) {
    f.record = record;
    await assert.rejects(f.api.settle(input.key, { id: '501' }), { code: 'ACCOUNTANT_NOT_FOUND' });
    assert.equal(f.row.status, 'unknown');
  }
  f.record = { Id: '501' };
  assert.equal((await f.api.settle(input.key, { id: '501' })).id, '501');
  assert.deepEqual(f.reads.at(-1), ['GET', 'invoice/501']);
  assert.equal((await f.api.write(input)).repeated, true);
  assert.equal(f.sent.length, count);
});

test('a definite refusal allows a corrected attempt with its own ID and replay window', async () => {
  const f = fixture();
  f.reply = { status: 400 };
  assert.equal((await f.api.write(input)).status, 'refused');
  const corrected = { ...input, body: { DocNumber: '41A' } };
  f.now = EXPIRY + 1;
  f.reply = null;
  assert.equal((await f.api.write(corrected)).status, 'unknown');
  const retry = f.sent.at(-1);
  const requestId = ({ url }) => new URL(url).searchParams.get('requestid');
  assert.ok(requestId(retry));
  assert.notEqual(requestId(retry), requestId(f.sent[0]));
  assert.equal(retry.body, JSON.stringify(corrected.body));
  f.now += 60000;
  f.reply = accepted;
  assert.equal((await f.restart().write(corrected)).id, '501');
  assert.deepEqual(f.sent.at(-1), retry);
});
