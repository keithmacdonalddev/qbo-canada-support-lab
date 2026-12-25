'use strict';
// One accountant per connected company: its session, settings and current state.
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  _id: { type: String, required: true }, // environment:realmId
  environment: { type: String, required: true, immutable: true, enum: ['sandbox', 'production'] },
  realmId: { type: String, required: true, immutable: true },
  connectionId: { type: String, required: true },
  ownerId: { type: String, required: true },
  // Off hands the company back to the previous accountant.
  enabled: { type: Boolean, default: true },
  // Continues by itself between the owner's messages.
  continuing: { type: Boolean, default: true },
  paceMinutes: { type: Number, default: 30, min: 5, max: 1440 },
  reservePercent: { type: Number, default: 80, min: 10, max: 100 },
  model: { type: String, default: 'gpt-6.3-astra' },
  effort: { type: String, default: 'medium' },
  // Takes over while the first choice cannot work. Empty: no backup.
  backupModel: { type: String, default: 'claude-opus-5-6' },
  backupEffort: { type: String, default: 'high' },
  instructions: { type: String, default: '', maxlength: 20000 },
  // Per program (codex, claude): { sessionId, usage: { at, windows }, until, why, failures }
  engines: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
  lastEngine: { type: String, default: null },
  seq: { type: Number, default: 0 },
  // A stop is durable even if the provider or database goes away during cancellation.
  stopThrough: { type: Number, default: 0 },
  stoppedAt: { type: Date, default: null },
  mirror: { type: mongoose.Schema.Types.Mixed, default: null },
  next: { type: mongoose.Schema.Types.Mixed, default: null }, // { at, why, by }
  turn: { type: mongoose.Schema.Types.Mixed, default: null }, // { id, kind, startedAt }
  child: { type: mongoose.Schema.Types.Mixed, default: null }, // { pid, startedMs } of the running session
  lease: { type: mongoose.Schema.Types.Mixed, default: null }, // { token, pid, expiresAt }
}, { timestamps: true, minimize: false, versionKey: false });
module.exports = mongoose.model('AccountantAgent', schema);
