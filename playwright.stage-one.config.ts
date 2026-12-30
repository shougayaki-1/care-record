import { defineConfig } from '@playwright/test';
import standard from './playwright.config';

// Deliberately outside *.spec / *.test discovery. The normal E2E run does not
// create this fixture or collect these measurements.
if (process.env.MATRIX_AUTHORIZED !== 'synthetic-stage-one' || !process.env.MATRIX_COUNTERS ||
    !process.env.MATRIX_OUTPUT || !process.env.MATRIX_WORKDIR) {
  throw new Error('Run only in the dedicated, disposable stage-one environment.');
}
export default defineConfig({
  ...standard,
  testMatch: '**/stage-one/visits.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'line',
  timeout: 12 * 60_000,
  use: { ...standard.use, trace: 'off', screenshot: 'off', video: 'off', timezoneId: 'Asia/Tokyo' },
  webServer: {
    command: 'node --import ./tests/stage-one/count-rpcs.mjs ./node_modules/next/dist/bin/next start --hostname 127.0.0.1',
    url: 'http://127.0.0.1:3000', reuseExistingServer: false, timeout: 120_000,
  },
});
