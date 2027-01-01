/**
 * Централизованная загрузка конфигурации из переменных окружения.
 * Процесс падает с понятной ошибкой при старте, если обязательная
 * переменная не задана, вместо того чтобы молча подставлять небезопасный
 * дефолт (как было раньше с JWT_SECRET).
 */

let cachedJwtSecret: string | undefined;

export function getJwtSecret(): string {
  if (cachedJwtSecret) return cachedJwtSecret;

  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error(
      'JWT_SECRET не задан или слишком короткий (минимум 16 символов). ' +
        'Задайте надёжный случайный секрет в server/.env (см. server/.env.example).',
    );
  }
  cachedJwtSecret = secret;
  return cachedJwtSecret;
}

export function getAllowedOrigins(): string[] {
  const raw = process.env.ALLOWED_ORIGINS || process.env.ALLOWED_ORIGIN || '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getPort(): number {
  const port = Number(process.env.PORT) || 3001;
  return port;
}

export function getSessionProfile(env: NodeJS.ProcessEnv = process.env, playwright = false) {
  const {
    WTB_AUTH_MODE: mode,
    WTB_SESSION_HTTP: allowHttp,
    WTB_SESSION_ORIGIN: origin,
    NODE_ENV,
  } = env;
  if (mode === undefined || mode === 'jwt') return null;
  if (mode !== 'session' || NODE_ENV !== 'test' || !origin)
    throw new Error('Session mode requires explicit test configuration');
  const url = new URL(origin);
  const http = allowHttp === 'loopback';
  if (
    origin !== url.origin ||
    url.hostname !== '127.0.0.1' ||
    url.protocol !== (http ? 'http:' : 'https:') ||
    (allowHttp !== undefined && !http) ||
    (playwright
      ? !http || env.PORT !== '3002' || origin !== 'http://127.0.0.1:4173'
      : http && origin !== 'http://127.0.0.1:' + Number(env.PORT || 3001))
  )
    throw new Error('Invalid session test origin');
  let db: URL;
  try {
    db = new URL(env.DATABASE_URL ?? '');
  } catch {
    throw new Error('Invalid test database configuration');
  }
  const sqlite = db.protocol === 'file:';
  if (playwright) {
    if (
      !sqlite ||
      env.DATABASE_URL !== 'file:' + process.cwd().replaceAll('\\', '/') + '/playwright.db' ||
      !/\/\.playwright\/node_modules\/wtb-e2e-[\w-]+\/playwright\.db$/.test(db.pathname)
    )
      throw new Error('Unexpected Playwright database');
  } else if (
    db.hash ||
    db.search ||
    (sqlite
      ? db.hostname !== '' ||
        !/\/\.playwright\/node_modules\/session-[\w-]+\/session\.db$/.test(db.pathname)
      : !(
          db.protocol === 'postgresql:' &&
          db.hostname === '127.0.0.1' &&
          /^\/wtb_test_[0-9a-f]{20}$/.test(db.pathname) &&
          /^api_[0-9a-f]{20}$/.test(db.username)
        ))
  )
    throw new Error('Session tests require an isolated database');
  return Object.freeze({
    origin,
    sqlite,
    secure: !http,
    name: http ? 'wtb_test_session' : '__Host-wtb_session',
  });
}

export type SessionProfile = NonNullable<ReturnType<typeof getSessionProfile>>;
