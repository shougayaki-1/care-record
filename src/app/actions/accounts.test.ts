import { ExpectedActionError } from '@/utils/errors';
import { readActionResult } from '@/utils/actionResult';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  getAuthedUser: vi.fn(), assertOrgRole: vi.fn(), assertOrgPermission: vi.fn(),
  from: vi.fn(), rpc: vi.fn(), audit: vi.fn(),
}));
vi.mock('@/utils/supabase/auth', () => ({
  getAuthedUser: mocks.getAuthedUser, assertOrgRole: mocks.assertOrgRole,
  assertOrgPermission: mocks.assertOrgPermission,
  createSessionClient: vi.fn(async () => ({ from: mocks.from, rpc: mocks.rpc })),
}));
vi.mock('@/utils/supabase/serviceRole', () => ({ serviceRoleForAuthManagement: vi.fn(() => ({})) }));
vi.mock('@/utils/supabase/audit', () => ({ recordAuditEvent: mocks.audit }));
import { removeAccount, updateMemberRoles } from './accounts';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getAuthedUser.mockResolvedValue({ id: 'actor' });
  mocks.assertOrgPermission.mockResolvedValue({ userId: 'actor', isOwner: false });
  mocks.rpc.mockResolvedValue({ error: null });
});
function target(role: string) {
  const query = { eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: { role }, error: null }) };
  query.eq.mockReturnValue(query);
  mocks.from.mockReturnValue({ select: vi.fn(() => query) });
}
describe('account removal authorization', () => {
  it('rejects non-owner removal of an owner before RPC', async () => {
    target('owner');
    mocks.assertOrgRole.mockRejectedValue(new ExpectedActionError('FORBIDDEN', 'この操作を行う権限がありません'));
    await expect(readActionResult(removeAccount('org', { targetId: 'owner', status: 'active' }))).rejects.toThrow('権限');
    expect(mocks.assertOrgRole).toHaveBeenCalledWith('org', ['owner']);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('allows account managers to remove general members', async () => {
    target('member');
    await readActionResult(removeAccount('org', { targetId: 'member', status: 'active' }));
    expect(mocks.assertOrgPermission).toHaveBeenCalledWith('org', 'accounts');
    expect(mocks.rpc).toHaveBeenCalledWith('account_remove', expect.objectContaining({ p_target_id: 'member' }));
  });
  it('requires owner membership to remove another owner', async () => {
    target('owner');
    mocks.assertOrgRole.mockResolvedValue({ role: 'owner' });
    await readActionResult(removeAccount('org', { targetId: 'owner', status: 'active' }));
    expect(mocks.assertOrgRole).toHaveBeenCalledWith('org', ['owner']);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'account.remove' }));
  });
  it('preserves self withdrawal without accounts permission', async () => {
    target('member');
    await readActionResult(removeAccount('org', { targetId: 'actor', status: 'active' }));
    expect(mocks.assertOrgRole).toHaveBeenCalledWith('org');
    expect(mocks.assertOrgPermission).not.toHaveBeenCalled();
  });
  it('allows invitation cancellation without a member lookup', async () => {
    await readActionResult(removeAccount('org', { targetId: 'invite', status: 'invited' }));
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.assertOrgPermission).toHaveBeenCalledWith('org', 'accounts');
  });
});


describe('role candidate audit contract',()=>{
  it('candidate save uses the guarded transaction and does not duplicate its audit',async()=>{
    await readActionResult(updateMemberRoles('org','member',[],{membershipId:'member-record',expectedRoleIds:['old']}));
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('apply_account_role_candidate',{p_organization_id:'org',p_target_user_id:'member',p_role_ids:[],p_membership_id:'member-record',p_expected_role_ids:['old']});
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it('keeps the existing ordinary role replacement and its audit event',async()=>{
    await readActionResult(updateMemberRoles('org','member',[]));
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('account_replace_member_roles',{p_organization_id:'org',p_target_user_id:'member',p_role_ids:[]});
    expect(mocks.audit).toHaveBeenCalledExactlyOnceWith({organizationId:'org',actorId:'actor',action:'account.roles_update',resourceType:'account',resourceId:'member',details:{roleIds:[]}});
  });
  it('candidate mismatch is not reported or audited as success',async()=>{
    mocks.rpc.mockResolvedValueOnce({error:{code:'22023',message:'role_candidate_changed'}});
    expect(await updateMemberRoles('org','member',[],{membershipId:'member-record',expectedRoleIds:['old']})).toMatchObject({ok:false,error:{code:'VALIDATION_ERROR'}});
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
