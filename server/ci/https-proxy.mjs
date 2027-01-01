import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import https from 'node:https';
import http from 'node:http';

const domain = 'wtb.test',
  suffix = process.env.GITHUB_JOB === 'systemd' ? '' : ':8443',
  host = domain + suffix,
  origin = 'https://' + host;
const first = '127.0.0.3',
  second = '127.0.0.4';
export async function proxyTests(ca, observeToken) {
  // Bind the real client socket, never derive the expected address from XFF.
  function send(path, options = {}) {
    const {
      localAddress = first,
      headers = {},
      method = 'GET',
      data,
      plain = false,
      servername = domain,
    } = options;
    return new Promise((resolve, reject) => {
      const r = (plain ? http : https).request(
        {
          host: '127.0.0.1',
          port: plain ? 8080 : suffix ? 8443 : 443,
          path,
          method,
          ca,
          servername,
          rejectUnauthorized: true,
          localAddress,
          agent: false,
          signal: AbortSignal.timeout(5000),
          headers: {
            Host: plain ? domain + ':8080' : host,
            Origin: origin,
            'Content-Type': 'application/json',
            'X-WTB-CSRF': '1',
            ...headers,
          },
        },
        (res) => {
          res.resume();
          res.once('end', () => resolve({ status: res.statusCode, headers: res.headers }));
        },
      );
      r.on('error', reject);
      r.end(data ? JSON.stringify(data) : undefined);
    });
  }
  async function expect(path, status, options) {
    const r = await send(path, options);
    assert.equal(r.status, status, path + ' expected ' + status + ' got ' + r.status);
    return r.headers;
  }
  for (let i = 0; ; i++) {
    try {
      await expect('/api/health', 200);
      break;
    } catch (e) {
      if (i >= 30 || e.code !== 'ECONNREFUSED') throw e;
      await wait(100);
    }
  }
  await assert.rejects(send('/', { servername: 'unknown.wtb.test' }), (e) =>
    /unrecognized name|alert number 112/i.test(e.message),
  );
  await expect('/api/health', 421, { headers: { Host: 'unknown.wtb.test' + suffix } });
  await expect('/api/health', 421, { headers: { Host: 'other.wtb.test' + suffix } });
  await expect('/api/health', 403, { headers: { 'X-Forwarded-Unknown': 'x' } });
  await expect('/api/auth/logout', 403, {
    method: 'POST',
    headers: { Origin: 'https://other.wtb.test' + suffix },
  });
  await expect('/api/auth/login', 403, { method: 'POST', plain: true, data: {} });
  await expect('/api/auth/me', 403, { plain: true });
  assert.equal(
    (await expect('/probe', 308, { plain: true, headers: { Cookie: '__Host-wtb_session=dummy' } }))[
      'x-wtb-probe'
    ],
    'present',
  );
  assert.equal((await expect('/', 308, { plain: true })).location, origin + '/');
  console.log('Nginx SNI, Host, Origin, HTTP rejection and positive probe control OK');

  const register = async () => {
    const h = await expect('/api/auth/register', 201, {
      method: 'POST',
      data: {
        name: 'Rate fixture',
        email: randomUUID() + '@example.invalid',
        password: randomUUID(),
      },
    });
    assert.ok(h['set-cookie']?.length === 1 && h['cache-control'] === 'no-store');
    const pair = h['set-cookie'][0].split(';')[0];
    observeToken?.(pair.slice(pair.indexOf('=') + 1));
    return pair;
  };
  const one = await register(),
    all = await register();
  const spoof = {
    'X-Forwarded-For': ['192.0.2.1', '192.0.2.2'],
    'X-Forwarded-Proto': ['http', 'http'],
    Forwarded: 'for=192.0.2.5',
    'X-Real-IP': '192.0.2.6',
    'X-Forwarded-Host': 'forged.invalid',
  };
  for (let i = 0; i < 18; i++) {
    await expect('/api/auth/login', 400, {
      method: 'POST',
      data: {},
      headers:
        i % 2 ? spoof : { 'X-Forwarded-For': '192.0.2.' + (10 + i), 'X-Forwarded-Proto': 'http' },
    });
  }
  await expect('/api/auth/login', 429, { method: 'POST', data: {}, headers: spoof });
  await expect('/api/auth/login', 429, { method: 'POST', data: {} });
  await expect('/api/auth/login', 400, {
    method: 'POST',
    localAddress: second,
    data: {},
    headers: { 'X-Forwarded-For': first },
  });
  await expect('/api/auth/logout', 204, { method: 'POST', headers: { Cookie: one } });
  await expect('/api/auth/me', 401, { headers: { Cookie: one } });
  await expect('/api/auth/me', 200, { headers: { Cookie: all } });
  await expect('/api/auth/logout-all', 204, { method: 'POST', headers: { Cookie: all } });
  await expect('/api/auth/me', 401, { headers: { Cookie: all } });
  console.log(
    'Nginx actual source sockets 127.0.0.3 and 127.0.0.4: 429/400, spoofed duplicate headers, logout and logout-all OK',
  );
}
