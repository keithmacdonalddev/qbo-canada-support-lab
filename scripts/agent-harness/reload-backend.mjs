#!/usr/bin/env node
// Reload the dev backend after a coherent batch of backend/src edits, without cutting off an
// accountant review. nodemon watches only backend/reload.trigger (backend/nodemon.json), so saving
// source files no longer restarts the server; this script waits until no accountant review is
// running (up to --max-wait minutes, default 15), then touches the trigger.
// Usage: node scripts/agent-harness/reload-backend.mjs [--max-wait 15] [--now]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'backend', 'package.json'));
const args = process.argv.slice(2);
const now = args.includes('--now');
const maxWait = args.includes('--max-wait') ? Number(args[args.indexOf('--max-wait') + 1]) : 15;
const trigger = path.join(root, 'backend', 'reload.trigger');

async function reviewRunning() {
  require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
  const mongoose = require('mongoose');
  const options = { projection: { _id: 1 }, maxTimeMS: 3000 };
  if (mongoose.connection.readyState !== 1) {
    require('./src/modules/storage-target').configureDatabaseDns();
    await mongoose.connect(require('./src/config').mongoUri, { serverSelectionTimeoutMS: 5000, socketTimeoutMS: 5000 });
  }
  // The accountant's working session (it also picks up again by itself if it is cut off).
  if (await mongoose.connection.db.collection('accountantagents').findOne({ turn: { $ne: null }, 'lease.expiresAt': { $gte: new Date() } }, options)) return true;
  const recent = new Date(Date.now() - 20 * 60000);
  return Boolean(await mongoose.connection.db.collection('businessagentusages').findOne({ outcome: 'running', startedAt: { $gte: recent } }, options));
}

// A timeout or a failed check is never evidence that the accountant is idle.
export async function reloadWhenIdle({ busy, reload, clock = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), timeoutMs }) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw Error('Invalid wait time');
  const deadline = clock() + timeoutMs;
  while (clock() < deadline) {
    const running = await busy();
    const remaining = deadline - clock();
    if (remaining <= 0) break;
    if (running === false) {
      if (await busy() !== false) continue;
      if (clock() >= deadline) break;
      await reload();
      return true;
    }
    if (running !== true) throw Error('Accountant status unavailable');
    await sleep(Math.min(10000, remaining));
  }
  return false;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const reload = () => writeFileSync(trigger, new Date().toISOString() + '\n');
  try {
    if (now) reload();
    const completed = now || await reloadWhenIdle({ busy: reviewRunning, reload, timeoutMs: maxWait * 60000 });
    if (completed) console.log('Trigger written. Confirm the new backend process is healthy.');
    else {
      console.error('Timed out waiting for an idle accountant. Backend left running.');
      process.exitCode = 1;
    }
  } catch {
    console.error('Could not verify an idle accountant or write the reload trigger. Check the running app before retrying.');
    process.exitCode = 2;
  } finally {
    if (!now) await require('mongoose').disconnect().catch(() => {});
  }
}
