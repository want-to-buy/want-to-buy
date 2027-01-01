import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { getSessionProfile } from './config.js';
import { createApp } from './app.js';

// The normal entry point must never advertise a test database based on env alone.
const isE2E =
  process.env.NODE_ENV === 'test' &&
  process.env.WTB_E2E === '1' &&
  process.argv[1] === fileURLToPath(new URL('../e2e-api.mjs', import.meta.url));
const profile = getSessionProfile(process.env, isE2E);
// Do not accept traffic until the real TLS and Nginx topology is verified in 12.8.3.
if (profile.proxy) throw new Error('Production Session listener pending HTTPS acceptance');
const prisma = new PrismaClient();
const PORT = profile.port;
const app = createApp(prisma, profile, isE2E);
const host = isE2E ? '127.0.0.2' : '127.0.0.1';
export const server = app.listen(PORT, host, () => {
  console.log(`🚀 Server running on http://${host}:${PORT}`);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`❌ Порт ${PORT} уже используется. Остановите другой процесс или задайте PORT.`);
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
