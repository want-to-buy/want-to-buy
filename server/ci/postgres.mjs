import { dockerOptions, runSteps, teardown } from './ci-steps.mjs';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  existsSync,
  readdirSync,
} from 'node:fs';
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
const httpsJob = env.GITHUB_JOB === 'https';
const systemdJob = env.GITHUB_JOB === 'systemd';
assert.ok(systemdJob || httpsJob || env.GITHUB_JOB === 'postgres');
if (systemdJob) {
  const { verifyHost } = await import('./systemd.mjs');
  verifyHost();
}
assert.ok(
  process.argv[2] === '--preflight' ||
    (systemdJob
      ? process.argv[2] === '--systemd'
      : httpsJob
        ? process.argv[2] === '--https'
        : process.argv.length === 2),
);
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
const database = systemdJob ? 'want_to_buy' : 'wtb_test_' + id,
  bootstrap = 'init_' + id,
  migrator = 'ddl_' + id,
  seed = 'fixture_' + id,
  app = systemdJob ? 'wtb_api' : 'api_' + id;
const bootstrapPassword = secret(),
  ddlPassword = secret(),
  seedPassword = secret(),
  appPassword = secret();
function docker(args, options) {
  return execFileSync(
    'docker',
    ['--host=unix:///var/run/docker.sock', ...args],
    dockerOptions(options),
  ).trim();
}
let api, db, fixtures, container;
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
async function integration() {
  const cid = docker(
    [
      'run',
      '-d',
      '--cidfile',
      join(env.RUNNER_TEMP, 'wtb-' + run + '.cid'),
      '--label',
      'wtb.ci=' + run,
      '-p',
      systemdJob ? '127.0.0.1:5432:5432' : '127.0.0.1::5432',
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
  if (systemdJob) assert.equal(address, '127.0.0.1:5432');
  const clean = 'wtb_clean_' + id;
  function connection(role, password, target = database) {
    assert.ok(target === database || target === clean);
    const url = mask('postgresql://' + role + ':' + password + '@' + address + '/' + target);
    const parsed = new URL(url);
    assert.ok(
      parsed.hostname === '127.0.0.1' &&
        Number(parsed.port) > 1024 &&
        parsed.pathname === '/' + target &&
        parsed.username === role &&
        !parsed.search,
    );
    return url;
  }
  const ddlUrl = connection(migrator, ddlPassword);
  const seedUrl = connection(seed, seedPassword);
  const appUrl = connection(app, appPassword);
  const sql = (input, target = database) =>
    docker(
      [
        'exec',
        '-i',
        container,
        'psql',
        '-U',
        bootstrap,
        '-d',
        target,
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
       CREATE ROLE ${seed} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${seedPassword}';
       CREATE ROLE ${app} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${appPassword}';
       REVOKE CONNECT ON DATABASE postgres, template0, template1 FROM PUBLIC;
       REVOKE ALL ON DATABASE ${database} FROM PUBLIC;
       GRANT CONNECT ON DATABASE ${database} TO ${migrator}, ${seed}, ${app};
       REVOKE CREATE ON SCHEMA public FROM PUBLIC;
       GRANT USAGE, CREATE ON SCHEMA public TO ${migrator};
       GRANT USAGE ON SCHEMA public TO ${seed}, ${app};`);
  const ddl = new PrismaClient({ datasourceUrl: ddlUrl });
  await runSteps([
    [
      'initial database probe',
      async () => {
        assert.deepEqual(await ddl.$queryRawUnsafe(probe), [
          { db: database, usr: migrator, ver: '180007', tables: 0 },
        ]);
      },
    ],
    [
      'disconnect DDL',
      async () => {
        await ddl.$disconnect();
      },
    ],
  ]);
  console.log('PostgreSQL 18.7: verified empty private container');
  const migrationRunner =
    (url) =>
    (...args) => {
      interrupted.signal.throwIfAborted();
      execFileSync('./node_modules/.bin/prisma', ['migrate', ...args], {
        stdio: 'pipe',
        env: { ...env, DATABASE_URL: url },
        timeout: 60000,
        killSignal: 'SIGKILL',
      });
      if (['deploy', 'status', 'diff'].includes(args[0]))
        console.log('Prisma migration ' + args[0] + ' OK');
    };
  const migrate = migrationRunner(ddlUrl);
  // 0_init starts with CREATE SCHEMA IF NOT EXISTS, which checks database CREATE.
  const canCreate = `SELECT datname FROM pg_database WHERE has_database_privilege('${migrator}', oid, 'CREATE')`;
  sql(`GRANT CREATE ON DATABASE ${database} TO ${migrator};`);
  await runSteps([
    [
      'upgrade',
      async () => {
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
        // Deploy the real baseline first, without modifying the checkout.
        const stage = mkdtempSync(join(tmpdir(), 'wtb-baseline-'));
        await runSteps([
          [
            'deploy baseline',
            async () => {
              const schema = join(stage, 'schema.prisma');
              copyFileSync('prisma/schema.prisma', schema);
              mkdirSync(join(stage, 'migrations', '0_init'), { recursive: true });
              for (const file of ['migration_lock.toml', '0_init/migration.sql']) {
                copyFileSync(join('prisma/migrations', file), join(stage, 'migrations', file));
              }
              migrate('deploy', '--schema', schema);
            },
          ],
          [
            'remove baseline staging',
            async () => {
              rmSync(stage, { recursive: true, force: true });
            },
          ],
        ]);
        assert.equal(sql('SELECT to_regclass(\'public."Session"\') IS NULL'), 't');
        sql(`GRANT SELECT, INSERT ON "User","Ad","Review","Notification" TO ${seed};
      GRANT DELETE, UPDATE (name,"passwordHash") ON "User" TO ${seed};
      SET ROLE ${seed};
      INSERT INTO "User" (id,email,"passwordHash",name,role) VALUES
        ('fixture','fixture@example.invalid','disabled','Fixture','CUSTOMER'),
        ('other','other@example.invalid','disabled','Other','CUSTOMER');
      INSERT INTO "Ad" (id,title,description,category,budget,contact,location,urgency,"authorId")
        VALUES ('ad','test','test','test','0','test','test','test','fixture');
      INSERT INTO "Review" (id,rating,"authorId","targetId","adId")
        VALUES ('review',5,'other','fixture','ad');
      INSERT INTO "Notification" (id,title,message,"userId")
        VALUES ('notice','test','test','fixture');`);
        const snapshot = () =>
          ['User', 'Ad', 'Review', 'Notification'].map((table) =>
            sql(`SELECT json_agg(t ORDER BY id) FROM "${table}" t`),
          );
        const before = snapshot();
        migrate('deploy');
        assert.deepEqual(snapshot(), before);
        console.log('Baseline application rows preserved');
        migrate('status');
        migrate(
          'diff',
          '--from-schema-datasource',
          'prisma/schema.prisma',
          '--to-schema-datamodel',
          'prisma/schema.prisma',
          '--exit-code',
        );
      },
    ],
    [
      'revoke migrator',
      async () => {
        sql(`REVOKE CREATE ON DATABASE ${database} FROM ${migrator};`);
        assert.equal(sql(canCreate), '');
        console.log('Migrator database CREATE revoked');
      },
    ],
  ]);
  const historyQuery =
    'SELECT migration_name,checksum,finished_at IS NOT NULL,rolled_back_at IS NULL,applied_steps_count > 0 FROM _prisma_migrations ORDER BY started_at, migration_name';
  const history = sql(historyQuery);
  assert.deepEqual(
    history.split('\n'),
    migrations.map(([name, hash]) => name + '|' + hash + '|t|t|t'),
  );
  assert.equal(
    sql(
      "SELECT count(*) >= 6 AND bool_and(convalidated) FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace",
    ),
    't',
  );
  console.log('Migration history, checksums, drift and validated FKs OK');

  // Independent clean install in the same disposable container.
  sql(`CREATE DATABASE ${clean};`);
  const cleanSql = (input) => sql(input, clean);
  cleanSql(`REVOKE ALL ON DATABASE ${clean} FROM PUBLIC;
    GRANT CONNECT, CREATE ON DATABASE ${clean} TO ${migrator};
    REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    GRANT USAGE, CREATE ON SCHEMA public TO ${migrator};`);
  const cleanUrl = connection(migrator, ddlPassword, clean);
  const fresh = new PrismaClient({ datasourceUrl: cleanUrl });
  await runSteps([
    [
      'clean installation',
      async () => {
        assert.equal(sql(canCreate), clean);
        assert.deepEqual(await fresh.$queryRawUnsafe(probe), [
          { db: clean, usr: migrator, ver: '180007', tables: 0 },
        ]);
        const install = migrationRunner(cleanUrl);
        install('deploy');
        install('status');
        install(
          'diff',
          '--from-schema-datasource',
          'prisma/schema.prisma',
          '--to-schema-datamodel',
          'prisma/schema.prisma',
          '--exit-code',
        );
        assert.equal(cleanSql(historyQuery), history);
        assert.equal(
          cleanSql(`SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal
      AND tgenabled='O' AND tgname IN ('revoke_sessions_on_role_change','prevent_session_revocation_change')`),
          '2',
        );
        console.log('Clean install: history, checksums, triggers and drift OK');
      },
    ],
    [
      'revoke clean migrator',
      async () => {
        cleanSql(`REVOKE CREATE ON DATABASE ${clean} FROM ${migrator};`);
        assert.equal(sql(canCreate), '');
      },
    ],
    [
      'disconnect clean client',
      async () => {
        await fresh.$disconnect();
      },
    ],
  ]);

  sql(`GRANT SELECT, INSERT ON "Session" TO ${seed};
    GRANT SELECT, INSERT ON "User","Ad","Review","Notification" TO ${app};
    GRANT UPDATE (role) ON "User" TO ${app};
    GRANT UPDATE ("isFulfilled"), DELETE ON "Ad" TO ${app};
    GRANT UPDATE ("isRead") ON "Notification" TO ${app};
    REVOKE EXECUTE ON FUNCTION public.revoke_sessions_on_role_change(),
      public.prevent_session_revocation_change() FROM PUBLIC;`);
  fixtures = new PrismaClient({ datasourceUrl: seedUrl });
  assert.deepEqual(
    await fixtures.$queryRaw`SELECT current_user::text AS name, current_database()::text AS db`,
    [{ name: seed, db: database }],
  );
  sql(`GRANT SELECT, INSERT, UPDATE ("revokedAt") ON public."Session" TO ${app};`);
  db = new PrismaClient({ datasourceUrl: appUrl });
  const [role] = await db.$queryRaw`SELECT current_user::text AS name,
    rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls
    OR has_database_privilege(current_database(),'CREATE')
    OR has_schema_privilege('public','CREATE')
    OR has_table_privilege('_prisma_migrations','UPDATE') AS elevated
    FROM pg_roles WHERE rolname=current_user`;
  assert.deepEqual(role, { name: app, elevated: false });
  const [permissions] = await db.$queryRaw`SELECT
    has_table_privilege('public."Session"', 'SELECT') AND
    has_table_privilege('public."Session"', 'INSERT') AS readable,
    has_table_privilege('public."Session"', 'DELETE, TRUNCATE, UPDATE, REFERENCES, TRIGGER') AS elevated,
    ARRAY(SELECT column_name::text FROM information_schema.columns
      WHERE table_schema='public' AND table_name='Session'
      AND has_column_privilege('public."Session"', column_name, 'UPDATE')) AS writable`;
  assert.deepEqual(permissions, { readable: true, elevated: false, writable: ['revokedAt'] });
  assert.equal(
    sql(`SELECT NOT p.prosecdef AND t.tgenabled='O'
    FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid='public."User"'::regclass AND t.tgname='revoke_sessions_on_role_change'`),
    't',
  );
  if (systemdJob) {
    const { testService } = await import('./systemd.mjs');
    await testService({
      db,
      sql,
      appUrl,
      id,
      migrator,
      seed,
      bootstrap,
      container,
      docker,
      signal: interrupted.signal,
      secrets: [appPassword, bootstrapPassword, ddlPassword, seedPassword],
    });
    return;
  }
  const fixture = { id: 'fixture' };
  const sessionData = (userId) => ({
    userId,
    tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
    expiresAt: new Date(Date.now() + 7 * 86400000),
  });
  const original = sessionData(fixture.id);
  const past = new Date('2020-01-01T00:00:00Z');
  await fixtures.session.createMany({
    data: [
      original,
      sessionData(fixture.id),
      { ...sessionData(fixture.id), revokedAt: past },
      sessionData('other'),
    ],
  });
  await assert.rejects(db.session.create({ data: original }), { code: 'P2002' });
  await assert.rejects(db.session.create({ data: sessionData('missing') }), { code: 'P2003' });
  const sessions = (client) => client.session.findMany({ orderBy: { id: 'asc' } });
  const initial = await sessions(db);
  const { verifyRuntime } = await import('./runtime-rights.mjs');
  await verifyRuntime(db, sql, { app, database, seed, migrator, bootstrap });
  await fixtures.user.update({ where: fixture, data: { name: 'Changed' } });
  await db.user.update({ where: fixture, data: { role: 'CUSTOMER' } });
  assert.deepEqual(await sessions(db), initial);
  const promote = (client) => client.user.update({ where: fixture, data: { role: 'ADMIN' } });
  const verifyRevocation = (rows) => {
    assert.equal(rows.length, 4);
    for (const [i, row] of rows.entries()) {
      if (initial[i].userId !== fixture.id || initial[i].revokedAt)
        assert.deepEqual(row, initial[i]);
      else {
        assert.ok(row.revokedAt instanceof Date);
        assert.deepEqual({ ...row, revokedAt: null }, initial[i]);
      }
    }
  };
  const rollback = new Error('Intentional session rollback');
  await assert.rejects(
    db.$transaction(async (tx) => {
      await promote(tx);
      verifyRevocation(await sessions(tx));
      throw rollback;
    }),
    (error) => error === rollback,
  );
  assert.equal((await db.user.findUniqueOrThrow({ where: fixture })).role, 'CUSTOMER');
  assert.deepEqual(await sessions(db), initial);
  await promote(db);
  const promoted = await sessions(db);
  verifyRevocation(promoted);
  const adminSession = await db.session.create({ data: sessionData(fixture.id) });
  await db.user.update({ where: fixture, data: { role: 'CUSTOMER' } });
  assert.ok((await db.session.findUniqueOrThrow({ where: { id: adminSession.id } })).revokedAt);
  assert.deepEqual(
    (await sessions(db)).filter((row) => row.id !== adminSession.id),
    promoted,
  );
  await db.ad.delete({ where: { id: 'ad' } });
  await fixtures.user.delete({ where: fixture });
  assert.equal(await db.session.count(), 1);
  assert.equal(
    sql(`SELECT NOT p.prosecdef AND t.tgenabled='O'
    FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid='public."Session"'::regclass AND t.tgname='prevent_session_revocation_change'`),
    't',
  );
  const immutable = await db.session.create({ data: sessionData('other') });
  const setRevocation = (value) => db.$executeRaw`UPDATE public."Session"
    SET "revokedAt" = ${value}::timestamp WHERE id = ${immutable.id}`;
  assert.equal(await setRevocation(past), 1);
  assert.equal(await setRevocation(past), 1);
  for (const value of [null, new Date(past.getTime() + 1000)]) {
    await assert.rejects(
      setRevocation(value),
      (error) => error.code === 'P2010' && error.meta?.code === '23514',
    );
    assert.deepEqual(await db.session.findUniqueOrThrow({ where: { id: immutable.id } }), {
      ...immutable,
      revokedAt: past,
    });
  }
  await fixtures.user.delete({ where: { id: 'other' } });
  console.log('First and identical revocations accepted; clearing and replacing rejected');
  assert.equal(await db.session.count(), 0);
  console.log('Session grants, unique hash, FK, CASCADE, role round trip and rollback OK');
  // Only after the disposable DB, API grants and trigger checks have passed.
  const { runSessionTests } = await import('./session-tests.mjs');
  const { runSessionRaces } = await import('./session-races.mjs');
  await runSessionTests(db, 'postgresql', fixtures);
  const firstClient = new PrismaClient({ datasourceUrl: appUrl });
  const secondClient = new PrismaClient({ datasourceUrl: appUrl });
  await runSteps([
    [
      'session races',
      async () => {
        await runSessionRaces(db, firstClient, secondClient, fixtures);
      },
    ],
    [
      'disconnect first client',
      async () => {
        await firstClient.$disconnect();
      },
    ],
    [
      'disconnect second client',
      async () => {
        await secondClient.$disconnect();
      },
    ],
  ]);
  const base = 'http://127.0.0.1:31917/api';
  interrupted.signal.throwIfAborted();
  const apiEnv = {
    PATH: env.PATH,
    PORT: '31917',
    NODE_ENV: 'test',
    WTB_AUTH_MODE: 'session',
    WTB_SESSION_HTTP: 'loopback',
    WTB_SESSION_ORIGIN: 'http://127.0.0.1:31917',
    DATABASE_URL: appUrl,
  };
  assert.ok(
    Object.values(apiEnv).every(
      (value) =>
        !value.includes(bootstrap) &&
        !value.includes(bootstrapPassword) &&
        !value.includes(seedPassword) &&
        !value.includes(seed) &&
        !value.includes(migrator) &&
        !value.includes(ddlPassword),
    ),
    'Privileged credentials in API environment',
  );
  console.log('Restricted API role verified; no bootstrap or migration credentials');
  const { runSessionHttp } = await import('./session-http.mjs');
  await runSessionHttp(db, appUrl, interrupted.signal, fixtures);
  api = spawn(process.execPath, ['dist/index.js'], { stdio: 'ignore', env: apiEnv });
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
  async function call(method, path, status, cookie, data, legacy) {
    const r = await fetch(base + path, {
      method,
      signal: AbortSignal.any([interrupted.signal, AbortSignal.timeout(10000)]),
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Origin: apiEnv.WTB_SESSION_ORIGIN,
        'X-WTB-CSRF': '1',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(legacy ? { Authorization: 'Bearer ' + legacy } : {}),
      },
      body: JSON.stringify(data),
    });
    assert.equal(r.status, status, method + ' ' + path + ' returned ' + r.status);
    if (status !== 204) {
      const result = await r.json();
      assert.ok(!/token|passwordHash/i.test(JSON.stringify(result)));
      if (path === '/auth/login' && status === 200) {
        const headers = r.headers.getSetCookie();
        assert.equal(headers.length, 1);
        const pair = headers[0].split(';')[0];
        assert.ok(/^wtb_test_session=[\w-]{43}$/.test(pair));
        result.cookie = pair;
      }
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
    assert.equal(session.user.role, 'CUSTOMER');
    return { id: user.id, cookie: session.cookie, login };
  }
  const a = await account('Alice'),
    b = await account('Bob');
  const { default: jwt } = await import('jsonwebtoken');
  const now = Math.floor(Date.now() / 1000);
  const claims = { userId: a.id, role: 'CUSTOMER', iat: now, exp: now + 300 };
  const oldSecret = secret();
  const sign = (payload, options = {}) =>
    mask(jwt.sign(payload, oldSecret, { algorithm: 'HS256', ...options }));
  const inbox = '/notifications/' + a.id;
  await call('GET', inbox, 200, a.cookie);
  const rejectLegacy = (legacy) => call('GET', inbox, 401, null, undefined, legacy);
  await rejectLegacy(sign(claims));
  await call('GET', inbox, 401, a.cookie, undefined, sign(claims));
  await rejectLegacy(mask(jwt.sign(claims, secret(), { algorithm: 'HS256' })));
  await rejectLegacy(sign(claims, { algorithm: 'HS384' }));
  await rejectLegacy(sign(claims, { noTimestamp: true }));
  await rejectLegacy(sign({ userId: a.id, role: claims.role }));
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
    await rejectLegacy(sign({ ...claims, ...invalid }));
  }
  await call('GET', '/users', 403, a.cookie);
  await call('PATCH', '/users/' + a.id + '/role', 403, a.cookie, { role: 'ADMIN' });
  console.log('Session access, rejection of legacy JWTs and admin restrictions OK');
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
  await call('POST', '/ads', 401, 'wtb_test_session=invalid', data);
  const ad = await call('POST', '/ads', 201, a.cookie, { ...data, authorId: b.id });
  assert.equal(ad.authorId, a.id);
  const path = '/ads/' + ad.id;
  await call('PATCH', path + '/toggle', 403, b.cookie);
  await call('DELETE', path, 403, b.cookie);
  const [saved] = await call('GET', '/users/' + a.id + '/ads', 200);
  assert.equal(saved.id, ad.id);
  assert.equal(saved.isFulfilled, false);
  assert.equal((await call('PATCH', path + '/toggle', 200, a.cookie)).isFulfilled, true);
  console.log('Auth, ownership, cross-user PATCH/DELETE denied, CRUD OK');
  const review = { targetId: a.id, rating: 5, adId: ad.id, comment: 'Synthetic' };
  await call('POST', '/reviews', 400, a.cookie, review);
  const created = await call('POST', '/reviews', 201, b.cookie, review);
  const [read] = await call('GET', '/users/' + a.id + '/reviews', 200);
  assert.equal(read.id, created.id);
  assert.equal(read.authorId, b.id);
  await call('DELETE', path, 204, a.cookie);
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
  await call('POST', '/notifications/broadcast', 403, b.cookie, msg);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: b.id }, data: { role: 'ADMIN' } });
  });
  await call('GET', '/users', 401, b.cookie);
  await call('GET', '/notifications/' + b.id, 401, b.cookie);
  const admin = await b.login();
  assert.equal(admin.user.role, 'ADMIN');
  await call('GET', '/users', 200, admin.cookie);
  assert.equal((await call('POST', '/notifications/broadcast', 201, admin.cookie, msg)).count, 2);
  const [notice] = await call('GET', '/notifications/' + a.id, 200, a.cookie);
  await call('GET', '/notifications/' + b.id, 403, a.cookie);
  const other = await db.notification.findFirstOrThrow({ where: { userId: b.id } });
  await call('PATCH', '/notifications/' + other.id + '/read', 403, a.cookie);
  await call('PATCH', '/notifications/' + notice.id + '/read', 200, a.cookie);
  assert.equal(
    (await db.notification.findUniqueOrThrow({ where: { id: notice.id } })).isRead,
    true,
  );
  await db.user.update({ where: { id: b.id }, data: { role: 'SUPPLIER' } });
  await call('GET', '/users', 401, admin.cookie);
  await call(
    'GET',
    '/users',
    401,
    null,
    undefined,
    sign({ ...claims, userId: b.id, role: 'ADMIN' }),
  );
  await call('GET', '/notifications/' + b.id, 401, admin.cookie);
  const supplier = await b.login();
  assert.equal(supplier.user.role, 'SUPPLIER');
  await call('GET', '/notifications/' + b.id, 200, supplier.cookie);
  await call('GET', '/users', 403, supplier.cookie);
  await fixtures.ad.create({ data: { ...data, authorId: a.id } });
  await fixtures.user.delete({ where: { id: a.id } });
  await call('GET', inbox, 401, a.cookie);
  console.log('Role changes require login; deleted user rejected');
  assert.equal(await db.review.count(), 0);
  assert.equal(await db.notification.count(), 1);
  assert.equal((await db.ad.findFirstOrThrow()).authorId, null);
  console.log('Reviews, notifications, transactions, FK rejection, CASCADE and SET NULL OK');
  if (httpsJob) {
    await stopApi();
    interrupted.signal.throwIfAborted();
    const { httpsSuite } = await import('./https.mjs');
    await httpsSuite(db, appUrl, id, interrupted.signal);
  }
}

function verifyContainer() {
  assert.match(container, /^[a-f0-9]{64}$/);
  assert.equal(
    docker([
      'ps',
      '-aq',
      '--no-trunc',
      '--filter',
      'id=' + container,
      '--filter',
      'label=wtb.ci=' + run,
    ]),
    container,
  );
}
async function cleanupIntegration() {
  const host = systemdJob ? await import('./systemd.mjs') : undefined;
  await teardown({
    stop: async () => {
      await runSteps([
        ['stopApi', stopApi],
        ['stop units', () => host?.stopUnits()],
      ]);
    },
    runtime: () => db?.$disconnect(),
    fixtures: () => fixtures?.$disconnect(),
    evidence: () => {
      if (!host || !container) return;
      verifyContainer();
      host.checkContainerProcesses(container, docker);
    },
    remove: () => {
      if (!container) return;
      verifyContainer();
      docker(['rm', '-fv', container]);
      console.log('Test container removed');
    },
    absent: () => {
      if (container)
        assert.equal(docker(['ps', '-aq', '--no-trunc', '--filter', 'id=' + container]), '');
    },
    host: () => host?.cleanupHost(),
    finish: () => host?.finishHost(),
  });
}
await runSteps([
  ['integration', integration],
  ['cleanup', cleanupIntegration],
]).catch(() => {
  process.exitCode = 1;
});
