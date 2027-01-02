import { execFileSync } from 'node:child_process';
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

{
  const { commandBudget, within, observe } = await import('./ci-steps.mjs');
  const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  let checks = 0;
  observe(() => {
    if (++checks === 1) assert.fail('pending');
  }, 1500);
  assert.equal(checks, 2);
  let timedOut = false;
  const start = performance.now();
  assert.throws(
    () =>
      within(450, () => {
        const first = commandBudget(35000);
        assert.ok(first.timeout <= 450);
        pause(90);
        observe(() => {
          const next = commandBudget(35000);
          assert.ok(next.timeout < first.timeout);
          try {
            execFileSync(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
              ...next,
              stdio: 'ignore',
            });
          } catch (error) {
            timedOut = error.code === 'ETIMEDOUT';
            throw error;
          }
        });
      }),
    { code: 'ETIMEDOUT' },
  );
  const elapsed = performance.now() - start;
  assert.ok(timedOut);
  assert.ok(elapsed >= 350 && elapsed < 2500);
  assert.throws(() => observe(() => pause(80), 40), { code: 'ETIMEDOUT' });
  let attempts = 0;
  assert.throws(
    () =>
      observe(() => {
        attempts++;
        assert.fail('pending');
      }, 250),
    { code: 'ETIMEDOUT' },
  );
  assert.ok(attempts >= 1 && attempts <= 3);
  assert.equal(commandBudget(35000).timeout, 35000);
  console.log(
    'A-06 shared deadline, bounded polls, late success rejected, hung probe terminated ms=' +
      Math.round(elapsed),
  );
}

{
  const { dockerOptions, within } = await import('./ci-steps.mjs');
  const defaults = dockerOptions();
  assert.equal(defaults.timeout, 15000);
  assert.equal(defaults.killSignal, 'SIGKILL');
  const custom = { timeout: 120000, killSignal: 'SIGTERM', input: 'synthetic' };
  assert.equal(dockerOptions(custom).timeout, 120000);
  assert.equal(dockerOptions(custom).killSignal, 'SIGKILL');
  within(3000, () => {
    const outer = dockerOptions(custom);
    assert.ok(outer.timeout > 0 && outer.timeout <= 3000);
    assert.equal(outer.killSignal, 'SIGKILL');
    assert.equal(outer.input, custom.input);
    assert.equal(dockerOptions({ timeout: 50 }).timeout, 50);
    within(1000, () => {
      const inner = dockerOptions();
      assert.ok(inner.timeout > 0 && inner.timeout <= 1000 && inner.timeout < outer.timeout);
      assert.equal(inner.killSignal, 'SIGKILL');
      within(60000, () => {
        const nested = dockerOptions(custom);
        assert.ok(nested.timeout > 0 && nested.timeout <= inner.timeout);
        assert.equal(nested.killSignal, 'SIGKILL');
      });
    });
  });
  within(20, () => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
    assert.throws(() => dockerOptions(custom), { code: 'ETIMEDOUT' });
  });
  // Substitute only the executable and arguments. No Docker or CI environment required.
  const start = performance.now();
  const child = spawnSync(
    process.execPath,
    ['-e', 'setInterval(()=>{},1000)'],
    dockerOptions({ timeout: 450 }),
  );
  const elapsed = Math.round(performance.now() - start);
  assert.equal(child.error?.code, 'ETIMEDOUT');
  assert.ok(child.pid > 0);
  if (process.platform !== 'win32') assert.equal(child.signal, 'SIGKILL');
  assert.ok(elapsed >= 350 && elapsed < 2500);
  assert.deepEqual(dockerOptions(), defaults);
  console.log(
    'A-06.1 Docker options: default, overrides, nested and expired budgets, direct child timeout ms=' +
      elapsed,
  );
}

