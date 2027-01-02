import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  checkIdentity,
  checkNode,
  checkVacant,
  productionProfile,
  parseCredential,
  directory,
} from '../dist/production-profile.js';
import { preflight } from '../dist/production-preflight.js';
import { lifecycle } from '../dist/lifecycle.js';

const origin = 'https://board.example.invalid';
const credentials = '/run/credentials/wtb-session.service';
const env = {
  NODE_ENV: 'production',
  WTB_AUTH_MODE: 'session',
  WTB_TRUSTED_PROXY: 'unix',
  WTB_SESSION_ORIGIN: origin,
  RUNTIME_DIRECTORY: directory,
  CREDENTIALS_DIRECTORY: credentials,
};
const profile = productionProfile(env);
assert.equal(profile.proxy, 'unix');
assert.ok(profile.secure && !profile.sqlite && !('port' in profile));
for (const key of Object.keys(env))
  assert.throws(() => productionProfile({ ...env, [key]: undefined }));
for (const key of [
  'WTB_E2E',
  'WTB_SESSION_HTTP',
  'WTB_EXTRA',
  'DATABASE_URL',
  'PGHOST',
  'PGPASSWORD',
  'JWT_SECRET',
  'ALLOWED_ORIGIN',
  'ALLOWED_ORIGINS',
  'CORS_ORIGIN',
  'PORT',
  'LISTEN_FDS',
  'NODE_OPTIONS',
  'DEBUG',
  'PRISMA_QUERY_ENGINE_LIBRARY',
])
  assert.throws(() => productionProfile({ ...env, [key]: '' }));
for (const patch of [
  { NODE_ENV: 'test' },
  { WTB_AUTH_MODE: 'jwt' },
  { WTB_TRUSTED_PROXY: '127.0.0.1' },
  { RUNTIME_DIRECTORY: '/tmp' },
  { CREDENTIALS_DIRECTORY: credentials + '/../x' },
])
  assert.throws(() => productionProfile({ ...env, ...patch }));
for (const invalid of [
  'http://board.invalid',
  'https://localhost',
  'https://a.localhost',
  'https://127.0.0.1',
  'https://[::1]',
  'https://user@board.invalid',
  'https://a..invalid',
  'https://A.invalid',
  ...[':443', ':8443', '/', '/api', '?', '#x', '.', '\n'].map((s) => origin + s),
])
  assert.throws(() => productionProfile({ ...env, WTB_SESSION_ORIGIN: invalid }));
const url = 'postgresql://wtb_api:synthetic@127.0.0.1:5432/want_to_buy';
assert.equal(parseCredential(url + '\n'), url);
for (const bad of [
  'file:fixture',
  '',
  url + '?host=other',
  url + '#x',
  url + '\n\n',
  url.replace('wtb_api', 'wtb_user'),
  url.replace('127.0.0.1', 'remote.invalid'),
  url.replace('5432', '5433'),
  url.replace('synthetic', ''),
  url.replace('want_to_buy', 'postgres'),
])
  assert.throws(() => parseCredential(bad));
checkIdentity('linux', 101, 102);
for (const args of [
  ['win32', 101, 102],
  ['linux', 0, 102],
  ['linux', 101, 0],
])
  assert.throws(() => checkIdentity(...args));
const dir = {
  uid: 101,
  gid: 102,
  mode: 0o750,
  isDirectory: () => true,
  isSymbolicLink: () => false,
};
const file = {
  ...dir,
  isDirectory: () => false,
  isFile: () => true,
  nlink: 1,
  mode: 0o400,
  size: 80,
};
const check = (path, stat, canonical = path) => checkNode(path, canonical, stat, 101, 102);
check('/run', { ...dir, uid: 0, gid: 0, mode: 0o755 });
check(directory, dir);
check(credentials, { ...dir, mode: 0o500 });
check(credentials + '/database', file);
assert.throws(() => check('/run', { ...dir, uid: 0, gid: 0, mode: 0o777 }));
assert.throws(() => check(directory, dir, '/tmp/other'));
for (const bad of [
  { mode: 0o770 },
  { uid: 0 },
  { gid: 103 },
  { isSymbolicLink: () => true },
  { isDirectory: () => false },
])
  assert.throws(() => check(directory, { ...dir, ...bad }));
