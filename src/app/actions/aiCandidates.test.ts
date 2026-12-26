import { beforeEach, expect, it, vi } from 'vitest';
import { approveAiCandidate } from './aiCandidates';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/utils/supabase/auth', () => ({
  getAuthedUser: async () => ({ sessionId: 'session' }),
  assertOrgPermission: vi.fn(),
  assertRecordPermission: vi.fn(),
  createSessionClient: async () => ({ rpc }),
}));
vi.mock('@/utils/log', () => ({ logError: vi.fn() }));

const reportId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const input: Parameters<typeof approveAiCandidate>[0] = {
  organizationId: 'org', clientId: 'client', values: {},
  candidateId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  staffId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  startAt: '2026-12-26T00:00:00Z', endAt: '2026-12-26T01:00:00Z',
  travelMethod: 'none', travelCostYen: 0,
};

beforeEach(() => rpc.mockReset());

it.each([
  { data: reportId }, { data: reportId, error: false },
  { data: [reportId], error: null }, { data: 'null', error: null }, { data: null, error: null },
])('does not acknowledge an ambiguous RPC response %#', async (response) => {
  rpc.mockResolvedValueOnce(response);
  expect(await approveAiCandidate(input)).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
  expect(rpc).toHaveBeenCalledTimes(1);
});

it('keeps explicit success and classified rejection distinct', async () => {
  rpc.mockResolvedValueOnce({ data: reportId, error: null })
    .mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'candidate_not_found' } });
  expect(await approveAiCandidate(input)).toEqual({ ok: true, data: { reportId } });
  expect(await approveAiCandidate(input)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
});
