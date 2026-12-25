'use strict';
// The conversation, and what the accountant did between messages.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  agentId: { type: String, required: true },
  seq: { type: Number, required: true },
  at: { type: Date, required: true },
  kind: { type: String, required: true, enum: ['owner', 'accountant', 'step', 'notice', 'wake'] },
  text: { type: String, default: '' },
  turnId: { type: String, default: null },
  // Owner messages: queued until the session has read them.
  delivered: { type: Boolean, default: undefined },
  // Stopped by the owner before it was read; it is not started later.
  cancelled: { type: Boolean, default: undefined },
  // Advice and the chief's disposition travel with their conversation entry.
  specialist: { type: mongoose.Schema.Types.Mixed, default: undefined },
  // Steps: { tool, label, detail, result, ok, ms }
  step: { type: mongoose.Schema.Types.Mixed, default: undefined },
  expiresAt: { type: Date, default: undefined },
}, { versionKey: false, minimize: false });
schema.index({ agentId: 1, seq: 1 }, { unique: true });
schema.index({ agentId: 1, kind: 1, delivered: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = mongoose.model('AccountantMessage', schema);