for (const bad of [
  { size: 0 },
  { size: 2049 },
  { uid: 0 },
  { mode: 0o444 },
  { nlink: 2 },
  { isFile: () => false },
  { isSymbolicLink: () => true },
])
  assert.throws(() => check(credentials + '/database', { ...file, ...bad }));
checkVacant(undefined);
for (const entry of [file, { isSocket: () => true }, { isSymbolicLink: () => true }])
  assert.throws(() => checkVacant(entry));
console.log('Profile, identities, synthetic credential and occupied path checks OK');

for (const rows of [[], [{ ready: null }], [{ ready: false }], [{ ready: true }, { ready: true }]])
  await assert.rejects(preflight({ $queryRaw: async () => rows }));
await preflight({ $queryRaw: async () => [{ ready: true }] });
function mock(overrides = {}, drain = 500, deadline = 1000) {
  const trace = [];
  const server = Object.assign(new EventEmitter(), {
    close(cb) {
      trace.push('close');
      cb();
    },
    closeIdleConnections() {
      trace.push('idle');
    },
    closeAllConnections() {
      trace.push('force');
    },
  });
  const service = lifecycle(
    {
      prepare: async () => {
        trace.push('prepare');
      },
      bind: async () => {
        trace.push('bind');
        return server;
      },
      disconnect: async () => {
        trace.push('disconnect');
      },
      failure: (stage) => trace.push('failed ' + stage),
      terminate: () => trace.push('exit'),
      ...overrides,
    },
    drain,
    deadline,
  );
  return { trace, server, ...service };
}
for (const stage of ['prepare', 'bind']) {
  const s = mock({
    [stage]: async () => {
      throw Error('sensitive');
    },
  });
  await assert.rejects(s.start(), { message: 'Service startup failed' });
  assert.deepEqual(
    s.trace,
    stage === 'prepare'
      ? ['failed preflight', 'disconnect']
      : ['prepare', 'failed bind', 'disconnect'],
  );
}
{
  const s = mock();
  await s.start();
  assert.equal(s.stop(), s.stop());
  await s.stop();
  assert.deepEqual(s.trace, ['prepare', 'bind', 'close', 'idle', 'disconnect']);
  await assert.rejects(s.start());
}
{
  const s = mock();
  await Promise.all([s.start(), s.stop()]);
  assert.deepEqual(s.trace, ['prepare', 'disconnect']);
}
{
  const s = mock({
    disconnect: async () => {
      throw Error();
    },
  });
  await s.start();
  s.server.close = (cb) => cb(Error());
  s.server.emit('error', Error());
  await s.stop();
  assert.deepEqual(s.trace.slice(2), [
    'failed listener',
    'idle',
    'failed close',
    'force',
    'failed disconnect',
  ]);
}
{
  const s = mock({}, 5, 500);
  let finish;
  s.server.close = (cb) => {
    finish = cb;
  };
  s.server.closeAllConnections = () => finish();
  await s.start();
  await s.stop();
  assert.ok(s.trace.includes('failed drain') && s.trace.at(-1) === 'disconnect');
}
{
  const s = mock({ disconnect: () => delay(60) }, 5, 10);
  await s.start();
  await s.stop();
  assert.ok(s.trace.includes('failed deadline') && s.trace.includes('exit'));
}
console.log('Simulated startup, shutdown and deadlines OK');
const child = (args, patch = {}) =>
  spawnSync(process.execPath, args, {
    cwd: new URL('../', import.meta.url),
    env: { PATH: process.env.PATH, ...env, ...patch },
    encoding: 'utf8',
    timeout: 5000,
  });
