import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import securityHeaders from './src/integrations/security-headers.mjs';

export default defineConfig({
  output: 'server',
  adapter: cloudflare({
    platformProxy: {
      enabled: true,
    },
  }),
  integrations: [react(), securityHeaders()],
  site: 'https://www.burnvelope.com',
});
