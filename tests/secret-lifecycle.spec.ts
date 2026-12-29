import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const ANALYTICS_HOST =
  /(?:^|\.)((google-analytics|googletagmanager|analytics\.google|doubleclick)\.com)$/i;

const DUMMY_SECRET = 'ci-dummy-secret-do-not-use';
const NOT_FOUND_MESSAGE =
  "This secret can't be opened. It may have already been viewed or expired, or the link may be incomplete or changed. Check it against the original link, or ask the sender for a new one.";
const DELETED_MESSAGE = 'This secret has been permanently deleted from our servers.';
const GONE_FOREVER_MESSAGE = 'This secret is now gone forever. This link will no longer work.';
const VALID_DUMMY_KEY = 'AAAAAAAAAAAAAAAAAAAAAA';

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

async function createShareUrl(page: Page) {
  await page.goto('/');
  await page.locator('#secret').fill(DUMMY_SECRET);
  await page.getByRole('button', { name: 'Create Secret Link' }).click();

  const shareInput = page.locator('.url-input');
  await expect(shareInput).toBeVisible();
  const shareUrl = await shareInput.inputValue();
  expect(shareUrl).toMatch(/\/s\/[A-Za-z0-9]+#.+/);
  return shareUrl.replace(/^https?:\/\/[^/]+/, '');
}

function trackSecretOpens(page: Page) {
  const consumeRequests: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' && /\/api\/secrets\//.test(request.url())) {
      consumeRequests.push(request.url());
    }
  });
  return consumeRequests;
}

function alterKey(shareUrl: string) {
  return shareUrl.replace(/#(.+)$/, (_match, key: string) => {
    // Flip a leading character so the decoded key bytes always change.
    // The final base64url character can encode unused padding bits.
    const first = key.at(0) === 'A' ? 'B' : 'A';
    return `#${first}${key.slice(1)}`;
  });
}

async function expectNotFoundQuickly(page: Page) {
  const reveal = page.getByRole('button', { name: 'Reveal Secret' });
  await expect(reveal).toBeVisible({ timeout: 10_000 });
  await expect(reveal).toBeEnabled();
  const started = Date.now();
  await reveal.click();
  await expect(page.getByRole('heading', { name: 'Secret Not Found' })).toBeVisible({
    timeout: 2_000,
  });
  expect(Date.now() - started).toBeLessThan(2_000);
  await expect(page.getByRole('alert')).toContainText(NOT_FOUND_MESSAGE);
  await expect(page.locator('.secret-content')).toHaveCount(0);
  expect(await measureContrast(page, '.not-found-note')).toBeGreaterThanOrEqual(4.5);
}

function parseRgb(color: string) {
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) {
    throw new Error(`Unsupported color: ${color}`);
  }
  return match.slice(1, 4).map(Number);
}

function channelLuminance(value: number) {
  const scaled = value / 255;
  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

function contrastRatio(foreground: string, background: string) {
  const [fr, fg, fb] = parseRgb(foreground);
  const [br, bg, bb] = parseRgb(background);
  const lighter = Math.max(
    0.2126 * channelLuminance(fr) + 0.7152 * channelLuminance(fg) + 0.0722 * channelLuminance(fb),
    0.2126 * channelLuminance(br) + 0.7152 * channelLuminance(bg) + 0.0722 * channelLuminance(bb)
  );
  const darker = Math.min(
    0.2126 * channelLuminance(fr) + 0.7152 * channelLuminance(fg) + 0.0722 * channelLuminance(fb),
    0.2126 * channelLuminance(br) + 0.7152 * channelLuminance(bg) + 0.0722 * channelLuminance(bb)
  );
  return (lighter + 0.05) / (darker + 0.05);
}

async function measureContrast(page: Page, selector: string) {
  const colors = await page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      color: style.color,
      background: getComputedStyle(element).backgroundColor,
    };
  });

  let background = colors.background;
  if (background === 'rgba(0, 0, 0, 0)' || background === 'transparent') {
    background = await page.locator(selector).evaluate((element) => {
      const card = element.closest('.view-card') ?? document.body;
      return getComputedStyle(card).backgroundColor;
    });
  } else if (background.startsWith('rgba')) {
    background = await page.locator(selector).evaluate((element) => {
      const parse = (value: string) => {
        const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?/);
        if (!match) {
          throw new Error(`Unsupported color: ${value}`);
        }
        return {
          r: Number(match[1]),
          g: Number(match[2]),
          b: Number(match[3]),
          a: match[4] === undefined ? 1 : Number(match[4]),
        };
      };
      const fg = parse(getComputedStyle(element).backgroundColor);
      const card = element.closest('.view-card') ?? document.body;
      const bg = parse(getComputedStyle(card).backgroundColor);
      const blend = (top: number, bottom: number) => Math.round(top * fg.a + bottom * (1 - fg.a));
      return `rgb(${blend(fg.r, bg.r)}, ${blend(fg.g, bg.g)}, ${blend(fg.b, bg.b)})`;
    });
  }

  return contrastRatio(colors.color, background);
}

