// M4-T03 to T05: the three workflows in the built app against the real API.
// The tests share one database, so each uses its own plan or account.
import { current, expect, history, row, setValue, test, choose } from './support.ts';

test('adds, changes and removes a plan grant, and it stays after a reload', async ({ page }) => {
  await page.goto('/plans');
  await page.getByRole('link', { name: 'Free' }).click();
  await expect(current(page, 'exports.monthly')).toHaveText('Current value: Not granted');

  // A new entry is answered 201, which must read as saved.
  await setValue(page, 'exports.monthly', '25', /^Add grant/);
  await expect(row(page, 'exports.monthly').getByText('Saved.')).toBeVisible();
  await expect(current(page, 'exports.monthly')).toHaveText('Current value: 25');

  // A reason that would run as markup if it were not shown as text.
  const reason = '<img src=x onerror=alert(1)>';
  const dialogs: string[] = [];
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message());
    void dialog.dismiss();
  });
  await row(page, 'exports.monthly').getByRole('button', { name: 'Edit' }).click();
  await row(page, 'exports.monthly').getByLabel('Value').fill('0');
  await row(page, 'exports.monthly').getByLabel('Reason (optional)').fill(reason);
  await row(page, 'exports.monthly').getByRole('button', { name: 'Save' }).click();
  await expect(current(page, 'exports.monthly')).toHaveText('Current value: 0');
  await expect(history(page).first()).toContainText('Changed exports.monthly: 25 → 0');
  await expect(history(page).first()).toContainText(`Reason: ${reason}`);
  await expect(page.locator('img')).toHaveCount(0);
  expect(dialogs).toEqual([]);
  await page.reload();
  await expect(current(page, 'exports.monthly')).toHaveText('Current value: 0');

  await row(page, 'exports.monthly').getByRole('button', { name: 'Remove grant' }).click();
  await row(page, 'exports.monthly').getByRole('button', { name: 'Confirm removal' }).click();
  await expect(current(page, 'exports.monthly')).toHaveText('Current value: Not granted');
  await expect(history(page)).toHaveCount(3);
  await expect(history(page).first()).toContainText('Removed exports.monthly: 0 → Not granted');
});

