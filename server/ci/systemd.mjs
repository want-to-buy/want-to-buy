import {
  containerMember,
  recordProcess,
  limitProof,
  within,
  observe,
  remaining,
  commandBudget,
  finishChecked,
  diagnostic,
  runSteps,
  removeOwnedEntry,
} from './ci-steps.mjs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  renameSync,
  linkSync,
  readdirSync,
  copyFileSync,
  cpSync,
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { request } from 'node:https';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { certificates, service } from './https.mjs';

const env = process.env,
  unit = 'wtb-session.service',
  dir = '/run/wtb-session',
  socket = dir + '/api.sock',
  link = '/run/systemd/system/' + unit;
const run = (bin, ...args) =>
  execFileSync(bin, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...commandBudget(35000),
  }).trim();
const sudo = (...args) => run('sudo', '-n', ...args);
const ctl = (...args) => sudo('systemctl', ...args);
const prop = (key, name = unit) => run('systemctl', 'show', name, '-p', key, '--value');
const stat = (p) => sudo('stat', '-c', '%d:%i:%u:%g:%a:%F', p);
const absent = (p) => sudo('test', '!', '-e', p, '-a', '!', '-L', p);
const marker = () => join(env.RUNNER_TEMP, 'wtb-systemd-owned');
const user = 'wtb-api',
  group = 'wtb-proxy';
function guard() {
  assert.ok(
    process.platform === 'linux' &&
      process.getuid() !== 0 &&
      env.GITHUB_ACTIONS === 'true' &&
      env.RUNNER_ENVIRONMENT === 'github-hosted' &&
      env.GITHUB_WORKFLOW === 'CI' &&
      env.GITHUB_JOB === 'systemd' &&
      env.GITHUB_REPOSITORY === 'want-to-buy/want-to-buy' &&
      process.cwd() === join(env.GITHUB_WORKSPACE, 'server') &&
      !('DATABASE_URL' in env) &&
      !['.env', '../.env', 'prisma/.env'].some((p) => existsSync(p)),
  );
  assert.equal(readFileSync('/proc/1/comm', 'utf8').trim(), 'systemd');
  assert.match(readFileSync('/etc/os-release', 'utf8'), /^VERSION_ID="24\.04"$/m);
  assert.match(env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT, /^\d+-\d+$/);
}
export function verifyHost() {
  checkHost();
  absent(marker());
}
function checkHost() {
  guard();
  assert.equal(
    run('ss', '-Hltn', '( sport = :5432 or sport = :443 or sport = :8080 )'),
    '',
    'Occupied port',
  );
  for (const p of [link, dir, marker() + '.next', '/run/credentials/' + unit]) absent(p);
  assert.equal(prop('LoadState'), 'not-found');
  for (const [type, name] of [
    ['passwd', user],
    ['group', group],
  ]) {
    assert.throws(
      () => run('getent', type, name),
      (e) => e.status === 2,
    );
  }
}
const rootOf = (id) => '/opt/wtb-ci-' + id;

