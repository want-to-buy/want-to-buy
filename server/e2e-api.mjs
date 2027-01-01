import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
if (process.env.NODE_ENV !== 'test' || process.env.WTB_E2E !== '1') {
  throw new Error('E2E API requires the Playwright test environment.');
}

// Every run owns its schema, client and database. Never use the developer's .env or client.
const cache = join(import.meta.dirname, '.playwright', 'node_modules');
mkdirSync(cache, { recursive: true });
const dir = mkdtempSync(join(cache, 'wtb-e2e-'));
const database = join(dir, 'playwright.db');
process.chdir(dir);
// Keep Prisma's project root (and its dotenv lookup) inside this run.
writeFileSync('package.json', '{"private":true}', { flag: 'wx' });
Object.assign(process.env, {
  DATABASE_URL: 'file:' + database.replaceAll('\\', '/'),
  PORT: '3002',
  WTB_AUTH_MODE: 'session',
  WTB_SESSION_ORIGIN: 'http://127.0.0.1:4173',
  WTB_SESSION_HTTP: 'loopback',
  ALLOWED_ORIGINS: 'http://127.0.0.1:4173',
  JWT_SECRET: '',
  PRISMA_GENERATE_SKIP_AUTOINSTALL: '1',
  CHECKPOINT_DISABLE: '1',
});

const schema = readFileSync(new URL('./prisma/schema.prisma', import.meta.url), 'utf8')
  .replace(/provider\s*=\s*"postgresql"/, 'provider = "sqlite"')
  .replace(/provider\s*=\s*"prisma-client-js"/, '$&\n  output = "./client"');
if (!schema.includes('provider = "sqlite"') || !schema.includes('output = "./client"')) {
  throw new Error('Unexpected Prisma schema. Refusing to start E2E API.');
}
writeFileSync('schema.prisma', schema, { flag: 'wx' });
const cli = join(import.meta.dirname, 'node_modules/prisma/build/index.js');
const prisma = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
prisma('generate', '--schema', 'schema.prisma');
const sql = prisma(
  'migrate',
  'diff',
  '--from-empty',
  '--to-schema-datamodel',
  'schema.prisma',
  '--script',
);
const db = new DatabaseSync(database);
try {
  db.exec(sql);
} finally {
  db.close();
}

// Redirect only this API process to the SQLite client, leaving normal imports untouched.
const client = pathToFileURL(join(dir, 'client/index.js')).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@prisma/client') return { url: client, shortCircuit: true };
    return next(specifier, context);
  },
});
if ((await import('@prisma/client')).PrismaClient !== (await import(client)).PrismaClient) {
  throw new Error('E2E client resolution failed.');
}
process.env.JWT_SECRET = randomBytes(48).toString('hex');
await import('tsx/esm');
await import('./src/index.ts');
