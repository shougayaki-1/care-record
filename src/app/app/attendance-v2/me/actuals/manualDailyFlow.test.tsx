import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Actuals from './page';

const transport = vi.hoisted(() => ({ rpc: vi.fn(), workspace: vi.fn(), sample: vi.fn() }));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));
vi.mock('@/features/attendance-v2/visit-duty/visitDutyPorts', () => ({ readVisitDutyNavigation: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: transport.rpc }) }));
vi.mock('../readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: transport.workspace }));
vi.mock('../../manualRevisionServer', () => ({ readOwnCorrectionNavigation: async () => 'unavailable' }));

const workspace = {
  actorId: '29100000-0000-4000-8000-000000000001', organizationId: '29100000-0000-4000-8000-000000000002',
  sessionId: '29100000-0000-4000-8000-000000000003',
};
const month = '2027-07';
const date = month + '-01';
const query = { searchParams: Promise.resolve({ month, date }) };
const admission = { month, modeVersion: 4, grantVersion: 18 };
const evidencePin = 'a'.repeat(64);
const correction = { workDate: date, state: 'verified-work', seconds: 32400,
  previousApprovedSeconds: 36000, dailyLimitSeconds: 28800, evidencePin };

function provide(day: Omit<typeof correction, 'previousApprovedSeconds'> & { previousApprovedSeconds: number | null } = correction,
  selectedDate: string | null = date) {
  const { state, seconds, previousApprovedSeconds } = day;
  transport.sample.mockResolvedValue({ data: day });
  transport.rpc.mockImplementation(async (name: string, args: Record<string, string>) => {
    if (name === 'read_attendance_v2_self_verified_actuals_admission') {
      return { data: args.p_period_start === date ? admission : null };
    }
    if (name === 'read_attendance_v2_self_verified_actuals') {
      return { data: {
        status: 'available', month, asOf: '2027-08-01', selectedDate, days: [
          { date, state, seconds, ...(previousApprovedSeconds ? { previousApprovedSeconds } : {}) },
          ...Array.from({ length: 30 }, (_, i) => ({
            date: month + '-' + String(i + 2).padStart(2, '0'), state: 'confirmed-nonwork', seconds: 0,
          })),
        ],
      } };
    }
    if (name === 'read_attendance_v2_own_manual_daily_comparison') return transport.sample(args);
    throw Error('unexpected read');
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true');
  transport.workspace.mockResolvedValue(workspace);
});
afterEach(() => vi.unstubAllEnvs());

it.each([
  ['pending', 36000, null, 7200, '120分'],
  ['verified-work', 36000, null, 7200, '120分'],
  ['pending', 32400, 36000, 3600, '60分'],
  ['verified-work', 32400, 36000, 3600, '60分'],
  ['verified-work', 28800, null, 0, '0分'],
  ['verified-work', 28801, null, 1, '0分1秒'],
] as const)('compares only the selected %s day (%i seconds) and never adds its history', async (
  state, seconds, previousApprovedSeconds, excessSeconds, display,
) => {
  provide({ ...correction, state, seconds, previousApprovedSeconds });
  const page = await Actuals(query);
  expect(transport.sample.mock.calls).toEqual(Array(2).fill([{
    p_organization_id: workspace.organizationId, p_work_date: date, p_mode_version: 4, p_grant_version: 18,
  }]));
  expect(page.props.dailyComparison).toEqual({
    date, state, limitSeconds: 28800, excessSeconds, previousExcessSeconds: previousApprovedSeconds ? 7200 : null,
  });
  const approved = state === 'verified-work';
  expect(page.props.result.verifiedSubtotalSeconds).toBe(approved ? seconds : 0);
  expect(page.props.result.coveredMonth).toBe(approved);
  const html = renderToStaticMarkup(page);
  expect(html).toContain((approved ? '承認済み実働の日超過候補' : '承認待ちの日超過（暫定）') + '　' + display);
  expect(html.includes('過去の承認版の日超過候補　120分（加算しません）')).toBe(!!previousApprovedSeconds);
  expect(html.includes('承認が終わるまで締めに使えません')).toBe(!approved);
  expect(html).toContain('法定時間外労働や割増賃金は未確定です');
  for (const secret of [workspace.sessionId, workspace.actorId, workspace.organizationId, evidencePin, 'grantVersion']) {
    expect(JSON.stringify(page.props)).not.toContain(secret);
  }
});

it('retains verified hours when one dependency, the state or a source pin no longer matches', async () => {
  provide();
  for (const reply of [null, { ...correction, evidencePin: 'b'.repeat(64) }, { ...correction, workDate: month + '-02' },
    { ...correction, state: 'pending' }, { ...correction, dailyLimitSeconds: 25200 }, { ...correction, seconds: 32399 },
    { ...correction, previousApprovedSeconds: 32399 }, { ...correction, reason: 'unexpected' }]) {
    if (reply?.evidencePin !== evidencePin) transport.sample.mockResolvedValueOnce({ data: correction });
    transport.sample.mockResolvedValue({ data: reply });
    const page = await Actuals(query);
    expect(page.props.dailyComparison).toBeNull();
    expect(page.props.result.verifiedSubtotalSeconds).toBe(32400);
  }
  transport.sample.mockResolvedValue({ data: null, error: { message: 'private failure' } });
  const held = renderToStaticMarkup(await Actuals(query));
  expect(held).toContain('日超過の表示を保留');
  expect(held).not.toMatch(/日超過候補|private failure/);
});

it('permits withholding the historical calculation without losing the current candidate', async () => {
  provide();
  transport.sample.mockResolvedValue({ data: { ...correction, previousApprovedSeconds: null } });
  const page = await Actuals(query);
  expect(page.props.dailyComparison).toMatchObject({ excessSeconds: 3600, previousExcessSeconds: null });
  expect(page.props.result.days[0].previousApprovedSeconds).toBe(36000);
});

it('never probes unselected days, nonwork or a disabled feature', async () => {
  provide(correction, null);
  await Actuals({ searchParams: Promise.resolve({ month }) });
  provide(correction, month + '-02');
  await Actuals({ searchParams: Promise.resolve({ month, date: month + '-02' }) });
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'false');
  await expect(Actuals(query)).rejects.toThrow('not found');
  expect(transport.sample).not.toHaveBeenCalled();
});

it.each([1, 2])('rejects a temporary session switch after comparison read %i', async count => {
  provide();
  transport.sample.mockImplementation(async () => {
    if (transport.sample.mock.calls.length === count) {
      transport.workspace.mockResolvedValueOnce({ ...workspace, sessionId: 'new session' });
    }
    return { data: correction };
  });
  await expect(Actuals(query)).rejects.toThrow('not found');
  expect(transport.sample).toHaveBeenCalledTimes(count);
});
