// M4-T01: the built UI served by the API, under its security policy.
import type { Page } from '@playwright/test';
import { expect, test } from './support.ts';

/** Script errors and anything the browser refused, such as a policy violation. */
function problems(page: Page): string[] {
  const found: string[] = [];
  page.on('pageerror', (error) => found.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') found.push(message.text());
  });
  return found;
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name });

for (const host of ['127.0.0.1', 'localhost']) {
  test(`runs on ${host} under the security policy with nothing refused`, async ({
    page,
    baseURL,
  }) => {
    const found = problems(page);
    const response = await page.goto(`${(baseURL ?? '').replace('127.0.0.1', host)}/`);
    expect(response?.headers()['content-security-policy']).toContain("default-src 'self'");
    await expect(page).toHaveURL(/\/plans$/);
    await expect(heading(page, 'Plans')).toBeVisible();
    // The stylesheet applied, and the script reached the API.
    await expect(heading(page, 'Plans')).toHaveCSS('font-size', '20px');
    await expect(page.getByLabel('Admin:').locator('option')).toHaveText([
      'demo-admin-1',
      'demo-admin-2',
    ]);
    await expect(page.getByLabel('Admin:')).toHaveValue('demo-admin-1');
    await expect(page).toHaveTitle('Solovis Entitlement Service');
    expect(found).toEqual([]);
  });
}

test('opens direct links, and goes back and forward', async ({ page }) => {
  await page.goto('/accounts/acct_000001');
  await expect(heading(page, 'Account acct_000001')).toBeVisible();
  await page.getByRole('link', { name: 'Check entitlement' }).click();
  await expect(heading(page, 'Check entitlement')).toBeVisible();
  await page.goBack();
  await expect(heading(page, 'Account acct_000001')).toBeVisible();
  await page.goForward();
  await expect(heading(page, 'Check entitlement')).toBeVisible();
  await page.reload();
  await expect(heading(page, 'Check entitlement')).toBeVisible();
});

test('can be driven from the keyboard, with focus moved to the new page', async ({ page }) => {
  await page.goto('/plans');
  await expect(heading(page, 'Plans')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  // The picker is in the bar above the tabs, so it comes first, as it looks.
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Admin:')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Plans' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Accounts')).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
});

test('keeps unknown API addresses as API errors', async ({ page }) => {
  const reply = await page.request.get('/v1/nope');
  expect(reply.status()).toBe(404);
  expect(await reply.json()).toMatchObject({ error: { code: 'route_not_found' } });
});
