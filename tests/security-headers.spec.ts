import { expect, test, type Page } from '@playwright/test';

const DUMMY_SECRET = 'ci-csp-secret-do-not-use';
const BEACON_SRC = 'https://static.cloudflareinsights.com/beacon.min.js/vtest';

function collectCspViolations(page: Page) {
  const violations: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/content security policy|csp/i.test(text) && /violat|refus/i.test(text)) {
      violations.push(text);
    }
  });
  page.on('pageerror', (error) => {
    if (/content security policy|csp/i.test(error.message)) {
      violations.push(error.message);
    }
  });
  return violations;
}

function connectSrcDirective(csp: string) {
  return csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('connect-src')) ?? '';
}

async function expectSecurityHeaders(
  page: Page,
  path: string,
  options: { analytics: boolean; cloudflareInsights: boolean; secret?: boolean }
) {
  const response = await page.goto(path);
  expect(response, `missing response for ${path}`).toBeTruthy();
  const headers = response!.headers();
  const csp = headers['content-security-policy'] ?? '';
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['strict-transport-security']).toBe('max-age=15552000');
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).not.toContain('fonts.googleapis.com');
  expect(csp).not.toContain('fonts.gstatic.com');
  expect(csp).toContain("script-src 'self' 'sha256-");
  expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
  if (options.analytics) {
    expect(csp).toContain('https://www.googletagmanager.com');
  } else {
    expect(csp).not.toContain('googletagmanager');
    expect(csp).not.toContain('google-analytics');
  }
  if (options.cloudflareInsights) {
    expect(csp).toContain('https://static.cloudflareinsights.com');
    expect(csp).toContain('https://cloudflareinsights.com');
  } else {
    expect(csp).not.toContain('cloudflareinsights');
    expect(connectSrcDirective(csp)).toBe("connect-src 'self'");
  }
  if (options.secret) {
    expect(headers['referrer-policy']).toBe('no-referrer');
  }
  return csp;
}

async function simulateInjectedBeacon(page: Page) {
  await page.route('https://static.cloudflareinsights.com/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: 'window.__cfBeaconSimulated = true;',
    });
  });

  return page.evaluate(async (src) => {
    const violation = new Promise<string | null>((resolve) => {
      const timer = window.setTimeout(() => resolve(null), 1000);
      document.addEventListener(
        'securitypolicyviolation',
        (event) => {
          if (String(event.blockedURI).includes('cloudflareinsights')) {
            window.clearTimeout(timer);
            resolve(event.blockedURI);
          }
        },
        { once: true }
      );
    });

    await new Promise<void>((resolve) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => resolve();
      document.head.appendChild(script);
    });

    return {
      blockedURI: await violation,
      ran: Boolean((window as Window & { __cfBeaconSimulated?: boolean }).__cfBeaconSimulated),
    };
  }, BEACON_SRC);
}

test.describe('security headers and CSP', () => {
  test('homepage, about, and a secret page keep CSP intact while creating and opening', async ({
    page,
  }) => {
    const violations = collectCspViolations(page);

    await expectSecurityHeaders(page, '/', { analytics: true, cloudflareInsights: true });
    await expect(page.locator('#secret')).toBeVisible();

    await expectSecurityHeaders(page, '/about/', { analytics: true, cloudflareInsights: true });
    await expect(page.getByRole('heading', { name: 'About Burnvelope' })).toBeVisible();

    await expectSecurityHeaders(page, '/no-such-page', {
      analytics: false,
      cloudflareInsights: true,
    });

    await page.goto('/');
    await page.locator('#secret').fill(DUMMY_SECRET);
    await page.getByRole('button', { name: 'Create Secret Link' }).click();

    const shareInput = page.locator('.url-input');
    await expect(shareInput).toBeVisible();
    const shareUrl = await shareInput.inputValue();
    const localShareUrl = shareUrl.replace(/^https?:\/\/[^/]+/, '');

    await expectSecurityHeaders(page, localShareUrl, {
      analytics: false,
      cloudflareInsights: false,
      secret: true,
    });
    await expect(page.locator('script[src*="googletagmanager"]')).toHaveCount(0);

    const reveal = page.getByRole('button', { name: 'Reveal Secret' });
    await expect(reveal).toBeVisible({ timeout: 10_000 });
    await expect(reveal).toBeEnabled();
    await reveal.click();
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);

    expect(violations).toEqual([]);
  });

  test('a simulated Cloudflare beacon runs on a public page and is refused on a secret page', async ({
    page,
  }) => {
    await page.goto('/');
    const publicBeacon = await simulateInjectedBeacon(page);
    expect(publicBeacon.blockedURI).toBeNull();
    expect(publicBeacon.ran).toBe(true);

    await page.locator('#secret').fill(DUMMY_SECRET);
    await page.getByRole('button', { name: 'Create Secret Link' }).click();
    const shareInput = page.locator('.url-input');
    await expect(shareInput).toBeVisible();
    const localShareUrl = (await shareInput.inputValue()).replace(/^https?:\/\/[^/]+/, '');

    await expectSecurityHeaders(page, localShareUrl, {
      analytics: false,
      cloudflareInsights: false,
      secret: true,
    });

    const secretBeacon = await simulateInjectedBeacon(page);
    expect(secretBeacon.ran).toBe(false);
    expect(secretBeacon.blockedURI).toContain('static.cloudflareinsights.com');

    const reveal = page.getByRole('button', { name: 'Reveal Secret' });
    await expect(reveal).toBeVisible({ timeout: 10_000 });
    await expect(reveal).toBeEnabled();
    await reveal.click();
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);
  });
});
