import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const origin = 'http://127.0.0.1:4173';
export const headers = { Origin: origin, 'X-WTB-CSRF': '1' };
export const account = () => ({
  name: 'Buyer ' + randomUUID().slice(0, 8),
  email: randomUUID() + '@example.test',
  password: randomUUID(),
});
export async function isolated(request: APIRequestContext) {
  const health = await request.get('/api/health', { maxRedirects: 0 });
  expect(health.url()).toBe(origin + '/api/health');
  expect(health.status()).toBe(200);
  expect(health.headers()['x-wtb-e2e']).toBe('sqlite');
  expect(health.headers()['x-wtb-auth']).toBe('session');
  const fixture = health.headers()['x-wtb-fixture'];
  expect(fixture).toMatch(/^wtb-e2e-[a-zA-Z0-9_-]+$/);
  return fixture;
}

export async function register(page: Page, user = account()) {
  await isolated(page.request);
  const response = await page.request.post('/api/auth/register', {
    headers,
    data: user,
    maxRedirects: 0,
  });
  expect(response.status()).toBe(201);
  return { ...user, id: (await response.json()).user.id as string };
}
export async function login(page: Page, user: ReturnType<typeof account>) {
  await isolated(page.request);
  await page.goto('/');
  await page.getByRole('button', { name: 'Войти' }).click();
  const d = page.getByRole('dialog');
  await d.getByLabel('Email').fill(user.email);
  await d.getByLabel('Пароль').fill(user.password);
  await d.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('button', { name: user.name })).toBeVisible();
}

// Only the fresh directory advertised by this loopback test server, never a development database.
export async function fixtureChange(
  page: Page,
  user: { id: string; email: string },
  action: 'expire' | 'admin',
) {
  const dir = await isolated(page.request);
  expect(user.email).toMatch(/^[a-f0-9-]{36}@example\.test$/);
  const file = resolve('server/.playwright/node_modules', dir, 'playwright.db');
  expect(realpathSync(file)).toBe(file);
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA busy_timeout=3000');
    const result =
      action === 'admin'
        ? db
            .prepare(`UPDATE "User" SET role='ADMIN' WHERE id=? AND email=?`)
            .run(user.id, user.email)
        : db
            .prepare(
              'UPDATE "Session" SET "expiresAt"=0 WHERE "revokedAt" IS NULL AND "userId" IN (SELECT id FROM "User" WHERE id=? AND email=?)',
            )
            .run(user.id, user.email);
    expect(result.changes).toBe(1);
  } finally {
    db.close();
  }
}
