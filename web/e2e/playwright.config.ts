import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 35_000,
  // Name failed tests on the public run page. The full log needs a GitHub sign-in.
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: 'http://127.0.0.1:4189',
    channel: process.env.HAMRAH_BROWSER || undefined,
    timezoneId: 'Asia/Tehran',
    serviceWorkers: 'allow',
    trace: 'retain-on-failure',
  },
  globalSetup: './start.ts',
})
