import { expect, it, vi } from 'vitest';
import { readMonthlyApproval } from './readMonthlyApproval';

const id = (n: number) => '31100000-0000-4000-8000-' + String(n).padStart(12, '0');
const scope = { actorId: id(1), organizationId: id(2), sessionId: id(3) };
const month = '2026-06';
const query = { month, after: id(4) };
const cases = [5,6,7].map(value => ({
  caseId: id(value), workerLabel: '合成職員', workDate: month + '-0' + value, kind: value === 6 ? 'correction' : 'initial',
}));
const page = { status: 'ready', cases, nextCaseId: id(7) };
function setup() {
  const pending = {
    permitted: vi.fn(() => true), readWorkspace: vi.fn(async () => scope),
    readEntry: vi.fn(), readPage: vi.fn(async () => page),
  };
  const manual = {
    permitted: vi.fn(() => true), readWorkspace: vi.fn(async () => scope), listCases: vi.fn(),
    readCase: vi.fn(async ({ caseId }: { caseId: string }) => {
      const { workDate, workerLabel } = cases.find(item => item.caseId === caseId)!;
      const startSecond = Date.parse(workDate + 'T09:00:00+09:00') / 1000;
      return {
        status: 'ready', caseId, workerLabel, workDate, workedSeconds: 3600,
        intervals: [{ kind: 'work', startSecond, endSecond: startSecond + 3600 }],
        decisionState: 'pending', decisionVersion: null, approvalVersion: null, reason: null,
        sourceRevision: 1, viewGrantVersion: 2, approveGrantVersion: 3, modeVersion: 4, policyVersion: 5,
      };
    }),
  };
  return { pending, manual, load: () => readMonthlyApproval(query, pending, manual) };
}

it('reads only initial submissions from the exact authorized month page', async () => {
  const { pending, manual, load } = setup();
  const result = await load();
  expect(result?.items.map(row => row.view.workDate)).toEqual(['2026-06-05','2026-06-07']);
  expect(result?.corrections).toBe(1);
  expect(result?.next).toBe(id(7));
  expect(pending.readPage).toHaveBeenCalledWith(scope.organizationId, '2026-06-01', undefined, id(4));
  expect(manual.readCase.mock.calls.map(([row]) => row.caseId)).toEqual([id(5), id(7)]);
  expect(manual.listCases).not.toHaveBeenCalled();
  expect(pending.readEntry).not.toHaveBeenCalled();
});

it('drops the entire preview when a later page read changes', async () => {
  const { pending, load } = setup();
  pending.readPage.mockResolvedValueOnce(page).mockResolvedValueOnce(page).mockResolvedValue({ ...page, cases: [] });
  expect(await load()).toBeNull();
});

it('does not disclose detail across a session change or OFF', async () => {
  const { pending, manual, load } = setup();
  manual.permitted.mockReturnValue(false);
  expect(await load()).toBeNull();
  expect(pending.readPage).not.toHaveBeenCalled();
  manual.permitted.mockReturnValue(true);
  manual.readWorkspace.mockResolvedValue({ ...scope, sessionId: id(9) });
  expect(await load()).toBeNull();
  expect(manual.readCase).not.toHaveBeenCalled();
});
