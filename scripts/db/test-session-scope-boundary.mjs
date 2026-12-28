// #155: exercise documented authorization decisions with genuine local Auth
// sessions and synthetic data only. Never run this against a shared stack.
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { checked, openDisposableSupabase, reportFixtureFailure, requireCheck, syntheticWebp } from './disposable-auth-fixture.mjs';

async function main() {
  const { sql, loopbackFetch, setup, createFixtureAccount } = openDisposableSupabase(155, process.argv[2]);
  const ownerAccount = await createFixtureAccount('scope-owner');
  const memberAccount = await createFixtureAccount('scope-member');
  const owner = await ownerAccount.signIn();
  const member = await memberAccount.signIn();
  const leaver = await (await createFixtureAccount('scope-voluntary-leaver')).signIn();
  const inactive = [
    ['revoked', await ownerAccount.signIn(), 'revoked_at=now()'],
    ['idle expired', await ownerAccount.signIn(), "last_activity=now()-interval '25 hours'"],
    ['absolute expired', await ownerAccount.signIn(), "absolute_expires_at=now()-interval '1 second'"],
  ];
  const actors = [owner, member, leaver, ...inactive.map(([, actor]) => actor)];
  requireCheck(new Set(actors.map(actor => actor.session)).size === actors.length,
    'Each session-state control must have its own genuine Auth session.');

  const [org, role, ownerStaff, memberStaff, memberDraft, leaverStaff, leaverDraft] =
    Array.from({ length: 7 }, () => randomUUID());
  const [assigned, unassigned] = [memberStaff, ownerStaff].map(staff => {
    const [client, report, image, shift, work] = Array.from({ length: 5 }, () => randomUUID());
    return { client, report, image, shift, work, staff, path: `${org}/${report}/${image}.webp` };
  });
  sql(`
    begin;
    insert into public.organizations(id,name) values ('${org}','Synthetic session scope');
    insert into public.profiles(id,name) values
      ('${owner.user}','Synthetic owner'), ('${member.user}','Synthetic member'), ('${leaver.user}','Synthetic leaver')
      on conflict (id) do update set name=excluded.name;
    insert into public.organization_members(organization_id,user_id,role)
      values ('${org}','${owner.user}','owner'), ('${org}','${member.user}','member'), ('${org}','${leaver.user}','member');
    insert into public.organization_roles(id,organization_id,name,permissions)
      values ('${role}','${org}','Synthetic assigned scope',
        '{"records":{"view":"assigned","edit":"assigned"},"shifts":{"view":"assigned"},"internalWork":{"view":"assigned"}}');
    insert into public.organization_member_roles(organization_id,user_id,role_id)
      values ('${org}','${member.user}','${role}'), ('${org}','${leaver.user}','${role}');
    insert into public.staffs(id,organization_id,user_id,name)
      values ('${ownerStaff}','${org}','${owner.user}','Synthetic owner staff'),
             ('${memberStaff}','${org}','${member.user}','Synthetic member staff'),
             ('${leaverStaff}','${org}','${leaver.user}','Synthetic leaver staff');
    insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
      values ${actors.map(({ hash, session, user }) => `('${hash}','${session}','${user}',now(),now()+interval '1 hour')`).join(',')};
    ${[assigned, unassigned].map(({ client, report, image, shift, work, staff, path }) => `
      insert into public.clients(id,organization_id,name) values ('${client}','${org}','Synthetic client');
      insert into public.reports(id,client_id,helper_id) values ('${report}','${client}','${owner.user}');
      insert into public.report_values(report_id,data) values ('${report}','{"note":"synthetic report content"}');
      insert into public.report_images(id,report_id,storage_path) values ('${image}','${report}','${path}');
      insert into public.shifts(id,organization_id,client_id,start_at,end_at)
        values ('${shift}','${org}','${client}',now(),now()+interval '1 hour');
      insert into public.internal_work_records(id,organization_id,staff_id,recorded_by,title,start_at,end_at,work_hours)
        values ('${work}','${org}','${staff}','${staff === memberStaff ? member.user : owner.user}',
                'Synthetic internal work',now(),now()+interval '1 hour',1);
    `).join('\n')}
    commit;
  `);

  // Only the disposable setup client seeds Storage; upload is not under test.
  const webp = syntheticWebp();
  for (const { path } of [assigned, unassigned]) {
    checked(await setup.storage.from('report-images').upload(path, webp, { contentType: 'image/webp' }),
      'Cannot seed the synthetic image.');
  }

  const reportReads = [
    ['clients', 'id', 'client'],
    ['reports', 'id', 'report'],
    ['report_values', 'report_id', 'report'],
    ['report_images', 'id', 'image'],
    ['shifts', 'id', 'shift'],
  ];
  async function expectRows(actor, reads, expected, label) {
    for (const [table, idColumn, key] of reads) {
      const projection = table === 'report_values' ? `${idColumn},data` : idColumn;
      const rows = checked(await actor.api.from(table).select(projection).in(idColumn, [assigned[key], unassigned[key]]),
        `${label}: REST ${table} request failed.`);
      const actualIds = rows.map(row => row[idColumn]).sort().join(',');
      requireCheck(actualIds === expected.map(item => item[key]).sort().join(','),
        `${label}: REST ${table} did not honor the expected scope.`);
      if (table === 'report_values') {
        requireCheck(rows.every(row => row.data?.note === 'synthetic report content'),
          `${label}: visible report contents must be the exact synthetic values.`);
      }
    }
  }
  const internalReads = [['internal_work_records', 'id', 'work']];
  const expectInternal = (actor, scope, label) => expectRows(actor, internalReads, scope, label);

  const staffOnShift = async () => checked(await owner.api.from('shift_staffs').select('staff_id').eq('shift_id', assigned.shift),
    'Active owner could not read the synthetic shift staffing.');
  const replaceStaffs = (actor, staffIds) => actor.api.rpc('replace_shift_staffs_atomic', {
    p_shift_id: assigned.shift, p_staff_ids: staffIds,
  });
  async function expectOwnerStaff() {
    const rows = await staffOnShift();
    requireCheck(rows.length === 1 && rows[0].staff_id === ownerStaff, 'The synthetic shift must retain its original staff.');
  }
  const assignClient = (staffIds) => owner.api.rpc('replace_client_assignments_with_costs_authorized', {
    p_organization_id: org, p_client_id: assigned.client, p_staff_ids: staffIds, p_costs: {},
  });
  const changeRoles = (roleIds) => owner.api.rpc('account_replace_member_roles', {
    p_organization_id: org, p_target_user_id: member.user, p_role_ids: roleIds,
  });
  async function expectSign(actor, allowed, label) {
    const result = await actor.api.storage.from('report-images').createSignedUrl(assigned.path, 300);
    if (!allowed) {
      requireCheck(result.data === null && [400, 403, 404].includes(Number(result.error?.statusCode)),
        `${label}: Storage must deny a new signed URL.`);
      return;
    }
    const url = checked(result, `${label}: did not obtain a Storage signature.`);
    const response = await loopbackFetch(url.signedUrl);
    requireCheck(response.ok && Buffer.from(await response.arrayBuffer()).equals(webp),
      `${label}: the authorized Storage response must return the fixture image.`);
  }
  async function expectSameAuth(actor) {
    const identity = checked(await actor.api.auth.getUser(), 'The underlying local Auth identity must still be active.');
    requireCheck(identity.user?.id === actor.user, 'The session-state comparison must use the same signed-in identity.');
  }

  // Baseline: an active owner has a working REST/Storage path and can exercise
  // the existing guarded shift staffing RPC on the known fixture.
  checked(await replaceStaffs(owner, [ownerStaff]), 'Active owner could not set the fixture shift staffing.');
  await expectOwnerStaff();
  await expectRows(owner, reportReads, [assigned, unassigned], 'Active owner');
  await expectInternal(owner, [assigned, unassigned], 'Active owner');
  await expectSign(owner, true, 'Active owner');
  console.log('PASS: active owner REST, guarded staffing RPC and exact signed WebP');

  // Natural expiration while the owner stays active, independent of any membership or role change.
  const shortLink = checked(await owner.api.storage.from('report-images').createSignedUrl(assigned.path, 4),
    'Active owner could not create the short-lived fixture link.');
  const beforeExpiry = await loopbackFetch(shortLink.signedUrl, { cache: 'no-store' });
  requireCheck(beforeExpiry.ok && Buffer.from(await beforeExpiry.arrayBuffer()).equals(webp),
    'The short-lived fixture link must return the original WebP before expiration.');
  await delay(5_000);
  const afterExpiry = await loopbackFetch(shortLink.signedUrl, { cache: 'no-store' });
  requireCheck([400, 403, 404].includes(afterExpiry.status), 'The fixture link must expire normally.');
  console.log('PASS: active owner can use a short-lived image link before expiration, not after');

  const draftArgs = (key) => ({ p_organization_id: org, p_draft_key: key });
  const draftNote = 'synthetic member draft';
  const saveDraft = (actor, key, revision, note) => actor.api.rpc('save_report_autosave_authorized', {
    ...draftArgs(key), p_client_id: assigned.client, p_report_id: assigned.report,
    p_base_content_revision: 0, p_autosave_revision: revision, p_payload: { note },
  });
  const discardDraft = (actor, key) => actor.api.rpc('discard_report_autosave_authorized', draftArgs(key));
  function expectDraftDenied(result, label) {
    requireCheck(result.data === null && result.error?.code === '42501' && result.error.message === 'permission_denied',
      `${label}: the draft RPC must return an authorization denial.`);
  }
  const ownerDraft = randomUUID();
  await prepareDraft(owner, ownerDraft);
  for (const [state, actor, change] of inactive) {
    await expectRows(actor, [reportReads[1]], [assigned, unassigned], 'Owner before the isolated session-state change');
    await expectInternal(actor, [assigned, unassigned], 'Owner before the isolated session-state change');
    await expectDraft(actor, ownerDraft, true, 'Same owner before the isolated session-state change');
    // Change only this session's server-side fixture state, not its Auth token.
    requireCheck(sql(`update public.user_session_activity set ${change}
      where user_id='${actor.user}' and auth_session_id='${actor.session}' returning 1`) === '1',
    'The intended synthetic session must be the only row updated.');
    await expectSameAuth(actor);
    await expectRows(actor, reportReads, [], state);
    await expectInternal(actor, [], state);
    await expectDraft(actor, ownerDraft, false, state);
    expectDraftDenied(await saveDraft(actor, ownerDraft, 2, 'denied change'), `${state} save`);
    expectDraftDenied(await discardDraft(actor, ownerDraft), `${state} discard`);
    await expectDraft(owner, ownerDraft, true, 'Unchanged draft via the unaffected session');
    const denied = await replaceStaffs(actor, []);
    requireCheck(denied.data === null && denied.error?.code === 'P0001' && denied.error?.message === 'access denied',
      `${state}: the guarded staffing RPC must reject the state change.`);
    await expectOwnerStaff();
    await expectSign(actor, false, state);
    console.log(`PASS: ${state} denies REST including internal work, draft read/save/discard, staffing and signing, preserving the draft`);
  }
  checked(await discardDraft(owner, ownerDraft), 'Active owner could not discard the synthetic draft.');
  requireCheck(checked(await owner.api.rpc('load_report_autosave_authorized', draftArgs(ownerDraft)),
    'Active owner could not check the discarded draft.') === null, 'The discarded draft must be absent.');

  async function prepareDraft(actor, key) {
    const saved = checked(await saveDraft(actor, key, 1, draftNote), 'Could not save the fixture draft.');
    requireCheck(saved?.saved === true, 'The draft used by the permission comparisons must exist.');
  }
  async function expectDraft(actor, key, allowed, label) {
    const result = await actor.api.rpc('load_report_autosave_authorized', draftArgs(key));
    if (allowed) {
      const draft = checked(result, `${label}: fixture draft read failed.`);
      requireCheck(draft?.report_id === assigned.report && draft?.payload?.note === draftNote
        && draft.base_content_revision === 0 && draft.autosave_revision === 1,
      `${label}: fixture draft content and revisions must match.`);
    } else {
      expectDraftDenied(result, `${label} read`);
    }
  }
  async function expectMemberScope(canReadReport, canReadOwnWork, label) {
    await expectSameAuth(member);
    await expectRows(member, reportReads, canReadReport ? [assigned] : [], label);
    await expectInternal(member, canReadOwnWork ? [assigned] : [], label);
    await expectDraft(member, memberDraft, canReadReport, label);
    await expectSign(member, canReadReport, label);
  }

  checked(await assignClient([memberStaff]), 'Active owner could not assign the synthetic client.');
  await prepareDraft(member, memberDraft);
  await expectMemberScope(true, true, 'Assigned member');
  console.log('PASS: assigned member reads only assigned data and own internal work, and can load draft and sign image');

  checked(await changeRoles([]), 'Active owner could not revoke the fixture member role.');
  await expectMemberScope(false, false, 'Role removed');
  checked(await changeRoles([role]), 'Active owner could not restore the fixture member role.');
  await expectMemberScope(true, true, 'Role restored');
  console.log('PASS: role removal denies the same member, and restoration restores their scope without sign-in');

  checked(await assignClient([]), 'Active owner could not remove the fixture assignment.');
  await expectMemberScope(false, true, 'Assignment removed');
  checked(await assignClient([memberStaff]), 'Active owner could not restore the fixture assignment.');
  await expectMemberScope(true, true, 'Assignment restored');
  console.log('PASS: assignment removal denies client records, shift, draft and signature but not own internal work');

  checked(await owner.api.rpc('account_remove', {
    p_organization_id: org, p_target_id: member.user, p_status: 'active',
  }), 'Active owner could not remove the synthetic member.');
  await expectMemberScope(false, false, 'Membership removed');
  await expectRows(owner, reportReads, [assigned, unassigned], 'Unaffected active owner');
  await expectInternal(owner, [assigned, unassigned], 'Unaffected active owner');
  await expectOwnerStaff();
  await expectSign(owner, true, 'Unaffected active owner');
  console.log('PASS: membership removal denies all tested member routes without removing data or affecting owner');

  // A different ordinary member leaves voluntarily through the product RPC.
  // Verify the same report and draft before and after the membership change.
  checked(await assignClient([leaverStaff]), 'Active owner could not assign the synthetic leaver.');
  await prepareDraft(leaver, leaverDraft);
  await expectRows(leaver, reportReads, [assigned], 'Voluntary leaver before departure');
  await expectDraft(leaver, leaverDraft, true, 'Voluntary leaver before departure');
  await expectSign(leaver, true, 'Voluntary leaver before departure');
  checked(await leaver.api.rpc('leave_organization_atomic', { p_org_id: org }),
    'Voluntary leave through the normal membership flow failed.');
  await expectSameAuth(leaver);
  await expectRows(leaver, reportReads, [], 'Membership ended voluntarily');
  await expectDraft(leaver, leaverDraft, false, 'Membership ended voluntarily');
  await expectSign(leaver, false, 'Membership ended voluntarily');
  await expectRows(owner, reportReads, [assigned, unassigned], 'Unaffected active owner');
  await expectSign(owner, true, 'Unaffected active owner');
  console.log('PASS: voluntary leave ends the member’s scope while preserving the owner’s access');
}

main().catch(reportFixtureFailure);
