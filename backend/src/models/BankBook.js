'use strict';
// Bank accounts whose activity starts at the bank, the way most companies work: the bank has the
// line first, QuickBooks gets it from a feed file, and a statement closes each month.
const mongoose = require('mongoose');
const text = { type: String, required: true, immutable: true };
const account = new mongoose.Schema({
  _id: { type: String, required: true }, // environment:realm:QuickBooks account Id
  environment: text, realmId: text, accountId: text,
  name: { type: String, required: true },
  kind: { type: String, required: true, enum: ['bank', 'card'] },
  currency: text,
  openedOn: text,
  openingMinor: { type: Number, required: true, immutable: true }, // a card's is the amount owed
  lockedThrough: { type: String, default: null }, // end of the last month with an issued statement
  feeds: { type: [mongoose.Schema.Types.Mixed], default: [] }, // files made for QuickBooks: { from, to, rows, at }
  books: { type: mongoose.Schema.Types.Mixed, default: null }, // what QuickBooks showed when last checked
}, { timestamps: true, versionKey: false, minimize: false });
const line = new mongoose.Schema({
  _id: { type: String, required: true },
  account: text, // the account's _id
  ref: text,
  date: text,
  description: text,
  amountMinor: { type: Number, required: true, immutable: true }, // money in is positive; card charges are negative
  about: { type: String, default: '' }, // what it really was, never shown to QuickBooks
}, { timestamps: true, versionKey: false });
line.index({ account: 1, date: 1, _id: 1 });
module.exports = {
  Accounts: mongoose.models.BankBookAccount || mongoose.model('BankBookAccount', account),
  Lines: mongoose.models.BankBookLine || mongoose.model('BankBookLine', line),
};
