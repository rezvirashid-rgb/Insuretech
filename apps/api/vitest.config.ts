import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' }, jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true } } })],
  test: {
    globals: true,
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://rokkhok_app:rokkhok_app@localhost:5432/rokkhok_test',
      DATABASE_URL_OWNER: 'postgresql://rokkhok:rokkhok@localhost:5432/rokkhok_test',
      JWT_SECRET: 'test-secret-test-secret',
      DEMO_MODE: 'true',
      DEMO_FIXED_OTP: '123456',
      OUTBOX_POLL: 'off',
      RATE_LIMIT: 'off',
    },
  },
});
