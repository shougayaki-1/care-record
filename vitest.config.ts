import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    alias: {
      '@': path.join(dirname, 'src'),
      'server-only': path.join(dirname, 'src/test/server-only.ts'),
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          // CPU競合を抑えつつ独立したファイルを並列化する。
          // isolation・timeout・未処理エラーの検出は既定値を維持する。
          maxWorkers: 2,
          environment: 'node',
          include: ['src/**/*.test.{ts,tsx}'],
        },
      },
      {
        extends: true,
        plugins: [storybookTest({ configDir: path.join(dirname, '.storybook') })],
        // シフト・メニューのstoryの初回読込中に依存再最適化でテストを再読込しない。
        optimizeDeps: { include: [
          'next/link', '@mui/icons-material/Add', '@mui/icons-material/Delete', '@mui/icons-material/EditNote',
          '@fullcalendar/daygrid', '@fullcalendar/interaction', '@fullcalendar/list', '@fullcalendar/react', '@fullcalendar/timegrid',
        ] },
        test: {
          name: 'storybook',
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({}),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
