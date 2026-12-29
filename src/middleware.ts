import { defineMiddleware } from 'astro:middleware';
import {
  applySecurityHeaders,
  buildContentSecurityPolicy,
  allowsCloudflareInsights,
  hashInlineScripts,
  isAnalyticsPagePath,
  robotsTagForHost,
  securityHeaderMap,
} from './lib/security-headers.mjs';

async function sha256Base64(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return `sha256-${btoa(binary)}`;
}

export const onRequest = defineMiddleware(async (context, next) => {
  const response = await next();
  const pathname = context.url.pathname;
  const hostname = context.url.hostname;
  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('text/html')) {
    const html = await response.text();
    const hashes = await hashInlineScripts(html, sha256Base64);
    const csp = buildContentSecurityPolicy({
      hashes,
      analytics: isAnalyticsPagePath(pathname),
      cloudflareInsights: allowsCloudflareInsights(pathname),
    });
    const headers = securityHeaderMap({ pathname, csp });
    const robots = robotsTagForHost(hostname);
    if (robots) {
      headers['X-Robots-Tag'] = robots;
    }
    return applySecurityHeaders(new Response(html, response), headers);
  }

  const headers = securityHeaderMap({ pathname });
  const robots = robotsTagForHost(hostname);
  if (robots) {
    headers['X-Robots-Tag'] = robots;
  }
  return applySecurityHeaders(response, headers);
});
