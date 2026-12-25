'use strict';
// Every change the accountant asked QuickBooks to make. Saved before it is sent, so an
// interrupted save is always known and can be repeated without creating a second record.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: { type: String, required: true }, // hash of company + key
  environment: { type: String, required: true, immutable: true },
  realmId: { type: String, required: true, immutable: true },
  connectionId: { type: String, required: true },
  ownerId: { type: String, required: true },
  key: { type: String, required: true, immutable: true },
  reason: { type: String, required: true },
  op: { type: String, required: true, enum: ['create', 'update', 'void', 'delete', 'attach'] },
  entity: { type: String, required: true },
  // What the accountant asked for, and the same thing as a fingerprint.
  input: { type: mongoose.Schema.Types.Mixed },
  inputHash: { type: String, required: true },
  allowRepeat: { type: Boolean, default: false },
  bankEventId: { type: String, default: null },
  // Exactly what goes to QuickBooks. A repeat sends these same bytes and requestid.
  attempt: { type: Number, default: 1 },
  requestId: { type: String, default: null },
  endpoint: { type: String, default: null },
  body: { type: String, default: null },
  before: { type: mongoose.Schema.Types.Mixed, default: null },
  status: { type: String, required: true, enum: ['preparing', 'sending', 'saved', 'refused', 'unknown'] },
  sends: { type: Number, default: 0 },
  sentAt: { type: Date, default: null },
  qboId: { type: String, default: null },
  record: { type: mongoose.Schema.Types.Mixed, default: null },
  httpStatus: { type: Number, default: null },
  intuitTid: { type: String, default: null },
  error: { type: String, default: null },
  history: { type: [mongoose.Schema.Types.Mixed], default: [] },
  summary: { type: String, default: '' },
  bankRunId: { type: String, default: null },
  turnId: { type: String, default: null },
  at: { type: Date, required: true },
}, { timestamps: true, minimize: false, versionKey: false });
schema.index({ environment: 1, realmId: 1, at: -1 });
schema.index({ environment: 1, realmId: 1, inputHash: 1, at: 1 });
schema.index({ environment: 1, realmId: 1, status: 1 });
// Bounded save pages in commit order, including timestamps shared by a batch.
schema.index({ environment: 1, realmId: 1, connectionId: 1, ownerId: 1, status: 1, updatedAt: 1, _id: 1 });
schema.index({ environment: 1, realmId: 1, bankEventId: 1 }, { sparse: true });
module.exports = mongoose.model('AccountantChange', schema);
