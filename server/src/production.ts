import type { PrismaClient } from '@prisma/client';
import { lifecycle } from './lifecycle.js';
import { directory, loadCredential, productionProfile } from './production-profile.js';
import { preflight } from './production-preflight.js';
import { listenUnix } from './socket.js';

// No environment variable, CLI option or exported adapter can enable the listener.
// Removing this interlock AND wiring index.ts requires separate release approval.
function productionGate(): void {
  throw new Error('Production Session listener pending acceptance');
}

// Future call site: the production branch of index.ts, before test configuration.
export async function startProduction() {
  let db: PrismaClient | undefined;
  let handler: import('node:http').RequestListener | undefined;
  const failure = (stage: string) => {
    process.exitCode = 1;
    console.error('Session service failure: ' + stage);
  };
  const service = lifecycle({
    async prepare() {
      productionGate();
      const profile = productionProfile(process.env);
      const datasourceUrl = loadCredential();
      const { PrismaClient } = await import('@prisma/client');
      db = new PrismaClient({ datasourceUrl, log: [], errorFormat: 'minimal' });
      await preflight(db);
      const { createApp } = await import('./app.js');
      handler = createApp(db, profile);
    },
    async bind() {
      if (!handler) throw new Error('Not prepared');
      return listenUnix(directory, handler);
    },
    async disconnect() {
      try {
        await db?.$disconnect();
      } finally {
        detach();
      }
    },
    failure,
    terminate: () => process.exit(1),
  });
  const stop = () => void service.stop();
  const fatal = () => {
    failure('fatal');
    stop();
  };
  const detach = () => {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
    process.off('uncaughtException', fatal);
    process.off('unhandledRejection', fatal);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  process.on('uncaughtException', fatal);
  process.on('unhandledRejection', fatal);
  const timeout = setTimeout(() => {
    failure('startup timeout');
    stop();
  }, 15000);
  try {
    await service.start();
  } catch {
    throw new Error('Session service unavailable');
  } finally {
    clearTimeout(timeout);
  }
}
