import http from 'node:http';
import { createApp } from './app.js';
import { config } from './config.js';
import { initSockets } from './sockets/index.js';
import { prisma } from './db.js';
import { abortActiveTurns } from './services/agentRunner.js';

async function main() {
  if (config.seedDemo) {
    const { seedDemo } = await import('./seed.js');
    await seedDemo().catch((e) => console.warn('[seed] skipped:', e.message));
  }

  const app = createApp();
  const server = http.createServer(app);
  initSockets(server);

  server.listen(config.port, () => {
    console.log(`AACE server listening on :${config.port} (${config.nodeEnv})`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Shutting down (${signal})...`);
    // Stop accepting new work, then give in-flight agent turns a short window
    // to abort and persist whatever was already streamed.
    server.close(() => {});
    abortActiveTurns();
    await new Promise((r) => setTimeout(r, 1500));
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  // A single malformed async payload must not take the whole process down
  // (Node's default since v15 is crash-on-unhandled-rejection).
  process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection]', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[uncaughtException] exiting:', err);
    process.exit(1);
  });
}

main().catch((e) => {
  console.error('Fatal startup error:', e);
  process.exit(1);
});