async function expectDeletedMessageContrast(page: Page) {
  const warning = page.locator('.revealed-warning');
  await expect(warning).toHaveText(DELETED_MESSAGE);
  await expect(warning).toHaveAttribute('role', 'status');
  expect(await measureContrast(page, '.revealed-warning')).toBeGreaterThanOrEqual(4.5);

  const notice = page.locator('.deleted-notice');
  await expect(notice).toContainText(GONE_FOREVER_MESSAGE);
  expect(await measureContrast(page, '.deleted-notice')).toBeGreaterThanOrEqual(4.5);
}

test.describe('one-time secret lifecycle', () => {
  test.beforeEach(async ({ context }) => {
    await blockAnalytics(context);
  });

  test('creates a secret, survives a page load, reveals once, then fails', async ({
    page,
  }) => {
    const localShareUrl = await createShareUrl(page);
    const consumeRequests = trackSecretOpens(page);

    await page.goto(localShareUrl);
    await expect(page.getByRole('button', { name: 'Reveal Secret' })).toBeVisible({
      timeout: 10_000,
    });
    expect(consumeRequests).toEqual([]);

    await revealSecret(page);
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);
    await expectDeletedMessageContrast(page);

    await page.goto('/');
    await page.goto(localShareUrl);
    await expectNotFoundQuickly(page);
  });

  test('used links show a quick not-found answer after Reveal Secret', async ({ page }) => {
    const localShareUrl = await createShareUrl(page);
    const consumeRequests = trackSecretOpens(page);

    await page.goto(localShareUrl);
    await expect(page.getByRole('button', { name: 'Reveal Secret' })).toBeVisible({
      timeout: 10_000,
    });
    expect(consumeRequests).toEqual([]);
    await revealSecret(page);
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);

    await page.goto('/');
    consumeRequests.length = 0;
    await page.goto(localShareUrl);
    await expect(page.getByRole('button', { name: 'Reveal Secret' })).toBeVisible({
      timeout: 10_000,
    });
    expect(consumeRequests).toEqual([]);

    await expectNotFoundQuickly(page);
    expect(consumeRequests).toHaveLength(1);
  });

  test('missing links show a quick not-found answer after Reveal Secret', async ({ page }) => {
    const consumeRequests = trackSecretOpens(page);
    await page.goto(`/s/missing1#${VALID_DUMMY_KEY}`);
    await expect(page.getByRole('button', { name: 'Reveal Secret' })).toBeVisible({
      timeout: 10_000,
    });
    expect(consumeRequests).toEqual([]);

    await expectNotFoundQuickly(page);
    expect(consumeRequests).toHaveLength(1);
  });

  test('an altered key does not open or consume the secret', async ({ page }) => {
    const localShareUrl = await createShareUrl(page);
    const alteredShareUrl = alterKey(localShareUrl);
    expect(alteredShareUrl).not.toEqual(localShareUrl);

    const consumeRequests = trackSecretOpens(page);
    await page.goto(alteredShareUrl);
    await expect(page.getByRole('button', { name: 'Reveal Secret' })).toBeVisible({
      timeout: 10_000,
    });
    expect(consumeRequests).toEqual([]);

    await expectNotFoundQuickly(page);

    await page.goto('/');
    await page.goto(localShareUrl);
    await revealSecret(page);
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);
  });

  test('not-found and deleted messages stay readable on a phone-sized screen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const localShareUrl = await createShareUrl(page);

    await page.goto(localShareUrl);
    await revealSecret(page);
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);
    await expectDeletedMessageContrast(page);
    await expect(page.locator('.revealed-warning')).toBeVisible();

    await page.goto('/');
    await page.goto(localShareUrl);
    await expectNotFoundQuickly(page);
    await expect(page.getByRole('alert')).toBeVisible();

    const overflow = await page.locator('.view-card').evaluate((element) => {
      return element.scrollWidth - element.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('three synchronous reveal clicks send one open request', async ({ page }) => {
    const localShareUrl = await createShareUrl(page);
    const consumeRequests = trackSecretOpens(page);

    await page.route('**/api/secrets/**', async (route) => {
      if (route.request().method() === 'GET') {
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      await route.continue();
    });

    await page.goto(localShareUrl);
    const reveal = page.getByRole('button', { name: 'Reveal Secret' });
    await expect(reveal).toBeVisible({ timeout: 10_000 });
    await expect(reveal).toBeEnabled();
    expect(consumeRequests).toEqual([]);

    await reveal.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
      button.click();
    });

    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);
    expect(consumeRequests).toHaveLength(1);
  });

  test('deleted and not-found notes meet contrast in dark mode', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('theme', 'dark');
    });
    const localShareUrl = await createShareUrl(page);

    await page.goto(localShareUrl);
    await revealSecret(page);
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);
    await expectDeletedMessageContrast(page);

    await page.goto('/');
    await page.goto(localShareUrl);
    await expectNotFoundQuickly(page);
  });
});
