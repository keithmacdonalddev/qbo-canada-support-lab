const http = require('node:http');
const { once } = require('node:events');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const connectDB = require('./config/database');
const config = require('./config/index');
const { createApp } = require('./app');

async function runMaintenance() {
  if (config.features.legacyStartupMaintenance) {
    const { seedIssuePacks } = require('./modules/issuepack-seeder');
    await seedIssuePacks();

    const GenerationRun = require('./models/GenerationRun');
    const SeedRun = require('./models/SeedRun');
    const IssuePackRun = require('./models/IssuePackRun');
    const AIPlan = require('./models/AIPlan');
    const [staleGenRuns, staleSeedRuns, stalePackRuns, stalePlans] = await Promise.all([
      GenerationRun.updateMany(
        { status: 'in_progress', executionVersion: { $exists: false } },
        { $set: { status: 'failed', completedAt: new Date(), 'progress.phase': 'error', 'progress.detail': 'Server restarted — job interrupted' } }
      ),
      SeedRun.updateMany(
        { status: 'in_progress' },
        { $set: { status: 'failed', completedAt: new Date(), 'progress.phase': 'error', 'progress.detail': 'Server restarted — job interrupted' } }
      ),
      IssuePackRun.updateMany(
        { status: 'in_progress' },
        { $set: { status: 'failed', completedAt: new Date() } }
      ),
      AIPlan.updateMany(
        { status: 'executing' },
        { $set: { status: 'failed', completedAt: new Date() } }
      ),
    ]);
    const recovered = staleGenRuns.modifiedCount + staleSeedRuns.modifiedCount + stalePackRuns.modifiedCount + stalePlans.modifiedCount;
    if (recovered > 0) console.log(`[startup] Recovered ${recovered} stale in_progress job(s)`);
  } else {
    console.log('[startup] Legacy issue-pack seeding and stale-run rewrites are disabled by server policy');
  }
}

function loadWorkers() {
  return {
    execution: require('./modules/business-execution-service').getBusinessExecutionService(),
    population: require('./modules/business-population-service').getBusinessPopulationService(),
    businessAgent: require('./modules/business-agent-service').getBusinessAgentService(),
    accountant: require('./accountant-agent/service').getAccountantService(),
  };
}

async function start({
  validate = require('./modules/auth-token').validateStartupSecurity,
  createServer = http.createServer,
  connect = connectDB,
  maintenance = runMaintenance,
  makeApp = createApp,
  workers = loadWorkers,
  meter = require('./modules/qbo-request-meter').getQboRequestMeter,
} = {}) {
  validate();
  // Keep the same socket throughout startup and normal operation. A second
  // launcher must lose the bind before it can touch MongoDB or start a job.
  let readyApp;
  let accountantClosing;
  const server = createServer((req, res) => {
    if (readyApp && !accountantClosing) return readyApp(req, res);
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
    res.end(JSON.stringify({ app: 'test-data-lab', status: accountantClosing ? 'stopping' : 'starting', accountant: accountantClosing ? 'offline' : 'starting' }));
  });
  server.listen({ host: config.host, port: config.port, exclusive: true });
  await once(server, 'listening');

  try {
    await connect();
    await maintenance();
    // Route composition registers the existing Mongoose models that the
    // business runtime requires. Keep HTTP gated until the workers are ready.
    const app = makeApp({ accountantHealth: () => server.accountantHealth?.()?.status });
    const { execution, population, businessAgent, accountant } = workers();
    server.closeAccountantIfIdle = () => (accountantClosing ||= accountant.closeIfIdle());
    server.accountantHealth = () => accountant.health();
    // HTTP close doesn't wait for async close listeners. Let the supervisor
    // await cleanup (including release of the accountant lease) before exit.
    const closeWorkers = [
      () => (accountantClosing ||= accountant.close()),
      async () => { businessAgent.close(); await businessAgent.drain(); },
      async () => { population.close(); await population.drain(); },
      async () => { execution.close(); await execution.idle(); },
    ];
    // Hold the port during supervised reload until dispatched jobs have recorded
    // their outcomes. The ordinary HTTP close path shares the same cleanup.
    let draining;
    server.drainWorkers = () => draining ||= (async () => {
      const results = await Promise.allSettled(closeWorkers.map(async close => close()));
      // The meter batches in memory. Flush only after every producer drains.
      // Do not retry an increment after an ambiguous storage acknowledgement.
      try {
        const usage = meter();
        usage.close();
        try { if (usage.pendingSize()) await usage.flush(); } finally { usage.close(); }
        if (usage.pendingSize()) throw new Error('QuickBooks usage still pending at shutdown');
      } catch (reason) {
        console.error('[shutdown] Could not persist all metered request counts');
        results.push({ status: 'rejected', reason });
      }
      return results;
    })();
    server.workersClosed = new Promise(resolve => {
      server.once('close', () => resolve(server.drainWorkers()));
    });
    await execution.start();
    await population.startWorker();
    await businessAgent.start();
    await accountant.start();
    readyApp = app;
    console.log(`Server running on port ${config.port}`);
    return server;
  } catch (error) {
    // A later worker may fail after a sibling has already dispatched work.
    // Keep the port reserved while receipts settle, even during failed boot.
    readyApp = null;
    if (server.drainWorkers) {
      let timer;
      try {
        await Promise.race([
          server.drainWorkers(),
          new Promise(resolve => { timer = setTimeout(() => {
            console.error('[startup] Worker shutdown timed out. Check outstanding operations before retrying.');
            resolve();
          }, 120000); }),
        ]);
      } finally { clearTimeout(timer); }
    }
    server.close();
    throw error;
  }
}

if (require.main === module) {
  start().catch((error) => {
    console.error('[startup] Failed to start server:', error.message);
    // A connected database can otherwise keep a failed startup alive.
    process.exit(1);
  });
}

module.exports = { start };
