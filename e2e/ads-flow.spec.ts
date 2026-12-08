import { test, expect } from '@playwright/test';

test.describe('Ads flow', () => {
  test('user can create, filter, fulfill and delete an ad', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Хочу Купить!' })).toBeVisible();

    // 1. Создать объявление
    await page.getByRole('button', { name: /Разместить/ }).click();
    await page.getByLabel(/Что хотите купить/).fill('E2E Test iPhone');
    await page.getByLabel(/Опишите подробнее/).fill('Testing the full flow');
    await page.getByRole('button', { name: /Опубликовать объявление/ }).click();

    // 2. Убедиться, что карточка появилась
    const card = page.getByRole('heading', { name: 'E2E Test iPhone' });
    await expect(card).toBeVisible();

    // 3. Отфильтровать по категории "Другое"
    await page.getByRole('button', { name: /Другое/ }).click();
    await expect(card).toBeVisible();

    // 4. Отметить как найденное
    await page.getByRole('button', { name: 'Отметить как найденное' }).first().click();
    await expect(page.getByText('Найдено').first()).toBeVisible();

    // 5. Удалить
    await page.getByRole('button', { name: 'Удалить объявление' }).first().click();
    await expect(card).not.toBeVisible();
  });
});
