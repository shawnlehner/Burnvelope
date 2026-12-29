import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const ANALYTICS_HOST =
  /(?:^|\.)((google-analytics|googletagmanager|analytics\.google|doubleclick)\.com)$/i;

const DUMMY_SECRET = 'ci-early-secret-do-not-use';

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

test.describe('create form hydration', () => {
  test.beforeEach(async ({ context }) => {
    await blockAnalytics(context);
  });

  test('keeps secret text typed before the form script loads', async ({ page }) => {
    let releaseFormScript!: () => void;
    const formScriptHeld = new Promise<void>((resolve) => {
      releaseFormScript = resolve;
    });

    await page.route('**/_astro/CreateForm*.js', async (route) => {
      await formScriptHeld;
      await route.continue();
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#secret')).toBeVisible();

    await page.locator('#secret').fill(DUMMY_SECRET);
    await page.locator('#expiration').selectOption('3600');
    await expect(page.locator('#secret')).toHaveValue(DUMMY_SECRET);
    await expect(page.getByRole('button', { name: 'Create Secret Link' })).toBeDisabled();

    releaseFormScript();

    await expect(page.locator('astro-island')).not.toHaveAttribute('ssr', { timeout: 10_000 });
    await expect(page.locator('#secret')).toHaveValue(DUMMY_SECRET);
    await expect(page.locator('#expiration')).toHaveValue('3600');
    await expect(page.getByRole('button', { name: 'Create Secret Link' })).toBeEnabled();

    const createRequest = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().includes('/api/secrets')
    );
    await page.getByRole('button', { name: 'Create Secret Link' }).click();
    const posted = await createRequest;
    expect(posted.postDataJSON()?.expiresIn).toBe(3600);

    const shareInput = page.locator('.url-input');
    await expect(shareInput).toBeVisible();
    const shareUrl = await shareInput.inputValue();
    expect(shareUrl).toMatch(/\/s\/[A-Za-z0-9]+#.+/);

    const localShareUrl = shareUrl.replace(/^https?:\/\/[^/]+/, '');
    await page.goto(localShareUrl);
    await revealSecret(page);
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);
  });
});
