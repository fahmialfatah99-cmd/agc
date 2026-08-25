import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/env-setup.ts'],
    testTimeout: 40_000,
    hookTimeout: 40_000,
    pool: 'forks',
    singleFork: true,
  },
});
