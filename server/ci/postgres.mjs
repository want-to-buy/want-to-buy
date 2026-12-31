import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const env = process.env;
assert.equal(env.GITHUB_ACTIONS, 'true');
assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(env.GITHUB_REPOSITORY, 'want-to-buy/want-to-buy');
assert.equal(env.GITHUB_WORKFLOW, 'CI');
assert.equal(process.versions.node.split('.')[0], '22');
assert.equal(process.cwd(), join(env.GITHUB_WORKSPACE, 'server'));
assert.ok(
  (env.GITHUB_EVENT_NAME === 'push' &&
    ['refs/heads/main', 'refs/heads/audit/local-baseline'].includes(env.GITHUB_REF)) ||
    (env.GITHUB_EVENT_NAME === 'pull_request' &&
      env.GITHUB_BASE_REF === 'main' &&
      /^refs\/pull\/\d+\/merge$/.test(env.GITHUB_REF)),
  'Unapproved event or ref',
);
assert.ok(
  !('DATABASE_URL' in env) && !['../.env', '.env', 'prisma/.env'].some((f) => existsSync(f)),
  'External database configuration refused',
);
assert.ok(!env.DOCKER_HOST && !env.DOCKER_CONTEXT, 'External Docker configuration refused');
const run = env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT;
assert.match(run, /^\d+-\d+$/);
if (process.argv[2] === '--preflight') process.exit(0);

const { PrismaClient, Prisma } = await import('@prisma/client');
assert.equal(Prisma.prismaVersion.client, '6.19.3');
assert.equal(JSON.parse(readFileSync('node_modules/prisma/package.json')).version, '6.19.3');

const migrations = readdirSync('prisma/migrations', { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const checksum = createHash('sha256')
      .update(readFileSync(join('prisma/migrations', entry.name, 'migration.sql')))
      .digest('hex');
    return [entry.name, checksum];
  })
  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
assert.equal(
  migrations.find(([name]) => name === '0_init')?.[1],
  '52ee65cb40ac016b7f40732d8e45786b1dd001b7cbbe949dfc26b0d37dbd0385',
);

const image =
  'postgres:18.7@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc';
function mask(value) {
  console.log('::add-mask::' + value);
  return value;
}
const secret = () => mask(randomBytes(32).toString('hex'));
const id = randomBytes(10).toString('hex');
const database = 'wtb_test_' + id,
  bootstrap = 'init_' + id,
  migrator = 'ddl_' + id,
  app = 'api_' + id;
const bootstrapPassword = secret(),
  ddlPassword = secret(),
  appPassword = secret();
function docker(args, options = {}) {
  return execFileSync('docker', ['--host=unix:///var/run/docker.sock', ...args], {
    encoding: 'utf8',
    timeout: 15000,
    killSignal: 'SIGKILL',
    ...options,
  }).trim();
}
let api, db, container;
const interrupted = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    interrupted.abort();
    api?.kill();
  });
}
async function ready(check, label, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    interrupted.signal.throwIfAborted();
    if (await check()) return;
    await wait(250);
  }
  throw new Error(label + ' readiness timed out');
}
async function stopApi() {
  if (!api?.pid || api.exitCode !== null || api.signalCode !== null) return;
  const exited = new Promise((resolve) => api.once('exit', resolve));
  api.kill('SIGTERM');
  const timer = setTimeout(() => api.kill('SIGKILL'), 3000);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}
