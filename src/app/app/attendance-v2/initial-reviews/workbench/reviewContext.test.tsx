import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import Page from './page';

const api = vi.hoisted(() => ({
  close: vi.fn(), workspace: vi.fn(), page: vi.fn(), entry: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('not found'); } }));
vi.mock('../../admin/closing/closeCasesRoute', () => ({ readClosingReturn: api.close }));
vi.mock('../../admin/identity/additional/additionalIdentityWeb', () => ({ pinWorkspace: (w: { sessionId: string }) => w.sessionId }));
vi.mock('./pendingReviewPorts', () => ({ pendingReviewPorts: {
  permitted: () => true, readWorkspace: api.workspace, readPage: api.page, readEntry: api.entry,
} }));

const closing = '31100000-0000-4000-8000-000000000001';
const closingAfter = '31100000-0000-4000-8000-000000000002';
const day = { month: '2025-05', workDate: '2025-05-10' };
const hint = { ...day, closing, closingAfter };
const href = '/app/attendance-v2/admin/closing/approved-month/' + closing;
const scope = { organizationId: 'org', actorId: 'actor', sessionId: 'session' };
const render = async (query: Record<string, string | string[]>) =>
  renderToStaticMarkup(await Page({ searchParams: Promise.resolve(query) }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  api.workspace.mockResolvedValue(scope);
  api.entry.mockResolvedValue({ status:'ready', month:day.month });
  api.close.mockResolvedValue({ href, workspace: scope.sessionId });
  api.page.mockResolvedValue({ status:'ready', cases:[], nextCaseId:null });
});
afterEach(() => vi.unstubAllEnvs());

it('rechecks the closing hint and exact day, keeping both cursors separate', async () => {
  const html = await render(hint);
  expect(api.close).toHaveBeenCalledExactlyOnceWith(closing, day.workDate, closingAfter);
  expect(api.page).toHaveBeenCalledWith('org','2025-05-01',day.workDate,undefined);
  expect(html).toContain('href="'+href+'"');
  expect(html).not.toContain(closingAfter);
  expect(html).not.toContain('session');
});
it('does not probe on ordinary reads, malformed hints, mismatched months or OFF', async () => {
  for (const query of [day,{...hint,closing:'//example.invalid'},{...hint,closingAfter:[closingAfter]},
    {...hint,month:'2025-04'}]) expect(await render(query)).not.toContain(href);
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
  await expect(render(hint)).rejects.toThrow('not found');
  expect(api.close).not.toHaveBeenCalled();
});
it('requires both grants and fails closed if the session changes between reads', async () => {
  api.close.mockResolvedValueOnce(null);
  expect(await render(hint)).not.toContain(href);
  api.page.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  expect(await render(hint)).not.toContain(href);
  api.workspace.mockResolvedValue({ ...scope, sessionId:'other' });
  await expect(render(hint)).rejects.toThrow('not found');
});
