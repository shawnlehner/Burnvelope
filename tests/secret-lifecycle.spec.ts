import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const ANALYTICS_HOST =
  /(?:^|\.)((google-analytics|googletagmanager|analytics\.google|doubleclick)\.com)$/i;

const DUMMY_SECRET = 'ci-dummy-secret-do-not-use';

async function blockAnalytics(context: BrowserContext) {
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (ANALYTICS_HOST.test(url.hostname)) {
      await route.abort();
      return;
    }
    await route.continue();
  });
}

async function revealSecret(page: Page) {
  const reveal = page.getByRole('button', { name: 'Reveal Secret' });
  await expect(reveal).toBeVisible({ timeout: 10_000 });
  await expect(reveal).toBeEnabled();
  await reveal.click();
}

test.describe('one-time secret lifecycle', () => {
  test.beforeEach(async ({ context }) => {
    await blockAnalytics(context);
  });

  test('creates a secret, survives a page load, reveals once, then fails', async ({
    page,
  }) => {
    await page.goto('/');
    await page.locator('#secret').fill(DUMMY_SECRET);
    await page.getByRole('button', { name: 'Create Secret Link' }).click();

    const shareInput = page.locator('.url-input');
    await expect(shareInput).toBeVisible();
    const shareUrl = await shareInput.inputValue();
    expect(shareUrl).toMatch(/\/s\/[A-Za-z0-9]+#.+/);

    const localShareUrl = shareUrl.replace(/^https?:\/\/[^/]+/, '');

    const consumeRequests: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'GET' && /\/api\/secrets\//.test(request.url())) {
        consumeRequests.push(request.url());
      }
    });

    await page.goto(localShareUrl);
    await expect(page.getByRole('button', { name: 'Reveal Secret' })).toBeVisible({
      timeout: 10_000,
    });
    expect(consumeRequests).toEqual([]);

    await revealSecret(page);
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);

    await page.goto('/');
    await page.goto(localShareUrl);
    await revealSecret(page);
    await expect(page.getByRole('heading', { name: 'Secret Not Found' })).toBeVisible();
    await expect(page.locator('.secret-content')).toHaveCount(0);
  });
});
