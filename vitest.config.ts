import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    environmentMatchGlobs: [['packages/web/test/**', 'jsdom']],
    include: ['packages/*/test/**/*.test.{ts,tsx}'],
    server: {
      deps: {
        inline: ['tweetnacl', '@noble/hashes'],
      },
    },
  },
});
