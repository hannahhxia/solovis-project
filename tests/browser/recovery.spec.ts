// M4-T07: what the built app does when an edit or a read goes wrong, against the
// real API. Failures are made by holding or breaking requests in the browser.
// The tests share one database and run one at a time, files in name order.
// pages.spec counts history on plans this file also edits, so it must run first.
import {
  current,
  editsFrom,
  expect,
  history,
  row,
  setValue,
  stored,
  test,
  choose,
} from './support.ts';
import type { Locator, Page } from '@playwright/test';

/** Holds matching requests until released, so that order is chosen by the test. */
function gate() {
  let open: () => void = () => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

test('a saved edit whose answer is lost is unknown, and is not sent again', async ({
  page,
}, info) => {
  const key = 'region.hosting';
  const url = `**/v1/plans/free/grants/${key}`;
  const sent = editsFrom(page);
  // A clock the test can run forward, to catch a resend that waits.
  await page.clock.install();
  await page.goto('/plans/free');
  // The server commits; the browser never hears.
  await page.route(url, async (route) => {
    await route.fetch();
    await route.abort('connectionreset');
  });
  await row(page, key)
    .getByRole('button', { name: /^Add grant/ })
    .click();
  await row(page, key).getByLabel('Value').selectOption('eu');
  await row(page, key).getByRole('button', { name: 'Create grant' }).click();

  const alert = row(page, key).getByRole('alert');
  await expect(alert).toContainText('It is not known whether your change was saved');
  await expect(alert).toContainText('Now on the server: eu');
  await expect(alert).toContainText('does not prove it was your change');
  await expect(alert).toContainText('create to eu');
  await expect(row(page, key).getByText('Saved.', { exact: true })).toHaveCount(0);
  await expect(history(page).first()).toContainText(`Created ${key}: Not granted → eu`);
  await page.screenshot({ path: info.outputPath('unknown.png'), fullPage: true });

  // Nothing more is sent until the person asks, and then only what they submit.
  await page.clock.runFor(60_000);
  await row(page, key).getByRole('button', { name: 'Review my draft against this' }).click();
  await expect(row(page, key).getByRole('button', { name: 'Save' })).toBeVisible();
  expect(sent).toEqual([`PUT /v1/plans/free/grants/${key}`]);
  expect(await stored(page, 'plans', 'free', key)).toMatchObject({ value: 'eu' });
});

test('an edit that never arrives is unknown until the person sends it again', async ({ page }) => {
  const key = 'exports.monthly';
  const url = `**/v1/plans/free/grants/${key}`;
  const sent = editsFrom(page);
  await page.goto('/plans/free');
  await page.route(url, (route) => route.abort('connectionreset'));
  await setValue(page, key, '40', /^Add grant/);

  await expect(row(page, key).getByRole('alert')).toContainText('Now on the server: Not granted');
  expect(await stored(page, 'plans', 'free', key)).toBeNull();

  await page.unroute(url);
  await row(page, key).getByRole('button', { name: 'Review my draft as a new grant' }).click();
  await expect(row(page, key).getByLabel('Value')).toHaveValue('40');
  await row(page, key).getByRole('button', { name: 'Create grant' }).click();
  await expect(current(page, key)).toHaveText('Current value: 40');
  expect(sent).toHaveLength(2);
});

test('no answer within five seconds is unknown', async ({ page }) => {
  const key = 'sso.enabled';
  const release = gate();
  const sent = editsFrom(page);
  await page.goto('/plans/free');
  await page.route(`**/v1/plans/free/grants/${key}`, async (route) => {
    await release.opened;
    await route.abort();
  });
  await row(page, key)
    .getByRole('button', { name: /^Add grant/ })
    .click();
  await row(page, key).getByRole('button', { name: 'Create grant' }).click();
  const saving = row(page, key).getByRole('button', { name: 'Saving…' });
  await expect(saving).toBeDisabled();
  // Still waiting shortly before the deadline, and given up shortly after it.
  await page.waitForTimeout(4_000);
  await expect(saving).toBeDisabled();
  await expect(row(page, key).getByRole('alert')).toContainText('not known', { timeout: 2_500 });
  expect(sent).toHaveLength(1);
  release.open();
});

test('a confirmed save stays confirmed when the page cannot be read again', async ({
  page,
}, info) => {
  const key = 'users.max';
  const planRead = '**/v1/plans/pro';
  const sent = editsFrom(page);
  await page.goto('/plans/pro');
  await expect(row(page, key)).toBeVisible();
  const before = await stored(page, 'plans', 'pro', key);
  await page.route(planRead, (route) => route.abort('connectionreset'));
  await setValue(page, key, '61', before === null ? /^Add grant/ : 'Edit');

  await expect(row(page, key).getByText('Saved.')).toBeVisible();
  await expect(row(page, key)).toContainText('The page could not be refreshed');
  await expect(current(page, key)).toHaveText('Current value: 61');
  await expect(page.getByRole('alert').first()).toContainText('Could not refresh the plan');
  await page.screenshot({ path: info.outputPath('saved-refresh-failed.png'), fullPage: true });

  await page.unroute(planRead);
  await row(page, key).getByRole('button', { name: 'Refresh' }).click();
  await expect(row(page, key)).not.toContainText('could not be refreshed');
  await expect(current(page, key)).toHaveText('Current value: 61');
  expect(sent).toHaveLength(1);
});

test('a late check answer for an earlier choice is not shown', async ({ page }) => {
  // The page normally abandons the earlier request. Stop it from doing so, so
  // that the old answer really does arrive after the newer one.
  await page.addInitScript('AbortController.prototype.abort = () => {};');
  const release = gate();
  await page.route('**/entitlements/api.access', async (route) => {
    await release.opened;
    await route.continue();
  });
  await page.goto('/check');
  await page.getByLabel('Search by name or account ID').fill('acct_000003');
  await choose(page, 'acct_000003');
  const result = page.getByRole('region', { name: 'Result' });

  await page.getByLabel('Capability').selectOption('api.access');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByText('Checking…').last()).toBeAttached();
  await page.getByLabel('Capability').selectOption('portfolios.max');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(result).toContainText('acct_000003, portfolios.max');

  const late = page.waitForResponse('**/entitlements/api.access');
  release.open();
  await (await late).finished();
  // Let the page act on it before looking.
  await page.evaluate('new Promise((done) => requestAnimationFrame(() => setTimeout(done, 100)))');
  await expect(result).toContainText('acct_000003, portfolios.max');
  await expect(page.getByRole('alert')).toHaveCount(0);

  // A result belongs to its choice and goes when the choice changes.
  await page.getByLabel('Capability').selectOption('api.access');
  await expect(result).toHaveCount(0);
});

