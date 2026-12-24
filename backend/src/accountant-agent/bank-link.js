'use strict';
// Tells the simulated bank about money the accountant moved in QuickBooks. The bank reads
// saved runs, so each saved record becomes a one-record run that points back to its change.
const C = require('../modules/bank-settlement-contract');
const CONTRACT = 'accountant-direct-v1';
const MONEY = ['Payment', 'SalesReceipt', 'Deposit', 'Invoice', 'RefundReceipt', 'Purchase', 'BillPayment', 'Transfer', 'CreditCardPayment', 'TaxPayment'];
const REF = 'record';
const runIdFor = changeId => C.hash({ kind: CONTRACT, changeId }).slice(0, 24);
const nameOf = entity => MONEY.find(name => name.toLowerCase() === String(entity).toLowerCase()) || null;
const movesMoney = row => row.status === 'saved' && row.op === 'create' && Boolean(nameOf(row.entity)) && !row.bankEventId && Boolean(row.record?.TxnDate);

function runFor(row) {
  const entity = nameOf(row.entity), request = JSON.parse(row.body);
  const items = { [REF]: { outcome: 'saved', complete: true, op: 'create', entity, qboId: row.qboId, request, record: row.record, attempt: 1 } };
  return {
    _id: runIdFor(row._id), contract: CONTRACT, environment: row.environment, realmId: row.realmId, connectionId: row.connectionId,
    ownerId: row.ownerId, actorId: row.ownerId, decisionKey: 'accountant:' + row._id, contentHash: C.hash({ changeId: row._id, request }), purpose: row.reason, day: row.record.TxnDate,
    plan: { operations: [{ ref: REF, op: 'create', entity, payload: request }] }, status: 'complete',
    batches: [{ index: 0, attempt: 1, requestId: row.requestId, state: 'answered', items: [{ bId: '1', ref: REF, entity, op: 'create', operation: 'create', payload: request }], transport: { outcome: 'saved', receiptId: row._id } }],
    items, owned: [{ key: entity + ':' + row.qboId, ref: REF, op: 'create' }],
    bankDelivery: { version: 1, status: 'pending', sourceHash: require('../modules/bank-instruction-service').acceptedSourceHash(items), queuedAt: new Date().toISOString(), attempts: 0, results: [] },
  };
}
// Used by the bank wherever it re-checks where a movement came from.
async function proveDirect({ scope, run, ref, session, Changes = require('../models/AccountantChange') }) {
  const refuse = message => { throw Object.assign(new Error(message), { status: 409, code: 'BANKING_INSTRUCTION_PROOF' }); };
  const item = run.items?.[ref], receiptId = run.batches?.[0]?.transport?.receiptId;
  let read = Changes.findOne({ _id: receiptId, environment: scope.environment, realmId: scope.realmId });
  if (session) read = read.session(session);
  const change = await read.maxTimeMS(3000).lean();
  if (!change || change.status !== 'saved' || change.op !== 'create') refuse('The accountant change behind this movement is unavailable.');
  if (String(run._id) !== runIdFor(change._id) || String(run.ownerId) !== String(change.ownerId) || String(run.connectionId) !== String(scope.connectionId)) refuse('This movement belongs to another change.');
  if (!item || item.qboId !== change.qboId || nameOf(change.entity) !== item.entity || C.hash(item.record) !== C.hash(change.record)) refuse('The saved record behind this movement changed.');
  const lineage = { runId: String(run._id), ref, batchIndex: 0, requestId: change.requestId, bId: '1', requestHash: C.hash({ body: change.body }), recordHash: C.hash(change.record), entity: item.entity, id: change.qboId, ownerId: String(run.ownerId), originalActorId: String(run.actorId), contract: CONTRACT };
  return { record: change.record, sent: run.batches[0].items[0], receipt: { _id: change._id }, source: { ...lineage, signature: C.hash(lineage), receiptId: change._id }, ref };
}

function createBankLink({ Runs = require('../models/GeneralWriteRun'), Changes = require('../models/AccountantChange'), service = null, now = () => Date.now() } = {}) {
  let bank = service;
  const bankService = () => bank ||= require('../modules/bank-instruction-service').createBankInstructionService();
  const boundOf = row => ({ scope: { environment: row.environment, realmId: row.realmId, connectionId: String(row.connectionId) }, ownerId: String(row.ownerId), actorId: String(row.ownerId) });
  async function deliver(row, { force = false } = {}) {
    if (!movesMoney(row)) return null;
    const run = runFor(row);
    try { await Runs.create(run); } catch (error) { if (error.code !== 11000) throw error; }
    if (!row.bankRunId) await Changes.updateOne({ _id: row._id }, { $set: { bankRunId: run._id } });
    const view = await bankService().deliver(boundOf(row), run._id, { force });
    return (view.results || []).map(r => ({ accountId: r.accountId || r.accountIds?.join(', ') || null, status: r.status, ...(r.reason ? { reason: r.reason } : {}) }));
  }
  // Anything a crash or a not-yet-synced account left behind.
  async function catchUp({ environment, realmId }) {
    const missing = await Changes.find({ environment, realmId, status: 'saved', op: 'create', bankRunId: null, bankEventId: null, entity: { $in: MONEY.flatMap(name => [name, name.toLowerCase()]) } }).sort({ at: 1 }).limit(50).lean();
    for (const row of missing.filter(movesMoney)) await deliver(row).catch(() => {});
    const waiting = await Runs.find({ environment, realmId, contract: CONTRACT, 'bankDelivery.status': { $in: ['pending', 'failed', 'held'] }, updatedAt: { $lt: new Date(now() - 60000) } }).sort({ updatedAt: 1 }).limit(25).lean();
    for (const run of waiting) await bankService().deliver(boundOf(run), String(run._id), { force: true }).catch(() => {});
    return { missing: missing.length, waiting: waiting.length };
  }
  return { deliver, catchUp };
}
module.exports = { createBankLink, proveDirect, runFor, movesMoney, runIdFor, CONTRACT };
