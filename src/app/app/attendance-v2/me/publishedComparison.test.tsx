import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import VisitComparisonPage from './visit-comparison/[decision]/page';
import LeaveEffectPage from './leave-effect/[decision]/page';
import WorkLimitPage from './work-limit/[decision]/page';
import GrossLinesPage from './gross-lines/[decision]/page';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('./evidence', () => ({ readEvidence: async () => null }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc }) }));
vi.mock('./readSelfAttendanceWorkspace', () => ({
  readSelfAttendanceActiveWorkspace: async () => ({ actorId: 'worker', organizationId: 'office', sessionId: 'session' }),
}));
vi.mock('@/features/attendance-v2/access/selfReadContext', () => ({
  readAttendanceV2SelfContext: async () => ({
    status: 'available-context', mode: 'formal', actorId: 'worker', modeVersion: 1, grantVersion: 1,
  }),
}));

afterEach(() => vi.unstubAllEnvs());

it.each([
  { purpose: 'visit_comparison', route: VisitComparisonPage, measures: [5400, 3600, 1800, 900, 6300] },
  { purpose: 'leave_effect', route: LeaveEffectPage, measures: [6, 0, 28800, 28800] },
  { purpose: 'work_limit', route: WorkLimitPage, measures: [3600, 3600, 7200, 7200, 100] },
  { purpose: 'gross_lines', route: GrossLinesPage, measures: [1600, 0, 0, 0, 0, 0, 1600, 0, 0, 0, 0, 0, 1600] },
])('$purpose detail labels the effective date, not a publication date', async ({ purpose, route, measures }) => {
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  const decision = '20000000-0000-4000-8000-000000000001';
  // The published projection returns the effective day; approval/publication can occur later.
  rpc.mockResolvedValueOnce({ data: { purpose, day: '2026-12-10', measures }, error: null });
  const page = await route({ params: Promise.resolve({ decision }) });
  const html = renderToStaticMarkup(<ThemeProvider theme={theme}>{page}</ThemeProvider>);
  expect(html).toContain('対象日（日本時間） <time dateTime="2026-12-10">2026-12-10</time>');
  expect(html).not.toContain('比較版の公開日');
});
