import { randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { runSessionTests } from './session-tests.mjs';
import { createSessionService } from '../dist/services/session.js';

assert.equal(process.env.NODE_ENV, 'test');
assert.ok(!('DATABASE_URL' in process.env));
const root = join(import.meta.dirname, '..');
const cache = join(root, '.playwright', 'node_modules');
mkdirSync(cache, { recursive: true });
const cwd = mkdtempSync(join(cache, 'session-'));
const file = join(cwd, 'session.db');
const datasourceUrl = 'file:' + file.replaceAll('\\', '/');
const schema = readFileSync(join(root, 'prisma/schema.prisma'), 'utf8')
  .replace('provider = "postgresql"', 'provider = "sqlite"')
  .replace('provider = "prisma-client-js"', 'provider = "prisma-client-js"\n  output = "./client"');
assert.ok(schema.includes('provider = "sqlite"') && schema.includes('output = "./client"'));
writeFileSync(join(cwd, 'schema.prisma'), schema, { flag: 'wx' });
writeFileSync(join(cwd, 'package.json'), '{"private":true}', { flag: 'wx' });
const prisma = (...args) =>
  execFileSync(process.execPath, [join(root, 'node_modules/prisma/build/index.js'), ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: datasourceUrl,
      PRISMA_GENERATE_SKIP_AUTOINSTALL: '1',
      CHECKPOINT_DISABLE: '1',
    },
  });
prisma('generate', '--schema', 'schema.prisma');
const ddl = prisma(
  'migrate',
  'diff',
  '--from-empty',
  '--to-schema-datamodel',
  'schema.prisma',
  '--script',
);
const sqlite = new DatabaseSync(file);
try {
  sqlite.exec(ddl);
} finally {
  sqlite.close();
}
const { PrismaClient } = await import(pathToFileURL(join(cwd, 'client/index.js')).href);
const db = new PrismaClient({ datasourceUrl: datasourceUrl + '?socket_timeout=1' });
try {
  await runSessionTests(db, 'sqlite-test');
  // A separate writer holds SQLite's write lock during a verified login.
  const service = createSessionService(db, 'sqlite-test');
  const password = randomBytes(24).toString('hex');
  const email = 'conflict@example.invalid';
  await db.user.create({
    data: { email, name: 'Conflict', passwordHash: await bcrypt.hash(password, 4) },
  });
  const proof = await service.verifyCredentials(email, password);
  assert.ok(proof);
  const writer = new DatabaseSync(file);
  try {
    writer.exec('BEGIN IMMEDIATE');
    await assert.rejects(service.createSession(proof), (error) =>
      ['P1008', 'P2028', 'P2034'].includes(error.code),
    );
  } finally {
    writer.close();
  }
  assert.equal(await db.session.count(), 0);
  assert.ok(!(await service.createSession(proof)));
  assert.ok(await service.createSession(await service.verifyCredentials(email, password)));
  await db.user.delete({ where: { email } });
  console.log('SQLite writer conflict: no partial session, fresh login OK');
  const { runSessionHttp } = await import('./session-http.mjs');
  await runSessionHttp(db, datasourceUrl);
  // PostgreSQL mode must never silently retry using SQLite.
  await assert.rejects(createSessionService(db).validateSession('A'.repeat(43)));
  console.log('PostgreSQL mode refuses SQLite fallback');
} finally {
  await db.$disconnect();
}
