// API integration check for #154. Run only with a newly started disposable
// Supabase stack on this machine, without seed data or a linked remote project.
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { checked, openDisposableSupabase, reportFixtureFailure, requireCheck, syntheticWebp } from './disposable-auth-fixture.mjs';

async function main() {
  const { sql, loopbackFetch, setup, createFixtureAccount } = openDisposableSupabase(154, process.argv[2]);
  const makeFixtureUser = async (label) => (await createFixtureAccount(label)).signIn();
  const owner = await makeFixtureUser('boundary-owner');
  const admin = await makeFixtureUser('boundary-platform-admin');
  const [org, client, report, image, draft] = Array.from({ length: 5 }, () => randomUUID());
  const path = `${org}/${report}/${image}.webp`;
  sql(`
    begin;
    insert into public.organizations(id,name) values ('${org}','Synthetic organization');
    insert into public.profiles(id,name,role) values
      ('${owner.user}','Synthetic owner',null), ('${admin.user}','Synthetic admin','super_admin')
      on conflict (id) do update set name=excluded.name,role=excluded.role;
    insert into public.organization_members(organization_id,user_id,role) values ('${org}','${owner.user}','owner');
    insert into public.staffs(organization_id,user_id,name) values ('${org}','${owner.user}','Synthetic staff');
    insert into public.clients(id,organization_id,name) values ('${client}','${org}','Synthetic client');
    insert into public.reports(id,client_id,helper_id) values ('${report}','${client}','${owner.user}');
    insert into public.report_values(report_id,data) values ('${report}','{"note":"synthetic-boundary"}');
    insert into public.report_images(id,report_id,storage_path) values ('${image}','${report}','${path}');
    insert into public.user_session_activity(session_hash,auth_session_id,user_id,last_activity,absolute_expires_at) values
      ('${owner.hash}','${owner.session}','${owner.user}',now(),now()+interval '1 hour'),
      ('${admin.hash}','${admin.session}','${admin.user}',now(),now()+interval '1 hour');
    commit;
  `);
  // A generated solid-colour 2×2 lossless WebP. Fixture upload uses the
  // disposable setup client only; application writer/rollout is not under test.
  const webp = syntheticWebp();
  checked(await setup.storage.from('report-images').upload(path, webp, { contentType: 'image/webp' }),
    'Synthetic WebP setup failed.');
  const role = checked(await admin.api.from('profiles').select('role').eq('id', admin.user).single(),
    'Positive control: the synthetic admin can read their own role.');
  requireCheck(role.role === 'super_admin', 'Fixture user must be a super-admin.');
  requireCheck(sql(`select count(*) from public.organization_members where user_id='${admin.user}'`) === '0',
    'Fixture administrator must have no organization membership.');

  const reads = [
    ['clients', 'id', client, 'id,name', { id: client, name: 'Synthetic client' }],
    ['reports', 'id', report, 'id,client_id', { id: report, client_id: client }],
    ['report_values', 'report_id', report, 'report_id,data', { report_id: report, data: { note: 'synthetic-boundary' } }],
    ['report_images', 'report_id', report, 'id,storage_path', { id: image, storage_path: path }],
  ];
  for (const [table, column, value, fields, expected] of reads) {
    const rows = checked(await owner.api.from(table).select(fields).eq(column, value), `Owner REST ${table} failed.`);
    requireCheck(rows.length === 1 && Object.entries(expected).every(([key, entry]) =>
      JSON.stringify(rows[0][key]) === JSON.stringify(entry)), `Owner REST ${table} did not return the exact synthetic fixture.`);
    const hidden = checked(await admin.api.from(table).select(fields).eq(column, value), `Admin REST ${table} failed.`);
    requireCheck(hidden.length === 0, `Non-member platform admin must not see ${table} rows.`);
  }
  console.log('PASS: REST owner allow / non-member super-admin deny for clients, reports, values and images');

  const loaded = { p_organization_id: org, p_draft_key: draft };
  const saved = checked(await owner.api.rpc('save_report_autosave_authorized', {
    ...loaded, p_client_id: client, p_report_id: report, p_base_content_revision: 0, p_autosave_revision: 1,
    p_payload: { note: 'synthetic-draft' },
  }), 'Owner draft setup failed.');
  requireCheck(saved?.saved === true, 'Owner must be able to save the synthetic draft.');
  const ownerDraft = checked(await owner.api.rpc('load_report_autosave_authorized', loaded), 'Owner RPC load failed.');
  requireCheck(ownerDraft?.payload?.note === 'synthetic-draft' && ownerDraft.report_id === report,
    'Owner RPC must return the fixture draft.');
  const adminDraft = checked(await admin.api.rpc('load_report_autosave_authorized', loaded), 'Admin RPC response failed.');
  requireCheck(adminDraft === null, 'Non-member platform admin must not read the fixture draft via RPC.');
  console.log('PASS: RPC owner reads draft / non-member super-admin sees no draft');

  const ownerStorage = owner.api.storage.from('report-images');
  const adminStorage = admin.api.storage.from('report-images');
  const signed = checked(await ownerStorage.createSignedUrl(path, 300), 'Owner image signing failed.');
  const downloaded = await loopbackFetch(signed.signedUrl);
  requireCheck(downloaded.ok && Buffer.from(await downloaded.arrayBuffer()).equals(webp),
    'Owner signed URL must return the original fixture bytes.');
  const rejected = await adminStorage.createSignedUrl(path, 300);
  requireCheck(rejected.data === null && [400, 403, 404].includes(Number(rejected.error?.statusCode)),
    'Non-member platform admin must receive a Storage denial and no signed URL.');
  console.log('PASS: Storage owner signs/downloads exact WebP bytes / non-member super-admin cannot sign');

  // Separate test uses a short lifetime; this does not wait five minutes or
  // establish the behaviour of a signed URL after any real account changes.
  const short = checked(await ownerStorage.createSignedUrl(path, 4), 'Short-lived owner signing failed.');
  const beforeExpiry = await loopbackFetch(short.signedUrl, { cache: 'no-store' });
  requireCheck(beforeExpiry.ok && Buffer.from(await beforeExpiry.arrayBuffer()).equals(webp),
    'The short-lived URL must fetch the fixture before expiry.');
  await delay(5_000);
  const afterExpiry = await loopbackFetch(short.signedUrl, { cache: 'no-store' });
  requireCheck([400, 403, 404].includes(afterExpiry.status), 'The same short-lived URL must expire.');
  console.log('PASS: test signed URL works before and is denied after the 4-second lifetime');
}

main().catch(reportFixtureFailure);
