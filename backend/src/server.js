import cluster from 'node:cluster';
import config from './config.js';
import { pool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { seed } from './db/seed.js';
import { createApp, logger } from './app.js';
import { runReminders } from './routes/events.js';
import { runListReminders } from './routes/lists.js';
import { runCheckinPurge, runAbsenceAlerts } from './routes/checkin.js';

async function prepareDatabase() {
  if (process.env.MIGRATE_ON_START !== 'false') {
    await migrate({ log: (m) => logger.info(m) });
    await seed({ log: (m) => logger.info(m) });
  }
}

/** One API process. With WEB_CONCURRENCY above 1 there are several, sharing the port. */
async function serve() {
  const app = createApp();
  const server = app.listen(config.port, () => logger.info(`NSTC Admin API listening on :${config.port} (${config.env}${cluster.isWorker ? `, process ${cluster.worker.id}` : ''})`));
  server.headersTimeout = 65_000;
  server.requestTimeout = 120_000;

  // Safe in every process: each reminder is claimed with FOR UPDATE SKIP LOCKED, so it is sent once.
  const timer = setInterval(() => {
    runReminders(logger).catch((err) => logger.error({ err }, 'reminder job failed'));
    // Official list deadlines: checked every 10 minutes; each reminder is claimed once in the database.
    runListReminders(logger).catch((err) => logger.error({ err }, 'list reminder job failed'));
    // Check-in scans older than the retention setting (at most once an hour).
    runCheckinPurge(logger).catch((err) => logger.error({ err }, 'check-in purge failed'));
    // Missed-training warnings (at most once an hour; each run of missed days is claimed once in the database).
    runAbsenceAlerts(logger).catch((err) => logger.error({ err }, 'missed-training warnings failed'));
  }, 60_000);

  const shutdown = (sig) => {
    logger.info(`${sig} received, shutting down`);
    clearInterval(timer);
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

/**
 * Node.js runs JavaScript on one processor core. WEB_CONCURRENCY starts that many API processes (normally one per
 * core) so all cores serve requests. Sessions live in the database, so any process can serve any user.
 */
async function supervise(count) {
  await prepareDatabase();
  await pool.end();
  let stopping = false;
  const start = () => cluster.fork({ MIGRATE_ON_START: 'false' });
  for (let i = 0; i < count; i += 1) start();
  cluster.on('exit', (worker, code, signal) => {
    if (stopping) { if (!Object.keys(cluster.workers).length) process.exit(0); return; }
    logger.error({ code, signal }, `API process ${worker.id} stopped; starting a new one`);
    setTimeout(start, 1000); // a short pause, so a process that cannot start does not restart in a tight loop
  });
  const shutdown = (sig) => {
    logger.info(`${sig} received, stopping ${count} API processes`);
    stopping = true;
    for (const w of Object.values(cluster.workers)) w.process.kill('SIGTERM');
    setTimeout(() => process.exit(1), 12_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const run = cluster.isPrimary && config.webConcurrency > 1
  ? supervise(config.webConcurrency)
  : (cluster.isPrimary ? prepareDatabase() : Promise.resolve()).then(serve);
run.catch((err) => { logger.fatal({ err }, 'failed to start'); process.exit(1); });
