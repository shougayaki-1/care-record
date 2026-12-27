import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { SelfVerifiedActualsView } from '../me/actuals/SelfVerifiedActualsView';
import { resolveSelfAttendanceMonth } from '../me/selfAttendanceMonth';
import OwnCurrentSchedulePage from './page';

const mocks = vi.hoisted(() => ({
  confirmedWorkspace: vi.fn(), confirmedAdmission: vi.fn(), confirmedRead: vi.fn(),
  readWorkspace: vi.fn(), readAdmission: vi.fn(), readCurrentPlan: vi.fn(),
  notFound: vi.fn(() => { throw new Error('synthetic denied'); }),
}));
vi.mock('next/navigation', () => ({ notFound: mocks.notFound }));
vi.mock('./ownCurrentSchedulePorts', () => ({
  ownCurrentSchedulePorts: { ...mocks, permitted: () => process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED === 'true' },
}));
vi.mock('../me/confirmed-schedule/ownConfirmedSchedulePorts', () => ({
  ownConfirmedSchedulePorts: {
    enabled: () => process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED === 'true',
    workspace: mocks.confirmedWorkspace, admission: mocks.confirmedAdmission, read: mocks.confirmedRead,
  },
}));
const june = '2026-06';
const render = (element: React.ReactNode) => renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);
const params = (month = june) => ({ searchParams: Promise.resolve({ month }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirmedWorkspace.mockResolvedValue(null);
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

describe('separate publication alongside the selected current day', () => {
  const workspace = { actorId:'30300000-0000-4000-8000-000000000001', organizationId:'30300000-0000-4000-8000-000000000002',
    sessionId:'30300000-0000-4000-8000-000000000003' };
  const admission = { month:june, modeVersion:9, grantVersion:8 };
  const row = {
    day:'2026-06-03',
    original:{ version:1, plan:{kind:'scheduled',intervals:[{startSecond:32401,endSecond:36002}]},
      proposedAt:'2026-06-01T00:00:00Z',confirmedAt:'2026-06-01T01:00:00Z' },
    latest:{ version:2, plan:{kind:'cancelled',intervals:[]},
      proposedAt:'2026-06-02T00:00:00Z',confirmedAt:'2026-06-02T01:00:00Z' },
  };
  const openDay = () => OwnCurrentSchedulePage({ searchParams:Promise.resolve({month:june,date:row.day}) });
  beforeEach(() => {
    mocks.readWorkspace.mockResolvedValue(workspace);
    mocks.confirmedWorkspace.mockResolvedValue(workspace);
    mocks.confirmedAdmission.mockResolvedValue(admission);
    mocks.confirmedRead.mockResolvedValue({month:june,dates:[row,{...row,day:'2026-06-04',latest:{...row.latest,version:99}}]});
  });
  it('projects only the matching day after two stable reads of each independent source', async () => {
    const html = render(await openDay());
    expect(html).toContain('現行の予定');
    expect(html).toContain('最新の確定版（版 2）');
    expect(html).toContain('最初の確定版（版 1）');
    expect(html).toContain('09:00:01');
    expect(html).not.toContain('版 99');
    expect(html).not.toContain(workspace.sessionId);
    expect(mocks.confirmedRead).toHaveBeenCalledTimes(2);
    expect(mocks.readCurrentPlan).toHaveBeenCalledTimes(2);
  });
  it('does not read a sibling month for the monthly screen or an unavailable current source', async () => {
    await OwnCurrentSchedulePage(params());
    mocks.readCurrentPlan.mockResolvedValue({status:'source-unavailable',month:june});
    await openDay();
    expect(mocks.confirmedWorkspace).not.toHaveBeenCalled();
  });
  it('distinguishes an admitted missing day from a lost grant or changed session', async () => {
    mocks.confirmedRead.mockResolvedValue({month:june,dates:[]});
    expect(render(await openDay())).toContain('この日の確定版は未登録');
    mocks.confirmedRead.mockClear();
    mocks.confirmedAdmission.mockResolvedValueOnce({...admission,grantVersion:10});
    expect(render(await openDay())).toContain('この日の確定版を確認できません');
    mocks.confirmedWorkspace.mockResolvedValue({...workspace,sessionId:workspace.actorId});
    expect(render(await openDay())).toContain('この日の確定版を確認できません');
    expect(mocks.confirmedRead).not.toHaveBeenCalled();
  });
  it('withholds a mixed view after the current shift changed during the comparison', async () => {
    mocks.readCurrentPlan.mockResolvedValueOnce({status:'visible-current-plan',month:june,segments:[]});
    await expect(openDay()).rejects.toThrow('synthetic denied');
  });
});
