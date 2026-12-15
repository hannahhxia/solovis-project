/**
 * Shared by the browser tests. Every test fails if a script throws or the
 * browser refuses anything under the content security policy.
 */
import { expect, test as base, type Page } from '@playwright/test';

export const test = base.extend<{ pageProblems: string[] }>({
  pageProblems: [
    async ({ context }, use) => {
      const problems: string[] = [];
      context.on('page', watch);
      context.pages().forEach(watch);
      function watch(page: Page) {
        page.on('pageerror', (error) => problems.push(error.message));
        page.on('console', (message) => {
          if (message.text().includes('Content Security Policy')) problems.push(message.text());
        });
      }
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const row = (page: Page, key: string) => page.getByRole('region', { name: key });
export const current = (page: Page, key: string) =>
  row(page, key).getByText(/^(Current|Last read) value:/);
/** Picks an account on the check page from the search result showing its ID. */
export async function choose(page: Page, accountId: string) {
  const found = page.getByRole('listitem').filter({ hasText: `${accountId}, plan` });
  await expect(found).toHaveCount(1);
  await found.getByRole('button').click();
}
export const history = (page: Page) =>
  page.getByRole('region', { name: 'History' }).getByRole('listitem');

export async function setValue(
  page: Page,
  key: string,
  value: string,
  start: 'Edit' | RegExp = 'Edit',
) {
  await row(page, key).getByRole('button', { name: start }).click();
  await row(page, key).getByLabel('Value').fill(value);
  await row(page, key)
    .getByRole('button', { name: /^(Save|Create)/ })
    .click();
}

/** Every edit the page sends, so that "sent once" can be checked. */
export function editsFrom(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'GET') {
      sent.push(`${request.method()} ${new URL(request.url()).pathname}`);
    }
  });
  return sent;
}

interface Entry {
  readonly capabilityKey: string;
  readonly value?: unknown;
  readonly effect?: string;
  readonly revision: number;
}

/** What the server holds, asked directly rather than read off the page. */
export async function stored(
  page: Page,
  subject: 'plans' | 'accounts',
  id: string,
  key: string,
): Promise<Entry | null> {
  const reply = await page.request.get(`/v1/${subject}/${id}`);
  const body = (await reply.json()) as { grants?: Entry[]; overrides?: Entry[] };
  return (body.grants ?? body.overrides ?? []).find((e) => e.capabilityKey === key) ?? null;
}
