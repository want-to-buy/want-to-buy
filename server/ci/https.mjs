import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

function guard() {
  const e = process.env;
  assert.ok(
    process.platform === 'linux' &&
      process.getuid() !== 0 &&
      e.GITHUB_JOB === 'https' &&
      e.GITHUB_ACTIONS === 'true' &&
      e.RUNNER_ENVIRONMENT === 'github-hosted' &&
      e.GITHUB_WORKFLOW === 'CI' &&
      e.GITHUB_REPOSITORY === 'want-to-buy/want-to-buy' &&
      process.cwd() === join(e.GITHUB_WORKSPACE, 'server') &&
      !('DATABASE_URL' in e) &&
      !['.env', '../.env', 'prisma/.env'].some((f) => existsSync(f)),
  );
  return join(e.RUNNER_TEMP, 'wtb-https-owned');
}
const run = (bin, ...args) =>
  execFileSync(bin, args, {
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  }).trim();
const sudo = (...args) => run('sudo', '-n', ...args);

function paths(id) {
  assert.match(id, /^[a-f0-9]{20}$/);
  return { root: '/tmp/wtb-https-' + id, api: 'wtb-api-' + id, web: 'wtb-web-' + id };
}

function cleanup() {
  const marker = guard();
  if (!existsSync(marker)) return;
  const id = readFileSync(marker, 'utf8');
  const { root, api, web } = paths(id);
  const failures = [];
  for (const unit of [web, api]) {
    try {
      const name = unit + '.service';
      const state = run('systemctl', 'show', name, '-p', 'LoadState', '--value');
      if (state === 'not-found') continue;
      assert.equal(run('systemctl', 'show', name, '-p', 'Description', '--value'), 'WTB-' + unit);
      sudo('systemctl', 'stop', name);
    } catch {
      failures.push(unit);
    }
  }
  if (existsSync(root)) {
    const meta = lstatSync(root);
    assert.ok(meta.isDirectory() && meta.uid === process.getuid());
    rmSync(root, { recursive: true, force: false });
  }
  assert.ok(
    !failures.length && !existsSync('/run/' + api) && !existsSync('/run/' + web),
    'Service cleanup incomplete',
  );
  unlinkSync(marker);
  console.log('HTTPS services, socket, temporary trust and keys removed OK');
}

export function certificates(root, home) {
  const ca = root + '/ca.crt',
    key = root + '/ca.key',
    leaf = root + '/leaf.key',
    csr = root + '/leaf.csr';
  run(
    'openssl',
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-subj',
    '/CN=WTB ephemeral CA',
    '-addext',
    'basicConstraints=critical,CA:TRUE',
    '-addext',
    'keyUsage=critical,keyCertSign,cRLSign',
    '-keyout',
    key,
    '-out',
    ca,
  );
  run(
    'openssl',
    'req',
    '-new',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-subj',
    '/CN=wtb.test',
    '-keyout',
    leaf,
    '-out',
    csr,
  );
  const ext = root + '/extensions';
  writeFileSync(
    ext,
    'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:wtb.test,DNS:other.wtb.test\n',
  );
  run(
    'openssl',
    'x509',
    '-req',
    '-days',
    '1',
    '-in',
    csr,
    '-CA',
    ca,
    '-CAkey',
    key,
    '-CAcreateserial',
    '-extfile',
    ext,
    '-out',
    root + '/leaf.crt',
  );
  unlinkSync(key);
  run('openssl', 'verify', '-verify_hostname', 'wtb.test', '-CAfile', ca, root + '/leaf.crt');
  sudo('chgrp', 'www-data', leaf);
  chmodSync(leaf, 0o640);
  mkdirSync(home, { mode: 0o700 });
  for (const sub of ['/.local/share/pki/nssdb', '/.pki/nssdb']) {
    const dir = home + sub;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    run('certutil', '-N', '-d', 'sql:' + dir, '--empty-password');
    run('certutil', '-A', '-d', 'sql:' + dir, '-n', 'wtb-local', '-t', 'C,,', '-i', ca);
  }
  return readFileSync(ca);
}

