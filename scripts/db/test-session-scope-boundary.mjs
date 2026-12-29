// #155: exercise documented authorization decisions with genuine local Auth
// sessions and synthetic data only. Never run this against a shared stack.
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { checked, openDisposableSupabase, reportFixtureFailure, requireCheck, syntheticWebp } from './disposable-auth-fixture.mjs';

async function main() {
  const { sql, loopbackFetch, setup, createFixtureAccount, openSqlLockConnection } = openDisposableSupabase(155, process.argv[2]);
  const ownerAccount = await createFixtureAccount('scope-owner');
  const memberAccount = await createFixtureAccount('scope-member');
  const owner = await ownerAccount.signIn();
  const member = await memberAccount.signIn();
  const leaver = await (await createFixtureAccount('scope-voluntary-leaver')).signIn();
  const inactive = [
    ['revoked', await ownerAccount.signIn(), 'revoked_at=now()'],
    ['idle expired', await ownerAccount.signIn(), "last_activity=now()-interval '25 hours'"],
    ['absolute expired', await ownerAccount.signIn(), "absolute_expires_at=now()-interval '1 second'"],
    ['activity absent', await ownerAccount.signIn(), null],
    ['activity belongs to another actor', await ownerAccount.signIn(), 'mismatched-actor'],
  ];
  const freshOwnerSession = await ownerAccount.signIn();
  const outsider = await (await createFixtureAccount('scope-other-organization')).signIn();
  const deletionMember = await (await createFixtureAccount('scope-deletion-member')).signIn();
  const actors = [owner, member, leaver, freshOwnerSession, outsider, deletionMember, ...inactive.map(([, actor]) => actor)];
  requireCheck(new Set(actors.map(actor => actor.session)).size === actors.length,
    'Each session-state control must have its own genuine Auth session.');

  const [org, role, ownerStaff, memberStaff, memberDraft, leaverStaff, leaverDraft] =
    Array.from({ length: 7 }, () => randomUUID());
  const [assigned, unassigned] = [memberStaff, ownerStaff].map(staff => {
    const [client, report, image, shift, work] = Array.from({ length: 5 }, () => randomUUID());
    return { client, report, image, shift, work, staff, path: `${org}/${report}/${image}.webp` };
  });
  const [foreignOrg, foreignClient, foreignReport, foreignShift, foreignStaff, foreignWork, foreignImage, allRole, assignedRole, noneRole, approveRole] = Array.from({ length: 11 }, randomUUID);
  const matrixPermissions = scope => JSON.stringify({ records: Object.fromEntries(['view','create','edit','delete','approve'].map(action => [action, scope])), shifts: Object.fromEntries(['view','create','edit','delete'].map(action => [action, scope])), internalWork: { view: scope, create: scope }, management: { reports: false } });
  sql(`
    begin;
    insert into public.organizations(id,name) values ('${org}','Synthetic session scope');
    -- Deletion requires an explicit approved retention policy, even for the owner.
    insert into public.retention_policies(organization_id,resource_type,retention_years,legal_basis)
      values ('${org}','report',10,'Synthetic fixture policy only');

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
    insert into public.organizations(id,name) values ('${foreignOrg}','Synthetic separate tenant');
    insert into public.profiles(id,name) values ('${outsider.user}','Synthetic outsider'),('${deletionMember.user}','Synthetic deletion member') on conflict(id) do nothing;
    insert into public.organization_members(organization_id,user_id,role) values ('${foreignOrg}','${outsider.user}','owner'),('${org}','${deletionMember.user}','member');
    insert into public.organization_roles(id,organization_id,name,permissions) values
      ('${allRole}','${org}','Synthetic matrix all','${matrixPermissions('all')}'),
      ('${assignedRole}','${org}','Synthetic matrix assigned','${matrixPermissions('assigned')}'),
      ('${noneRole}','${org}','Synthetic matrix none','${matrixPermissions('none')}'),
      ('${approveRole}','${org}','Synthetic approval management','{"management":{"reports":true}}');
    insert into public.organization_member_roles(organization_id,user_id,role_id) values ('${org}','${deletionMember.user}','${allRole}');
    insert into public.staffs(id,organization_id,user_id,name) values ('${foreignStaff}','${foreignOrg}','${outsider.user}','Synthetic foreign staff');
    insert into public.clients(id,organization_id,name) values ('${foreignClient}','${foreignOrg}','Synthetic foreign client');
    insert into public.reports(id,client_id,helper_id) values ('${foreignReport}','${foreignClient}','${outsider.user}');
    insert into public.report_values(report_id,data) values ('${foreignReport}','{"note":"synthetic foreign"}');
    insert into public.report_images(id,report_id,storage_path) values ('${foreignImage}','${foreignReport}','${foreignOrg}/${foreignReport}/${foreignImage}.webp');
    insert into public.shifts(id,organization_id,client_id,start_at,end_at) values ('${foreignShift}','${foreignOrg}','${foreignClient}',now(),now()+interval '1 hour');
    insert into public.internal_work_records(id,organization_id,staff_id,recorded_by,title,start_at,end_at,work_hours) values ('${foreignWork}','${foreignOrg}','${foreignStaff}','${outsider.user}','Synthetic foreign internal',now(),now()+interval '1 hour',1);
    commit;
  `);

  // Only the disposable setup client seeds Storage; upload is not under test.
  const webp = syntheticWebp();
  for (const { path } of [assigned, unassigned, {path: `${foreignOrg}/${foreignReport}/${foreignImage}.webp`}]) {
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
    const target = `where user_id='${actor.user}' and auth_session_id='${actor.session}'`;
    const mutation = change === null ? `delete from public.user_session_activity ${target} returning 1`
      : `update public.user_session_activity set ${change === 'mismatched-actor' ? `user_id='${outsider.user}'` : change} ${target} returning 1`;
    requireCheck(sql(mutation) === '1', 'The intended synthetic session must be the only row changed.');
    if (change === null) requireCheck(sql(`select not exists(select from public.user_session_activity where auth_session_id='${actor.session}')`) === 't', 'Activity absence must be native.');
    if (change === 'mismatched-actor') requireCheck(sql(`select count(*)=1 from public.user_session_activity where auth_session_id='${actor.session}' and user_id='${outsider.user}'`) === 't', 'Mismatched activity must keep the actual session ID under the other synthetic actor.');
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

  // Use the same authentic member JWT and fixture, changing only current role.
  // Fresh objects per operation/scope avoid an approved/deleted state being used as a false authorization denial.
  const startAt = '2026-10-04T01:00:00Z', endAt = '2026-10-04T02:00:00Z';
  const foreign = { client: foreignClient, report: foreignReport, image: foreignImage, shift: foreignShift, work: foreignWork, staff: foreignStaff };
  const reportArgs = (actor, client, organizationId = org, reportId = null, expected = 0, status = 'draft') => ({
    p_organization_id: organizationId, p_report_id: reportId, p_client_id: client, p_shift_id: null, p_segment_id: null,
    p_start_at: startAt, p_end_at: endAt, p_status: status, p_values: { note: 'synthetic matrix saved' },
    p_expected_version: expected, p_idempotency_key: randomUUID(), p_session_id: actor.session,
  });
  const versioned = (actor, args) => actor.api.rpc('save_report_versioned', args);
  function deny(result, label, codes, messages) {
    requireCheck(result.data === null && codes.includes(result.error?.code)
      && messages.includes(result.error?.message), `${label}: expected authorization denial, not a validation or transport failure.`);
  }
  const deniedSave = (result, label) => deny(result, label, ['P0001'], ['access_denied','authentication_required']);
  const rpcReceipt = (data, label) => {
    requireCheck(typeof data?.recordId === 'string' && Number.isSafeInteger(data.version) && data.version > 0
      && typeof data.revisionId === 'string', `${label}: invalid versioned save receipt.`);
    return data;
  };
  const seedReport = async (target, status = 'draft') => rpcReceipt(checked(await versioned(owner, reportArgs(owner,target.client,org,null,0,status)), 'Synthetic authorized record seed failed.'), 'Seed');
  const readReport = async id => checked(await owner.api.from('reports').select('id,current_version,current_revision_id,status,deleted_at').eq('id',id).maybeSingle(), 'Cannot read synthetic report poststate.');
  const unchanged = async (id, prior, label) => requireCheck(JSON.stringify(await readReport(id)) === JSON.stringify(prior), `${label}: denied operation modified record provenance.`);
  const mutationCount = () => sql(`select count(*) from public.report_mutation_keys where organization_id in ('${org}','${foreignOrg}')`);
  const newShiftArgs = (target, organizationId=org) => ({ p_org_id: organizationId, p_payload: { client_id: target.client,title:'Synthetic matrix shift',start_at:startAt,end_at:endAt,status:'published',segments:[{start_at:startAt,end_at:endAt,staffs:[{staff_id:target.staff}]}] } });
  const createShift = (actor,target,organizationId=org) => actor.api.rpc('create_shift_with_segments_atomic',newShiftArgs(target,organizationId));
  const editShift = (actor,shiftId,target,organizationId=org) => actor.api.rpc('update_shift_with_segments_atomic',{p_org_id:organizationId,p_shift_id:shiftId,p_update:{is_modified:true},p_segments:newShiftArgs(target).p_payload.segments});
  const removeShift = (actor,ids,organizationId=org) => actor.api.rpc('soft_delete_shifts_atomic',{p_org_id:organizationId,p_shift_ids:ids,p_reason:'Synthetic matrix deletion',p_retention_until:'2033-10-04T00:00:00Z',p_sync_status:'pending_delete'});
  const workArgs = (target,organizationId=org) => ({p_organization_id:organizationId,p_staff_id:target.staff,p_idempotency_key:randomUUID(),p_title:'Synthetic matrix work',p_work_type:'meeting',p_start_at:startAt,p_end_at:endAt,p_work_hours:1,p_note:''});
  const countWork = () => sql(`select count(*) from public.internal_work_records where organization_id in ('${org}','${foreignOrg}')`);
  const countShifts = () => sql(`select count(*) from public.shifts where organization_id in ('${org}','${foreignOrg}') and deleted_at is null`);
  async function setMatrixRole(id) { checked(await changeRoles([id]), 'Cannot select synthetic operation scope.'); await expectSameAuth(member); }
  const foreignOwnerRows=checked(await outsider.api.from('reports').select('id').in('id',[foreignReport,assigned.report]),'Foreign owner positive control failed.');
  requireCheck(foreignOwnerRows.length===1 && foreignOwnerRows[0].id===foreignReport,'Distinct tenant owner must see only own record.');
  await setMatrixRole(assignedRole);
  const createReplayInput=reportArgs(member,assigned.client);
  const created=rpcReceipt(checked(await versioned(member,createReplayInput),'Assigned create failed.'),'Assigned create');
  const createReplay=checked(await versioned(member,createReplayInput),'Authorized replay failed.');
  requireCheck(createReplay.recordId===created.recordId && createReplay.revisionId===created.revisionId && createReplay.version===created.version && createReplay.replayed===true,'Replay must return original receipt.');
  const beforeReplay=await readReport(created.recordId), keysBeforeReplay=mutationCount();
  deny(await versioned(member,{...createReplayInput,p_values:{note:'different synthetic body'}}),'Authorized key conflict',['P0001'],['idempotency_key_reused']);
  checked(await assignClient([]),'Remove assignment before replay.');
  deniedSave(await versioned(member,createReplayInput),'Removed assignment receipt replay');
  checked(await assignClient([memberStaff]),'Restore assignment before replay.');
  requireCheck(checked(await versioned(member,createReplayInput),'Restored assignment replay failed.').recordId===created.recordId,'Restored assignment receipt changed.');
  await setMatrixRole(noneRole);
  deniedSave(await versioned(member,createReplayInput),'Revoked role receipt replay');
  deniedSave(await versioned(member,{...createReplayInput,p_values:{note:'different synthetic body'}}),'Revoked role receipt key conflict');
  await unchanged(created.recordId,beforeReplay,'Revoked replay');
  requireCheck(mutationCount()===keysBeforeReplay,'Denied replay may not create another receipt.');
  await setMatrixRole(assignedRole);
  const forbiddenForeign=reportArgs(member,assigned.client,org,foreignReport,999);
  deniedSave(await versioned(member,forbiddenForeign),'Foreign record ID/version metadata');
  deniedSave(await versioned(member,reportArgs(member,foreignClient,foreignOrg,foreignReport,999)),'Foreign organization/version metadata');
  const inactiveOwner=inactive[0][1];
  const ownerInput=reportArgs(owner,assigned.client);
  const ownerSaved=rpcReceipt(checked(await versioned(owner,ownerInput),'Owner versioned save failed.'),'Owner versioned save');
  const ownerBefore=await readReport(ownerSaved.recordId);
  requireCheck(checked(await versioned(freshOwnerSession,{...ownerInput,p_session_id:freshOwnerSession.session}),'Fresh authorized session replay failed.').recordId===ownerSaved.recordId,'Fresh authorized replay changed receipt.');
  deniedSave(await versioned(inactiveOwner,ownerInput),'Revoked session receipt replay');
  deniedSave(await versioned(inactiveOwner,reportArgs(inactiveOwner,assigned.client)),'Revoked session versioned create');
  const directArgs=reportArgs(inactiveOwner,assigned.client);
  delete directArgs.p_expected_version; delete directArgs.p_idempotency_key;
  for (const [,actor] of inactive) {
    deniedSave(await versioned(actor,ownerInput),'Inactive session receipt replay');
    deniedSave(await versioned(actor,reportArgs(actor,assigned.client)),'Inactive session versioned create');
    for (const rpc of ['save_report_atomic','save_report_atomic_v2']) deniedSave(await actor.api.rpc(rpc,{...directArgs,p_session_id:actor.session}),`Inactive session ${rpc}`);
    const pending=await seedReport(assigned,'pending');
    const before=await readReport(pending.recordId);
    deny(await actor.api.rpc('transition_reports_authorized',{p_organization_id:org,p_report_ids:[pending.recordId],p_transition:'approve'}),'Inactive direct approval',['42501'],['permission_denied_or_invalid']);
    deny(await actor.api.rpc('soft_delete_reports_authorized',{p_organization_id:org,p_report_ids:[pending.recordId],p_reason:'Synthetic reason'}),'Inactive direct deletion',['22023'],['invalid_request']);
    await unchanged(pending.recordId,before,'Inactive approval or deletion');
  }
  await unchanged(ownerSaved.recordId,ownerBefore,'Revoked owner replay');
  for(const rpc of ['save_report_atomic','save_report_atomic_v2']) requireCheck(typeof checked(await owner.api.rpc(rpc,{...directArgs,p_session_id:owner.session}),`Active ${rpc} failed.`)==='string',`Active ${rpc} must return created ID.`);
  const ownerDeleted = await owner.api.rpc('soft_delete_reports_authorized',{p_organization_id:org,p_report_ids:[ownerSaved.recordId],p_reason:'Synthetic replay deleted'});
  requireCheck(!ownerDeleted.error, ownerDeleted.error?.message === 'retention_policy_missing'
    ? 'Owner soft delete failed: synthetic retention policy missing.'
    : 'Owner soft delete failed.');
  requireCheck(sql(`select (deleted_at is not null and retention_until is not null) from public.reports where id='${ownerSaved.recordId}'`) === 't','Owner deletion must preserve retained record.');
  deniedSave(await versioned(owner,ownerInput),'Deleted report receipt replay');

  for (const [scope,roleId] of [['all',allRole],['assigned',assignedRole],['none',noneRole]]) {
    await setMatrixRole(roleId);
    // Reads: actual three target IDs including distinct second tenant; do not treat absence of transport as denial.
    for (const [table,key] of [['reports','report'],['shifts','shift'],['internal_work_records','work']]) {
      const rows=checked(await member.api.from(table).select('id').in('id',[assigned[key],unassigned[key],foreign[key]]),`Matrix ${scope} ${table} REST failed.`);
      const expected=scope==='all'?[assigned[key],unassigned[key]]:scope==='assigned'?[assigned[key]]:[];
      requireCheck(rows.map(r=>r.id).sort().join(',')===expected.sort().join(','),`Matrix ${scope} ${table} REST scope mismatch.`);
    }
    await expectSign(member,scope!=='none',`Matrix ${scope}`);
    const crossSign=await member.api.storage.from('report-images').createSignedUrl(`${foreignOrg}/${foreignReport}/${foreignImage}.webp`,300);
    requireCheck(crossSign.data===null && crossSign.error,`Matrix ${scope}: foreign image signing must be denied.`);
    for (const target of [assigned,unassigned]) {
      const allowed=scope==='all'||(scope==='assigned'&&target===assigned);
      const beforeKeys=mutationCount();
      const result=await versioned(member,reportArgs(member,target.client));
      if (allowed) rpcReceipt(checked(result,`Matrix ${scope} record create failed.`),'Matrix create');
      else { deniedSave(result,`Matrix ${scope} record create`); requireCheck(mutationCount()===beforeKeys,'Denied create left receipt.'); }
      const edit=await seedReport(target), oldEdit=await readReport(edit.recordId);
      const revised=await versioned(member,reportArgs(member,target.client,org,edit.recordId,edit.version));
      if(allowed) {const r=rpcReceipt(checked(revised,`Matrix ${scope} record edit failed.`),'Matrix edit');requireCheck(r.recordId===edit.recordId && r.version===edit.version+1,'Formal edit did not create next version.');}
      else {deniedSave(revised,`Matrix ${scope} record edit`);await unchanged(edit.recordId,oldEdit,'Denied edit');}
      const pending=await seedReport(target,'pending'), pendingOld=await readReport(pending.recordId);
      checked(await changeRoles([roleId,approveRole]),'Select the separate reports management entitlement for approval.');
      const approved=await member.api.rpc('transition_reports_authorized',{p_organization_id:org,p_report_ids:[pending.recordId],p_transition:'approve'});
      if(allowed) {checked(approved,`Matrix ${scope} approval failed.`);requireCheck((await readReport(pending.recordId))?.status==='approved','Approval did not change target.');}
      else {deny(approved,`Matrix ${scope} approval`,['42501','22023'],['permission_denied_or_invalid','invalid_or_inaccessible_reports']);await unchanged(pending.recordId,pendingOld,'Denied approval');}
      await setMatrixRole(roleId);
      const doomed=await seedReport(target), oldDoomed=await readReport(doomed.recordId);
      const deleted=await member.api.rpc('soft_delete_reports_authorized',{p_organization_id:org,p_report_ids:[doomed.recordId],p_reason:'Synthetic matrix reason'});
      if(allowed) {checked(deleted,`Matrix ${scope} record deletion failed.`);requireCheck((await readReport(doomed.recordId))===null && sql(`select (deleted_at is not null and retention_until is not null) from public.reports where id='${doomed.recordId}'`) === 't','Soft-deleted record must be retained and not remain readable.');}
      else {deny(deleted,`Matrix ${scope} record delete`,['42501','22023'],['permission_denied_or_invalid','invalid_or_inaccessible_reports']);await unchanged(doomed.recordId,oldDoomed,'Denied deletion');}
      // Existing shift mutation contract explicitly requires all, even for an assigned target.
      const shiftCount=countShifts(), newShift=await createShift(member,target);
      if(scope==='all') {requireCheck(typeof checked(newShift,'All shift create failed.')==='string','Invalid shift creation receipt.');}
      else {deny(newShift,`Matrix ${scope} shift create`,['P0001'],['shift create permission required']);requireCheck(countShifts()===shiftCount,'Denied shift create changed row count.');}
      const shiftId=checked(await createShift(owner,target),'Synthetic owner shift seed failed.');
      const shiftEdit=await editShift(member,shiftId,target);
      if(scope==='all') checked(shiftEdit,'All shift edit failed.');
      else deny(shiftEdit,`Matrix ${scope} shift edit`,['P0001'],['shift edit permission required']);
      const deleteCount=countShifts(), shiftDelete=await removeShift(member,[shiftId]);
      if(scope==='all') requireCheck(checked(shiftDelete,'All shift delete failed.')===1,'All shift delete must affect one.');
      else {deny(shiftDelete,`Matrix ${scope} shift delete`,['P0001'],['shift delete permission required']);requireCheck(countShifts()===deleteCount,'Denied shift delete changed count.');}
      const works=countWork(), internal=await member.api.rpc('save_internal_work_idempotent',workArgs(target));
      if(allowed) requireCheck(typeof checked(internal,'Internal work create failed.')?.id==='string','Invalid internal work receipt.');
      else {deny(internal,`Matrix ${scope} internal work create`,['42501'],['permission_denied']);requireCheck(countWork()===works,'Denied internal create changed count.');}
    }
    deniedSave(await versioned(member,reportArgs(member,foreignClient,foreignOrg)),'Foreign versioned create');
    deny(await createShift(member,foreign,foreignOrg),'Foreign shift create',['P0001'],['shift create permission required']);
    deny(await member.api.rpc('save_internal_work_idempotent',workArgs(foreign,foreignOrg)),'Foreign internal create',['42501'],['permission_denied']);
  }
  // Mixed batches must reject atomically, not apply the authorized subset.
  // Both records are confirmed eligible by independent owner seeding and
  // later positive controls; the member uses the same genuine JWT.
  await setMatrixRole(assignedRole);
  const reportSnapshot = ids => sql(`select jsonb_build_object(
    'rows',(select jsonb_agg(to_jsonb(r) order by r.id) from public.reports r where r.id in (${ids.map(id=>`'${id}'`).join(',')})),
    'bodies',(select jsonb_agg(to_jsonb(v) order by v.report_id) from public.report_values v where v.report_id in (${ids.map(id=>`'${id}'`).join(',')})),
    'versions',(select jsonb_agg(to_jsonb(v) order by v.resource_id,v.version_number) from public.record_versions v where v.resource_type='report' and v.resource_id in (${ids.map(id=>`'${id}'`).join(',')})),
    'keys',(select count(*) from public.report_mutation_keys where organization_id='${org}'),
    'audit',(select count(*) from public.audit_events where organization_id='${org}' and resource_id in (${ids.map(id=>`'${id}'`).join(',')})))`);
  const permittedApproval=await seedReport(assigned,'pending'), forbiddenApproval=await seedReport(unassigned,'pending');
  const approvalIds=[permittedApproval.recordId,forbiddenApproval.recordId];
  checked(await changeRoles([assignedRole,approveRole]),'Select independent management permission for mixed approval.');
  const approvalBefore=reportSnapshot(approvalIds);
  deny(await member.api.rpc('transition_reports_authorized',{p_organization_id:org,p_report_ids:approvalIds,p_transition:'approve'}),'Mixed assignment approval',['22023'],['invalid_or_inaccessible_reports']);
  requireCheck(reportSnapshot(approvalIds)===approvalBefore,'Mixed approval changed original rows, content or versions.');
  checked(await member.api.rpc('transition_reports_authorized',{p_organization_id:org,p_report_ids:[approvalIds[0]],p_transition:'approve'}),'Permitted approval positive control.');
  requireCheck((await readReport(approvalIds[0]))?.status==='approved'&&(await readReport(approvalIds[1]))?.status==='pending','Positive approval must affect only permitted row.');
  await setMatrixRole(assignedRole);
  const permittedDelete=await seedReport(assigned), forbiddenDelete=await seedReport(unassigned);
  const deleteIds=[permittedDelete.recordId,forbiddenDelete.recordId];
  const deleteBefore=reportSnapshot(deleteIds);
  deny(await member.api.rpc('soft_delete_reports_authorized',{p_organization_id:org,p_report_ids:deleteIds,p_reason:'Synthetic mixed assignment'}),'Mixed assignment deletion',['22023'],['invalid_or_inaccessible_reports']);
  requireCheck(reportSnapshot(deleteIds)===deleteBefore,'Mixed deletion changed original rows, content or versions.');
  checked(await member.api.rpc('soft_delete_reports_authorized',{p_organization_id:org,p_report_ids:[deleteIds[0]],p_reason:'Synthetic permitted deletion'}),'Permitted deletion positive control.');
  requireCheck(sql(`select (deleted_at is not null and retention_until is not null) from public.reports where id='${deleteIds[0]}'`)==='t'&&(await readReport(deleteIds[1]))?.deleted_at===null,'Positive deletion must retain only the permitted row.');
  console.log('PASS: mixed assignment approval/deletion rejected atomically, authorized single-row controls work');

  // For shift mutation, exercise all-scope member against both organization
  // parameters. The foreign owner positively creates and edits the same row.
  await setMatrixRole(allRole);
  const ownShift=checked(await createShift(owner,assigned),'Own shift seed failed.');
  const otherShift=checked(await createShift(outsider,foreign,foreignOrg),'Foreign owner shift seed failed.');
  const shiftSnapshot = id => sql(`select jsonb_build_object(
    'row',(select to_jsonb(s) from public.shifts s where id='${id}'),
    'segments',(select jsonb_agg(to_jsonb(s) order by s.id) from public.shift_segments s where s.shift_id='${id}'),
    'staffs',(select jsonb_agg(to_jsonb(s) order by s.id) from public.shift_segment_staffs s join public.shift_segments g on g.id=s.segment_id where g.shift_id='${id}'),
    'legacyStaffs',(select jsonb_agg(to_jsonb(s) order by s.staff_id) from public.shift_staffs s where s.shift_id='${id}'),
    'notificationState',(select to_jsonb(n) from private.shift_notification_state n where n.shift_id='${id}'),
    'notifications',(select jsonb_agg(to_jsonb(n) order by n.id) from public.notifications n where n.resource_type='shift' and n.resource_id='${id}'),
    'audit',(select jsonb_agg(to_jsonb(a) order by a.id) from public.audit_events a where a.resource_type='shift' and a.resource_id='${id}'))`);
  const ownBefore=shiftSnapshot(ownShift), otherBefore=shiftSnapshot(otherShift);
  deny(await editShift(member,otherShift,assigned,org),'Foreign shift ID in own organization',['P0001'],['shift not found']);
  deny(await editShift(member,otherShift,foreign,foreignOrg),'Foreign shift edit',['P0001'],['shift edit permission required']);
  deny(await removeShift(member,[ownShift,otherShift],org),'Mixed tenant shift deletion',['P0001'],['shift access denied']);
  deny(await removeShift(member,[otherShift],foreignOrg),'Foreign shift deletion',['P0001'],['shift delete permission required']);
  requireCheck(shiftSnapshot(ownShift)===ownBefore&&shiftSnapshot(otherShift)===otherBefore,'Denied shift mutations changed row, segment, staffing, scoped notification or audit state.');
  const foreignEdit=checked(await editShift(outsider,otherShift,foreign,foreignOrg),'Foreign owner edit positive control.');
  requireCheck(foreignEdit.length===1&&foreignEdit[0].id===otherShift&&foreignEdit[0].organization_id===foreignOrg,'Foreign owner edit returned wrong shift.');
  requireCheck(checked(await removeShift(member,[ownShift],org),'Member own shift deletion positive control.')===1,'Member own shift delete must affect one.');
  requireCheck(checked(await removeShift(outsider,[otherShift],foreignOrg),'Foreign owner deletion positive control.')===1,'Foreign owner delete must affect one.');
  requireCheck(sql(`select count(*)=2 and bool_and(deleted_at is not null and retention_until is not null) from public.shifts where id in ('${ownShift}','${otherShift}')`)==='t','Both positive deletes must retain exact rows.');
  console.log('PASS: cross-tenant shift edit/deletion and mixed batch rejected without mutation; genuine owner positive controls work');
  // Actual HTTP RPC waits on a PostgreSQL row lock while a separate SQL
  // transaction holds it. Confirm the exact blocker before changing the clock
  // boundary/revoking the session, then compare all transactional side effects.
  async function reportRace(label, kind, rpc, expected) {
    const actor = await ownerAccount.signIn();
    const seeded = await seedReport(assigned, rpc==='transition_reports_authorized' ? 'pending':'draft');
    const id=seeded.recordId;
    if(rpc==='restore_reports_authorized') checked(await owner.api.rpc('soft_delete_reports_authorized',
      {p_organization_id:org,p_report_ids:[id],p_reason:'Synthetic restore lock baseline'}),'Cannot seed retained report for restore race.');
    sql(`insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at)
      values ('${actor.hash}','${actor.session}','${actor.user}',clock_timestamp(),clock_timestamp()+interval '1 hour')`);
    const snapshot = () => sql(`select jsonb_build_object(
      'row',(select to_jsonb(r) from public.reports r where id='${id}'),
      'body',(select to_jsonb(rv) from public.report_values rv where report_id='${id}'),
      'versions',(select jsonb_agg(to_jsonb(rv) order by rv.version_number) from public.record_versions rv where resource_type='report' and resource_id='${id}'),
      'keys',(select count(*) from public.report_mutation_keys where organization_id='${org}'),
      'audit',(select count(*) from public.audit_events where organization_id='${org}' and resource_id='${id}'))`);
    const before=snapshot();
    const {child,finished}=openSqlLockConnection();
    let output='';
    child.stdout.on('data',chunk=>{output+=chunk;});
    const waitFor = async (predicate, description, budget=5000) => {
      const deadline=Date.now()+budget;
      while(!predicate()) { requireCheck(Date.now()<deadline, `${label}: ${description}`); await delay(25); }
    };
    let pending;
    try {
      child.stdin.write(`BEGIN; SELECT pg_backend_pid(); SELECT id FROM public.reports WHERE id='${id}' FOR UPDATE; SELECT '155_LOCK_HELD';\n`);
      await waitFor(()=>output.includes('155_LOCK_HELD'), 'could not acquire row lock');
      const blocker=Number(output.trim().split(/\r?\n/)[0]);
      requireCheck(Number.isSafeInteger(blocker)&&blocker>0, 'Invalid disposable blocker PID.');
      // The active deadline is set BEFORE the HTTP request, not changed after
      // the request begins. The old transaction clock incorrectly accepts it.
      if (kind==='absolute') sql(`update public.user_session_activity set absolute_expires_at=clock_timestamp()+interval '4 seconds' where auth_session_id='${actor.session}'`);
      if (kind==='idle') sql(`update public.user_session_activity set last_activity=clock_timestamp()-interval '24 hours'+interval '4 seconds' where auth_session_id='${actor.session}'`);
      const args=rpc==='save_report_versioned' ? reportArgs(actor,assigned.client,org,id,seeded.version)
        : rpc==='save_report_atomic_v2' ? Object.fromEntries(Object.entries(reportArgs(actor,assigned.client,org,id)).filter(([name])=>!['p_expected_version','p_idempotency_key'].includes(name)))
        : rpc==='transition_reports_authorized' ? {p_organization_id:org,p_report_ids:[id],p_transition:'approve'}
        : rpc==='restore_reports_authorized' ? {p_organization_id:org,p_report_ids:[id]}
        : {p_organization_id:org,p_report_ids:[id],p_reason:'Synthetic lock wait'};
      pending=actor.api.rpc(rpc,args).then(result=>result);
      await waitFor(()=>sql(`select count(*) from pg_stat_activity a where a.wait_event_type='Lock'
        and ${blocker}=any(pg_blocking_pids(a.pid)) and a.usename='authenticator'`)==='1', 'authenticator did not wait on exact row lock');
      if (kind==='absolute'||kind==='idle') {
        // The actual transaction must begin while the stale transaction clock
        // would still consider the session active.
        const predicate=kind==='absolute'?'u.absolute_expires_at > a.xact_start':"u.last_activity >= a.xact_start-interval '24 hours'";
        requireCheck(sql(`select count(*) from pg_stat_activity a cross join public.user_session_activity u
          where u.auth_session_id='${actor.session}' and a.wait_event_type='Lock'
          and ${blocker}=any(pg_blocking_pids(a.pid)) and a.usename='authenticator' and ${predicate}`) === '1',
          `${label}: waiting transaction began after session deadline.`);
      }
      if (kind==='revoke') {
        // Commit revocation while the HTTP call is still blocked.
        sql(`update public.user_session_activity set revoked_at=clock_timestamp() where auth_session_id='${actor.session}'`);
      } else if (kind==='absolute'||kind==='idle') {
        const condition = kind==='absolute' ? 'absolute_expires_at <= clock_timestamp()' : "last_activity < clock_timestamp()-interval '24 hours'";
        await waitFor(()=>sql(`select (${condition}) from public.user_session_activity where auth_session_id='${actor.session}'`)==='t','server clock did not cross deadline');
      }
      child.stdin.end('COMMIT;\n');
      requireCheck(await finished===0,`${label}: lock transaction did not commit.`);
      const result=await pending;
      if(expected) {
        deny(result,label,expected.codes,expected.messages);
        requireCheck(snapshot()===before,`${label}: denied write changed report/version/receipt/audit.`);
      } else {
        const saved=rpcReceipt(checked(result,`${label}: active write failed.`),label);
        const after=JSON.parse(snapshot()), previous=JSON.parse(before);
        requireCheck(saved.recordId===id && saved.version===seeded.version+1
          && after.row.current_version===saved.version && after.row.current_revision_id===saved.revisionId
          && after.keys===previous.keys+1 && after.audit===previous.audit+1,
          `${label}: active write must persist exactly one revision, receipt and audit event.`);
      }
      console.log(`PASS: ${label} (genuine Auth HTTP, exact committed blocker, transactional poststate)`);
    } finally {
      child.stdin.end(); child.kill();
      await finished;
      if(pending) await pending.catch(()=>{});
    }
  }
  const saveDenial={codes:['P0001'],messages:['authentication_required']};
  await reportRace('active session while waiting','active','save_report_versioned',null);
  await reportRace('absolute expiry while waiting','absolute','save_report_versioned',saveDenial);
  await reportRace('idle expiry while waiting','idle','save_report_atomic_v2',saveDenial);
  await reportRace('committed revocation while waiting','revoke','save_report_versioned',saveDenial);
  await reportRace('committed revocation during approval','revoke','transition_reports_authorized',{codes:['42501'],messages:['permission_denied_or_invalid']});
  await reportRace('committed revocation during deletion','revoke','soft_delete_reports_authorized',{codes:['22023'],messages:['invalid_request']});
  await reportRace('committed revocation during restore','revoke','restore_reports_authorized',{codes:['22023'],messages:['invalid_request']});

  // Membership deletion uses a single freshly seeded synthetic grant. The direct HTTP
  // endpoint verifies its purpose and session; the password ceremony remains the separate browser test.
  const proof=randomUUID();
  const proofHash=createHash('sha256').update(proof).digest('hex');
  sql(`insert into public.reauth_grants(token_hash,user_id,auth_session_id,purpose,expires_at) values ('${proofHash}','${deletionMember.user}','${deletionMember.session}','account_delete',now()+interval '10 minutes')`);
  await expectRows(deletionMember,reportReads,[assigned,unassigned],'Before deletion');
  checked(await deletionMember.api.rpc('request_own_account_deletion',{p_retention_basis:'Synthetic retention basis',p_reauth_token:proof}),'Synthetic deletion request failed.');
  await expectRows(deletionMember,reportReads,[],'Old JWT after deletion request');
  deniedSave(await versioned(deletionMember,reportArgs(deletionMember,assigned.client)),'Old JWT after deletion save');
  await expectSign(deletionMember,false,'Old JWT after deletion request');
  await setMatrixRole(assignedRole);
  checked(await changeRoles([role]), 'Restore original role for subsequent existing membership test.');
  console.log('PASS: role matrix, actual distinct tenant, versioned receipt and direct session guards, and deletion request through local Auth HTTP');

  checked(await owner.api.rpc('account_remove', {
    p_organization_id: org, p_target_id: member.user, p_status: 'active',
  }), 'Active owner could not remove the synthetic member.');
  await expectMemberScope(false, false, 'Membership removed');
  deniedSave(await versioned(member,createReplayInput),'Removed membership receipt replay');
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