const credential = '/run/credentials/' + unit;
const runId = () => env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const entry = (p) => lstatSync(p, { throwIfNoEntry: false });
const identity = (p) => stat(p).split(':').slice(0, 2).join(':');
function save(state, first = false) {
  const file = marker(),
    tmp = file + '.next';
  if (first) absent(file);
  else assert.equal(loadState().id, state.id);
  writeFileSync(tmp, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
  if (first) {
    linkSync(tmp, file);
    unlinkSync(tmp);
  } else renameSync(tmp, file);
}
function loadState() {
  const meta = lstatSync(marker());
  assert.ok(meta.isFile() && meta.uid === process.getuid() && (meta.mode & 0o777) === 0o600);
  const state = JSON.parse(readFileSync(marker(), 'utf8'));
  assert.match(state.id, /^[a-f0-9]{20}$/);
  assert.equal(state.run, runId());
  return state;
}
function present(p) {
  try {
    absent(p);
    return false;
  } catch (e) {
    if (e.status !== 1) throw e;
    stat(p);
    return true;
  }
}
function account(kind, name) {
  try {
    return run('getent', kind, name).split(':');
  } catch (e) {
    if (e.status === 2) return null;
    throw e;
  }
}
function scan(state, phase) {
  let text;
  try {
    text = sudo(
      'journalctl',
      '--no-pager',
      '-o',
      'cat',
      '-b',
      '-u',
      unit,
      '-u',
      'wtb-web-' + state.id + '.service',
    );
  } catch {
    throw Error('Journal unavailable');
  }
  const candidates = text.match(/[a-f0-9]{64}|[A-Za-z0-9_-]{43}/g) ?? [];
  assert.ok(
    !candidates.some((value) => state.hashes.includes(digest(value))) &&
      !/postgres(?:ql)?:\/\/|__Host-wtb_session=|Bearer\s|BEGIN .*PRIVATE KEY|[a-f0-9]{64}/i.test(
        text.replace(/(?:[a-zA-Z0-9_.-]+\.service|\/opt\/wtb-ci-[a-f0-9]{20})/g, ''),
      ),
    'Journal pattern matched',
  );
  console.log('Journal sampled without raw output: ' + phase);
  return text;
}
// Retry only observations, never destructive operations or identity checks.
function released(label, check) {
  const start = performance.now();
  try {
    observe(check);
  } catch (e) {
    console.error(diagnostic('release ' + label, e));
    throw e;
  } finally {
    console.log('Release observation ' + label + ' ms=' + Math.round(performance.now() - start));
  }
}

const coverage = dir + '/acl-coverage';
// Only PID/UID/state and membership flags leave the observer. No command lines.
function waitForIdle(uid, root, web) {
  const seen = new Set();
  released('processes', () => {
    const output = sudo(
      '/usr/bin/python3',
      '-I',
      '-c',
      String.raw`
import os,sys
uid,root,web=sys.argv[1:]
for pid in os.listdir('/proc'):
 if not pid.isdecimal(): continue
 p='/proc/'+pid
 try:
  with open(p+'/status') as f:
   fields=dict(x.split(':',1) for x in f if x.startswith(('Uid:','State:')))
  owner=fields['Uid'].split()[1]
  with open(p+'/cgroup') as f: groups=f.read().splitlines()
  api=any('wtb-session.service' in x.split('/') for x in groups)
  proxy=any(web+'.service' in x.split('/') for x in groups)
  try: exe=os.readlink(p+'/exe')
  except FileNotFoundError: exe=''
  if owner==uid or api or proxy or exe in (root+'/node',root+'/nginx'):
   print(pid,owner,fields['State'].split()[0],int(api),int(proxy))
 except (FileNotFoundError,ProcessLookupError): continue
`,
      uid ?? '-',
      root,
      web,
    );
    if (!output) return;
    for (const row of output.split('\n')) {
      assert.match(row, /^\d+ \d+ [A-Za-z] [01] [01]$/);
      if (seen.has(row)) continue;
      seen.add(row);
      const [pid, owner, status, api, proxy] = row.split(' ');
      console.log(
        'Process pending PID=' +
          pid +
          ' UID=' +
          owner +
          ' state=' +
          status +
          ' API-cgroup=' +
          api +
          ' proxy-cgroup=' +
          proxy,
      );
    }
    assert.fail('Processes still present');
  });
}

function coverageFiles(state, verify = false) {
  assert.ok(state.coverage);
  assert.equal(stat(dir), state.directory);
  assert.equal(stat(coverage), state.coverage);
  const files = sudo('ls', '-A1', coverage).split('\n').filter(Boolean);
  const main = files.filter((name) => name.endsWith('-0.json'));
  if (verify) assert.equal(main.length, 1);
  for (const name of files) {
    assert.match(name, /^coverage-\d+-\d+-\d+\.json$/);
    assert.equal(name.split('-')[1], state.pid);
    if (verify) {
      const created = Number(name.split('-')[2]);
      assert.ok(created >= state.windowStart && created <= Date.now());
    }
    const path = coverage + '/' + name;
    const meta = stat(path);
    assert.equal(sudo('stat', '-c', '%u:%h:%F', path), state.uid + ':1:regular file');
    if (verify && name === main[0]) {
      // Report counts only, never source maps, paths, or coverage data.
      const counts = JSON.parse(
        sudo(
          '-u',
          user,
          '/usr/bin/python3',
          '-I',
          '-c',
          String.raw`
import json,sys
with open(sys.argv[1]) as f: data=json.load(f)['result']
profile,=[s for s in data if s['url']==sys.argv[2]+'/production-profile.js']
# A failed getfacl would reach privateMode but not the requireSafe throw.
with open(sys.argv[3],encoding='utf8') as f: source=f.read()
guard,=[f for f in profile['functions'] if f['functionName']=='requireSafe']
offset=source.index('throw ', guard['ranges'][0]['startOffset'])
ranges=[r for r in guard['ranges'] if r['startOffset']<=offset<r['endOffset']]
throws=min(ranges,key=lambda r:r['endOffset']-r['startOffset'])['count']
print(json.dumps({'throws':throws,**{f['functionName']:f['ranges'][0]['count'] for f in profile['functions'] if f['functionName'] in ('loadCredential','privateMode','checkNode','checkVacant','parseCredential')}}))
`,
          path,
          'file://' + rootOf(state.id) + '/dist',
          rootOf(state.id) + '/dist/production-profile.js',
        ),
      );
      assert.deepEqual(
        counts,
        state.reject
          ? {
              throws: 1,
              loadCredential: 1,
              checkNode: 5,
              privateMode: 2,
              checkVacant: 0,
              parseCredential: 0,
            }
          : {
              throws: 0,
              loadCredential: 1,
              checkNode: 6,
              privateMode: 3,
              checkVacant: 1,
              parseCredential: 1,
            },
      );
      console.log(
        'ACL application V8 counts verified ' +
          (state.reject ? 'rejected at file check' : 'credential accepted'),
      );
    }
    assert.equal(stat(path), meta);
    sudo('unlink', path);
  }
  assert.equal(stat(coverage), state.coverage);
  sudo('rmdir', coverage);
  delete state.coverage;
  delete state.pid;
  delete state.ticks;
  delete state.windowStart;
  delete state.invocation;
  delete state.reject;
  save(state);
}

let cleanupStarted;
let releaseMarker;
export async function finishHost() {
  guard();
  await finishChecked(
    [
      [
        'container ID absence',
        () => {
          if (!entry(marker())) return;
          const { container } = loadState();
          assert.match(container, /^[a-f0-9]{64}$/);
          assert.equal(
            run(
              'docker',
              '--host=unix:///var/run/docker.sock',
              'ps',
              '-aq',
              '--no-trunc',
              '--filter',
              'id=' + container,
            ),
            '',
          );
        },
      ],
      ['verifyHost', checkHost],
      [
        'container label absence',
        () =>
          assert.equal(
            run(
              'docker',
              '--host=unix:///var/run/docker.sock',
              'ps',
              '-aq',
              '--no-trunc',
              '--filter',
              'label=wtb.ci=' + runId(),
            ),
            '',
          ),
      ],
      [
        'journal postconditions',
        () => {
          if (entry(marker())) scan(loadState(), 'postconditions');
        },
      ],
    ],
    () => {
      if (entry(marker()) || releaseMarker) {
        assert.ok(releaseMarker);
        releaseMarker();
      }
      absent(marker());
    },
  );
  if (cleanupStarted)
    console.log(
      'Cleanup through postconditions ms=' + Math.round(performance.now() - cleanupStarted),
    );
  console.log('Verified disposable container absent, all ports released and host clean');
}
function cleanup(probe = false) {
  const t = performance.now();
  if (!probe) cleanupStarted ??= t;
  try {
    return cleanupOwned(probe);
  } finally {
    console.log('Cleanup pass ms=' + Math.round(performance.now() - t));
  }
}

export function stopUnits() {
  guard();
  cleanupStarted = performance.now();
  cleanupOwned(false, true);
}

export function checkContainerProcesses(cid, docker) {
  guard();
  if (!entry(marker())) return;
  const state = loadState();
  assert.equal(state.container, cid);
  if (!state.uid) return;
  within(4000, () => {
    const rows = docker(['top', cid, '-eo', 'pid,uid']).split('\n');
    assert.match(rows.shift(), /^\s*PID\s+UID\s*$/);
    assert.ok(rows.length > 0);
    const pids = new Set();
    for (const row of rows) {
      const [, pid, uid] = row.match(/^\s*(\d+)\s+(\d+)\s*$/) ?? [];
      assert.ok(pid && uid);
      if (uid === state.uid) pids.add(pid);
    }
    const host = run('ps', '-eo', 'pid=,uid=')
      .split('\n')
      .map((row) => row.trim().split(/\s+/))
      .filter(([, uid]) => uid === state.uid);
    for (const [pid, uid] of host) {
      const member = containerMember(cid, pids, pid, sudo('cat', '/proc/' + pid + '/cgroup'));
      console.log(
        'UID evidence PID=' +
          pid +
          ' UID=' +
          uid +
          ' top=' +
          pids.has(pid) +
          ' confirmed=' +
          member,
      );
      assert.ok(member, 'Unattributed UID collision');
    }
    assert.equal(host.length, pids.size);
    remaining(4000);
    console.log('Container CID/label + top + cgroup confirmed shared UID processes=' + host.length);
  });
}

export function cleanupHost() {
  guard();
  if (entry(marker())) {
    const { container } = loadState();
    assert.match(container, /^[a-f0-9]{64}$/);
    for (const filter of ['id=' + container, 'label=wtb.ci=' + runId()])
      assert.equal(
        run(
          'docker',
          '--host=unix:///var/run/docker.sock',
          'ps',
          '-aq',
          '--no-trunc',
          '--filter',
          filter,
        ),
        '',
      );
  }
  releaseMarker = cleanup();
}
function cleanupOwned(probe, stopOnly = false) {
  guard();
  const tmp = marker() + '.next';
  let tempFailed = false;
  try {
    if (entry(tmp)) {
      const m = lstatSync(tmp);
      assert.ok(m.isFile() && m.uid === process.getuid() && (m.mode & 0o777) === 0o600);
      // No setup runs before the first marker is committed.
      const pending = JSON.parse(readFileSync(tmp, 'utf8'));
      assert.equal(pending.run, runId());
      if (entry(marker())) assert.equal(pending.id, loadState().id);
      unlinkSync(tmp);
    }
  } catch (error) {
    console.error(diagnostic('cleanup pending marker', error));
    tempFailed = true;
  }
  if (!entry(marker())) {
    assert.ok(!tempFailed, 'Unverified temporary marker');
    return;
  }
  const state = loadState(),
    { id, uid, gid } = state,
    root = rootOf(id),
    web = 'wtb-web-' + id;
  const errors = tempFailed ? ['temporary marker'] : [];
  const step = (label, fn) => {
    try {
      fn();
      if (!probe) console.log('Cleanup OK ' + label);
      return true;
    } catch (error) {
      if (!probe) console.error(diagnostic('cleanup ' + label, error));
      errors.push(label);
      return false;
    }
  };
  step('journal-before', () => scan(state, 'before cleanup'));
  const webGone = step('nginx', () => {
    if (prop('LoadState', web + '.service') !== 'not-found') {
      assert.ok(state.web);
      assert.equal(prop('Description', web + '.service'), 'WTB-' + web);
      ctl('stop', web + '.service');
    }
    released('nginx unit', () => {
      absent('/run/' + web);
      assert.equal(prop('LoadState', web + '.service'), 'not-found');
    });
  });
  const apiGone = step('service', () => {
    if (entry(link)) {
      assert.ok(state.unit);
      assert.equal(readlinkSync(link), root + '/' + unit);
      if (state.link) assert.equal(identity(link), state.link);
      assert.equal(identity(root + '/' + unit), state.unit);
      const loaded = prop('LoadState');
      if (loaded !== 'not-found') {
        assert.equal(prop('Description'), 'WTB Session API ' + id);
        ctl('stop', unit);
        if (prop('ActiveState') === 'failed') ctl('reset-failed', unit);
        released('API PID', () => assert.equal(prop('MainPID'), '0'));
      }
      sudo('unlink', link);
    }
    if (state.unit) ctl('daemon-reload');
    released('API unit', () => assert.equal(prop('LoadState'), 'not-found'));
    absent(link);
    released('credential', () => absent(credential));
  });
  if (stopOnly) {
    if (errors.length) throw Error('Unit stop incomplete');
    console.log('Service stop verified before disconnect');
    return;
  }
  const idle = step('processes', () => {
    assert.ok(webGone && apiGone);
    waitForIdle(uid, root, web);
  });
  const dirGone = step('runtime', () => {
    assert.ok(idle);
    const staging = '/run/wtb-stage-' + id;
    if (present(staging)) {
      assert.equal(identity(staging), state.staging);
      sudo('rmdir', staging);
    }
    absent(staging);
    if (present(dir)) {
      assert.ok(apiGone && state.directory);
      if (
        state.ownerTest &&
        stat(dir) ===
          state.directory.replace(':' + uid + ':' + gid + ':750:', ':0:' + gid + ':750:')
      )
        sudo('chown', user, dir);
      assert.equal(stat(dir), state.directory);
      if (state.coverage && present(coverage)) coverageFiles(state);
      const files = sudo('ls', '-A1', dir);
      if (files) {
        assert.equal(files, 'api.sock');
        assert.equal(stat(socket), state.socket);
        assert.ok(!run('ss', '-Hxl').includes(socket));
        sudo('unlink', socket);
      }
      sudo('rmdir', dir);
    }
    absent(dir);
    assert.ok(!run('ss', '-Hxl').includes(socket));
  });
  const rootGone = step('private-tree', () => {
    if (entry(root)) {
      let m = lstatSync(root);
      if (
        !state.runnerOwned &&
        idle &&
        m.isDirectory() &&
        m.uid === 0 &&
        m.ino === state.root &&
        m.dev === state.dev
      ) {
        sudo('rmdir', root);
        absent(root);
        return;
      }
      assert.ok(
        idle &&
          m.isDirectory() &&
          m.uid === process.getuid() &&
          m.ino === state.root &&
          m.dev === state.dev,
      );
      for (const name of readdirSync(root)) {
        step('private-tree entry', () => {
          assert.ok(state.entries.includes(name));
          const path = join(root, name);
          removeOwnedEntry(
            state.nodes[name],
            () => identity(path),
            () => {
              if (name === 'bad' && entry(path + '/credentials')) {
                assert.equal(identity(path + '/credentials'), state.bad);
                sudo('chown', String(process.getuid()), path + '/credentials');
                chmodSync(path + '/credentials', 0o700);
              }
              rmSync(path, { recursive: true });
            },
          );
        });
      }
      assert.equal(lstatSync(root).ino, state.root);
      sudo('rmdir', root);
    }
    absent(root);
  });
  const userGone = step('user', () => {
    const u = account('passwd', user);
    if (u) {
      assert.ok(idle && dirGone && rootGone && state.userPlanned);
      assert.equal(u[4], 'wtb-' + id);
      assert.equal(u[3], gid);
      if (uid) assert.equal(u[2], uid);
      sudo('userdel', user);
    }
    assert.equal(account('passwd', user), null);
  });
  step('group', () => cleanupGroups(state, { idle, dirGone, rootGone, userGone }, account, sudo));
  step('web-ports', () =>
    assert.equal(run('ss', '-Hltn', '( sport = :443 or sport = :8080 )'), ''),
  );
  step('journal-after', () => scan(state, 'after cleanup'));
  checkCleanupErrors(errors);
  absent(tmp);
  return () => {
    assert.equal(loadState().id, id);
    unlinkSync(marker());
    absent(marker());
    absent(tmp);
    console.log(
      'Verified service, processes, sockets, credential, users, directories, web ports and marker absent',
    );
  };
}

// Use the same checks in the host cleanup and the in-memory regression probes.
export function cleanupGroups(state, { idle, dirGone, rootGone, userGone }, account, sudo) {
  const { id, gid } = state;
  const pendingGroup = 'wtbg-' + id;
  const temp = account('group', pendingGroup);
  if (temp) {
    assert.ok(idle && dirGone && rootGone && userGone);
    assert.ok(state.groupPlanned && temp[2] === gid && temp[3] === '');
    sudo('groupdel', pendingGroup);
  }
  const g = account('group', group);
  if (g) {
    assert.ok(idle && dirGone && rootGone && userGone);
    assert.ok(state.groupRename);
    assert.equal(g[2], gid);
    assert.equal(g[3], '');
    sudo('groupdel', group);
  }
  assert.equal(account('group', group), null);
  assert.equal(account('group', pendingGroup), null);
}
export function checkCleanupErrors(errors) {
  if (errors.length) throw Error('Cleanup incomplete: ' + errors.join(', '));
}

async function until(predicate, signal, ms = 12000) {
  return within(ms, async () => {
    for (let attempt = 0; attempt <= Math.ceil(ms / 100); attempt++) {
      signal.throwIfAborted();
      remaining(ms);
      const ok = await predicate();
      remaining(ms);
      if (ok) return;
      await wait(remaining(100), undefined, { signal });
    }
    throw Error('Timed out');
  });
}
export async function testService({
  db,
  sql,
  appUrl,
  id,
  migrator,
  seed,
  bootstrap,
  container,
  docker,
  signal,
  secrets,
}) {
  guard();
  assert.match(id, /^[a-f0-9]{20}$/);
  assert.match(container, /^[a-f0-9]{64}$/);
  assert.equal(docker(['port', container, '5432/tcp']), '127.0.0.1:5432');
  assert.ok(/^postgresql:\/\/wtb_api:[a-f0-9]{64}@127\.0\.0\.1:5432\/want_to_buy$/.test(appUrl));
  const root = rootOf(id),
    home = root + '/tls/browser',
    web = 'wtb-web-' + id;
  const state = {
    id,
    container,
    run: env.GITHUB_RUN_ID + '-' + env.GITHUB_RUN_ATTEMPT,
    hashes: secrets.map(digest),
    nodes: {},
    entries: [
      'tls',
      'node',
      'node_modules',
      'dist',
      'site',
      'nginx',
      'nginx.conf',
      'database',
      'invalid',
      'bad',
      'ci',
      'package.json',
      unit,
    ],
  };
  let stage = 'setup',
    operation = 'initialize';
  function measure(label, fn) {
    operation = label;
    const then = performance.now();
    const value = fn();
    console.log(
      'Check OK ' + stage + ' / ' + label + ' ms=' + Math.round(performance.now() - then),
    );
    return value;
  }
  function snapshot() {
    const active = prop('ActiveState'),
      result = prop('Result'),
      status = prop('ExecMainStatus');
    console.error(
      'Service state=' +
        (['failed', 'active', 'activating', 'inactive', 'deactivating'].includes(active)
          ? active
          : 'unknown') +
        ' result=' +
        (['success', 'exit-code', 'signal', 'start-limit-hit', 'timeout'].includes(result)
          ? result
          : 'unknown') +
        ' exit=' +
        (/^\d{1,3}$/.test(status) ? status : 'unknown'),
    );
  }
  absent(root);
  function track(name) {
    assert.ok(state.entries.includes(name));
    const value = identity(join(root, name));
    if (state.nodes[name]) assert.equal(state.nodes[name], value);
    state.nodes[name] = value;
    save(state);
  }
  function begin() {
    save(state, true);
    sudo('mkdir', '-m', '700', root);
    const meta = lstatSync(root);
    state.root = meta.ino;
    state.dev = meta.dev;
    save(state);
    sudo('chown', String(process.getuid()), root);
    state.runnerOwned = true;
    save(state);
  }
  async function exerciseService() {
    // Interrupt setup before any fixed-name resource, then prove foreign inode refusal.
    begin();
    const probe = root + '/database';
    writeFileSync(probe, 'fixture', { flag: 'wx', mode: 0o600 });
    track('database');
    renameSync(probe, root + '/invalid');
    track('invalid');
    writeFileSync(probe, 'foreign fixture', { flag: 'wx', mode: 0o600 });
    const foreign = identity(probe);
    assert.throws(
      () => cleanup(true),
      /^Error: Cleanup incomplete: private-tree entry, private-tree$/,
    );
    absent(root + '/invalid'); // the independently owned sibling was removed
    assert.equal(identity(probe), foreign);
    assert.equal(readFileSync(probe, 'utf8'), 'foreign fixture');
    unlinkSync(probe); // only the sentinel created above
    const releaseProbe = cleanup();
    releaseProbe();
    cleanup();
    console.log('Interrupted setup, foreign inode protection and repeated cleanup OK');
    state.nodes = {};
    delete state.runnerOwned;
    delete state.root;
    delete state.dev;
    begin();
    const pendingGroup = 'wtbg-' + id;
    assert.equal(account('group', pendingGroup), null);
    state.gid = String(30000 + (parseInt(id.slice(0, 6), 16) % 29000));
    assert.equal(account('group', state.gid), null);
    state.groupPlanned = true;
    save(state);
    sudo('groupadd', '--gid', state.gid, pendingGroup);
    assert.equal(account('group', pendingGroup)[2], state.gid);
    state.groupRename = true;
    save(state);
    sudo('groupmod', '-n', group, pendingGroup);
    assert.equal(account('group', group)[2], state.gid);
    state.userPlanned = true;
    save(state);
    sudo(
      'useradd',
      '--system',
      '--comment',
      'wtb-' + id,
      '--no-create-home',
      '--gid',
      group,
      '--shell',
      '/usr/sbin/nologin',
      user,
    );
    state.uid = run('id', '-u', user);
    save(state);
    const staging = '/run/wtb-stage-' + id;
    absent(staging);
    absent(dir);
    sudo('mkdir', '-m', '750', staging);
    state.staging = identity(staging);
    save(state);
    sudo('chown', user + ':' + group, staging);
    state.directory = stat(staging);
    save(state);
    sudo('mv', '-T', '--no-clobber', staging, dir);
    assert.equal(stat(dir), state.directory);
    absent(staging);
    mkdirSync(root + '/tls', { mode: 0o700 });
    track('tls');
    const ca = certificates(root + '/tls', home);
    chmodSync(root + '/tls', 0o711);
    for (const [src, target] of [
      ['../dist', 'site'],
      ['dist', 'dist'],
      ['node_modules', 'node_modules'],
    ]) {
      mkdirSync(root + '/' + target);
      track(target);
      cpSync(src, root + '/' + target, { recursive: true, verbatimSymlinks: true });
    }
    copyFileSync('package.json', root + '/package.json');
    track('package.json');
    copyFileSync(process.execPath, root + '/node');
    track('node');
    copyFileSync(join(env.RUNNER_TEMP, 'nginx-bin/usr/sbin/nginx'), root + '/nginx');
    track('nginx');
    for (const p of ['node', 'nginx']) chmodSync(root + '/' + p, 0o755);
    writeFileSync(root + '/database', appUrl, { flag: 'wx', mode: 0o600 });
    track('database');
    writeFileSync(root + '/invalid', appUrl.replace('want_to_buy', 'wrong_target'), {
      flag: 'wx',
      mode: 0o600,
    });
    track('invalid');
    mkdirSync(root + '/bad', { mode: 0o700 });
    track('bad');
    mkdirSync(root + '/bad/credentials');
    state.bad = identity(root + '/bad/credentials');
    save(state);
    writeFileSync(root + '/bad/credentials/database', appUrl, { mode: 0o600 });
    sudo(
      'chown',
      user + ':' + group,
      root + '/bad/credentials',
      root + '/bad/credentials/database',
    );
    sudo('chmod', '0500', root + '/bad/credentials');
    chmodSync(root, 0o711);
    const normal = readFileSync('ci/wtb-session.service.in', 'utf8')
      .replaceAll('@@ROOT@@', root)
      .replace('@@ID@@', id)
      .replace('@@DOMAIN@@', 'wtb.test');
    const negative = normal.replace('Restart=on-failure', 'Restart=no');
    function configure(contents) {
      if (state.unit) assert.equal(identity(root + '/' + unit), state.unit);
      writeFileSync(root + '/' + unit, contents);
      track(unit);
      state.unit = state.nodes[unit];
      save(state);
      if (!lstatSync(link, { throwIfNoEntry: false })) sudo('ln', '-s', root + '/' + unit, link);
      assert.equal(readlinkSync(link), root + '/' + unit);
      if (state.link) assert.equal(identity(link), state.link);
      state.link = identity(link);
      save(state);
      ctl('daemon-reload');
      assert.equal(prop('Description'), 'WTB Session API ' + id);
      if (prop('ActiveState') === 'failed') ctl('reset-failed', unit);
    }
    const noListener = () => assert.ok(!run('ss', '-Hxl').includes(socket));
    function remember() {
      state.socket = stat(socket);
      save(state);
    }
    function removeOwned() {
      noListener();
      assert.equal(stat(dir), state.directory);
      assert.equal(stat(socket), state.socket);
      sudo('unlink', socket);
      delete state.socket;
      save(state);
    }
    async function failed(ms) {
      await until(() => prop('ActiveState') === 'failed', signal, ms);
      assert.equal(prop('Result'), 'exit-code');
      assert.equal(prop('ExecMainStatus'), '1');
      assert.equal(prop('MainPID'), '0');
      noListener();
      released('credential', () => absent(credential));
      scan(state, 'negative exit');
      if (state.socket) assert.equal(stat(socket), state.socket);
      else absent(socket);
      console.log('Nonzero exit, no listener OK: ' + stage);
    }
    async function refuse(label, config = negative) {
      stage = label;
      operation = 'configure refusal';
      configure(config);
      operation = 'negative start';
      ctl('start', unit);
      operation = 'verify refusal';
      await failed();
    }
    async function start(action = 'start', label = 'healthy ' + action, began) {
      const t = began ?? performance.now();
      stage = label;
      if (!began) measure('systemctl ' + action, () => ctl(action, unit));
      operation = 'service state and listener';
      await until(() => {
        assert.notEqual(prop('ActiveState'), 'failed');
        return run('ss', '-Hxl').includes(socket);
      }, signal);
      remember();
      const pid = prop('MainPID');
      assert.match(pid, /^[1-9]\d*$/);
      measure('active service', () => assert.equal(prop('ActiveState'), 'active'));

      measure('Unix health', () => assert.equal(sudoHealth(), 200));
      operation = 'process identity and socket';
      assert.equal(sudo('readlink', '/proc/' + pid + '/exe'), root + '/node');
      assert.equal(sudo('readlink', '/proc/' + pid + '/cwd'), root);
      assert.ok(
        sudo('cat', '/proc/' + pid + '/cmdline') === root + '/node\0' + root + '/dist/index.js\0',
      );
      assert.equal(
        run('ps', '-p', pid, '-o', 'uid=,gid=').split(/\s+/).join(':'),
        state.uid + ':' + state.gid,
      );
      assert.ok(!sudo('ss', '-Hltnp').includes('pid=' + pid + ','));
      assert.equal(stat(dir), state.directory);
      assert.equal(
        sudo('stat', '-c', '%U:%G:%a', dir, socket),
        'wtb-api:wtb-proxy:750\nwtb-api:wtb-proxy:660',
      );
      console.log('Startup to verified health ms=' + Math.round(performance.now() - t));
      return pid;
    }

    function sudoHealth() {
      return Number(
        sudo(
          '-u',
          user,
          '-g',
          group,
          'curl',
          '-q',
          '--noproxy',
          '*',
          '-sf',
          '--max-time',
          '4',
          '--unix-socket',
          socket,
          '-H',
          'Host: wtb.test',
          '-H',
          'X-Forwarded-For: 127.0.0.5',
          '-H',
          'X-Forwarded-Proto: https',
          '-o',
          '/dev/null',
          '-w',
          '%{http_code}',
          'http://wtb.test/api/health',
        ),
      );
    }
    async function stopped() {
      await until(() => prop('ActiveState') === 'inactive', signal);
      assert.equal(prop('ExecMainStatus'), '0');
      assert.equal(prop('Result'), 'success');
      noListener();
      absent(socket);
      released('credential', () => absent(credential));
      delete state.socket;
      save(state);
    }
    async function stopHealthy() {
      const t = performance.now();
      ctl('stop', unit);
      await stopped();
      console.log('Shutdown to release ms=' + Math.round(performance.now() - t));
    }
    configure(normal);
    const initial = await start();
    // Inspect the actual service mount namespace without reading the payload.
    const inside = (...args) => sudo('nsenter', '--target', initial, '--mount', '--', ...args);
    for (const target of [credential, credential + '/database']) {
      const acl = inside('getfacl', '-cpn', '--', target);
      const perms = target === credential ? 'r-x' : 'r--';
      const meta = inside('stat', '-c', '%u:%a', target);
      if (meta.startsWith('0:')) {
        assert.equal(meta, target === credential ? '0:550' : '0:440');
        assert.equal(
          acl,
          [
            'user::' + perms,
            'user:' + state.uid + ':' + perms,
            'group::---',
            'mask::' + perms,
            'other::---',
          ].join('\n'),
        );
      } else {
        assert.ok(
          target === credential
            ? [state.uid + ':500', state.uid + ':700'].includes(meta)
            : meta === state.uid + ':400',
        );
        assert.equal(
          acl,
          'user::' + (meta.endsWith(':700') ? 'rwx' : perms) + '\ngroup::---\nother::---',
        );
      }
      inside(
        'setpriv',
        '--reuid=nobody',
        '--regid=nogroup',
        '--clear-groups',
        '/usr/bin/test',
        '!',
        '-r',
        target,
      );
      console.log('LoadCredential metadata', meta, acl.replaceAll('\n', ' '));
    }
    sudo('-u', user, 'test', '!', '-r', root + '/bad/credentials/database');
    sudo('-u', user, 'test', '!', '-r', root + '/database');
    sudo('-u', user, 'test', '!', '-w', root);
    for (const [key, value] of Object.entries({
      User: user,
      Group: group,
      UMask: '0077',
      RuntimeDirectoryMode: '0750',
      Restart: 'on-failure',
      TimeoutStopUSec: '30s',
      NoNewPrivileges: 'yes',
      ProtectSystem: 'strict',
      StartLimitBurst: '3',
    }))
      assert.equal(prop(key), value, key);
    sudo(
      '-u',
      'nobody',
      '--',
      '/usr/bin/python3',
      '-c',
      'import socket,errno,sys;sys.exit(socket.socket(socket.AF_UNIX).connect_ex(sys.argv[1])!=errno.EACCES)',
      socket,
    );
    assert.notEqual(await start('restart'), initial);
    await stopHealthy();
    console.log('Real start, UID/GID, Unix-only 0660, nobody denied, restart and stop OK');
    for (const setting of [
      'WTB_AUTH_MODE=jwt',
      'WTB_SESSION_ORIGIN=http://wtb.test',
      'WTB_TRUSTED_PROXY=tcp',
      'WTB_E2E=1',
      'WTB_SESSION_HTTP=1',
      'DATABASE_URL=synthetic',
      'JWT_SECRET=synthetic',
      'PORT=3001',
      'PRISMA_CLIENT_ENGINE_TYPE=binary',
    ]) {
      await refuse(
        setting.split('=')[0],
        negative.replace('[Install]', 'Environment=' + setting + '\n[Install]'),
      );
    }
    const manual = negative.replace(
      'RuntimeDirectory=wtb-session',
      'Environment=RUNTIME_DIRECTORY=' + dir,
    );
    await refuse('root', manual.replace('User=wtb-api', 'User=root'));
    await refuse('missing credential', negative.replace(/^LoadCredential=.*$/m, ''));
    await refuse('wrong database', negative.replace('/database\n', '/invalid\n'));
    const file = root + '/bad/credentials/database',
      target = credential + '/database';
    const version = run('/usr/bin/mountpoint', '--version').match(/util-linux \d+(?:\.\d+)+/);
    assert.ok(version);
    console.log('mountpoint ' + version[0]);
    // Retain systemd's own credential mounts. Overlay only the synthetic file.
    const mounted = negative.replace(
      '[Service]',
      '[Service]\nBindReadOnlyPaths=' + file + ':' + target,
    );
    await refuse('writable credential', mounted);
    stage = 'positive ACL';
    measure('file owner', () => sudo('chown', 'root:root', file));
    measure('file mode', () => sudo('chmod', '0400', file));
    measure('initial metadata', () =>
      assert.equal(sudo('stat', '-c', '%u:%g:%a:%h', file), '0:0:400:1'),
    );
    const baseAcl = measure('base ACL', () => 'u:' + state.uid + ':r--,g::---,o::---,m::r--');
    const expected = [
      'user::r--',
      'user:' + state.uid + ':r--',
      'group::---',
      'mask::r--',
      'other::---',
    ].join('\n');
    const applyAcl = (spec) => {
      measure('clear extended ACL', () => sudo('setfacl', '-b', file));
      measure('setfacl', () => sudo('setfacl', '-n', '-m', spec, file));
      for (const who of [user, 'nobody'])
        measure('deny host path ' + who, () => sudo('-u', who, 'test', '!', '-r', file));
      return measure('getfacl', () => sudo('getfacl', '-cpn', '--', file));
    };

    mkdirSync(root + '/ci', { mode: 0o755 });
    track('ci');
    copyFileSync('ci/acl-proof.mjs', root + '/ci/acl-proof.mjs');
    chmodSync(root + '/ci/acl-proof.mjs', 0o644);
    writeFileSync(
      root + '/ci/start.sh',
      [
        'set -eu',
        root + '/node ' + root + '/ci/acl-proof.mjs main',
        'export NODE_V8_COVERAGE=' + coverage,
        'exec ' + root + '/node ' + root + '/dist/index.js',
      ].join('\n') + '\n',
    );
    const control = mounted.replace(
      /^ExecStart=.*$/m,
      'ExecStartPre=' +
        root +
        '/node ' +
        root +
        '/ci/acl-proof.mjs pre\nExecStart=/bin/sh ' +
        root +
        '/ci/start.sh',
    );
    const ids = new Set(),
      starts = new Set();
    const startTicks = (pid) =>
      sudo('cat', '/proc/' + pid + '/stat')
        .split(') ')
        .at(-1)
        .split(/\s+/)[19];
    async function exerciseAcl(label, spec = baseAcl, extra) {
      stage = label;
      const reject = spec !== baseAcl,
        wide = spec.endsWith('m::rw-');
      const acl = applyAcl(spec);
      operation = 'exact source ACL';
      const lines = expected.split('\n');
      if (wide) lines[3] = 'mask::rw-';
      if (extra) lines.push(extra);
      assert.deepEqual(acl.split('\n').sort(), lines.sort());
      assert.equal(sudo('stat', '-c', '%u:%g:%a:%h', file), wide ? '0:0:460:1' : '0:0:440:1');
      assert.equal(
        sudo('stat', '-c', '%u:%g:%a', root + '/bad/credentials'),
        state.uid + ':' + state.gid + ':500',
      );
      writeFileSync(
        root + '/ci/expected.json',
        JSON.stringify({
          uid: state.uid,
          gid: state.gid,
          source: identity(file),
          hostNS: readlinkSync('/proc/self/ns/mnt'),
          mode: wide ? 0o460 : 0o440,
          acl,
          reject,
        }),
      );
      measure('configure bind mount', () => configure(control));
      assert.equal(stat(dir), state.directory);
      sudo('-u', user, 'mkdir', '-m', '700', coverage);
      state.coverage = stat(coverage);
      state.reject = reject;
      save(state);
      noListener();
      absent(socket);
      const began = performance.now();
      operation = 'ExecStartPre and start';
      let inv;
      const seen = new Set();
      function journal() {
        assert.match(inv, /^[0-9a-f]{32}$/);
        const lines = sudo(
          'journalctl',
          '--no-pager',
          '-b',
          '-o',
          'cat',
          '_SYSTEMD_INVOCATION_ID=' + inv,
        ).split('\n');
        for (const line of lines) {
          if (
            !/^ACL (?:(?:pre|main) (?:path|directory|namespace|dir-record|file-record|identity|owner-mode|access|acl|checkNode|mountpoint (?:file|dir) exit=\d{1,3}|verified (?:accept|reject) mnt:\[\d+\])|probe refused at (?:context|path|directory|namespace|dir-record|file-record|identity|owner-mode|access|acl|checkNode|handoff))$/.test(
              line,
            ) ||
            seen.has(line)
          )
            continue;
          seen.add(line);
          console.log(line);
        }
        return lines;
      }
      try {
        ctl('start', unit);
      } catch (error) {
        await runSteps([
          [
            'ACL start',
            () => {
              throw error;
            },
          ],
          [
            'ACL start diagnosis',
            () => {
              const status = prop('ExecStartPre').match(/status=(\d{1,3})\b/)?.[1];
              console.error('ExecStartPre status=' + (status ?? 'unknown'));
              inv = prop('InvocationID');
              assert.ok(!ids.has(inv));
              journal();
            },
          ],
        ]);
      }
      inv = prop('InvocationID');
      assert.ok(!ids.has(inv));

      const pid = prop('MainPID');
      assert.match(pid, /^[1-9]\d*$/);
      const ticks = startTicks(pid);
      recordProcess(ids, starts, inv, pid, ticks);
      state.pid = pid;
      state.invocation = inv;
      state.ticks = ticks;
      save(state);
      operation = 'current pre and main namespace evidence';
      const nsId = sudo('readlink', '/proc/' + pid + '/ns/mnt');
      const result = reject ? 'reject' : 'accept';
      await until(() => {
        const lines = journal();
        assert.equal(prop('ActiveState'), 'active');
        return (
          lines.some((x) => x.startsWith('ACL pre verified ' + result + ' ')) &&
          lines.includes('ACL main verified ' + result + ' ' + nsId)
        );
      }, signal);
      const ns = (...args) => sudo('nsenter', '--target', pid, '--mount', '--', ...args);
      measure('MainPID read-only file bind identity', () => {
        assert.equal(ns('stat', '-c', '%d:%i', target), identity(file));
        assert.equal(ns('getfacl', '-cpn', '--', target), acl);
      });
      const as = (uid, gid, ...args) =>
        ns(
          'setpriv',
          '--reuid=' + uid,
          '--regid=' + gid,
          '--clear-groups',
          '/usr/bin/test',
          ...args,
        );
      measure('allow API in namespace', () => as(state.uid, state.gid, '-r', target));
      measure('deny API source path in namespace', () => as(state.uid, state.gid, '!', '-r', file));
      measure('deny nobody in namespace', () => as('nobody', 'nogroup', '!', '-r', target));

      assert.equal(prop('MainPID'), pid);
      assert.equal(prop('InvocationID'), inv);
      assert.equal(startTicks(pid), ticks);
      assert.equal(stat(coverage), state.coverage);
      assert.equal(sudo('ls', '-A1', coverage), '');
      state.windowStart = Date.now();
      save(state);
      writeFileSync(root + '/ci/go-' + inv, '', { flag: 'wx' });
      if (reject) {
        operation = 'application ACL rejection';
        await failed();
        assert.equal(prop('ExecMainPID'), pid);
        await until(() => {
          const log = journal();
          return (
            log.includes('Session service failure: preflight') &&
            log.includes('Production startup refused')
          );
        }, signal);
      } else {
        assert.equal(await start('start', label, began), pid);
        await stopHealthy();
      }
      operation = 'production branch evidence';
      assert.equal(state.invocation, inv);
      assert.equal(state.ticks, ticks);
      coverageFiles(state, true);
      console.log('ACL run verified invocation=' + inv + ' pid=' + pid + ' startTicks=' + ticks);
      console.log('ACL verified ' + label);
    }
    await exerciseAcl('positive ACL');
    for (const [name, spec, extra] of [
      ['named UID', baseAcl + ',u:nobody:---', 'user:' + run('id', '-u', 'nobody') + ':---'],
      [
        'named group',
        baseAcl + ',g:nogroup:---',
        'group:' + account('group', 'nogroup')[2] + ':---',
      ],
      ['excess mask', baseAcl.replace('m::r--', 'm::rw-')],
    ]) {
      await exerciseAcl(name, spec, extra);
      await exerciseAcl('restored after ' + name);
    }
    assert.equal(ids.size, 7);
    assert.equal(starts.size, 7);
    state.ownerTest = true;
    save(state);
    sudo('chown', 'root', dir);
    await runSteps([
      ['runtime owner', () => refuse('wrong runtime owner', manual)],
      [
        'restore runtime owner',
        () => {
          sudo('chown', user, dir);
          state.ownerTest = false;
          save(state);
        },
      ],
    ]);
    for (const args of [['touch'], ['ln', '-s', 'missing']]) {
      absent(socket);
      sudo('-u', user, ...args, socket);
      remember();
      await refuse('occupied path ' + args[0]);
      removeOwned();
    }
    const other = 'wtb_clean_' + id;
    sql('ALTER DATABASE want_to_buy ALLOW_CONNECTIONS false', other);
    await runSteps([
      ['database unavailable', () => refuse('database unavailable')],
      [
        'restore database',
        () => {
          sql('ALTER DATABASE want_to_buy ALLOW_CONNECTIONS true', other);
        },
      ],
    ]);
    for (const [label, bad, restore] of [
      [
        'Session missing',
        'ALTER TABLE "Session" RENAME TO hidden_session',
        'ALTER TABLE hidden_session RENAME TO "Session"',
      ],
      [
        'extra privilege',
        'GRANT DELETE ON "Session" TO wtb_api',
        'REVOKE DELETE ON "Session" FROM wtb_api',
      ],
      [
        'missing privilege',
        'REVOKE UPDATE(role) ON "User" FROM wtb_api',
        'GRANT UPDATE(role) ON "User" TO wtb_api',
      ],
      ['membership', 'GRANT ' + seed + ' TO wtb_api', 'REVOKE ' + seed + ' FROM wtb_api'],
      [
        'object owner',
        'ALTER TABLE "Session" OWNER TO ' + seed,
        'ALTER TABLE "Session" OWNER TO ' + migrator,
      ],
      ...[
        '"User" DISABLE TRIGGER revoke_sessions_on_role_change',
        '"Session" DISABLE TRIGGER prevent_session_revocation_change',
      ].map((t) => [t, 'ALTER TABLE ' + t, 'ALTER TABLE ' + t.replace('DISABLE', 'ENABLE')]),
    ]) {
      sql(bad);
      await runSteps([
        ['negative database case', () => refuse(label)],
        ['restore fixture', () => sql(restore)],
      ]);
    }
    async function withLock(relation, exercise) {
      // An independent connection holds the lock. The sleep is only a safety lease.
      docker([
        'exec',
        '-d',
        container,
        'psql',
        '-X',
        '-U',
        bootstrap,
        '-d',
        'want_to_buy',
        '-v',
        'ON_ERROR_STOP=1',
        '-c',
        'BEGIN; LOCK TABLE ' +
          relation +
          ' IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(90); ROLLBACK;',
      ]);
      let blocker;
      await until(() => {
        blocker = sql(
          "SELECT pid FROM pg_stat_activity WHERE usename='" +
            bootstrap +
            "' AND wait_event='PgSleep' AND query LIKE 'BEGIN; LOCK TABLE %'",
        );
        return /^[1-9]\d*$/.test(blocker);
      }, signal);
      let released = false;
      function release() {
        if (!released) {
          assert.equal(sql('SELECT pg_terminate_backend(' + blocker + ',3000)'), 't');
          released = true;
        }
      }
      const blocked = () =>
        until(
          () =>
            sql(
              "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE usename='wtb_api' AND " +
                blocker +
                '=ANY(pg_blocking_pids(pid)))',
            ) === 't',
          signal,
        );
      await runSteps([
        ['lock exercise', () => exercise(blocked, release)],
        ['release lock', release],
      ]);
    }
    stage = 'blocked preflight';
    configure(negative);
    await withLock('pg_catalog.pg_shdepend', async (blocked) => {
      const begin = performance.now();
      ctl('start', unit);
      await blocked();
      noListener();
      await failed(47000);
      const ms = Math.round(performance.now() - begin);
      console.log('Blocked preflight to actual exit (ms)', ms);
      assert.ok(ms >= 39000 && ms < 48000);
    });
    configure(normal);
    const pid = await start();
    const interruptStart = performance.now();
    sudo('kill', '-INT', pid);
    await stopped();
    console.log('Recovery and SIGINT OK ms=' + Math.round(performance.now() - interruptStart));
    configure(negative);
    await start();
    stage = 'nginx';
    writeFileSync(
      root + '/nginx.conf',
      readFileSync('ci/nginx.conf.template', 'utf8')
        .replaceAll('@@ROOT@@/leaf.', root + '/tls/leaf.')
        .replaceAll('@@ROOT@@', root)
        .replaceAll('@@SOCKET@@', socket)
        .replaceAll('127.0.0.1:8443', '127.0.0.1:443')
        .replaceAll(':8443', ''),
    );
    const cmd = root + '/nginx -p /run/' + web + '/ -c ' + root + '/nginx.conf -e stderr';
    track('nginx.conf');
    state.web = true;
    save(state);
    service(
      web,
      'www-data',
      ['-p', 'SupplementaryGroups=wtb-proxy', '-p', 'AmbientCapabilities=CAP_NET_BIND_SERVICE'],
      '/bin/sh',
      '-ec',
      'cd /run/' + web + '; ' + cmd + ' -t; touch ready; exec ' + cmd,
    );
    await until(() => {
      try {
        sudo('test', '-f', '/run/' + web + '/ready');
        return true;
      } catch {
        return false;
      }
    }, signal);
    stage = 'HTTPS proxy';
    await (
      await import('./https-proxy.mjs')
    ).proxyTests(ca, (token) => {
      assert.match(token, /^[A-Za-z0-9_-]{43}$/);
      state.hashes.push(digest(token));
      secrets.push(token);
      save(state);
    });
    stage = 'Chromium H01-H10';
    await (await import('./https-browser.mjs')).browserTests(db, home, signal);
    for (const forced of [false, true]) {
      if (forced) await start();
      stage = forced ? 'forced shutdown' : 'graceful shutdown';
      await withLock('public."Ad"', async (blocked, release) => {
        const pending = new Promise((resolve) => {
          const req = request(
            {
              hostname: '127.0.0.1',
              servername: 'wtb.test',
              headers: { Host: 'wtb.test' },
              ca,
              path: '/api/ads',
              agent: false,
              signal: AbortSignal.timeout(40000),
            },
            (res) => {
              res.on('end', () => resolve(res.statusCode));
              res.resume();
            },
          );
          req.on('error', () => resolve(0));
          req.end();
        });
        await blocked();
        const begin = performance.now();
        ctl('--no-block', 'stop', unit);
        await until(() => !run('ss', '-Hxl').includes(socket), signal);
        await blocked();
        delete state.socket;
        save(state);
        if (!forced) release();
        assert.equal(await pending, forced ? 502 : 200);
        if (forced) await failed(30000);
        else await stopped();
        const ms = Math.round(performance.now() - begin);
        console.log(stage + ' real SIGTERM to exit (ms)', ms);
        assert.ok(forced ? ms >= 19000 && ms < 30000 : ms < 20000);
      });
    }
    // configure resets the preceding failed unit before the first counted start.
    configure(normal);
    const systemdVersion = run('systemctl', '--version').match(/^systemd \d+/);
    assert.ok(systemdVersion);
    console.log(systemdVersion[0]);
    function policy() {
      for (const [key, value] of Object.entries({
        Restart: 'on-failure',
        RestartUSec: '5s',
        StartLimitIntervalUSec: '2min',
        StartLimitBurst: '3',
      })) {
        assert.equal(prop(key), value, key);
        console.log('Policy ' + key + '=' + value);
      }
    }
    function noJob() {
      assert.equal(run('systemctl', 'list-jobs', '--no-legend', '--no-pager', unit), '');
    }
    function cursor() {
      const c = JSON.parse(
        sudo('journalctl', '-b', '--no-pager', '-n', '1', '-o', 'json', '_PID=1'),
      ).__CURSOR;
      assert.ok(typeof c === 'string' && c.length > 0);
      return c;
    }
    function evidence(after) {
      const data = sudo(
        'journalctl',
        '-b',
        '--no-pager',
        '--after-cursor=' + after,
        '-u',
        unit,
        '-o',
        'json',
      );
      const rows = data
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      const denied = rows.some(
        (row) => row._PID === '1' && row.MESSAGE === unit + ': Start request repeated too quickly.',
      );
      const refusals = new Set();
      for (const row of rows) {
        if (row._SYSTEMD_UNIT !== unit || row.MESSAGE !== 'Production startup refused') continue;
        assert.match(row._SYSTEMD_INVOCATION_ID, /^[0-9a-f]{32}$/);
        refusals.add(row._SYSTEMD_INVOCATION_ID);
      }
      return { denied, refusals };
    }
    const fields =
      'ActiveState,SubState,Result,NRestarts,MainPID,ExecMainCode,ExecMainStatus,InvocationID,ExecMainPID';
    let previous = '';
    function transition() {
      const output = run('systemctl', 'show', '--all', '--property=' + fields, unit);
      const row = Object.fromEntries(output.split('\n').map((line) => line.split('=')));
      for (const key of fields.split(',')) {
        assert.match(
          row[key],
          key === 'InvocationID' ? /^(?:[a-f0-9]{32})?$/ : /^[a-z0-9-]{1,48}$/,
        );
      }
      const summary = fields
        .split(',')
        .map((key) => key + '=' + row[key])
        .join(' ');
      if (summary !== previous) {
        console.log('Transition ' + summary);
        previous = summary;
      }
      return row;
    }
    async function quiet(terminal) {
      const began = performance.now();
      await until(
        () => {
          assert.deepEqual(transition(), terminal);
          noJob();
          noListener();
          return performance.now() - began >= 5500;
        },
        signal,
        7000,
      );
      console.log('No restart after limit ms=' + Math.round(performance.now() - began));
    }

    policy();
    noJob();
    const victim = await start();
    stage = 'crash and restart limit';
    operation = 'check victim and restart policy';
    policy();
    noJob();
    const first = transition();
    assert.equal(first.MainPID, victim);
    assert.equal(first.NRestarts, '0');
    assert.match(first.InvocationID, /^[0-9a-f]{32}$/);
    const after = cursor();
    assert.equal(prop('MainPID'), victim);
    operation = 'SIGKILL and automatic restarts';
    sudo('kill', '-KILL', victim);
    const crashStartedAt = performance.now();
    await within(32000, async () => {
      let terminal;
      let killed = false;
      await until(
        () => {
          const row = transition();
          if (row.ExecMainPID === victim && row.ExecMainCode === '2' && row.ExecMainStatus === '9')
            killed = true;
          if (row.ActiveState !== 'failed' || row.MainPID !== '0') return false;
          const proof = evidence(after);
          if (!proof.denied || proof.refusals.size < 2) return false;
          assert.ok(killed);
          assert.equal(proof.refusals.size, 2);
          assert.ok(!proof.refusals.has(first.InvocationID));
          limitProof(row, proof.denied, true);
          terminal = row;
          return true;
        },
        signal,
        32000,
      );
      operation = 'automatic limit stability';
      await quiet(terminal);
      console.log(
        'SIGKILL, two automatic invocations and manager start denial verified ms=' +
          Math.round(performance.now() - crashStartedAt),
      );
    });
    scan(state, 'crash and restart limit');
    removeOwned();
    ctl('reset-failed', unit);
    // A successful stop leaves Result=success, so the limiter must expose its own result.
    // Keep the unit referenced across stops by using restart jobs.
    await start();
    await start('restart');
    await start('restart');
    stage = 'explicit start limit';
    operation = 'fourth start refused by manager';
    noJob();
    const limitCursor = cursor();
    await within(32000, async () => {
      assert.throws(
        () => ctl('restart', unit),
        (e) => Number.isInteger(e.status) && e.status > 0,
      );
      let terminal;
      await until(() => {
        const row = transition();
        if (row.ActiveState !== 'failed' || !evidence(limitCursor).denied) return false;
        limitProof(row, true, false);
        terminal = row;
        return true;
      }, signal);
      await quiet(terminal);
      absent(socket);
      delete state.socket;
      save(state);
    });
    ctl('reset-failed', unit);
    await start();
    await stopHealthy();
    stage = 'journal';
    const journal = scan(state, 'successful exercise');
    for (const msg of ['startup timeout', 'drain', 'deadline', 'preflight'])
      assert.ok(journal.includes('Session service failure: ' + msg));
    assert.ok(
      !secrets.some((s) => journal.includes(s)) &&
        !/postgresql:|__Host-wtb_session=|Bearer\s|BEGIN .*PRIVATE KEY/i.test(journal),
    );
    console.log('Stale socket, restart limit, owned recovery and journal checks OK');
  }
  let failedScenario = false;
  await runSteps([
    [
      'scenario',
      async () => {
        try {
          await exerciseService();
        } catch (error) {
          failedScenario = true;
          console.error(diagnostic(stage + ' / ' + operation, error));
          throw error;
        }
      },
    ],
    [
      'service state',
      () => {
        if (failedScenario) snapshot();
      },
    ],
    [
      'journal failure',
      () => {
        if (failedScenario && entry(marker())) scan(state, 'interrupted or failed');
      },
    ],
  ]);
}
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--cleanup') {
  await runSteps([
    [
      'fallback cleanup',
      () => {
        stopUnits();
        cleanupHost();
      },
    ],
    ['fallback postconditions', finishHost],
    [
      'repeat cleanup',
      () => {
        if (!entry(marker())) cleanup();
      },
    ],
  ]).catch(() => {
    process.exitCode = 1;
  });
}
