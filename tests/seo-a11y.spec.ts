import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const ANALYTICS_HOST =
  /(?:^|\.)((google-analytics|googletagmanager|analytics\.google|doubleclick)\.com)$/i;
const GOOGLE_FONTS_HOST = /(?:^|\.)(fonts\.googleapis\.com|fonts\.gstatic\.com)$/i;
const DUMMY_SECRET = 'ci-a11y-secret-do-not-use';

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

function collectGoogleFontRequests(page: Page) {
  const hits: string[] = [];
  page.on('request', (request) => {
    try {
      const host = new URL(request.url()).hostname;
      if (GOOGLE_FONTS_HOST.test(host)) {
        hits.push(request.url());
      }
    } catch {
      // Ignore invalid URLs from the browser.
    }
  });
  return hits;
}

test.describe('seo and accessibility regressions', () => {
  test.beforeEach(async ({ context }) => {
    await blockAnalytics(context);
  });

  test('production host responses omit X-Robots-Tag and hashed assets are immutable', async ({
    request,
  }) => {
    const home = await request.get('/');
    expect(home.headers()['x-robots-tag']).toBeUndefined();

    const about = await request.get('/about/');
    expect(about.headers()['x-robots-tag']).toBeUndefined();

    const html = await home.text();
    const asset = html.match(/\/_astro\/[^"']+\.css/)?.[0];
    expect(asset).toBeTruthy();
    const assetResponse = await request.get(asset!);
    expect(assetResponse.headers()['cache-control']).toBe(
      'public, max-age=31536000, immutable'
    );

    const homeCache = home.headers()['cache-control'] ?? '';
    expect(homeCache).not.toContain('immutable');
    expect(homeCache).not.toContain('max-age=31536000');
  });

  test('secret page has one H1, generated link is labeled, and fonts stay first-party', async ({
    page,
  }) => {
    const googleFonts = collectGoogleFontRequests(page);

    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toHaveAttribute(
      'href',
      '#main-content'
    );
    await page.locator('#secret').fill(DUMMY_SECRET);
    await page.getByRole('button', { name: 'Create Secret Link' }).click();

    const shareInput = page.getByLabel('Secret link');
    await expect(shareInput).toBeVisible();
    await expect(shareInput).toHaveAttribute('aria-label', 'Secret link');
    const shareUrl = await shareInput.inputValue();
    const localShareUrl = shareUrl.replace(/^https?:\/\/[^/]+/, '');

    const secretResponse = await page.goto(localShareUrl);
    expect(secretResponse?.headers()['x-robots-tag']).toBeUndefined();
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'View Your Encrypted Secret'
    );

    await page.goto('/about/');
    const sample = page.locator('code.url-example');
    await expect(sample).toHaveAttribute('tabindex', '0');
    await expect(sample).toHaveAttribute('aria-label', 'Example secret link');

    await page.goto('/no-such-page');
    await expect(page.locator('h1')).toHaveCount(1);

    expect(googleFonts).toEqual([]);
  });
});
