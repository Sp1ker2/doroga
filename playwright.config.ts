import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 40_000,
  forbidOnly: !!process.env.CI,
  retries: 0,
  fullyParallel: true,
  workers: 4,
  use: {
    launchOptions: { args: ['--mute-audio'] },
    baseURL: 'http://localhost:8131', locale: 'uk', timezoneId: 'Europe/Kyiv', viewport: { width: 390, height: 844 }, serviceWorkers: 'block', trace: 'retain-on-failure',
    geolocation: { latitude: 50.40898, longitude: 30.31408, accuracy: 8 }, permissions: ['geolocation', 'accelerometer', 'gyroscope', 'magnetometer'], ...(process.env.CI ? {} : { channel: 'chrome' }),
  },
  webServer: { command: 'CITIES=e2e/cities npx vite build --outDir dist-e2e --logLevel warn && npx vite preview --outDir dist-e2e --port 8131 --strictPort', port: 8131, reuseExistingServer: false },
})
