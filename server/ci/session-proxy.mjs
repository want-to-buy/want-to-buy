import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import { spawnSync } from 'node:child_process';
import express from 'express';
import { getSessionProfile } from '../dist/config.js';
import { addressKey, clientKey } from '../dist/proxy.js';
import { createSessionHttp, sessionErrors } from '../dist/middleware/session.js';

// Synthetic config only. No Prisma client, external connections or TLS claims.
export async function checkProxy(test) {
  const origin = 'https://board.example.invalid';
  const prod = {
    NODE_ENV: 'production',
    WTB_AUTH_MODE: 'session',
    WTB_SESSION_ORIGIN: origin,
    WTB_TRUSTED_PROXY: '127.0.0.1',
    DATABASE_URL: 'postgresql://fixture@127.0.0.1:1/synthetic',
  };
  const profile = getSessionProfile(prod);
  assert.ok(profile.secure && profile.name === '__Host-wtb_session' && !profile.sqlite);
  const invalid = [
    { WTB_AUTH_MODE: 'jwt' },
    { WTB_AUTH_MODE: 'unknown' },
    { WTB_AUTH_MODE: undefined },
    { NODE_ENV: 'development' },
    { WTB_SESSION_HTTP: 'loopback' },
    { WTB_E2E: '1' },
    { WTB_TRUSTED_PROXY: '127.0.0.2' },
    { WTB_TRUSTED_PROXY: undefined },
    { DATABASE_URL: 'file:./fixture.db' },
    { DATABASE_URL: undefined },
    { PORT: '3001x' },
    ...[
      undefined,
      'http://board.example.invalid',
      origin + '/',
      origin + '/api',
      origin + ':443',
      'invalid',
      'https://127.0.0.1',
      'https://a@board.example.invalid',
    ].map((WTB_SESSION_ORIGIN) => ({ WTB_SESSION_ORIGIN })),
  ];
  for (const patch of invalid) assert.throws(() => getSessionProfile({ ...prod, ...patch }));
  for (const patch of [
    { WTB_AUTH_MODE: 'jwt' },
    { WTB_AUTH_MODE: 'invalid' },
    { WTB_TRUSTED_PROXY: '127.0.0.1' },
    { WTB_E2E: '1' },
    { DATABASE_URL: 'file:./ordinary.db' },
  ])
    assert.throws(() => getSessionProfile({ ...test, ...patch }));
  const blocked = spawnSync(process.execPath, ['dist/index.js'], {
    cwd: new URL('../', import.meta.url),
    env: { PATH: process.env.PATH, ...prod },
    encoding: 'utf8',
    timeout: 8000,
  });
  assert.equal(blocked.status, 1);
  assert.ok(blocked.stderr.includes('Production startup refused'));
  assert.equal(clientKey({ socket: { remoteAddress: '127.0.0.2' } }, profile), null);
  assert.equal(addressKey('192.0.2.5'), addressKey('::ffff:c000:205'));
  assert.equal(addressKey('2001:db8::1'), addressKey('2001:0db8:0:0::abcd'));
  assert.notEqual(addressKey('2001:db8::1'), addressKey('2001:db8:0:1::1'));
  const app = express();
  app.set('trust proxy', false);
  const auth = createSessionHttp({ $transaction: (fn) => fn({}) }, profile);
  app.use(auth.guard, express.json(), auth.router, sessionErrors);
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const ip = '192.0.2.5',
      other = '192.0.2.6';
    const send = (path, expected, patch = {}) =>
      new Promise((resolve, reject) => {
        const headers = {
          Host: profile.host,
          Origin: origin,
          'X-WTB-CSRF': '1',
          'X-Forwarded-For': ip,
          'X-Forwarded-Proto': 'https',
          'Content-Type': 'application/json',
          ...patch,
        };
        for (const k of Object.keys(headers)) if (headers[k] === null) delete headers[k];
        const r = request(
          {
            host: '127.0.0.1',
            port: server.address().port,
            path,
            method: 'POST',
            headers,
            signal: AbortSignal.timeout(4000),
          },
          (res) => {
            res.resume();
            res.on('end', () => {
              try {
                assert.equal(res.statusCode, expected, path + ' got ' + res.statusCode);
                if (expected === 204)
                  assert.ok(
                    res.headers['set-cookie'][0].startsWith('__Host-wtb_session=;') &&
                      res.headers['set-cookie'][0].includes('Secure'),
                  );
                resolve();
              } catch (e) {
                reject(e);
              }
            });
          },
        );
        r.on('error', reject);
        r.end('{}');
      });
    for (const patch of [
      { Host: 'other.invalid' },
      { Origin: 'https://other.invalid' },
      { 'X-WTB-CSRF': null },
      { Forwarded: 'for=client' },
      { 'X-Forwarded-Host': profile.host },
      { 'X-Real-IP': ip },
      ...[null, 'http', 'https,http', ['https', 'https']].map((x) => ({ 'X-Forwarded-Proto': x })),
      ...[null, 'invalid', '192.0.2.5:80', 'fe80::1%1', ip + ', ' + other, [ip, ip]].map((x) => ({
        'X-Forwarded-For': x,
      })),
    ])
      await send('/login', 403, patch);
    const from = (x) => ({ 'X-Forwarded-For': x });
    for (let i = 0; i < 20; i++) await send('/login', 400);
    await send('/register', 429, from('::ffff:192.0.2.5'));
    await send('/login', 429, from('::ffff:c000:205'));
    await send('/login', 400, from(other));
    await send('/logout', 204);
    for (let i = 0; i < 10; i++) await send('/logout-all', 401);
    await send('/logout-all', 429);
    await send('/logout-all', 401, from(other));
    await send('/logout', 204);
    for (let i = 0; i < 20; i++) await send('/login', 400, from('2001:db8::1'));
    await send('/login', 429, from('2001:0db8:0:0::ffff'));
    await send('/login', 400, from('2001:db8:0:1::1'));
    console.log(
      'Startup restrictions, proxy headers, Secure serialization, distinct IPv4, mapped aliases and IPv6 /64 limits OK',
    );
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
