import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export default function securityHeaders() {
  return {
    name: 'burnvelope-security-headers',
    hooks: {
      'astro:build:done': () => {
        const script = fileURLToPath(new URL('../../scripts/write-security-headers.mjs', import.meta.url));
        const result = spawnSync(process.execPath, [script], { stdio: 'inherit' });
        if (result.status !== 0) {
          throw new Error('Failed to write dist/_headers');
        }
      },
    },
  };
}