{
  const { containerMember, teardown, recordProcess, limitProof } = await import('./ci-steps.mjs');
  const cid = 'a'.repeat(64),
    pids = new Set(['123']);
  const group = '0::/system.slice/docker-' + cid + '.scope';
  assert.ok(containerMember(cid, pids, '123', group));
  assert.ok(containerMember(cid, pids, '123', '1:cpu:/docker/' + cid));
  assert.ok(!containerMember(cid, pids, '124', group));
  assert.ok(!containerMember(cid, pids, '123', group.replace(cid, 'b'.repeat(64))));
  assert.ok(!containerMember(cid, pids, '123', group.replace(cid, cid + '1')));
  assert.throws(() => containerMember('short', pids, '123', group));
  const order = ['stop', 'runtime', 'fixtures', 'evidence', 'remove', 'absent', 'host', 'finish'];
  for (const fail of [null, ...order]) {
    const calls = [];
    const ops = Object.fromEntries(
      order.map((key) => [
        key,
        async () => {
          calls.push(key);
          if (key === fail) throw Error('synthetic');
        },
      ]),
    );
    if (fail)
      await assert.rejects(
        teardown(ops, () => {}),
        AggregateError,
      );
    else await teardown(ops);
    assert.deepEqual(
      calls,
      fail && order.indexOf(fail) < 6 ? order.filter((x) => x !== 'host') : order,
    );
  }
  const ids = new Set(),
    starts = new Set(),
    one = 'a'.repeat(32),
    two = 'b'.repeat(32);
  recordProcess(ids, starts, one, '123', '101');
  assert.throws(() => recordProcess(ids, starts, one, '124', '102'));
  assert.throws(() => recordProcess(ids, starts, two, '123', '101'));
  recordProcess(ids, starts, two, '123', '102');
  const stopped = { ActiveState: 'failed', MainPID: '0', NRestarts: '3', Result: 'exit-code' };
  assert.throws(() => limitProof(stopped, false, true));
  assert.throws(() => limitProof(stopped, true, false));
  assert.throws(() => limitProof({ ...stopped, NRestarts: '1' }, true, true));
  assert.throws(() => limitProof({ ...stopped, MainPID: '123' }, true, true));
  limitProof(stopped, true, true);
  limitProof({ ...stopped, Result: 'start-limit-hit' }, true, false);
  console.log(
    'SYS-01-B UID attribution and teardown barriers, A-05 PID reuse, A-06 manager and explicit limit evidence OK',
  );
}

{
  const { cleanupGroups, checkCleanupErrors } = await import('./systemd.mjs');
  const { removeOwnedEntry } = await import('./ci-steps.mjs');
  const state = { id: 'a'.repeat(20), gid: '32000', groupPlanned: true, groupRename: true };
  const ready = { idle: true, dirGone: true, userGone: true, rootGone: true };
  function fixture(name) {
    const groups = new Map();
    if (name) groups.set(name, [name, 'x', state.gid, '']);
    const deleted = [];
    const clean = (conditions, owner = state) =>
      cleanupGroups(
        owner,
        conditions,
        (kind, key) => {
          assert.equal(kind, 'group');
          return groups.get(key) ?? null;
        },
        (action, key) => {
          assert.equal(action, 'groupdel');
          deleted.push(key);
          assert.ok(groups.delete(key));
        },
      );
    return { clean, groups, deleted };
  }
  // R01: the mismatched inode survives, the independently owned sibling is removed.
  const tree = new Map([
    ['database', 'foreign'],
    ['invalid', 'owned'],
  ]);
  const errors = [];
  function step(label, fn) {
    try {
      fn();
      return true;
    } catch {
      errors.push(label);
      return false;
    }
  }
  const rootGone = step('private-tree', () => {
    for (const name of tree.keys()) {
      step('private-tree entry', () =>
        removeOwnedEntry(
          'owned',
          () => tree.get(name),
          () => tree.delete(name),
        ),
      );
    }
    assert.equal(tree.size, 0);
  });
  assert.equal(rootGone, false);
  const missing = fixture();
  step('group', () => missing.clean({ ...ready, rootGone }, { id: state.id }));
  assert.throws(
    () => checkCleanupErrors(errors),
    /^Error: Cleanup incomplete: private-tree entry, private-tree$/,
  );
  assert.deepEqual([...tree], [['database', 'foreign']]);
  assert.deepEqual(missing.deleted, []);
  console.log('SYS-01-B.1 R01 foreign inode preserved, no spurious group error OK');
  for (const name of ['wtbg-' + state.id, 'wtb-proxy']) {
    const test = fixture(name);
    for (const condition of Object.keys(ready)) {
      assert.throws(() => test.clean({ ...ready, [condition]: false }), { code: 'ERR_ASSERTION' });
    }
    assert.throws(() => test.clean(ready, { ...state, groupPlanned: false, groupRename: false }), {
      code: 'ERR_ASSERTION',
    });
    assert.throws(() => test.clean(ready, { ...state, gid: '32001' }), { code: 'ERR_ASSERTION' });
    test.groups.get(name)[3] = 'member';
    assert.throws(() => test.clean(ready), { code: 'ERR_ASSERTION' });
    test.groups.get(name)[3] = '';
    assert.deepEqual(test.deleted, []);
    assert.ok(test.groups.has(name));
    console.log('SYS-01-B.1 R02 protected group retained OK', name);
    test.clean(ready);
    test.clean(ready);
    assert.deepEqual(test.deleted, [name]);
    assert.equal(test.groups.size, 0);
    console.log('SYS-01-B.1 R03 confirmed group removed once OK', name);
  }
}

