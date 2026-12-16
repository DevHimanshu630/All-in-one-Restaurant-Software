import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // Tests never send real email: with no SMTP server, emails go to an
    // in-memory outbox the tests can read.
    env: { SMTP_URL: '' },
    setupFiles: ['./src/config/load-env.ts'],
    root: './',
    // Integration tests share one real database, so run files one at a time.
    fileParallelism: false,
    include: ['**/*.e2e-spec.ts'],
  },
});
