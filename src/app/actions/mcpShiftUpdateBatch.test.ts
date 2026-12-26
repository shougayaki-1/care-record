import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn(), sync: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.auth, createSessionClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock('./shifts/googleSyncInternal', () => ({ trySyncSilently: mocks.sync }));
import { confirmMcpShiftUpdateBatch, getMcpShiftUpdateBatch } from './mcpShiftUpdateBatch';
const batchId = '10000000-0000-4000-8000-000000000001';
const first = '10000000-0000-4000-8000-000000000002';
const second = '10000000-0000-4000-8000-000000000003';
beforeEach(() => { vi.clearAllMocks(); mocks.auth.mockResolvedValue({ id: batchId }); });
it('validates selection and never sends duplicate IDs', async () => {
  expect((await confirmMcpShiftUpdateBatch(batchId, [first, first])).ok).toBe(false);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('returns individual failures and syncs only newly updated shifts', async () => {
  mocks.rpc.mockResolvedValue({ error: null, data: { items: [
    { proposal_id: first, status: 'updated', result: { status: 'updated', shift_id: first, organization_id: batchId, newly_updated: true } },
    { proposal_id: second, status: 'shift_conflict' },
  ] } });
  mocks.sync.mockRejectedValue(new Error('synthetic sync failure'));
  expect(await confirmMcpShiftUpdateBatch(batchId, [first, second])).toEqual({ ok: true, data: [
    { proposalId: first, status: 'updated' }, { proposalId: second, status: 'shift_conflict' },
  ] });
  expect(mocks.sync).toHaveBeenCalledTimes(1);
  expect(mocks.sync).toHaveBeenCalledWith(batchId, first, 'sync');
});
it('fails closed when a review response lacks fixed identity data', async () => {
  mocks.rpc.mockResolvedValue({ error: null, data: { batch_id: batchId, expires_at: '2026-11-01T05:00:00Z', items: [
    { position: 1, proposal_id: first, has_overlap: false, has_unassigned: false, review: { status: 'confirmation_required' } },
  ] } });
  expect((await getMcpShiftUpdateBatch(batchId)).ok).toBe(false);
});

const alpha = 'ab000000-0000-4000-8000-000000000001';
const updated = (proposal_id: string, newly_updated = true) => ({
  proposal_id, status: 'updated', result: { status: 'updated', shift_id: proposal_id, organization_id: batchId, newly_updated },
});

it('treats case variants as a single proposal before submission', async () => {
  expect((await confirmMcpShiftUpdateBatch(batchId, [alpha, alpha.toUpperCase()])).ok).toBe(false);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it.each([
  { name: 'empty', items: [] },
  { name: 'partial', items: [updated(first)] },
  { name: 'foreign', items: [updated(first), updated(second)] },
  { name: 'extra', items: [updated(first), updated(alpha), updated(second)] },
  { name: 'duplicate', items: [updated(alpha), updated(alpha.toUpperCase())] },
  { name: 'unrecognized refusal', items: [updated(first), { proposal_id: alpha, status: 'unknown' }] },
  { name: 'missing new flag', items: [updated(first), { ...updated(alpha), result: { ...updated(alpha).result, newly_updated: undefined } }] },
  { name: 'contradictory result', items: [updated(first), { ...updated(alpha), status: 'proposal_changed' }] },
  { name: 'unexpected update', items: [updated(first), { ...updated(alpha), result: { ...updated(alpha).result, status: 'pending' } }] },
  { name: 'other organization', items: [updated(first), { ...updated(alpha), result: { ...updated(alpha).result, organization_id: second } }] },
  { name: 'same shift twice', items: [updated(first), { ...updated(alpha), result: updated(first).result }] },
])('rejects $name before scheduling any sync', async ({ items }) => {
  mocks.rpc.mockResolvedValueOnce({ data: { items }, error: null });
  const response = await confirmMcpShiftUpdateBatch(batchId, [first, alpha]);
  expect(response).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
  expect(JSON.stringify(response)).not.toContain(first);
  expect(mocks.sync).not.toHaveBeenCalled();
  expect(mocks.rpc).toHaveBeenCalledTimes(1);
});

it('accepts a reordered selection, individual refusals, and an already applied proposal without syncing it', async () => {
  const last = '10000000-0000-4000-8000-000000000004';
  mocks.rpc.mockResolvedValueOnce({ data: { items: [
    updated(first, false), { proposal_id: second, status: 'proposal_changed' },
    { proposal_id: last, status: 'proposal_expired' }, updated(alpha),
  ] }, error: null });
  expect(await confirmMcpShiftUpdateBatch(batchId, [alpha.toUpperCase(), first, second, last])).toEqual({
    ok: true, data: [
      { proposalId: first, status: 'already_updated' }, { proposalId: second, status: 'proposal_changed' },
      { proposalId: last, status: 'proposal_expired' }, { proposalId: alpha.toUpperCase(), status: 'updated' },
    ],
  });
  expect(mocks.sync).toHaveBeenCalledTimes(1);
  expect(mocks.sync).toHaveBeenCalledWith(batchId, alpha, 'sync');
});
