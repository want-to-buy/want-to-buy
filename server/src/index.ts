import { fileURLToPath } from 'node:url';

async function startHttpTest() {
  if (process.env.NODE_ENV !== 'test') throw new Error('Explicit test profile required');
  const { getSessionProfile } = await import('./config.js');
  // The normal entry point must never advertise a test database based on env alone.
  const isE2E =
    process.env.NODE_ENV === 'test' &&
    process.env.WTB_E2E === '1' &&
    process.argv[1] === fileURLToPath(new URL('../e2e-api.mjs', import.meta.url));
  const profile = getSessionProfile(process.env, isE2E);
  const { PrismaClient } = await import('@prisma/client');
  const { createApp } = await import('./app.js');
  const prisma = new PrismaClient();
  const PORT = profile.port;
  const app = createApp(prisma, profile, isE2E);
  const host = isE2E ? '127.0.0.2' : '127.0.0.1';
  const server = app.listen(PORT, host, () => {
    console.log(`🚀 Server running on http://${host}:${PORT}`);
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `❌ Порт ${PORT} уже используется. Остановите другой процесс или задайте PORT.`,
      );
    } else {
      console.error('❌ Не удалось запустить сервер');
    }
    process.exit(1);
  });

  process.on('unhandledRejection', () => {
    console.error('Session API error');
  });

  function shutdown() {
    console.log('Остановка сервера...');
    server.close(() => {
      prisma
        .$disconnect()
        .catch((e) => console.error('Ошибка при отключении Prisma:', e))
        .finally(() => process.exit(0));
    });
  }

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    try {
      const { startProduction } = await import('./production.js');
      await startProduction();
    } catch {
      process.exitCode = 1;
      console.error('Production startup refused');
    }
    return;
  }
  return startHttpTest();
}

// The isolated HTTP child imports this handle; production owns its own lifecycle.
export const server = await main();