export function service(unit, user, args, ...command) {
  assert.ok(!lstatSync('/run/' + unit, { throwIfNoEntry: false }));
  sudo(
    'systemd-run',
    '--collect',
    '--quiet',
    '--unit=' + unit,
    '--description=WTB-' + unit,
    '--uid=' + user,
    '--gid=www-data',
    '-p',
    'NoNewPrivileges=yes',
    '-p',
    'RuntimeMaxSec=300',
    '-p',
    'TimeoutStopSec=5',
    '-p',
    'RuntimeDirectory=' + unit,
    '-p',
    'RuntimeDirectoryMode=0750',
    '-p',
    'StandardOutput=null',
    '-p',
    'StandardError=null',
    ...args,
    ...command,
  );
}
async function ready(unit, signal) {
  for (let i = 0; i < 80; i++) {
    signal.throwIfAborted();
    try {
      sudo('test', '-e', '/run/' + unit + '/ready');
      return;
    } catch {
      /* startup in progress */
    }
    await wait(150);
  }
  throw new Error('Readiness timeout');
}

export async function httpsSuite(db, url, id, signal) {
  const marker = guard();
  const { root, api, web } = paths(id);
  assert.equal(new URL(url).pathname, '/wtb_test_' + id);
  assert.equal(new URL(url).username, 'api_' + id);
  assert.ok(!existsSync(marker));
  mkdirSync(root, { mode: 0o700 });
  writeFileSync(marker, id, { flag: 'wx', mode: 0o600 });
  let stage = 'setup';
  try {
    const socket = '/run/' + api + '/api.sock',
      home = root + '/browser';
    const ca = certificates(root, home);
    writeFileSync(root + '/database', url, { flag: 'wx', mode: 0o600 });
    // No checkout, browser credentials or runner environment in either service.
    cpSync('../dist', root + '/site', { recursive: true });
    cpSync('dist', root + '/dist', { recursive: true });
    cpSync('node_modules', root + '/node_modules', { recursive: true, verbatimSymlinks: true });
    copyFileSync('package.json', root + '/package.json');
    mkdirSync(root + '/ci');
    copyFileSync('ci/https-api.mjs', root + '/ci/https-api.mjs');
    copyFileSync(process.execPath, root + '/node');
    copyFileSync(join(process.env.RUNNER_TEMP, 'nginx-bin/usr/sbin/nginx'), root + '/nginx');
    chmodSync(root + '/node', 0o755);
    chmodSync(root + '/nginx', 0o755);
    writeFileSync(
      root + '/nginx.conf',
      readFileSync('ci/nginx.conf.template', 'utf8')
        .replaceAll('@@ROOT@@', root)
        .replaceAll('@@SOCKET@@', socket),
    );
    chmodSync(root, 0o711);
    stage = 'API bind and database identity';
    service(
      api,
      'wtbapi',
      [
        '-p',
        'WorkingDirectory=' + root,
        '--setenv=NODE_ENV=test',
        '-p',
        'LoadCredential=database:' + root + '/database',
      ],
      root + '/node',
      root + '/ci/https-api.mjs',
    );
    await ready(api, signal);
    unlinkSync(root + '/database');
    assert.equal(sudo('stat', '-c', '%U:%G:%a', '/run/' + api), 'wtbapi:www-data:750');
    assert.equal(sudo('stat', '-c', '%U:%G:%a', socket), 'wtbapi:www-data:660');
    stage = 'negative OS access';
    sudo(
      '-u',
      'nobody',
      '--',
      '/usr/bin/python3',
      '-c',
      `import socket,sys,errno,os
assert os.getuid()!=0
s=socket.socket(socket.AF_UNIX)
s.settimeout(2)
assert s.connect_ex(sys.argv[1])==errno.EACCES`,
      socket,
    );
    console.log('Unix socket 0750/0660, non-root API, occupied paths refused and nobody EACCES OK');
    stage = 'nginx -t and listener';
    service(
      web,
      'www-data',
      [],
      '/bin/sh',
      '-ec',
      `
 cd /run/${web}
 ${root}/nginx -p /run/${web}/ -c ${root}/nginx.conf -e stderr -t
 touch ready
 exec ${root}/nginx -p /run/${web}/ -c ${root}/nginx.conf -e stderr`,
    );
    await ready(web, signal);
    console.log('nginx -t as www-data OK');
    stage = 'real proxy';
    const { proxyTests } = await import('./https-proxy.mjs');
    await proxyTests(ca);
    stage = 'Chromium H01-H10';
    const { browserTests } = await import('./https-browser.mjs');
    await browserTests(db, home, signal);
  } catch (e) {
    // Never publish request headers, response bodies, credentials or browser traces.
    const where = String(e.stack).match(/https-[a-z]+\.mjs:\d+:\d+/)?.[0] ?? 'harness';
    const code = String(e.code ?? '').match(/^[A-Z_]+$/)?.[0] ?? 'CHECK';
    throw new Error('HTTPS failure at ' + stage + ' ' + where + ' ' + code);
  } finally {
    cleanup();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--cleanup')
  cleanup();
