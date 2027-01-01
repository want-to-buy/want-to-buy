import { isIP } from 'node:net';
import { realpathSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

function parse(value: string | undefined) {
  try {
    return new URL(value ?? '');
  } catch {
    throw new Error('Invalid Session configuration');
  }
}

function checkFixture(db: URL, raw: string, playwright: boolean) {
  const root = fileURLToPath(new URL('../.playwright/node_modules', import.meta.url));
  const path = fileURLToPath(db);
  const dir = dirname(path);
  const expected = join(root, basename(dir), playwright ? 'playwright.db' : 'session.db');
  if (
    db.hostname ||
    path !== expected ||
    raw !== 'file:' + expected.replaceAll('\\', '/') ||
    !(playwright ? /^wtb-e2e-[\w-]+$/ : /^session-[\w-]+$/).test(basename(dir)) ||
    (playwright && process.cwd() !== dir) ||
    realpathSync(path) !== expected
  )
    throw new Error('Unexpected test database');
}

export function getSessionProfile(env: NodeJS.ProcessEnv = process.env, playwright = false) {
  const {
    NODE_ENV: mode,
    WTB_SESSION_ORIGIN: origin,
    WTB_SESSION_HTTP: http,
    WTB_TRUSTED_PROXY: proxy,
    DATABASE_URL: raw,
    PORT: port = '3001',
  } = env;
  if (
    env.WTB_AUTH_MODE !== 'session' ||
    !origin ||
    !raw ||
    !/^\d{4,5}$/.test(port) ||
    Number(port) < 1024 ||
    Number(port) > 65535 ||
    String(Number(port)) !== port ||
    env.ALLOWED_ORIGINS !== undefined ||
    env.ALLOWED_ORIGIN !== undefined ||
    (playwright ? env.WTB_E2E !== '1' : env.WTB_E2E !== undefined)
  )
    throw new Error('Explicit Session profile required');
  const url = parse(origin),
    db = parse(raw);
  if (origin !== url.origin || db.hash || db.search || raw.trim() !== raw)
    throw new Error('Noncanonical configuration');
  const postgres =
    db.protocol === 'postgresql:' && db.hostname && db.username && /^\/[\w-]+$/.test(db.pathname);
  const sqlite = db.protocol === 'file:';
  if (mode === 'production') {
    if (
      playwright ||
      http !== undefined ||
      proxy !== '127.0.0.1' ||
      !postgres ||
      url.protocol !== 'https:' ||
      url.port ||
      isIP(url.hostname) ||
      url.hostname.length > 253 ||
      !/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) ||
      Object.keys(env).some(
        (k) =>
          k.startsWith('WTB_') &&
          !['WTB_AUTH_MODE', 'WTB_SESSION_ORIGIN', 'WTB_TRUSTED_PROXY'].includes(k),
      )
    )
      throw new Error('Invalid production Session profile');
  } else {
    if (
      mode !== 'test' ||
      proxy !== undefined ||
      (http !== undefined && http !== 'loopback') ||
      url.hostname !== '127.0.0.1' ||
      (playwright
        ? port !== '3002' || http !== 'loopback' || origin !== 'http://127.0.0.1:4173'
        : http
          ? origin !== 'http://127.0.0.1:' + port
          : url.protocol !== 'https:')
    )
      throw new Error('Invalid Session test origin');
    if (sqlite) checkFixture(db, raw, playwright);
    else if (
      playwright ||
      !postgres ||
      db.hostname !== '127.0.0.1' ||
      Number(db.port) <= 1024 ||
      !/^\/wtb_test_[0-9a-f]{20}$/.test(db.pathname) ||
      !/^api_[0-9a-f]{20}$/.test(db.username) ||
      db.href !== raw
    )
      throw new Error('Isolated test database required');
  }
  return Object.freeze({
    origin,
    host: url.host,
    port: Number(port),
    proxy,
    sqlite,
    secure: !http,
    name: http ? 'wtb_test_session' : '__Host-wtb_session',
  });
}
// The socket profile is constructed in-process; the environment parser never selects it.
type ConfiguredProfile = ReturnType<typeof getSessionProfile>;
export type SessionProfile =
  | ConfiguredProfile
  | (Omit<ConfiguredProfile, 'proxy' | 'port'> & {
      readonly proxy: 'unix';
      readonly secure: true;
      readonly sqlite: false;
      readonly name: '__Host-wtb_session';
    });
