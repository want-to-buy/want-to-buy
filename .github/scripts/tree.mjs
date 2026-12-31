import { isDeepStrictEqual } from 'node:util';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const { VARIANT, GITHUB_REF, GITHUB_ACTIONS } = process.env;
assert.equal(GITHUB_ACTIONS, 'true');
assert.equal(GITHUB_REF, 'refs/heads/test/prisma-security');
assert.equal(process.versions.node.split('.')[0], '22');
assert.ok(['overrides', 'baseline'].includes(VARIANT));
const changed = VARIANT === 'overrides';
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const lock = 'package-lock.json';
const pins = { effect: '3.22.6', 'deepmerge-ts': '8.0.3' };
const original = { effect: '3.21.0', 'deepmerge-ts': '7.1.5' };
if (process.argv[2] === 'audit') {
  for (const [name, version] of Object.entries({
    prisma: '6.19.3',
    '@prisma/client': '6.19.3',
    '@prisma/config': '6.19.3',
    ...(changed ? pins : original),
  })) {
    assert.equal(read('node_modules/' + name + '/package.json').version, version);
  }
  let ok = true;
  for (const args of [[], ['--omit=dev']]) {
    const r = spawnSync('npm', ['audit', '--json', ...args], { encoding: 'utf8' });
    const report = JSON.parse(r.stdout);
    assert.ok(report.metadata && !report.error);
    const advisories = [
      ...new Set(
        Object.values(report.vulnerabilities).flatMap((v) =>
          v.via.filter((x) => x.url).map((x) => x.url),
        ),
      ),
    ];
    console.log(args[0] || 'full', report.metadata.vulnerabilities, advisories);
    if (changed || !report.metadata.vulnerabilities.total) ok &&= r.status === 0;
    else
      ok &&=
        r.status === 1 &&
        advisories.every((u) =>
          ['GHSA-ggr8-5vv4-36mx', 'GHSA-7589-6fvf-x4pw'].includes(u.split('/').pop()),
        );
  }
  assert.ok(ok);
} else if (changed) {
  const pkg = read('package.json');
  const before = read(lock);
  pkg.overrides = { '@prisma/config@6.19.3': pins };
  writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\n');
  execFileSync(
    'npm',
    ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'],
    { stdio: 'inherit' },
  );
  const after = read(lock);
  for (const [name, version] of Object.entries(pins)) {
    const key = 'node_modules/' + name;
    assert.equal(before.packages[key].version, original[name]);
    assert.equal(after.packages[key].version, version);
    before.packages[key] = after.packages[key];
  }
  assert.ok(isDeepStrictEqual(before, after), 'Unexpected lock changes');
}
