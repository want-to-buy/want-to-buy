import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';

const suffix = process.env.GITHUB_JOB === 'systemd' ? '' : ':8443';
const origin = 'https://wtb.test' + suffix,
  cookie = '__Host-wtb_session';
const account = () => ({
  name: 'Buyer ' + randomUUID().slice(0, 8),
  email: randomUUID() + '@example.invalid',
  password: randomUUID(),
});
async function api(page, path, method, status, data, csrf = true) {
  const result = await page.evaluate(
    async ({ path, method, data, csrf }) => {
      const res = await fetch('/api/' + path, {
        method,
        credentials: 'same-origin',
        redirect: 'error',
        headers: { ...(csrf ? { 'X-WTB-CSRF': '1' } : {}), 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      return {
        status: res.status,
        body: res.status === 204 ? null : await res.json(),
        cache: res.headers.get('cache-control'),
      };
    },
    { path, method, data, csrf },
  );
  assert.equal(result.status, status, method + ' ' + path);
  assert.equal(result.cache, 'no-store');
  assert.ok(!/token|password|sessionId/i.test(JSON.stringify(result.body)));
  return result.body;
}
async function session(page) {
  const list = (await page.context().cookies(origin)).filter((x) => x.name === cookie);
  assert.equal(list.length, 1);
  const c = list[0];
  assert.ok(
    c.secure &&
      c.httpOnly &&
      c.path === '/' &&
      c.sameSite === 'Lax' &&
      c.domain === 'wtb.test' &&
      c.value.length === 43,
  );
  return c.value;
}
async function authenticate(page, action, user) {
  const response = page.waitForResponse(origin + '/api/auth/' + action);
  const [res, body] = await Promise.all([
    response,
    api(page, 'auth/' + action, 'POST', action === 'register' ? 201 : 200, user),
  ]);
  const lines = await res.headerValues('set-cookie');
  assert.equal(lines.length, 1);
  const parts = lines[0].split(';').map((x) => x.trim().toLowerCase());
  assert.ok(
    lines[0].startsWith(cookie + '=') &&
      ['secure', 'httponly', 'path=/', 'samesite=lax'].every((x) => parts.includes(x)) &&
      !parts.some((x) => x.startsWith('domain=')),
  );
  assert.equal(body.user.email, user.email);
  await session(page);
  return body.user.id;
}

export async function browserTests(db, home, signal) {
  signal.throwIfAborted();
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    env: {
      HOME: home,
      PATH: process.env.PATH,
      XDG_CONFIG_HOME: home + '/.config',
      XDG_DATA_HOME: home + '/.local/share',
      LANG: 'C.UTF-8',
    },
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP wtb.test 127.0.0.1, MAP *.wtb.test 127.0.0.1',
    ],
  });
  const abort = () => void browser.close();
  signal.addEventListener('abort', abort, { once: true });
  try {
    const fresh = async () => {
      const context = await browser.newContext({
        baseURL: origin,
        ignoreHTTPSErrors: false,
        serviceWorkers: 'block',
      });
      context.setDefaultTimeout(10000);
      const page = await context.newPage();
      const res = await page.goto(origin);
      assert.ok(
        res.ok() &&
          page.url().startsWith(origin + '/') &&
          (await page.evaluate(() => isSecureContext)),
      );
      const tls = await res.securityDetails();
      assert.ok(tls?.protocol.startsWith('TLS') && tls.issuer.includes('WTB ephemeral'));
      await page.getByRole('heading', { name: 'Хочу Купить!' }).first().waitFor();
      return page;
    };
    const page = await fresh(),
      bad = await page.context().newPage();
    await assert.rejects(bad.goto('https://mismatch.wtb.test' + suffix), (e) =>
      e.message.includes('ERR_CERT_COMMON_NAME_INVALID'),
    );
    await bad.close();
    assert.equal((await api(page, 'health', 'GET', 200)).status, 'ok');
    console.log('H01 Chromium verified trusted TLS and rejected SAN mismatch OK');
    const a = account(),
      b = account();
    const id = await authenticate(page, 'register', a);
    await authenticate(page, 'login', a);
    const first = await session(page);
    console.log('H02 Register and login, secure host-only cookie attributes, JSON OK');
    const hidden = async () =>
      assert.ok(
        await page.evaluate(
          () =>
            !document.cookie.includes('__Host-wtb_session') &&
            [localStorage, sessionStorage].every(
              (s) => !s.getItem('user') && !s.getItem('token') && s.length === 0,
            ),
        ),
      );
    await hidden();
    console.log('H03 HttpOnly and browser storage OK');
    const [me] = await Promise.all([page.waitForResponse(origin + '/api/auth/me'), page.reload()]);
    assert.equal(me.status(), 200);
    await page.getByRole('button', { name: a.name }).waitFor();
    await hidden();
    console.log('H04 Reload and me restored UI OK');

    const probe = await page.context().newPage();
    const url = 'http://wtb.test:8080/probe';
    const [redirect] = await Promise.all([probe.waitForResponse(url), probe.goto(url)]);
    assert.equal(redirect.status(), 308);
    assert.equal(await redirect.headerValue('x-wtb-probe'), 'absent');
    assert.equal(probe.url(), origin + '/');
    assert.ok((await session(page)) === first);
    await probe.close();
    console.log('H05 HTTP probe received no Secure cookie before 308 OK');

    await api(page, 'auth/logout', 'POST', 403, undefined, false);
    const other = await page.context().newPage();
    await other.goto('https://other.wtb.test' + suffix + '/');
    const [denied] = await Promise.all([
      other.waitForResponse(origin + '/api/auth/logout'),
      other.evaluate((url) => {
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = url;
        document.body.append(form);
        form.submit();
      }, origin + '/api/auth/logout'),
    ]);
    assert.equal(denied.status(), 403);
    assert.equal(await denied.request().headerValue('origin'), 'https://other.wtb.test' + suffix);
    assert.ok((await denied.request().headerValue('cookie'))?.includes(cookie + '='));
    await other.close();
    assert.equal((await api(page, 'auth/me', 'GET', 200)).user.id, id);
    assert.equal(await db.session.count({ where: { userId: id, revokedAt: null } }), 1);
    console.log('H06 Missing CSRF and real second-origin POST denied, session intact OK');

    const replay = async (value) => {
      const isolated = await browser.newContext();
      try {
        await isolated.addCookies([
          {
            name: cookie,
            value,
            domain: 'wtb.test',
            path: '/',
            secure: true,
            httpOnly: true,
            sameSite: 'Lax',
          },
        ]);
        assert.ok(
          (await isolated.cookies(origin)).some((c) => c.name === cookie && c.value === value),
        );
        const p = await isolated.newPage();
        const [response] = await Promise.all([
          p.waitForResponse(origin + '/api/auth/me'),
          p.goto(origin),
        ]);
        assert.ok((await response.request().headerValue('cookie'))?.includes(cookie + '='));
        assert.equal(response.status(), 401);
      } finally {
        await isolated.close();
      }
    };
    await authenticate(page, 'login', a);
    const second = await session(page);
    assert.ok(first !== second);
    await replay(first);
    console.log('H07 Login rotated cookie, previous cookie denied OK');
    await api(page, 'auth/logout', 'POST', 204);
    assert.ok(!(await page.context().cookies(origin)).some((x) => x.name === cookie));
    await replay(second);
    console.log('H08 Browser deletion and server logout replay denied OK');
    const device = await fresh();
    await authenticate(page, 'login', a);
    await authenticate(device, 'login', a);
    assert.ok((await session(page)) !== (await session(device)));
    await api(page, 'auth/logout-all', 'POST', 204);
    for (const p of [page, device]) await api(p, 'auth/me', 'GET', 401);
    assert.equal(await db.session.count({ where: { userId: id, revokedAt: null } }), 0);
    console.log('H09 Two independent sessions revoked OK');

    await authenticate(page, 'login', a);
    const owner = await authenticate(device, 'register', b);
    const ad = await api(page, 'ads', 'POST', 201, {
      title: 'TLS fixture',
      category: 'books',
      description: 'Test',
      budget: '1',
      location: 'Test',
      urgency: 'low',
      contact: 'Test',
      authorId: owner,
    });
    assert.equal(ad.authorId, id);
    const path = 'ads/' + ad.id;
    assert.ok((await api(page, 'ads', 'GET', 200)).some((x) => x.id === ad.id));
    await api(device, path + '/toggle', 'PATCH', 403);
    await api(device, path, 'DELETE', 403);
    assert.equal((await api(page, path + '/toggle', 'PATCH', 200)).isFulfilled, true);
    await api(page, path, 'DELETE', 204);
    assert.equal(await db.ad.count({ where: { id: ad.id } }), 0);
    await db.user.update({ where: { id: owner }, data: { role: 'ADMIN' } });
    await api(device, 'auth/me', 'GET', 401);
    await authenticate(device, 'login', b);
    await api(device, 'users/' + id + '/role', 'PATCH', 200, { role: 'SUPPLIER' });
    await api(page, 'auth/me', 'GET', 401);
    console.log('H10 CRUD, ownership and role change revocation OK');
  } finally {
    signal.removeEventListener('abort', abort);
    await browser.close();
  }
}
