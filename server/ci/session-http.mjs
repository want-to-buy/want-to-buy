import assert from 'node:assert/strict';
import { fork, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createSessionHttp, sessionCookie, sessionErrors } from '../dist/middleware/session.js';
import { createSessionService } from '../dist/services/session.js';
import { getSessionProfile } from '../dist/config.js';

const launcher = new URL('./session-api.mjs', import.meta.url);
const csrf = { 'X-WTB-CSRF': '1' };
const cookieName = 'wtb_test_session';
const checkAttributes = (header, secure) => {
  assert.ok(
    header?.includes('HttpOnly') && header.includes('SameSite=Lax') && header.includes('Path=/'),
  );
  assert.equal(header.includes('Secure'), secure);
  assert.ok(!/domain=/i.test(header));
};

async function checkPolicies(env) {
  const refused = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {getSessionProfile} from './dist/config.js';try{getSessionProfile()}catch{process.exit(23)}",
    ],
    {
      env: { ...env, NODE_ENV: 'production' },
      cwd: new URL('../', import.meta.url),
      timeout: 8000,
    },
  );
  assert.equal(refused.status, 23);
  const secure = getSessionProfile({
    ...env,
    WTB_SESSION_HTTP: undefined,
    WTB_SESSION_ORIGIN: 'https://127.0.0.1',
  });
  assert.ok(secure.secure && secure.name === '__Host-wtb_session');
  assert.throws(() => getSessionProfile({ ...env, WTB_SESSION_HTTP: undefined }));
  assert.throws(() => getSessionProfile({ ...env, WTB_SESSION_ORIGIN: 'http://example.invalid' }));
  // Exercise Express serialization entirely in memory, without sending a secure cookie over HTTP.
  let header;
  const response = Object.create(express.response);
  response.req = {};
  response.append = (_, value) => {
    header = value;
  };
  sessionCookie(secure, response, {
    token: randomBytes(32).toString('base64url'),
    expiresAt: new Date(Date.now() + 30000),
  });
  checkAttributes(header, true);
  assert.ok(
    header.startsWith('__Host-wtb_session=') && Number(header.match(/Max-Age=(\d+)/)?.[1]) <= 30,
  );
  sessionCookie(secure, response);
  checkAttributes(header, true);
  assert.ok(header.startsWith('__Host-wtb_session=;') && header.includes('1970'));

  const profile = getSessionProfile(env);
  const app = express();
  const failure = async () => {
    throw new Error('simulated db failure');
  };
  const auth = createSessionHttp({ $queryRaw: failure, $transaction: failure }, profile);
  app.use(auth.guard, auth.router, sessionErrors);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    for (const path of ['/me', '/logout', '/logout-all']) {
      const r = await fetch('http://127.0.0.1:' + server.address().port + path, {
        method: path === '/me' ? 'GET' : 'POST',
        signal: AbortSignal.timeout(5000),
        headers: { ...csrf, Origin: profile.origin, Cookie: cookieName + '=' + 'A'.repeat(43) },
      });
      assert.equal(r.status, 503);
      assert.ok(!r.headers.has('set-cookie') && !(await r.text()).includes('simulated'));
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
  console.log('Secure cookie profile, startup restrictions and DB outage responses OK');
}

