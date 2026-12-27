import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ auth: vi.fn(), rpc: vi.fn(), sync: vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: mocks.auth, createSessionClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock('./shifts/googleSyncInternal', () => ({ trySyncSilently: mocks.sync }));
import { confirmMcpShiftUpdateBatch, getMcpShiftUpdateBatch } from './mcpShiftUpdateBatch';
const batchId = '10000000-0000-4000-8000-000000000001';
const first = '10000000-0000-4000-8000-000000000002';
const second = '10000000-0000-4000-8000-000000000003';
const alpha = 'ab000000-0000-4000-8000-000000000001';
const last = '10000000-0000-4000-8000-000000000004';
const wrong = '10000000-0000-4000-8000-000000000005';
const expires = '2026-11-01T05:00:00Z';
const pending = (proposalId: string, shiftId = proposalId, organizationId = batchId) => ({
  status: 'confirmation_required', proposal_id: proposalId, expires_at: expires,
  before: { id: shiftId, title: 'synthetic', start_at: expires, end_at: expires, staffs: [], segments: [] },
  proposal: { start_at: expires, end_at: expires, segments: [] },
  references: { organization: { id: organizationId, name: 'synthetic' }, client: { id: batchId, name: 'synthetic' },
    staffs: [], staff_roles: [], service_types: [] },
});
const terminal = (shiftId: string) => ({ status: 'updated', shift_id: shiftId, google_sync_status: null });
const reference = (proposalId: string, position: number, review: unknown = pending(proposalId)) => ({
  position, proposal_id: proposalId, has_overlap: false, has_unassigned: false, review,
});
const review = (items = [reference(first, 1), reference(second, 2), reference(alpha, 3), reference(last, 4)], id = batchId) => ({
  error: null, data: { batch_id: id, expires_at: expires, items },
});
const confirmation = (items: unknown[], before = review()) => {
  mocks.rpc.mockResolvedValueOnce(before).mockResolvedValueOnce({ error: null, data: { items } });
};
beforeEach(() => { vi.resetAllMocks(); mocks.auth.mockResolvedValue({ id: batchId }); });
it('validates selection and never sends duplicate IDs', async () => {
  expect((await confirmMcpShiftUpdateBatch(batchId, [first, first])).ok).toBe(false);
  expect(mocks.rpc).not.toHaveBeenCalled();
});
it('returns individual failures and syncs only newly updated shifts', async () => {
  confirmation([
    { proposal_id: first, status: 'updated', result: { status: 'updated', shift_id: first, organization_id: batchId, newly_updated: true } },
    { proposal_id: second, status: 'shift_conflict' },
  ]);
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
  { name: 'all receipts wrong organization', items: [first, alpha].map(proposal => {
    const item = updated(proposal);
    return { ...item, result: { ...item.result, organization_id: wrong } };
  }) },
  { name: 'unique wrong shift', items: [updated(first), { ...updated(alpha), result: { ...updated(alpha).result, shift_id: wrong } }] },
  { name: 'swapped shifts', items: [
    { ...updated(first), result: { ...updated(first).result, shift_id: alpha } },
    { ...updated(alpha), result: { ...updated(alpha).result, shift_id: first } },
  ] },
])('rejects $name before scheduling any sync', async ({ items }) => {
  confirmation(items);
  const response = await confirmMcpShiftUpdateBatch(batchId, [first, alpha]);
  expect(response).toMatchObject({ ok: false, error: { code: 'UNEXPECTED_ERROR' } });
  expect(JSON.stringify(response)).not.toContain(first);
  expect(mocks.sync).not.toHaveBeenCalled();
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
});

it('accepts a reordered selection, individual refusals, and an already applied proposal without syncing it', async () => {
  confirmation([
    updated(first, false), { proposal_id: second, status: 'proposal_changed' },
    { proposal_id: last, status: 'proposal_expired' }, updated(alpha),
  ], review([reference(first, 1, terminal(first)), reference(second, 2, { status: 'changed' }),
    reference(alpha, 3), reference(last, 4, { status: 'expired' })]));
  expect(await confirmMcpShiftUpdateBatch(batchId, [alpha.toUpperCase(), first, second, last])).toEqual({
    ok: true, data: [
      { proposalId: first, status: 'already_updated' }, { proposalId: second, status: 'proposal_changed' },
      { proposalId: last, status: 'proposal_expired' }, { proposalId: alpha.toUpperCase(), status: 'updated' },
    ],
  });
  expect(mocks.sync).toHaveBeenCalledTimes(1);
  expect(mocks.sync).toHaveBeenCalledWith(batchId, alpha, 'sync');
});


it.each([
  { name: 'unavailable', result: { error: null, data: null } },
  { name: 'revoked', result: { error: { code: '42501', message: 'private' }, data: null } },
  { name: 'wrong batch', result: review(undefined, wrong) },
  { name: 'missing selected proposal', result: review([reference(second, 1)]) },
  { name: 'inner proposal mismatch', result: review([reference(first, 1, pending(alpha))]) },
  { name: 'mixed organization', result: review([reference(first, 1), reference(second, 2, pending(second, second, wrong))]) },
  { name: 'duplicate reference', result: review([reference(first, 1), reference(first, 2)]) },
])('stops before mutation when the authorized review is $name', async ({ result }) => {
  mocks.rpc.mockResolvedValueOnce(result);
  const response = await confirmMcpShiftUpdateBatch(batchId, [first]);
  expect(response.ok).toBe(false);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('get_mcp_shift_update_batch', { p_batch_id: batchId });
  expect(mocks.sync).not.toHaveBeenCalled();
});

it('binds the selected proposal to its distinct authorized shift ID, not to the proposal ID', async () => {
  const item = updated(first);
  confirmation([{ ...item, result: { ...item.result, shift_id: wrong } }],
    review([reference(first, 1, pending(first, wrong))]));
  expect(await confirmMcpShiftUpdateBatch(batchId, [first])).toEqual({ ok: true, data: [{ proposalId: first, status: 'updated' }] });
  expect(mocks.rpc.mock.calls).toEqual([
    ['get_mcp_shift_update_batch', { p_batch_id: batchId }],
    ['confirm_mcp_shift_update_batch', { p_batch_id: batchId, p_proposal_ids: [first] }],
  ]);
  expect(mocks.sync).toHaveBeenCalledExactlyOnceWith(batchId, wrong, 'sync');
});

it.each([terminal(first), { status: 'expired' }, { status: 'changed' }])(
  'does not process new synchronization from a terminal review %#', async terminalReview => {
    confirmation([updated(first)], review([reference(first, 1, terminalReview)]));
    expect((await confirmMcpShiftUpdateBatch(batchId, [first])).ok).toBe(false);
    expect(mocks.sync).not.toHaveBeenCalled();
  },
);

it('does not sync when confirmation authority was lost after the authorized review', async () => {
  mocks.rpc.mockResolvedValueOnce(review()).mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'private' } });
  expect((await confirmMcpShiftUpdateBatch(batchId, [first])).ok).toBe(false);
  expect(mocks.rpc).toHaveBeenCalledTimes(2);
  expect(mocks.sync).not.toHaveBeenCalled();
});