try {
  const cid = docker(
    [
      'run',
      '-d',
      '--cidfile',
      join(env.RUNNER_TEMP, 'wtb-' + run + '.cid'),
      '--label',
      'wtb.ci=' + run,
      '-p',
      '127.0.0.1::5432',
      '-e',
      'POSTGRES_PASSWORD',
      '-e',
      'POSTGRES_DB=' + database,
      '-e',
      'POSTGRES_USER=' + bootstrap,
      image,
    ],
    { timeout: 120000, env: { ...env, POSTGRES_PASSWORD: bootstrapPassword } },
  );
  assert.match(cid, /^[a-f0-9]{64}$/);
  container = cid;
  const address = docker(['port', container, '5432/tcp']);
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  function connection(role, password) {
    const url = mask('postgresql://' + role + ':' + password + '@' + address + '/' + database);
    const parsed = new URL(url);
    assert.ok(
      parsed.hostname === '127.0.0.1' &&
        Number(parsed.port) > 1024 &&
        parsed.pathname === '/' + database &&
        parsed.username === role &&
        !parsed.search,
    );
    return url;
  }
  const ddlUrl = connection(migrator, ddlPassword);
  const appUrl = connection(app, appPassword);
  const sql = (input) =>
    docker(
      [
        'exec',
        '-i',
        container,
        'psql',
        '-U',
        bootstrap,
        '-d',
        database,
        '-AtX',
        '-v',
        'ON_ERROR_STOP=1',
      ],
      { input },
    );
  await ready(
    () => {
      try {
        docker(
          ['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', bootstrap, '-d', database],
          { timeout: 3000 },
        );
        return true;
      } catch {
        return false;
      }
    },
    'PostgreSQL',
    60000,
  );
  const probe =
    "SELECT current_database()::text AS db,current_user::text AS usr,current_setting('server_version_num') AS ver,(SELECT count(*)::int FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')) AS tables";
  assert.equal(sql(probe), [database, bootstrap, '180007', 0].join('|'));
  // Only local psql uses the bootstrap role. Pass SQL on stdin, never in argv.
  sql(`CREATE ROLE ${migrator} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${ddlPassword}';
       CREATE ROLE ${app} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${appPassword}';
       REVOKE ALL ON DATABASE ${database} FROM PUBLIC;
       GRANT CONNECT ON DATABASE ${database} TO ${migrator}, ${app};
       REVOKE CREATE ON SCHEMA public FROM PUBLIC;
       GRANT USAGE, CREATE ON SCHEMA public TO ${migrator};
       GRANT USAGE ON SCHEMA public TO ${app};`);
  const ddl = new PrismaClient({ datasourceUrl: ddlUrl });
  try {
    assert.deepEqual(await ddl.$queryRawUnsafe(probe), [
      { db: database, usr: migrator, ver: '180007', tables: 0 },
    ]);
  } finally {
    await ddl.$disconnect();
  }
  console.log('PostgreSQL 18.7: verified empty private container');
  const migrate = (...args) => {
    interrupted.signal.throwIfAborted();
    execFileSync('./node_modules/.bin/prisma', ['migrate', ...args], {
      stdio: 'inherit',
      env: { ...env, DATABASE_URL: ddlUrl },
      timeout: 60000,
      killSignal: 'SIGKILL',
    });
  };
  // 0_init starts with CREATE SCHEMA IF NOT EXISTS, which checks database CREATE.
  const canCreate = `SELECT datname FROM pg_database WHERE has_database_privilege('${migrator}', oid, 'CREATE')`;
  sql(`GRANT CREATE ON DATABASE ${database} TO ${migrator};`);
  try {
    assert.equal(sql(canCreate), database);
    assert.equal(
      sql(`SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)
        AND has_database_privilege(rolname, current_database(), 'CONNECT')
        AND has_schema_privilege(rolname, 'public', 'USAGE')
        AND has_schema_privilege(rolname, 'public', 'CREATE')
      FROM pg_roles WHERE rolname='${migrator}'`),
      't',
    );
    console.log('Restricted migrator: database CREATE limited to the test database');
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
  } finally {
    sql(`REVOKE CREATE ON DATABASE ${database} FROM ${migrator};`);
    assert.equal(sql(canCreate), '');
    console.log('Migrator database CREATE revoked');
  }
  const history = sql(
    'SELECT migration_name,checksum,finished_at IS NOT NULL,rolled_back_at IS NULL,applied_steps_count > 0 FROM _prisma_migrations ORDER BY started_at, migration_name',
  );
  assert.deepEqual(
    history.split('\n'),
    migrations.map(([name, hash]) => name + '|' + hash + '|t|t|t'),
  );
  assert.equal(
    sql(
      "SELECT count(*) >= 5 AND bool_and(convalidated) FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace",
    ),
    't',
  );
  console.log('Migration history, checksums, drift and validated FKs OK');

  sql(`GRANT SELECT,INSERT,UPDATE,DELETE ON "User","Ad","Review","Notification" TO ${app};`);
  db = new PrismaClient({ datasourceUrl: appUrl });
  const [role] = await db.$queryRaw`SELECT current_user::text AS name,
    rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls
    OR has_database_privilege(current_database(),'CREATE')
    OR has_schema_privilege('public','CREATE')
    OR has_table_privilege('_prisma_migrations','UPDATE') AS elevated
    FROM pg_roles WHERE rolname=current_user`;
  assert.deepEqual(role, { name: app, elevated: false });
  const base = 'http://127.0.0.1:31917/api';
  interrupted.signal.throwIfAborted();
  const apiEnv = {
    PATH: env.PATH,
    PORT: '31917',
    NODE_ENV: 'test',
    JWT_SECRET: secret(),
    DATABASE_URL: appUrl,
  };
  assert.ok(
    Object.values(apiEnv).every(
      (value) =>
        !value.includes(bootstrap) &&
        !value.includes(bootstrapPassword) &&
        !value.includes(ddlPassword),
    ),
    'Privileged credentials in API environment',
  );
  console.log('Restricted API role verified; no bootstrap or migration credentials');
  api = spawn(process.execPath, ['dist/index.js'], { stdio: 'inherit', env: apiEnv });
  await ready(
    async () => {
      assert.ok(api.exitCode === null && api.signalCode === null, 'API exited before readiness');
      try {
        const r = await fetch(base + '/health', {
          redirect: 'error',
          signal: AbortSignal.timeout(1500),
        });
        return r.ok && (await r.json()).status === 'ok';
      } catch {
        return false;
      }
    },
    'API',
    30000,
  );
  async function call(method, path, status, token, data) {
    const r = await fetch(base + path, {
      method,
      signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(10000)]),
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(data),
    });
    assert.equal(r.status, status, method + ' ' + path + ' returned ' + r.status);
    if (status !== 204) {
      const result = await r.json();
      if (result.token) mask(result.token);
      return result;
    }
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
  const { default: jwt } = await import('jsonwebtoken');
  const now = Math.floor(Date.now() / 1000);
  const claims = { userId: a.id, role: 'CUSTOMER', iat: now, exp: now + 300 };
  const sign = (payload, options = {}) =>
    mask(jwt.sign(payload, apiEnv.JWT_SECRET, { algorithm: 'HS256', ...options }));
  const inbox = '/notifications/' + a.id;
  await call('GET', inbox, 200, a.token);
  await call('GET', inbox, 200, sign(claims));
  await call('GET', inbox, 401, mask(jwt.sign(claims, secret(), { algorithm: 'HS256' })));
  await call('GET', inbox, 401, sign(claims, { algorithm: 'HS384' }));
  await call('GET', inbox, 401, sign(claims, { noTimestamp: true }));
  await call('GET', inbox, 401, sign({ userId: a.id, role: claims.role }));
  for (const invalid of [
    { iat: now - 120, exp: now - 60 },
    { iat: now + 120 },
    { iat: now - 0.5 },
    { exp: now + 60.5 },
    { userId: '' },
    { userId: ' ' },
    { userId: 123 },
    { role: 'UNKNOWN' },
    { role: 'ADMIN' },
  ]) {
    await call('GET', inbox, 401, sign({ ...claims, ...invalid }));
  }
  await call('GET', '/users', 403, a.token);
  await call('PATCH', '/users/' + a.id + '/role', 403, a.token, { role: 'ADMIN' });
  console.log('JWT signature, required claims, expiration and admin restrictions OK');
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
  await call('GET', '/users', 401, b.token);
  await call('GET', '/notifications/' + b.id, 401, b.token);
  const admin = await b.login();
  assert.equal(admin.user.role, 'ADMIN');
  await call('GET', '/users', 200, admin.token);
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
  await db.user.update({ where: { id: b.id }, data: { role: 'SUPPLIER' } });
  await call('GET', '/users', 401, admin.token);
  await call('GET', '/notifications/' + b.id, 401, admin.token);
  const supplier = await b.login();
  assert.equal(supplier.user.role, 'SUPPLIER');
  await call('GET', '/notifications/' + b.id, 200, supplier.token);
  await call('GET', '/users', 403, supplier.token);
  await db.ad.create({ data: { ...data, authorId: a.id } });
  await db.user.delete({ where: { id: a.id } });
  await call('GET', inbox, 401, a.token);
  console.log('Role changes require login; deleted user rejected');
  assert.equal(await db.review.count(), 0);
  assert.equal(await db.notification.count(), 1);
  assert.equal((await db.ad.findFirstOrThrow()).authorId, null);
  console.log('Reviews, notifications, transactions, FK rejection, CASCADE and SET NULL OK');
} finally {
  try {
    await stopApi();
  } finally {
    try {
      await db?.$disconnect();
    } finally {
      if (container) {
        docker(['rm', '-fv', container]);
        console.log('Test container removed');
      }
    }
  }
}