export async function runSessionHttp(db, url, signal, fixtures = db) {
  const sqlite = url.startsWith('file:');
  const port = sqlite ? '31919' : '31918';
  const origin = 'http://127.0.0.1:' + port;
  const secret = randomBytes(32).toString('hex');
  const env = {
    PATH: process.env.PATH,
    PORT: port,
    NODE_ENV: 'test',
    WTB_AUTH_MODE: 'session',
    WTB_SESSION_HTTP: 'loopback',
    WTB_SESSION_ORIGIN: origin,

    DATABASE_URL: url,
  };
  assert.ok(!('JWT_SECRET' in env));
  const { checkProxy } = await import('./session-proxy.mjs');
  await checkProxy(env);
  await checkPolicies(env);
  signal?.throwIfAborted();
  const child = fork(launcher, [], { env, silent: true, signal });
  const exited = once(child, 'close');
  let logs = '';
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      logs += chunk;
    });
  const tokens = [];
  const users = [];
  const call = async (method, path, status, cookie, data, headers = {}, guard = true) => {
    const response = await fetch(origin + '/api' + path, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
      headers: {
        'Content-Type': 'application/json',
        ...(guard ? { ...csrf, Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: JSON.stringify(data),
    });
    assert.equal(response.status, status, method + ' ' + path + ' got ' + response.status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok(
      !response.headers.has('access-control-allow-origin') &&
        !response.headers.has('access-control-allow-credentials'),
    );
    const text = await response.text();
    assert.ok(!/token|passwordHash/i.test(text));
    const set = response.headers.getSetCookie();
    const issued = status < 300 && ['/auth/login', '/auth/register'].includes(path);
    const cleared = status === 204 && path.startsWith('/auth/logout');
    assert.equal(set.length, issued || cleared ? 1 : 0);
    if (set.length) {
      checkAttributes(set[0], false);
      if (issued) {
        const token = set[0].split(';')[0].slice(cookieName.length + 1);
        assert.ok(set[0].startsWith(cookieName + '=') && /^[\w-]{43}$/.test(token));
        tokens.push(token);
        const age = Number(set[0].match(/Max-Age=(\d+)/)?.[1]);
        assert.ok(age > 0 && age <= 604800);
      } else assert.ok(set[0].startsWith(cookieName + '=;') && set[0].includes('1970'));
    }
    assert.ok(
      tokens.every(
        (t) =>
          !text.includes(t) &&
          ![...response.headers].some(([k, v]) => k !== 'set-cookie' && v.includes(t)),
      ),
    );
    return { cookie: set[0]?.split(';')[0], body: text ? JSON.parse(text) : null };
  };
  try {
    const [message] = await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(15000) }),
      exited,
    ]);
    assert.equal(message, 'ready');
    const account = () => ({
      email: randomUUID() + '@example.invalid',
      password: randomBytes(24).toString('hex'),
      name: 'HTTP test',
    });
    const a = account(),
      b = account();
    const me = '/auth/me',
      login = '/auth/login',
      register = '/auth/register';
    const A = await call('POST', register, 201, null, a);
    const B = await call('POST', register, 201, null, { ...b, role: 'SUPPLIER' });
    const id = A.body.user.id,
      other = B.body.user.id;
    users.push(id, other);
    assert.deepEqual(Object.keys(A.body.user).sort(), ['email', 'id', 'name', 'role']);
    assert.equal(A.body.user.role, 'CUSTOMER');
    assert.equal(B.body.user.role, 'SUPPLIER');
    assert.deepEqual((await call('GET', me, 200, A.cookie)).body, A.body);
    await call('HEAD', me, 200, A.cookie);
    await call('GET', me, 403, A.cookie, undefined, { Origin: 'https://other.invalid' });
    await call(
      'POST',
      '/auth/logout',
      403,
      A.cookie,
      undefined,
      { Host: 'other.invalid', Origin: 'http://other.invalid', ...csrf },
      false,
    );
    await call('POST', register, 409, null, a);
    await call('POST', register, 400, null, { ...account(), role: 'ADMIN' });
    await call('POST', login, 401, null, { ...a, password: 'wrong' });
    const claims = { userId: id, role: 'CUSTOMER' };
    const signed = jwt.sign(claims, secret, { expiresIn: '7d' });
    for (const value of [
      signed,
      jwt.sign(claims, secret, { expiresIn: -60 }),
      jwt.sign(claims, randomBytes(32)),
      jwt.sign({ ...claims, role: 'ADMIN' }, secret, { expiresIn: '7d' }),
      randomUUID(),
    ]) {
      tokens.push(value);
      for (const cookie of [null, cookieName + '=bad', A.cookie])
        await call('GET', me, 401, cookie, undefined, { Authorization: 'Bearer ' + value });
    }
    await call('GET', me, 401, A.cookie, undefined, { Authorization: 'Basic invalid' });
    await call('GET', me, 200, A.cookie);
    console.log('Signed, expired, forged, ADMIN and mixed legacy credentials rejected OK');
    for (const cookie of [
      null,
      cookieName + '=bad',
      cookieName + '=' + 'A'.repeat(43),
      A.cookie + '; ' + A.cookie,
      A.cookie + '; ' + B.cookie,
    ])
      await call('GET', me, 401, cookie);
    const ad = {
      title: 'Synthetic',
      description: 'Fixture',
      category: 'other',
      budget: '0',
      contact: 'test',
      location: 'test',
      urgency: 'low',
    };
    const item = await call('POST', '/ads', 201, A.cookie, { ...ad, authorId: other });
    const path = '/ads/' + item.body.id;
    assert.equal(item.body.authorId, id);
    const role = '/users/' + id + '/role';
    const broadcast = '/notifications/broadcast';
    const msg = { title: 'Test', message: 'Test' };
    for (const [method, route, body] of [
      ['POST', register, account()],
      ['POST', login, a],
      ['POST', '/auth/logout'],
      ['POST', '/auth/logout-all'],
      ['POST', '/ads', ad],
      ['PATCH', path + '/toggle'],
      ['DELETE', path],
      ['POST', '/reviews', { rating: 5, targetId: other }],
      ['PATCH', role, { role: 'ADMIN' }],
      ['POST', broadcast, msg],
      ['PATCH', '/notifications/x/read'],
      ['PUT', '/ads', ad],
    ]) {
      for (const headers of [
        csrf,
        { Origin: origin },
        { ...csrf, Origin: 'null' },
        { ...csrf, Origin: 'https://other.invalid' },
        { ...csrf, Origin: origin + ', ' + origin },
        { Origin: origin, 'X-WTB-CSRF': '1, 1' },
        { Origin: 'http://other.invalid', 'X-Forwarded-Host': 'other.invalid', ...csrf },
      ]) {
        await call(method, route, 403, A.cookie, body, headers, false);
      }
    }
    await call('GET', me, 200, A.cookie);
    const before = await db.ad.findUniqueOrThrow({ where: { id: item.body.id } });
    await call('PATCH', path + '/toggle', 403, B.cookie);
    await call('DELETE', path, 403, B.cookie);
    assert.deepEqual(await db.ad.findUniqueOrThrow({ where: { id: item.body.id } }), before);
    await call('PATCH', path + '/toggle', 200, A.cookie);
    await call('DELETE', path, 204, A.cookie);
    await call('GET', '/users', 403, A.cookie);
    await call('POST', broadcast, 403, A.cookie, msg);
    await call('PATCH', role, 403, A.cookie, { role: 'ADMIN' });
    const service = createSessionService(db, sqlite ? 'sqlite-test' : 'postgresql');
    await assert.rejects(
      service.authorized(tokens[0], {}, async (tx, auth) => {
        await tx.notification.create({ data: { ...msg, userId: auth.userId } });
        throw new Error('rollback fixture');
      }),
      /rollback fixture/,
    );
    assert.equal(await db.notification.count({ where: { userId: id } }), 0);
    const review = await call('POST', '/reviews', 201, A.cookie, {
      rating: 5,
      targetId: other,
      authorId: other,
    });
    assert.equal(review.body.authorId, id);
    console.log('Protected transaction rollback and review ownership OK');
    await service.changeRole(other, 'ADMIN');
    await call('GET', me, 401, B.cookie);
    const admin = (await call('POST', login, 200, null, b)).cookie;
    await call('GET', '/users', 200, admin);
    await call('POST', broadcast, 201, admin, msg);
    const inbox = '/notifications/' + id;
    const notice = (await call('GET', inbox, 200, A.cookie)).body[0];
    await call('GET', '/notifications/' + other, 403, A.cookie);
    const foreign = (await call('GET', '/notifications/' + other, 200, admin)).body[0];
    await call('PATCH', '/notifications/' + foreign.id + '/read', 403, A.cookie);
    assert.equal(
      (await db.notification.findUniqueOrThrow({ where: { id: foreign.id } })).isRead,
      false,
    );
    await call('PATCH', '/notifications/' + notice.id + '/read', 200, A.cookie);
    await call('PATCH', role, 200, admin, { role: 'CUSTOMER' });
    await call('GET', me, 200, A.cookie);
    await call('PATCH', role, 200, admin, { role: 'ADMIN' });
    await call('GET', me, 401, A.cookie);
    const promoted = (await call('POST', login, 200, null, a)).cookie;
    await call('GET', '/users', 200, promoted);
    await call('PATCH', role, 200, admin, { role: 'CUSTOMER' });
    await call('GET', me, 401, A.cookie);
    await call('GET', '/users', 401, promoted);
    const previousCount = await db.notification.count();
    await call('POST', broadcast, 401, promoted, msg);
    assert.equal(await db.notification.count(), previousCount);
    await call('PATCH', role, 200, admin, { role: 'ADMIN' });
    await call('GET', '/users', 401, promoted);
    await call('PATCH', role, 200, admin, { role: 'CUSTOMER' });
    const first = (await call('POST', login, 200, null, a)).cookie;
    const second = (await call('POST', login, 200, null, a)).cookie;
    const rotated = (await call('POST', login, 200, first, a)).cookie;
    assert.ok(rotated !== first);
    await call('GET', me, 401, first);
    await call('GET', me, 200, second);
    await call('POST', '/auth/logout', 204, rotated);
    await call('POST', '/auth/logout', 204, rotated);
    await call('GET', me, 401, rotated);
    await call('GET', me, 200, second);
    const third = (await call('POST', login, 200, null, a)).cookie;
    await call('POST', '/auth/logout-all', 204, second, { userId: other });
    await call('GET', me, 401, third);
    await call('GET', me, 401, second);
    await call('GET', me, 200, admin);
    await call('POST', '/auth/logout-all', 401, second);
    const expired = randomBytes(32).toString('base64url');
    tokens.push(expired);
    await fixtures.session.create({
      data: {
        userId: id,
        tokenHash: createHash('sha256').update(expired).digest('hex'),
        expiresAt: new Date(0),
      },
    });
    await call('GET', me, 401, cookieName + '=' + expired);
    // Eleven registrations/logins so far. Issue two more sessions, then exhaust only credentials.
    const one = (await call('POST', login, 200, null, a)).cookie;
    const all = (await call('POST', login, 200, null, a)).cookie;
    for (let i = 0; i < 7; i++) await call('POST', login, 401, null, { ...a, password: 'wrong' });
    await call('POST', login, 429, null, a);
    await call('POST', login, 429, null, a, { 'X-Forwarded-For': '192.0.2.1' });
    await call('POST', register, 429, null, account());
    await call('GET', me, 200, admin);
    await call('POST', '/auth/logout', 403, one, undefined, { Origin: origin }, false);
    await call('GET', me, 200, one);
    await call('POST', '/auth/logout', 204, one);
    await call('POST', '/auth/logout', 204, one);
    await call('GET', me, 401, one);
    await call('GET', me, 200, all);
    await call('POST', '/auth/logout-all', 204, all, { userId: other });
    await call('GET', me, 401, all);
    for (let i = 0; i < 7; i++) await call('POST', '/auth/logout-all', 401, all);
    await call('POST', '/auth/logout-all', 429, admin);
    await call('GET', me, 200, admin);
    await call('POST', '/auth/logout', 204, admin);
    for (let i = 0; i < 55; i++) await call('POST', '/auth/logout', 204, admin);
    await call('POST', '/auth/logout', 429, admin);
    console.log(
      'Independent credentials/logout/logout-all limits, CSRF, replay and denied writes OK',
    );
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.race([exited, wait(3000, undefined, { ref: false })]);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited;
    await fixtures.user.deleteMany({ where: { id: { in: users } } });
    assert.ok(
      !logs.includes(secret) && tokens.every((t) => !logs.includes(t)),
      'Sensitive data in API output',
    );
  }
  console.log(
    'Session HTTP: cookies, CSRF, JWT isolation, role changes, ownership, rotation and logout OK',
  );
}
