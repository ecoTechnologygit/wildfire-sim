import { defineConfig, devices } from '@playwright/test';

const PORT = 47_931;

/**
 * E2E config for the T18 fire-layer real-browser smoke only. Runs against
 * the harness under `e2e/harness/` (a network-free MapLibre host built on
 * the app's own synthetic providers) served by the Vite dev server —
 * deliberately separate from `npm test` (see package.json `test:e2e`).
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  timeout: 30_000,
  fullyParallel: false,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    deviceScaleFactor: 1,
    viewport: { width: 900, height: 700 },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          // Headless software GL so the fire layer's WebGL2 path renders
          // deterministically without a real GPU (CI-safe).
          args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'],
        },
      },
    },
  ],
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${PORT} --strictPort`,
    port: PORT,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
