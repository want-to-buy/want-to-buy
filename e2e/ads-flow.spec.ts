import { isolated, headers } from './session';
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';

test('user can create, filter, fulfill and delete their own ad', async ({ page, request }) => {
  const id = randomUUID();
  const name = `Buyer ${id.slice(0, 8)}`;
  const email = `buyer-${id}@example.test`;
  const password = randomUUID();
  const title = `E2E iPhone ${id}`;
  // Fail before registration if the preview proxy is pointing at a regular API.
  await isolated(request);
  const registration = await request.post('/api/auth/register', {
    headers,
    maxRedirects: 0,
    data: { name, email, password, role: 'CUSTOMER' },
  });
  expect(registration.status()).toBe(201);
  const { user } = await registration.json();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Войти' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByLabel('Пароль').fill(password);
  await dialog.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('button', { name })).toBeVisible();

  await page.getByRole('button', { name: /Разместить/ }).click();
  await dialog.getByLabel(/Что хотите купить/).fill(title);
  await dialog.getByLabel(/Опишите подробнее/).fill('Проверка публикации объявления');
  const created = page.waitForResponse(
    (response) => response.url().endsWith('/api/ads') && response.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Опубликовать объявление' }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  expect(response.request().headers()['x-wtb-csrf']).toBe('1');
  const ad = await response.json();
  expect(ad).toMatchObject({ authorId: user.id, title, category: 'other', isFulfilled: false });
  const card = page.locator(`article[data-ad-id="${ad.id}"]`);
  await expect(card.getByRole('heading', { name: title, exact: true })).toBeVisible();

  await page.getByRole('button', { name: /Электроника/ }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: /Другое/ }).click();
  await expect(card).toBeVisible();

  await card.getByRole('button', { name: 'Отметить как найденное' }).click();
  await expect(card.getByText('Найдено', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Удалить объявление' }).click();
  await expect(card).toHaveCount(0);
  const ads = await request.get('/api/ads');
  expect(ads.ok()).toBeTruthy();
  expect(await ads.json()).not.toContainEqual(expect.objectContaining({ id: ad.id }));
});
