import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OwnVisitDutyPage from './page';
import AdminVisitDutyPage from '../../admin/visit-duty/page';

// Real page, Server Action and session port wiring, with synthetic RPC
// responses. DB history and independent grants need separate native evidence.
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), workspace: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock('@/app/app/attendance-v2/me/readSelfAttendanceWorkspace', () => ({
  readSelfAttendanceActiveWorkspace: mocks.workspace,
}));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));

const id = (n: number) => '29100000-0000-4000-8000-' + String(n).padStart(12, '0');
const worker = { actorId: id(1), organizationId: id(2), sessionId: id(3) };
const reviewer = { ...worker, actorId: id(4), sessionId: id(5) };
const day = '2026-06-10';
const query = { searchParams: Promise.resolve({ date: day }) };
const sourcePin = 'a'.repeat(64);
const own = 'read_attendance_v2_own_visit_duty_day';
const submit = 'submit_attendance_v2_visit_duty_day';
const queue = 'read_attendance_v2_visit_duty_review_page';
const decide = 'review_attendance_v2_visit_duty_day';
const scope = { p_organization_id: worker.organizationId, p_work_date: day };
const record = (revision: number, seconds: number, withService: boolean, status: 'pending' | 'confirmed') => ({
  id: id(revision), revision, status, sourcePin, eligibleForConfirmation: status === 'pending',
  reviewReason: null, complete: true, kind: seconds === 0 ? 'no-work' : 'work',
  intervals: [
    ...(withService ? [{ kind: 'work', category: 'service', startSecond: 32400, endSecond: 36000 }] : []),
    ...(seconds > (withService ? 3600 : 0)
      ? [{ kind: 'work', category: 'internal', startSecond: withService ? 36000 : 32400, endSecond: 32400 + seconds }]
      : []),
  ],
});
beforeEach(() => vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED', 'true'));
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

it.each([
  { withService: true, seconds: [7200, 3600, 5400] },
  { withService: false, seconds: [3600, 0, 3600] },
])('binds successive same-day corrections and independent confirmations (service $withService)', async ({ withService, seconds }) => {
  const source = { status: 'observed', revisionPin: sourcePin,
    intervals: withService ? [{ startSecond: 32400, endSecond: 36000 }] : [] };
  let head = record(10, seconds[0], withService, 'confirmed');
  let previous: ReturnType<typeof record> | null = null;
  mocks.rpc.mockImplementation(async name => {
    const base = { status: 'ready', workDate: day };
    if (name === own) return { data: { ...base, source, modeVersion: 6, viewGrant: 7, submitGrant: 8,
      current: head, previousConfirmed: previous } };
    if (name === queue) return { data: { ...base, next: null, tasks: [
      { workerLabel: '合成職員', current: head, source, grantVersion: 9, modeVersion: 6 },
    ] } };
    if (name === submit) return { data: { status: 'submitted', workDate: day, id: id(head.revision + 1) } };
    if (name === decide) return { data: { status: 'confirmed', workDate: day, id: head.id } };
    throw Error('unexpected RPC');
  });

  for (const total of seconds.slice(1)) {
    mocks.workspace.mockResolvedValue(worker);
    const old = head;
    const next = record(old.revision + 1, total, withService, 'pending');
    const panel = (await OwnVisitDutyPage(query)).props.children.props;
    const requestId = id(100 + next.revision);
    const command = { kind: next.kind, intervals: next.intervals, complete: true, requestId };
    expect(panel.view.current.revision).toBe(old.revision);
    expect(await panel.submit(command)).toBe('submitted');
    expect(mocks.rpc).toHaveBeenLastCalledWith(submit, {
      ...scope, p_mode_version: 6, p_view_grant: 7, p_submit_grant: 8, p_expected_head: old.id,
      p_expected_source_pin: sourcePin, p_request_id: requestId, p_kind: next.kind,
      p_intervals: next.intervals, p_complete: true, p_reason: 'correction',
    });
    previous = old;
    head = next;
    expect(await panel.submit(command)).toBe('changed');
    const waiting = (await OwnVisitDutyPage(query)).props.children.props.view;
    expect(waiting.current.status).toBe('pending');
    expect(waiting.previousConfirmed.revision).toBe(old.revision);
    expect(JSON.stringify(waiting)).not.toContain(sourcePin);

    mocks.workspace.mockResolvedValue(reviewer);
    const task = (await AdminVisitDutyPage(query)).props.tasks[0];
    expect(task.view.canConfirm).toBe(true);
    const confirmation = { outcome: 'confirmed', requestId: id(200 + next.revision), reason: null };
    expect(await task.review(confirmation)).toBe('confirmed');
    expect(mocks.rpc).toHaveBeenLastCalledWith(decide, {
      ...scope, p_mode_version: 6, p_grant_version: 9, p_declaration_id: next.id,
      p_expected_source_pin: sourcePin, p_request_id: confirmation.requestId, p_outcome: 'confirmed',
    });
    head = record(next.revision, total, withService, 'confirmed');
    mocks.workspace.mockResolvedValue(worker);
    expect(await task.review(confirmation)).toBe('denied');
    const readback = (await OwnVisitDutyPage(query)).props.children.props.view;
    expect(readback.current).toMatchObject({ status: 'confirmed', kind: head.kind, intervals: head.intervals });
    expect(readback.previousConfirmed.revision).toBe(old.revision);
  }
  expect(mocks.rpc.mock.calls.filter(([name]) => name === submit || name === decide).map(([name]) => name))
    .toEqual([submit, decide, submit, decide]);
});

it('visits 20 + 20 + 1 independent reviews and rereads only the last page before one decision', async () => {
  mocks.workspace.mockResolvedValue(reviewer);
  const tasks = Array.from({ length: 41 }, (_, i) => ({
    workerLabel: '合成職員' + (i + 1), modeVersion: 6, grantVersion: i + 1,
    current: record(10 + i, 0, false, 'pending'),
    source: { status: 'observed', revisionPin: sourcePin, intervals: [] },
  }));
  const markers = ['b'.repeat(64), 'c'.repeat(64)];
  mocks.rpc.mockImplementation(async (name, args) => {
    if (name === decide) return { data: { status: 'confirmed', workDate: day, id: tasks[40].current.id } };
    if (name !== queue) throw Error('unexpected RPC');
    const index = args.p_after ? markers.indexOf(args.p_after) + 1 : 0;
    return { data: { status: 'ready', workDate: day, next: markers[index] ?? null,
      tasks: tasks.slice(index * 20, index * 20 + 20) } };
  });
  const first = (await AdminVisitDutyPage(query)).props;
  expect(first.tasks).toHaveLength(20);
  expect(first.next).toBe(markers[0]);
  const more = async (after: string) => (await AdminVisitDutyPage({ searchParams: Promise.resolve({ date: day, after }) })).props;
  const second = await more(first.next);
  expect(second.tasks).toHaveLength(20);
  expect(second.next).toBe(markers[1]);
  const last = await more(second.next);
  expect(last).toMatchObject({ continued: true, next: null });
  expect(last.tasks).toHaveLength(1);
  expect([...first.tasks, ...second.tasks, ...last.tasks].map(t => t.view.workerLabel)).toEqual(tasks.map(t => t.workerLabel));
  for (const hidden of [sourcePin, tasks[40].current.id, 'grantVersion', '合成職員40', markers[1]]) {
    expect(JSON.stringify(last)).not.toContain(hidden);
  }
  mocks.rpc.mockClear();
  const confirm = { outcome: 'confirmed', requestId: id(201), reason: null };
  expect(await last.tasks[0].review(confirm)).toBe('confirmed');
  expect(mocks.rpc.mock.calls).toEqual([
    [queue, { ...scope, p_after: markers[1] }], [queue, { ...scope, p_after: markers[1] }],
    [decide, { ...scope, p_mode_version: 6, p_grant_version: 41, p_declaration_id: tasks[40].current.id,
      p_expected_source_pin: sourcePin, p_request_id: confirm.requestId, p_outcome: 'confirmed' }],
  ]);
});

it('offers only a clean restart on an expired position, subject to a new admission for the same day', async () => {
  mocks.workspace.mockResolvedValue(reviewer);
  const args = { searchParams: Promise.resolve({ date: day, after: 'c'.repeat(64) }) };
  mocks.rpc.mockResolvedValueOnce({ data: { status: 'denied' } })
    .mockResolvedValue({ data: { status: 'ready', workDate: day, next: null, tasks: [{
      workerLabel: '合成職員', current: record(42, 0, false, 'pending'), modeVersion: 6, grantVersion: 42,
      source: { status: 'observed', revisionPin: sourcePin, intervals: [] },
    }] } });
  expect((await AdminVisitDutyPage(args)).props).toEqual({ workDate: day, tasks: [], restartOnly: true });
  expect(mocks.rpc.mock.calls.slice(1)).toEqual([[queue, scope], [queue, scope]]);
  mocks.rpc.mockResolvedValue({ data: { status: 'denied' } });
  await expect(AdminVisitDutyPage(args)).rejects.toThrow('not found');
});
