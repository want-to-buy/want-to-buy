import { test, expect, type Page } from '@playwright/test';
import { account, fixtureChange, headers, isolated, login, register } from './session';

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true });

test('UI registration, reload, HttpOnly, CSRF and confirmed server logout', async ({ page }) => {
  await isolated(page.request);
  const user = account();
  await page.goto('/');
  await page.evaluate(() => {
    for (const store of [localStorage, sessionStorage]) {
      store.setItem('token', 'obsolete');
      store.setItem('user', '{}');
      store.setItem('keep', 'yes');
    }
  });
  await page.reload();
  await button(page, 'Разместить новое объявление').click();
  await page.getByText('Нет аккаунта? Зарегистрироваться').click();
  await page.getByLabel('Ваше имя').fill(user.name);
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Пароль').fill(user.password);
  const registration = page.waitForResponse('**/api/auth/register');
  await button(page, 'Зарегистрироваться').click();
  const response = await registration;
  expect(response.status()).toBe(201);
  expect(response.request().headers()['x-wtb-csrf']).toBe('1');
  expect(response.request().headers()).not.toHaveProperty('authorization');
  await expect(button(page, user.name)).toBeVisible();
  expect(
    (await page.context().cookies()).some((c) => c.name === 'wtb_test_session' && c.httpOnly),
  ).toBe(true);
  expect(await page.evaluate(() => document.cookie.includes('wtb_test_session'))).toBe(false);
  const me = page.waitForResponse('**/api/auth/me');
  await page.reload();
  expect((await me).status()).toBe(200);
  await button(page, user.name).click();
  expect(
    await page.evaluate(() =>
      [localStorage, sessionStorage].map((s) => [
        s.getItem('token'),
        s.getItem('user'),
        s.getItem('keep'),
      ]),
    ),
  ).toEqual([
    [null, null, 'yes'],
    [null, null, 'yes'],
  ]);
  await page.route('**/api/auth/logout', (r) => r.fulfill({ status: 503, json: {} }), { times: 1 });
  await button(page, 'Выйти').click();
  await expect(page.getByText(/Выход не подтверждён/)).toBeVisible();
  const logout = page.waitForResponse('**/api/auth/logout');
  await button(page, 'Выйти').click();
  const result = await logout;
  expect(result.request().headers()['x-wtb-csrf']).toBe('1');
  expect(result.status()).toBe(204);
  await expect(button(page, 'Войти')).toBeVisible();
  expect((await page.request.get('/api/auth/me')).status()).toBe(401);
});

test('logout-all terminates independent sessions', async ({ page, browser }) => {
  const u = await register(page);
  await page.goto('/');
  const other = await browser.newPage();
  try {
    await login(other, u);
    await button(page, u.name).click();
    page.once('dialog', (d) => d.accept());
    await button(page, 'Выйти на всех устройствах').click();
    await expect(button(page, 'Войти')).toBeVisible();
    await other.reload();
    await expect(button(other, 'Войти')).toBeVisible();
    expect((await other.request.get('/api/auth/me')).status()).toBe(401);
  } finally {
    await other.close();
  }
});

test('tabs discard the previous profile after account changes', async ({ page, context }) => {
  const a = await register(page);
  await page.goto('/');
  await button(page, a.name).click();
  await expect(page.getByText(a.email, { exact: false })).toBeVisible();
  const tab = await context.newPage();
  const b = await register(tab);
  await tab.context().clearCookies();
  await login(tab, b);
  await expect(button(page, b.name)).toBeVisible();
  await expect(page.getByText(a.email, { exact: false })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('expiry on the isolated database is detected on focus', async ({ page }) => {
  const u = await register(page);
  await page.goto('/');
  await button(page, u.name).click();
  await fixtureChange(page, u, 'expire');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(button(page, 'Войти')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('reviews, notifications, admin role change and session revocation', async ({
  page,
  browser,
}) => {
  const u = await register(page);
  const ad = await page.request.post('/api/ads', {
    headers,
    maxRedirects: 0,
    data: {
      title: u.name,
      category: 'other',
      budget: '1',
      description: 'test',
      contact: 'test',
      location: 'test',
      urgency: 'low',
    },
  });
  expect(ad.status()).toBe(201);
  const id = (await ad.json()).id;
  await page.goto('/');
  await expect(button(page, u.name)).toBeVisible();
  const admin = await browser.newPage();
  try {
    const a = await register(admin);
    expect(
      (await admin.request.post('/api/auth/logout', { headers, maxRedirects: 0 })).status(),
    ).toBe(204);
    await fixtureChange(admin, a, 'admin');
    await login(admin, a);
    await admin
      .locator('article[data-ad-id="' + id + '"]')
      .getByText('Подробнее')
      .click();
    await admin.getByLabel('Оценка 5 из 5').click();
    await button(admin, 'Отправить отзыв').click();
    await expect(admin.getByText('Спасибо! Ваш отзыв отправлен.')).toBeVisible();
    await admin.keyboard.press('Escape');
    await button(admin, 'Админка').click();
    await button(admin, 'Рассылка').click();
    await admin.getByPlaceholder('Например: Обновление сервиса').fill(a.name);
    await admin.getByPlaceholder('Что вы хотите сообщить?').fill('Проверка уведомлений');
    await button(admin, 'Отправить всем').click();
    await expect(admin.getByText('Отправлено!')).toBeVisible();
    await button(page, 'Уведомления').click();
    await expect(page.getByText(a.name, { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await admin.getByRole('button', { name: /Пользователи/ }).click();
    admin.once('dialog', (d) => d.accept());
    const changed = admin.waitForResponse('**/api/users/' + u.id + '/role');
    await admin
      .getByText(u.email, { exact: true })
      .locator('../..')
      .getByTitle('Сделать админом')
      .click();
    expect((await changed).status()).toBe(200);
    await page.reload();
    await expect(button(page, 'Войти')).toBeVisible();
    expect((await page.request.get('/api/auth/me')).status()).toBe(401);
  } finally {
    await admin.close();
  }
});