test('searches and pages through accounts', async ({ page }) => {
  await page.goto('/accounts');
  const results = page.getByRole('listitem').filter({ hasText: /acct_\d+, plan/ });
  await expect(results).toHaveCount(20);
  const first = await results.first().innerText();
  await page.getByRole('button', { name: 'Next page' }).click();
  // Forty demo accounts: the second page is the last.
  await expect(results.first()).not.toHaveText(first, { useInnerText: true });
  await expect(results).toHaveCount(20);
  await expect(page.getByRole('button', { name: 'Next page' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.getByLabel('Search by name or account ID').fill('acct_000001');
  await expect(results).toHaveCount(1);
  await results.getByRole('link').click();
  await expect(page).toHaveURL(/\/accounts\/acct_000001$/);
});

test('overrides an account, and the check explains each result', async ({ page }) => {
  const key = 'portfolios.max';
  const check = async () => {
    await page.getByRole('link', { name: 'Check entitlement' }).click();
    await page.getByLabel('Search by name or account ID').fill('acct_000002');
    await choose(page, 'acct_000002');
    await page.getByLabel('Capability').selectOption(key);
    await page.getByRole('button', { name: 'Check' }).click();
    return page.getByRole('region', { name: 'Result' });
  };

  await page.goto('/accounts/acct_000002');
  // Without an override the card shows what the plan gives, as a check would.
  // The plan's name arrives after the card, which shows the plan's ID until then,
  // so wait for the name before keeping this text.
  await expect(current(page, key)).toHaveText(/^Current value: \d+, from the Pro plan$/);
  const inherited = await current(page, key).innerText();
  await setValue(page, key, '0', /^Add override/);
  await expect(current(page, key)).toHaveText('Current value: 0, set for this account');
  let result = await check();
  await expect(result).toContainText('Allowed');
  await expect(result).toContainText('acct_000002, portfolios.max');
  // Every field, against what the server says for itself.
  const answer = (await (
    await page.request.get(`/v1/accounts/acct_000002/entitlements/${key}`)
  ).json()) as {
    explanation: { plan: { id: string; grant: { value: number } } };
    policyRevision: number;
  };
  await expect(result).toContainText('Resolved value0Set by the account’s override.');
  await expect(result.locator('dt')).toHaveText([
    'Plan',
    'Plan grant',
    'Account override',
    'Policy revision',
  ]);
  await expect(result.locator('dd')).toHaveText([
    answer.explanation.plan.id,
    String(answer.explanation.plan.grant.value),
    'Grant 0',
    String(answer.policyRevision),
  ]);

  await page.goto('/accounts/acct_000002');
  await row(page, key).getByRole('button', { name: 'Edit' }).click();
  await row(page, key).getByLabel('Override').selectOption('revoke');
  await row(page, key).getByRole('button', { name: 'Save' }).click();
  await expect(current(page, key)).toHaveText('Current value: Revoked for this account');
  result = await check();
  await expect(result).toContainText('Denied');
  await expect(result).toContainText('Account overrideRevoke');

  await page.goto('/accounts/acct_000002');
  await row(page, key).getByRole('button', { name: 'Remove override' }).click();
  await row(page, key).getByRole('button', { name: 'Confirm removal' }).click();
  await expect(current(page, key)).toHaveText(inherited);
  await expect(history(page)).toHaveCount(3);
  await expect(history(page).nth(0)).toContainText(
    `Removed ${key}: Revoked → No override (plan applies)`,
  );
  await expect(history(page).nth(1)).toContainText(`Changed ${key}: Override: 0 → Revoked`);
  await expect(history(page).nth(2)).toContainText(
    `Created ${key}: No override (plan applies) → Override: 0`,
  );
  result = await check();
  await expect(result).toContainText('Given by the plan’s grant.');
});

test('does not overwrite an edit made elsewhere', async ({ page, context }) => {
  const other = await context.newPage();
  await page.goto('/plans/free');
  await other.goto('/plans/free');
  const key = 'portfolios.max';
  await row(page, key).getByRole('button', { name: 'Edit' }).click();
  await row(page, key).getByLabel('Value').fill('11');

  await setValue(other, key, '22');
  await expect(current(other, key)).toHaveText('Current value: 22');

  await row(page, key).getByRole('button', { name: 'Save' }).click();
  await expect(row(page, key).getByRole('alert')).toContainText(
    'Now on the server: 22. Your draft: 11.',
  );
  await row(page, key).getByRole('button', { name: 'Review my draft against this' }).click();
  await row(page, key).getByRole('button', { name: 'Save' }).click();
  await expect(current(page, key)).toHaveText('Current value: 11');
});

test('pages through a long history without gaps or repeats', async ({ page }) => {
  // Twenty-three changes to one grant, made through the API.
  const url = '/v1/plans/pro/grants/exports.monthly';
  const detail = (await (await page.request.get('/v1/plans/pro')).json()) as {
    grants: { capabilityKey: string; revision: number }[];
  };
  let revision = detail.grants.find((g) => g.capabilityKey === 'exports.monthly')?.revision;
  for (let value = 1; value <= 23; value += 1) {
    const reply = await page.request.put(url, { data: { value, expectedRevision: revision } });
    expect(reply.status()).toBe(200);
    revision = ((await reply.json()) as { entry: { revision: number } }).entry.revision;
  }

  await page.goto('/plans/pro');
  const entries = page.getByRole('region', { name: 'History' }).getByRole('listitem');
  await expect(entries).toHaveCount(20);
  const older = page.getByRole('button', { name: /older changes/ });
  await older.focus();
  await page.keyboard.press('Enter');
  await expect(entries).toHaveCount(23);
  await expect(older).toHaveText('No older changes');
  await expect(older).toBeFocused();
  const headlines = await entries.locator('p:first-child').allTextContents();
  const newValues = headlines.map((line) => Number(/→ ([0-9]+)/.exec(line)?.[1]));
  expect(newValues).toEqual(Array.from({ length: 23 }, (_, index) => 23 - index));
});