// SYS-01-C: bind the actual CI source without importing or executing the service.
{
  const { API } = await import('typescript/unstable/sync');
  const { createVirtualFileSystem } = await import('typescript/unstable/fs');
  const { isCallExpression, isFunctionDeclaration, isIdentifier, isVariableDeclaration } =
    await import('typescript/unstable/ast');
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const path = (name) => fileURLToPath(new URL(name, import.meta.url)).replaceAll('\\', '/');
  const file = path('./systemd.mjs'),
    config = path('./tsconfig.json');
  const source = readFileSync(file, 'utf8');

  function bindings(text, timerName) {
    const api = new API({
      fs: createVirtualFileSystem({
        [file]: text,
        [config]: JSON.stringify({
          compilerOptions: { allowJs: true, noLib: true, noResolve: true, types: [] },
          files: ['systemd.mjs'],
        }),
      }),
    });
    try {
      const snapshot = api.updateSnapshot({ openProjects: [config] });
      const project = snapshot.getProject(config);
      const tree = project.program.getSourceFile(file);
      assert.equal(tree.text, text);
      const line = (node) => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
      const findFunction = (body, name) => {
        const matches = body.statements.filter(
          (n) => isFunctionDeclaration(n) && n.name?.text === name,
        );
        assert.equal(matches.length, 1);
        return matches[0];
      };
      const service = findFunction(tree, 'testService');
      const setup = findFunction(service.body, 'begin');
      const exercise = findFunction(service.body, 'exerciseService');
      const calls = [],
        timers = [],
        reads = [];
      function visit(node) {
        if (
          isCallExpression(node) &&
          isIdentifier(node.expression) &&
          node.expression.text === 'begin'
        )
          calls.push(node.expression);
        if (
          isVariableDeclaration(node) &&
          node.name.text === timerName &&
          node.parent.parent.parent === exercise.body
        )
          timers.push(node);
        if (
          isIdentifier(node) &&
          node.text === timerName &&
          node.parent.right === node &&
          node.parent.left?.getText(tree) === 'performance.now()'
        )
          reads.push(node);
        node.forEachChild(visit);
      }
      visit(exercise.body);
      assert.equal(calls.length, 2);
      assert.equal(timers.length, 1);
      const timer = timers[0];
      assert.equal(timer.initializer.getText(tree), 'performance.now()');
      const uses = reads.filter((n) => n.pos > timer.end);
      assert.equal(uses.length, 1);
      const declaration = (node) => {
        const symbol = project.checker.getSymbolAtLocation(node);
        assert.equal(symbol?.declarations.length, 1);
        return symbol.declarations[0].resolve();
      };
      assert.ok(
        declaration(timer.name) === timer && declaration(uses[0]) === timer,
        'Crash timer binding',
      );
      return calls.map((call) => {
        const target = declaration(call);
        return {
          call: line(call),
          target: line(target),
          setup: target === setup,
          shadow: target === timer,
        };
      });
    } finally {
      api.close();
    }
  }

  function requireSetup(rows) {
    assert.ok(
      rows.every((row) => row.setup && !row.shadow),
      'SYS-01-C begin shadowed',
    );
  }
  const actual = bindings(source, 'crashStartedAt');
  requireSetup(actual);
  const mutant = bindings(source.replaceAll('crashStartedAt', 'begin'), 'begin');
  assert.ok(mutant.every((row) => row.shadow && !row.setup));
  assert.throws(() => requireSetup(mutant), { message: 'SYS-01-C begin shadowed' });
  const summary = (rows) => rows.map((row) => row.call + '->' + row.target).join(', ');
  console.log(
    'SYS-01-C setup ' +
      summary(actual) +
      '; crash timer bound; in-memory mutation rejected ' +
      summary(mutant),
  );
}
