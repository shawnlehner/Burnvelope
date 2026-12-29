import { expect, test, type Page } from '@playwright/test';

const DUMMY_SECRET = 'ci-csp-secret-do-not-use';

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

async function expectSecurityHeaders(
  page: Page,
  path: string,
  options: { analytics: boolean; secret?: boolean }
) {
  const response = await page.goto(path);
  expect(response, `missing response for ${path}`).toBeTruthy();
  const headers = response!.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['strict-transport-security']).toBe('max-age=15552000');
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toContain("script-src 'self' 'sha256-");
  expect(headers['content-security-policy']).not.toContain("script-src 'self' 'unsafe-inline'");
  if (options.analytics) {
    expect(headers['content-security-policy']).toContain('https://www.googletagmanager.com');
  } else {
    expect(headers['content-security-policy']).not.toContain('googletagmanager');
    expect(headers['content-security-policy']).not.toContain('google-analytics');
  }
  if (options.secret) {
    expect(headers['referrer-policy']).toBe('no-referrer');
  }
}

test.describe('security headers and CSP', () => {
  test('homepage, about, and a secret page keep CSP intact while creating and opening', async ({
    page,
  }) => {
    const violations = collectCspViolations(page);

    await expectSecurityHeaders(page, '/', { analytics: true });
    await expect(page.locator('#secret')).toBeVisible();

    await expectSecurityHeaders(page, '/about/', { analytics: true });
    await expect(page.getByRole('heading', { name: 'About Burnvelope' })).toBeVisible();

    await page.goto('/');
    await page.locator('#secret').fill(DUMMY_SECRET);
    await page.getByRole('button', { name: 'Create Secret Link' }).click();

    const shareInput = page.locator('.url-input');
    await expect(shareInput).toBeVisible();
    const shareUrl = await shareInput.inputValue();
    const localShareUrl = shareUrl.replace(/^https?:\/\/[^/]+/, '');

    await expectSecurityHeaders(page, localShareUrl, { analytics: false, secret: true });
    await expect(page.locator('script[src*="googletagmanager"]')).toHaveCount(0);

    const reveal = page.getByRole('button', { name: 'Reveal Secret' });
    await expect(reveal).toBeVisible({ timeout: 10_000 });
    await expect(reveal).toBeEnabled();
    await reveal.click();
    await expect(page.locator('.secret-content')).toHaveText(DUMMY_SECRET);

    expect(violations).toEqual([]);
  });
});
