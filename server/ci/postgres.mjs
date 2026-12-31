import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { PrismaClient } from '@prisma/client';

assert.equal(process.env.GITHUB_REF, 'refs/heads/test/prisma-security');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.ok(!process.env.DATABASE_URL && !existsSync('.env') && !existsSync('prisma/.env'));
const image =
  'postgres:18.7@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc';
const secret = () => randomBytes(32).toString('hex');
const id = randomBytes(10).toString('hex');
const user = 'ci_' + id,
  database = 'wtb_test_' + id,
  password = secret();
console.log('::add-mask::' + password);
const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    env: { ...process.env, POSTGRES_PASSWORD: password },
  }).trim();
const container = docker(
  'run',
  '--rm',
  '-d',
  '-p',
  '127.0.0.1::5432',
  '-e',
  'POSTGRES_PASSWORD',
  '-e',
  'POSTGRES_DB=' + database,
  '-e',
  'POSTGRES_USER=' + user,
  image,
);
assert.match(container, /^[a-f0-9]{64}$/);
let db, api;
try {
  const address = docker('port', container, '5432/tcp');
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  const url = 'postgresql://' + user + ':' + password + '@' + address + '/' + database;
  const parsed = new URL(url);
  assert.ok(
    parsed.hostname === '127.0.0.1' &&
      Number(parsed.port) > 1024 &&
      parsed.pathname === '/' + database &&
      parsed.username === user &&
      !parsed.search,
  );
  const sql = (q) => docker('exec', container, 'psql', '-U', user, '-d', database, '-AtX', '-c', q);
  for (let i = 0; i < 60; i++) {
    try {
      docker('exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', user, '-d', database);
      break;
    } catch {
      await wait(1000);
    }
  }
  const probe =
    "SELECT current_database() AS db, current_user::text AS usr, current_setting('server_version_num') AS ver, (SELECT count(*)::int FROM pg_tables WHERE schemaname='public') AS tables";
  assert.equal(sql(probe), [database, user, '180007', 0].join('|'));
  process.env.DATABASE_URL = url;
  db = new PrismaClient({ datasourceUrl: url });
  assert.deepEqual(await db.$queryRawUnsafe(probe), [
    { db: database, usr: user, ver: '180007', tables: 0 },
  ]);
  console.log('PostgreSQL 18.7: verified empty private container');
  const migrate = (...args) =>
    execFileSync('./node_modules/.bin/prisma', ['migrate', ...args], { stdio: 'inherit' });
  migrate('deploy');
  migrate('status');
  migrate(
    'diff',
    '--from-schema-datasource',
    'prisma/schema.prisma',
    '--to-schema-datamodel',
    'prisma/schema.prisma',
    '--exit-code',
  );
  const checksum = createHash('sha256')
    .update(readFileSync('prisma/migrations/0_init/migration.sql'))
    .digest('hex');
  assert.equal(
    sql(
      'SELECT migration_name,checksum,finished_at IS NOT NULL,rolled_back_at IS NULL FROM _prisma_migrations',
    ),
    '0_init|' + checksum + '|t|t',
  );
  assert.equal(
    sql(
      "SELECT count(*) FROM pg_constraint WHERE contype='f' AND convalidated AND connamespace='public'::regnamespace",
    ),
    '5',
  );
  console.log('Baseline checksum, status, drift and 5 validated FKs OK');
  const base = 'http://127.0.0.1:31917/api';
  api = spawn(process.execPath, ['dist/index.js'], {
    stdio: 'inherit',
    env: { ...process.env, PORT: '31917', NODE_ENV: 'test', JWT_SECRET: secret() },
  });
  for (let i = 0; i < 80; i++) {
    assert.equal(api.exitCode, null);
    try {
      if ((await fetch(base + '/health')).ok) break;
    } catch {}
    await wait(250);
  }
  async function call(method, path, status, token, data) {
    const r = await fetch(base + path, {
      method,
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(data),
    });
    assert.equal(r.status, status, method + ' ' + path + ' returned ' + r.status);
    if (status !== 204) return r.json();
  }
  async function account(name) {
    const credentials = { email: randomUUID() + '@example.invalid', password: secret() };
    const { user } = await call('POST', '/auth/register', 201, null, { name, ...credentials });
    await call('POST', '/auth/login', 401, null, { ...credentials, password: secret() });
    const login = () => call('POST', '/auth/login', 200, null, credentials);
    const session = await login();
    assert.equal(session.user.id, user.id);
    return { id: user.id, token: session.token, login };
  }
  const a = await account('Alice'),
    b = await account('Bob');
  const data = {
    title: 'Synthetic',
    description: 'Test',
    category: 'books',
    budget: '10',
    contact: 'test',
    location: 'lab',
    urgency: 'low',
  };
  await call('POST', '/ads', 401, null, data);
  await call('POST', '/ads', 401, 'invalid', data);
  const ad = await call('POST', '/ads', 201, a.token, { ...data, authorId: b.id });
  assert.equal(ad.authorId, a.id);
  const path = '/ads/' + ad.id;
  await call('PATCH', path + '/toggle', 403, b.token);
  await call('DELETE', path, 403, b.token);
  const [saved] = await call('GET', '/users/' + a.id + '/ads', 200);
  assert.equal(saved.id, ad.id);
  assert.equal(saved.isFulfilled, false);
  assert.equal((await call('PATCH', path + '/toggle', 200, a.token)).isFulfilled, true);
  console.log('Auth, ownership, cross-user PATCH/DELETE denied, CRUD OK');
  const review = { targetId: a.id, rating: 5, adId: ad.id, comment: 'Synthetic' };
  await call('POST', '/reviews', 400, a.token, review);
  const created = await call('POST', '/reviews', 201, b.token, review);
  const [read] = await call('GET', '/users/' + a.id + '/reviews', 200);
  assert.equal(read.id, created.id);
  assert.equal(read.authorId, b.id);
  await call('DELETE', path, 204, a.token);
  assert.equal(await db.ad.count(), 0);
  assert.equal((await db.review.findUniqueOrThrow({ where: { id: created.id } })).adId, null);
  const msg = { title: 'CI', message: 'Synthetic' };
  await assert.rejects(db.notification.create({ data: { ...msg, userId: randomUUID() } }), {
    code: 'P2003',
  });
  await assert.rejects(
    db.$transaction(async (tx) => {
      await tx.notification.create({ data: { ...msg, userId: a.id } });
      throw new Error('rollback marker');
    }),
    /rollback marker/,
  );
  assert.equal(await db.notification.count(), 0);
  await call('POST', '/notifications/broadcast', 403, b.token, msg);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: b.id }, data: { role: 'ADMIN' } });
  });
  const admin = await b.login();
  assert.equal((await call('POST', '/notifications/broadcast', 201, admin.token, msg)).count, 2);
  const [notice] = await call('GET', '/notifications/' + a.id, 200, a.token);
  await call('GET', '/notifications/' + b.id, 403, a.token);
  const other = await db.notification.findFirstOrThrow({ where: { userId: b.id } });
  await call('PATCH', '/notifications/' + other.id + '/read', 403, a.token);
  await call('PATCH', '/notifications/' + notice.id + '/read', 200, a.token);
  assert.equal(
    (await db.notification.findUniqueOrThrow({ where: { id: notice.id } })).isRead,
    true,
  );
  await db.ad.create({ data: { ...data, authorId: a.id } });
  await db.user.delete({ where: { id: a.id } });
  assert.equal(await db.review.count(), 0);
  assert.equal(await db.notification.count(), 1);
  assert.equal((await db.ad.findFirstOrThrow()).authorId, null);
  console.log('Reviews, notifications, transactions, FK rejection, CASCADE and SET NULL OK');
} finally {
  api?.kill();
  try {
    await db?.$disconnect();
  } finally {
    docker('rm', '-f', container);
  }
}
