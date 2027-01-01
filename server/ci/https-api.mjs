// Only copied into the private bundle by the HTTPS job. No listener selector in index.ts.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, unlinkSync, lstatSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { PrismaClient } from '@prisma/client';
import { getSessionProfile } from '../dist/config.js';
import { createApp } from '../dist/app.js';
import { checkDirectory, listenUnix } from '../dist/socket.js';

async function start() {
  const { NODE_ENV, RUNTIME_DIRECTORY: dir, CREDENTIALS_DIRECTORY: credentials } = process.env;
  assert.ok(process.platform === 'linux' && NODE_ENV === 'test' && !process.env.DATABASE_URL);
  assert.ok(process.getuid() !== 0 && process.getgid() !== 0);
  assert.match(dir, /^\/run\/wtb-api-[0-9a-f]{20}$/);
  assert.equal(process.argv[1], join(process.cwd(), 'ci', 'https-api.mjs'));
  checkDirectory(dir);
  const url = readFileSync(join(credentials, 'database'), 'utf8');
  const id = dir.slice(-20);
  const config = getSessionProfile({
    NODE_ENV,
    WTB_AUTH_MODE: 'session',
    WTB_SESSION_ORIGIN: 'https://127.0.0.1',
    DATABASE_URL: url,
  });
  const target = new URL(url);
  assert.ok(
    !config.sqlite &&
      config.secure &&
      target.username === 'api_' + id &&
      target.pathname === '/wtb_test_' + id,
  );
  const db = new PrismaClient({ datasourceUrl: url });
  const [identity] =
    await db.$queryRaw`SELECT current_database()::text AS db,current_user::text AS role,current_setting('server_version_num') AS version,has_table_privilege(current_user,'public."Session"','DELETE') AS privileged`;
  assert.ok(
    identity.db === 'wtb_test_' + id &&
      identity.role === 'api_' + id &&
      identity.version === '180007' &&
      !identity.privileged,
  );
  const path = join(dir, 'api.sock');
  const dummy = () => {};
  const unsafe = join(dir, 'unsafe');
  mkdirSync(unsafe, { mode: 0o700 });
  assert.throws(() => checkDirectory(unsafe));
  rmdirSync(unsafe);
  assert.throws(() => checkDirectory('/run'));
  writeFileSync(path, 'fixture', { flag: 'wx', mode: 0o600 });
  await assert.rejects(listenUnix(dir, dummy), /Occupied/);
  assert.equal(readFileSync(path, 'utf8'), 'fixture');
  unlinkSync(path);
  const existing = createServer();
  existing.listen(path);
  await once(existing, 'listening');
  const ino = lstatSync(path).ino;
  await assert.rejects(listenUnix(dir, dummy), /Occupied/);
  assert.equal(lstatSync(path).ino, ino);
  await new Promise((resolve) => existing.close(resolve));
  const profile = Object.freeze({
    ...config,
    proxy: 'unix',
    origin: 'https://wtb.test:8443',
    host: 'wtb.test:8443',
  });
  const server = await listenUnix(dir, createApp(db, profile));
  process.once('SIGTERM', () => {
    server.close(() => void db.$disconnect());
    server.closeAllConnections();
  });
  writeFileSync(join(dir, 'ready'), 'ok', { flag: 'wx' });
}
start().catch(() => {
  console.error('Isolated socket startup failed');
  process.exit(1);
});