const passive = child(['--input-type=module', '-e', "import './dist/production.js'"]);
assert.equal(passive.status, 0);
assert.equal(passive.stdout + passive.stderr, '');
for (const invalid of [
  { JWT_SECRET: 'synthetic' },
  { DATABASE_URL: url },
  { WTB_E2E: '1' },
  { WTB_TRUSTED_PROXY: '127.0.0.1' },
  { WTB_SESSION_ORIGIN: 'http://board.invalid' },
]) {
  const denied = child(['dist/index.js'], invalid);
  assert.equal(denied.status, 1);
  assert.equal(denied.stdout, '');
  assert.equal(
    denied.stderr.trim().replaceAll('\r', ''),
    'Session service failure: preflight\nProduction startup refused',
  );
}
console.log('Passive import and real entrypoint configuration refusals OK');

// No systemd, Docker, filesystem deletion or database required.
{
  const { runSteps, removeOwnedEntry } = await import('./ci-steps.mjs');
  const primary = Object.assign(new Error('synthetic-private-value'), {
    status: 7,
    stderr: 'synthetic-private-value',
  });
  const cleanupError = new Error('cleanup detail');
  const checkError = new Error('postcondition detail');
  for (const expected of [
    [primary],
    [cleanupError],
    [primary, cleanupError],
    [primary, cleanupError, checkError],
  ]) {
    const messages = [],
      seen = [];
    const step = (label, error) => [
      label,
      () => {
        seen.push(label);
        if (expected.includes(error)) throw error;
      },
    ];
    await assert.rejects(
      runSteps(
        [step('scenario', primary), step('cleanup', cleanupError), step('verify', checkError)],
        (line) => messages.push(line),
      ),
      (error) => {
        assert.ok(error instanceof AggregateError);
        assert.equal(error.errors.length, expected.length);
        expected.forEach((cause, i) => assert.equal(error.errors[i], cause));
        return true;
      },
    );
    assert.deepEqual(seen, ['scenario', 'cleanup', 'verify']);
    assert.equal(messages.length, expected.length);
    assert.ok(!messages.join('').includes('synthetic-private-value'));
  }
  let actual = 'foreign',
    removed = 0;
  const clean = () => {
    if (actual)
      removeOwnedEntry(
        'owned',
        () => actual,
        () => {
          actual = null;
          removed++;
        },
      );
  };
  assert.throws(clean);
  assert.equal(removed, 0);
  assert.equal(actual, 'foreign');
  actual = 'owned';
  await runSteps([
    ['cleanup', clean],
    ['retry', clean],
  ]);
  assert.equal(removed, 1);
  console.log(
    'SYS-01 scenario, cleanup, combined failures, postconditions, redaction, retry and ownership OK',
  );
}

{
  const { finishChecked } = await import('./ci-steps.mjs');
  let marker = true,
    scanned = false;
  const release = () => {
    marker = false;
  };
  await assert.rejects(
    finishChecked(
      [
        [
          'verifyHost',
          () => {
            throw Error('fixture');
          },
        ],
        [
          'journal',
          () => {
            scanned = true;
          },
        ],
      ],
      release,
      () => {},
    ),
    AggregateError,
  );
  assert.ok(marker && scanned);
  await finishChecked([['verifyHost', () => {}]], release);
  assert.equal(marker, false);
  const probe = child([
    '--input-type=module',
    '-e',
    `
   import {runSteps} from './ci/ci-steps.mjs';
   const fail=()=>{throw Object.assign(new Error('private-test-string'),{stderr:'private-test-string',status:9})};
   await runSteps([['scenario',fail],['scan',fail],['cleanup',fail],['verifyHost',fail]]).catch(()=>{process.exitCode=1});
 `,
  ]);
  assert.equal(probe.status, 1);
  assert.equal(probe.stdout, '');
  assert.ok(!probe.stderr.includes('private-test-string'));
  assert.deepEqual(
    probe.stderr
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(' ')[1]),
    ['scenario', 'scan', 'cleanup', 'verifyHost'],
  );
  console.log('SYS-01 retained marker on failure, nonzero process exit and safe diagnostics OK');
}