test('a result is marked out of date when a save lands afterwards', async ({ page }, info) => {
  const key = 'data.refresh';
  const release = gate();
  await page.route(`**/v1/accounts/acct_000004/overrides/${key}`, async (route) => {
    await release.opened;
    await route.continue();
  });
  await page.goto('/accounts/acct_000004');
  await row(page, key)
    .getByRole('button', { name: /^Add override/ })
    .click();
  await row(page, key).getByLabel('Override').selectOption('revoke');
  await row(page, key).getByRole('button', { name: 'Create override' }).click();

  // Leave within the app while the save is still on its way.
  await page.getByRole('link', { name: 'Check entitlement' }).click();
  await page.getByLabel('Search by name or account ID').fill('acct_000004');
  await choose(page, 'acct_000004');
  await page.getByLabel('Capability').selectOption(key);
  await page.getByRole('button', { name: 'Check' }).click();
  const result = page.getByRole('region', { name: 'Result' });
  await expect(result).toContainText('Account overrideNone');
  await expect(result).not.toContainText('Out of date');

  release.open();
  await expect(result).toContainText('Out of date');
  await page.screenshot({ path: info.outputPath('out-of-date.png'), fullPage: true });
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(result).toContainText('Denied');
  await expect(result).toContainText('Account overrideRevoke');
  await expect(result).not.toContainText('Out of date');
});

/** Moves there with Tab, as a person would: fails if it cannot be reached. */
async function tabTo(page: Page, target: Locator) {
  for (let presses = 0; presses < 80; presses += 1) {
    await page.keyboard.press('Tab');
    if ((await target.and(page.locator(':focus')).count()) === 1) return;
  }
  throw new Error('not reachable with Tab');
}

test('a feature grant can be added and removed from the keyboard alone', async ({ page }) => {
  const key = 'reports.export';
  await page.goto('/plans/free');
  await expect(row(page, key)).toBeVisible();
  await tabTo(page, row(page, key).getByRole('button', { name: /^Add grant/ }));
  await page.keyboard.press('Enter');
  // Focus is in the form that opened: the reason, a boolean having no value.
  await expect(row(page, key).getByLabel('Reason (optional)')).toBeFocused();
  await page.keyboard.type('pilot');
  await tabTo(page, row(page, key).getByRole('button', { name: 'Create grant' }));
  await page.keyboard.press('Enter');

  await expect(current(page, key)).toHaveText('Current value: Granted');
  await expect(row(page, key).getByRole('status')).toHaveText(`${key} was saved`);
  // Nothing to edit on a feature grant. Focus stays in the row but not on the
  // removal, so pressing Enter again cannot take the grant away.
  await expect(row(page, key).getByRole('button', { name: 'Edit' })).toHaveCount(0);
  const remove = row(page, key).getByRole('button', { name: 'Remove grant' });
  await expect(remove).toBeVisible();
  await expect(remove).not.toBeFocused();
  await expect(row(page, key).locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(row(page, key).getByRole('button', { name: 'Confirm removal' })).toHaveCount(0);
  expect(await stored(page, 'plans', 'free', key)).toMatchObject({ value: true });

  // The removal opens on Cancel, so a second Enter backs out of it.
  const confirm = row(page, key).getByRole('button', { name: 'Confirm removal' });
  await tabTo(page, remove);
  await page.keyboard.press('Enter');
  await expect(row(page, key).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveCount(0);
  await expect(row(page, key).locator(':focus')).toHaveCount(1);
  expect(await stored(page, 'plans', 'free', key)).toMatchObject({ value: true });

  await tabTo(page, remove);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(current(page, key)).toHaveText('Current value: Not granted');
  expect(await stored(page, 'plans', 'free', key)).toBeNull();
});

test('records the chosen simulated identity', async ({ page }) => {
  const key = 'support.tier';
  await page.goto('/accounts/acct_000005');
  await page.getByLabel('Admin:').selectOption('demo-admin-2');
  await row(page, key)
    .getByRole('button', { name: /^Add override/ })
    .click();
  await row(page, key).getByLabel('Value').selectOption('priority');
  await row(page, key).getByLabel('Reason (optional)').fill('escalation');
  await row(page, key).getByRole('button', { name: 'Create override' }).click();
  await expect(history(page).first()).toContainText('demo-admin-2 (simulated)');
  await expect(history(page).first()).toContainText('escalation');
});
