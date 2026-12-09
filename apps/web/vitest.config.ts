import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      restoreMocks: true,
      // Only the token stylesheet is loaded (as ?raw) by the contrast guard; other CSS stays stubbed.
      css: { include: [/styles[\\/]index\.css/] },
    },
  }),
);
