import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { SelfVerifiedActualsView } from '../me/actuals/SelfVerifiedActualsView';
import { resolveSelfAttendanceMonth } from '../me/selfAttendanceMonth';
import OwnCurrentSchedulePage from './page';

const mocks = vi.hoisted(() => ({
  readWorkspace: vi.fn(), readAdmission: vi.fn(), readCurrentPlan: vi.fn(),
  notFound: vi.fn(() => { throw new Error('synthetic denied'); }),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('./ownCurrentSchedulePorts', () => ({
  ownCurrentSchedulePorts: { ...mocks, permitted: () => process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED === 'true' },
}));
const june = '2026-06';
const render = (element: React.ReactNode) => renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);
const params = (month = june) => ({ searchParams: Promise.resolve({ month }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  mocks.readWorkspace.mockResolvedValue({ actorId: 'worker', organizationId: 'office', sessionId: 'session' });
  mocks.readAdmission.mockImplementation(async (_org, date) => date === '2026-06-01'
    ? { month: june, grantVersion: 8, modeVersion: 9 } : null);
  mocks.readCurrentPlan.mockResolvedValue({
    status: 'visible-current-plan', month: june, segments: [
      { status: 'current-plan', startAt: '2026-06-03T00:00:00.000000Z', endAt: '2026-06-03T01:00:00.000000Z' },
    ],
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('real page components for the schedule round trip', () => {
  it('links from the admitted actuals view and returns to the same authorized month', async () => {
    const month = resolveSelfAttendanceMonth(june, new Date());
    if (!month) throw new Error('invalid test month');
    const actuals = render(<SelfVerifiedActualsView month={month} result={{
      selectedDate: null, days: [],
      verifiedSubtotalSeconds: null, verifiedDayCount: 0, coveredMonth: false,
    }} />);
    expect(actuals).toContain('href="/app/attendance-v2/current-schedule?month=2026-06"');
    const schedule = render(await OwnCurrentSchedulePage(params()));
    expect(schedule).toContain('href="/app/attendance-v2/me/actuals?month=2026-06"');
    expect(schedule).toContain('href="/app/attendance-v2/me/confirmed-schedule?month=2026-06"');
    expect(schedule).toContain('href="/app/attendance-v2/me/confirmed-schedule?month=2026-06&amp;date=2026-06-03#schedule-2026-06-03"');
    expect(schedule).toContain('href="/app/attendance-v2/me/actuals?month=2026-06&amp;date=2026-06-03"');
    expect(schedule).toContain('現時点の勤務予定');
    expect(schedule).toContain('2026-06-03T00:00:00.000000Z');
    expect(schedule).not.toContain('前月（2026-05）');
    expect(schedule).not.toContain('翌月（2026-07）');
  });

  it('rejects OFF and neighbor direct access before any schedule payload read', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
    await expect(OwnCurrentSchedulePage(params())).rejects.toThrow('synthetic denied');
    expect(mocks.readWorkspace).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
    await expect(OwnCurrentSchedulePage(params('2026-07'))).rejects.toThrow('synthetic denied');
    expect(mocks.readCurrentPlan).not.toHaveBeenCalled();
  });
});

it('shows overlapping plans and cancellations with the same-day return links and a way back to the month', async () => {
  mocks.readCurrentPlan.mockResolvedValueOnce({
    status: 'visible-current-plan', month: june, segments: [
      { status: 'current-plan', startAt: '2026-06-02T11:00:00.000000Z', endAt: '2026-06-02T15:00:00.000000Z' },
      { status: 'current-plan', startAt: '2026-06-02T14:00:00.000000Z', endAt: '2026-06-02T15:00:00.000001Z' },
      { status: 'cancelled', startAt: '2026-06-03T09:00:01.000000Z', endAt: '2026-06-03T11:00:00.000000Z' },
      { status: 'current-plan', startAt: '2026-06-03T15:00:00.000000Z', endAt: '2026-06-03T16:00:00.000000Z' },
    ],
  });
  const schedule = render(await OwnCurrentSchedulePage({ searchParams: Promise.resolve({ month: june, date: '2026-06-03' }) }));
  expect(schedule).not.toContain('2026-06-02T11:00');
  expect(schedule).not.toContain('2026-06-03T15:00');
  expect(schedule).toContain('2026-06-02T15:00:00.000001Z');
  expect(schedule).toContain('2026-06-03T09:00');
  expect(schedule).toContain('00:00:00.000001</time>');
  expect(schedule).toContain('18:00:01</time>');
  expect(schedule).toContain('20:00</time>');
  expect(schedule).toContain('取消済み');
  expect(schedule).toContain('href="/app/attendance-v2/me/confirmed-schedule?month=2026-06&amp;date=2026-06-03#schedule-2026-06-03"');
  expect(schedule).toContain('href="/app/attendance-v2/me/actuals?month=2026-06&amp;date=2026-06-03"');
  expect(schedule).toContain('href="/app/attendance-v2/current-schedule?month=2026-06"');
  expect(mocks.readCurrentPlan).toHaveBeenCalledTimes(1);
});

it.each([
  { month: june, date: '2026-06-31' }, { month: june, date: '2026-07-01' },
  { date: '2026-06-02' }, { month: june, date: ['2026-06-02'] },
])('rejects invalid day selections before reading plans: %j', async search => {
  await expect(OwnCurrentSchedulePage({ searchParams: Promise.resolve(search) })).rejects.toThrow('synthetic denied');
  expect(mocks.readWorkspace).not.toHaveBeenCalled();
  expect(mocks.readCurrentPlan).not.toHaveBeenCalled();
});
