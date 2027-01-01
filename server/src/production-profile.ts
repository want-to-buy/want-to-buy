import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  type Stats,
} from 'node:fs';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { checkDirectory } from './socket.js';

export const directory = '/run/wtb-session';
const credentials = '/run/credentials/wtb-session.service';

function requireSafe(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid service configuration');
}

export function productionProfile(env: NodeJS.ProcessEnv) {
  const origin = env.WTB_SESSION_ORIGIN;
  requireSafe(
    env.NODE_ENV === 'production' &&
      env.WTB_AUTH_MODE === 'session' &&
      env.WTB_TRUSTED_PROXY === 'unix' &&
      env.RUNTIME_DIRECTORY === directory &&
      env.CREDENTIALS_DIRECTORY === credentials &&
      origin,
  );
  const allowed = new Set(['WTB_SESSION_ORIGIN', 'WTB_AUTH_MODE', 'WTB_TRUSTED_PROXY']);
  for (const key of Object.keys(env)) {
    if (allowed.has(key)) continue;
    requireSafe(
      !/^(WTB_|PG|PRISMA_|JWT|CORS|ALLOWED_ORIGIN|DOTENV|LISTEN_|SQLITE|DATABASE|DIRECT_URL|SHADOW_DATABASE|PORT$|HOST$|NODE_OPTIONS$|DEBUG$|NODE_DEBUG|NODE_TLS_REJECT_UNAUTHORIZED$)/i.test(
        key,
      ),
    );
  }
  requireSafe(origin.startsWith('https://'));
  const host = origin.slice(8);
  requireSafe(
    host.length <= 253 &&
      !isIP(host) &&
      !host.endsWith('.localhost') &&
      /^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) &&
      new URL(origin).origin === origin,
  );
  return Object.freeze({
    origin,
    host,
    proxy: 'unix',
    secure: true,
    sqlite: false,
    name: '__Host-wtb_session',
  } as const);
}

export function checkIdentity(platform: string, uid: number, gid: number) {
  requireSafe(
    platform === 'linux' &&
      Number.isSafeInteger(uid) &&
      uid > 0 &&
      Number.isSafeInteger(gid) &&
      gid > 0,
  );
}

export function checkNode(path: string, canonical: string, meta: Stats, uid: number, gid: number) {
  requireSafe(path === canonical && !meta.isSymbolicLink());
  const mode = meta.mode & 0o7777;
  if (path === '/run' || path === '/run/credentials') {
    requireSafe(meta.isDirectory() && meta.uid === 0 && meta.gid === 0 && !(mode & 0o7022));
  } else if (path === directory) {
    requireSafe(meta.isDirectory() && meta.uid === uid && meta.gid === gid && mode === 0o750);
  } else if (path === credentials) {
    requireSafe(meta.isDirectory() && meta.uid === uid && (mode === 0o500 || mode === 0o700));
  } else {
    requireSafe(
      path === credentials + '/database' &&
        meta.isFile() &&
        meta.uid === uid &&
        meta.nlink === 1 &&
        mode === 0o400 &&
        meta.size > 0 &&
        meta.size <= 2048,
    );
  }
}

export function parseCredential(raw: string) {
  const url = raw.replace(/\r?\n$/, '');
  // Restrict the complete authority, including port. No driver options or alternate hosts.
  requireSafe(
    /^postgresql:\/\/wtb_api:(?:[A-Za-z0-9._~-]|%[0-9A-Fa-f]{2})+@127\.0\.0\.1:5432\/want_to_buy$/.test(
      url,
    ) && !/[\r\n]|%(?:00|0a|0d)/i.test(url),
  );
  return url;
}

export function checkVacant(entry: Stats | undefined) {
  requireSafe(entry === undefined);
}

export function loadCredential() {
  const uid = process.geteuid?.() ?? 0,
    gid = process.getegid?.() ?? 0;
  checkIdentity(process.platform, uid, gid);
  requireSafe(
    process.getuid?.() === uid && process.getgid?.() === gid && !process.getgroups?.().includes(0),
  );
  requireSafe(process.argv.length === 2 && process.execArgv.length === 0);
  for (const relative of [
    '../.env',
    '../../.env',
    '../prisma/.env',
    '../node_modules/.prisma/client/.env',
  ]) {
    requireSafe(
      !lstatSync(fileURLToPath(new URL(relative, import.meta.url)), { throwIfNoEntry: false }),
    );
  }
  requireSafe(realpathSync('.') === realpathSync(fileURLToPath(new URL('../', import.meta.url))));
  const path = credentials + '/database';
  for (const node of ['/run', directory, '/run/credentials', credentials, path]) {
    checkNode(node, realpathSync(node), lstatSync(node), uid, gid);
  }
  checkDirectory(directory);
  checkVacant(lstatSync(directory + '/api.sock', { throwIfNoEntry: false }));
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const bytes = Buffer.alloc(2049);
  try {
    const stat = fstatSync(fd);
    checkNode(path, realpathSync(path), stat, uid, gid);
    requireSafe(readSync(fd, bytes, 0, bytes.length, 0) === stat.size);
    return parseCredential(bytes.toString('utf8', 0, stat.size));
  } finally {
    bytes.fill(0);
    closeSync(fd);
  }
}
