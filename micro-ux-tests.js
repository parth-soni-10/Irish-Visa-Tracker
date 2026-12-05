import { test, expect } from '@playwright/test';

test.describe('search micro-interactions', () => {
  test('digits from another script normalize in the field', async ({ page }) => {
    await page.goto('/visa');
    const input = page.locator('#home-search');
    await input.fill('٨٧١٥٣٤٦٢');
    await expect(input).toHaveValue('87153462');
  });

  test('paste control exists and the keyboard shortcuts work', async ({ page }) => {
    await page.goto('/visa');
    await expect(page.locator('#home-paste')).toBeVisible({ timeout: 20000 });
    await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    await page.keyboard.press('/');
    await expect(page.locator('#home-search')).toBeFocused();
    await page.locator('#home-search').fill('12345678');
    await page.keyboard.press('Escape');
    await expect(page.locator('#home-search')).toHaveValue('');
  });

  test('the no-result card explains a missing number', async ({ page }) => {
    await page.goto('/visa');
    await page.locator('#home-search').fill('99999999');
    await page.locator('#home-lookup-submit').click();
    const details = page.getByText('Why is my number missing?');
    await expect(details).toBeVisible({ timeout: 15000 });
  });

  test('a matched result has a stable deep-link id and a copy-number control', async ({ page }) => {
    await page.goto('/visa');
    await page.locator('#home-search').fill('87153462');
    await page.locator('#home-lookup-submit').click();
    const card = page.locator('#result-87153462');
    await expect(card).toBeVisible({ timeout: 15000 });
    await expect(card.locator('[data-lookup-copy="87153462"]')).toBeVisible();
  });
});
