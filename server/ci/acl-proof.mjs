// CI only. Runs as the unit user. The credential is never opened by this helper.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import {
  checkNode,
  checkIdentity,
  productionProfile,
  directory,
} from '../dist/production-profile.js';

let step = 'context';
try {
  const phase = process.argv[2];
  assert.ok(['pre', 'main'].includes(phase));
  const id = process.env.INVOCATION_ID;
  assert.match(id, /^[a-f0-9]{32}$/);
  const root = process.cwd();
  assert.match(root, /^\/opt\/wtb-ci-[a-f0-9]{20}$/);
  const note = (label) => {
    step = label;
    console.log('ACL ' + phase + ' ' + label);
  };
  const expected = JSON.parse(readFileSync('ci/expected.json', 'utf8'));
  const uid = process.getuid(),
    gid = process.getgid();
  checkIdentity(process.platform, uid, gid);
  assert.equal(String(uid), expected.uid);
  assert.equal(String(gid), expected.gid);
  assert.ok(!process.getgroups().includes(0));
  productionProfile(process.env);
  const dir = process.env.CREDENTIALS_DIRECTORY,
    file = dir + '/database';
  note('path');
  assert.ok(lstatSync(file).isFile());
  assert.equal(realpathSync(file), file);
  note('directory');
  accessSync(dir, constants.X_OK | constants.R_OK);
  for (const path of ['/run', directory, '/run/credentials', dir])
    checkNode(path, realpathSync(path), lstatSync(path), uid, gid);
  note('namespace');
  const ns = readlinkSync('/proc/self/ns/mnt');
  assert.match(ns, /^mnt:\[\d+\]$/);
  assert.notEqual(ns, expected.hostNS);
  const mounts = readFileSync('/proc/self/mountinfo', 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.split(' '));
  for (const path of [dir, file]) {
    const found = mounts.filter((fields) => fields[4] === path);
    note(path === dir ? 'dir-record' : 'file-record');
    // The CLI is diagnostic. Exact kernel mount records and source identity are mandatory.
    const probe = spawnSync('/usr/bin/mountpoint', ['-q', path], {
      stdio: 'ignore',
      timeout: 1000,
      killSignal: 'SIGKILL',
    });
    assert.ok(Number.isInteger(probe.status));
    console.log(
      'ACL ' + phase + ' mountpoint ' + (path === dir ? 'dir' : 'file') + ' exit=' + probe.status,
    );
    assert.equal(found.length, 1);
    assert.ok(found[0][5].split(',').includes('ro'));
  }
  note('identity');
  const meta = lstatSync(file);
  assert.equal(meta.dev + ':' + meta.ino, expected.source);
  note('owner-mode');
  assert.equal(meta.uid, 0);
  assert.equal(meta.gid, 0);
  assert.equal(meta.nlink, 1);
  assert.ok(meta.size > 0 && meta.size <= 2048);
  assert.equal(meta.mode & 0o7777, expected.mode);
  note('access');
  accessSync(file, constants.R_OK);
  assert.throws(
    () => accessSync(root + '/bad/credentials/database', constants.R_OK),
    (e) => e.code === 'EACCES',
  );
  note('acl');
  const acl = execFileSync('/usr/bin/getfacl', ['-cpn', '--', file], {
    env: { LC_ALL: 'C' },
    encoding: 'utf8',
    timeout: 1500,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  assert.equal(acl, expected.acl);
  note('checkNode');
  const check = () => checkNode(file, realpathSync(file), meta, uid, gid);
  if (expected.reject) assert.throws(check, { message: 'Invalid service configuration' });
  else check();
  console.log('ACL ' + phase + ' verified ' + (expected.reject ? 'reject' : 'accept') + ' ' + ns);
  if (phase === 'main') {
    step = 'handoff';
    const end = performance.now() + 15000;
    while (!existsSync('ci/go-' + id)) {
      if (performance.now() >= end) throw Error();
      await delay(30);
    }
  }
} catch {
  console.error('ACL probe refused at ' + step);
  process.exitCode = 71;
}
