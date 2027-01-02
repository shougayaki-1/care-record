import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { adapters, outcomeQueue, rpcCalls } from './fixtures/mcp-form-sdk.mjs';

const organization = '00000000-0000-4000-8000-000000000001';
const workspace = { id: organization, name: '合成事業所' };
const nonMember = { id: '00000000-0000-0000-0000-000000000002', name: '別の合成事業所' };
const workspaceCall = ['list_mcp_workspaces'];
const staffCall = ['get_mcp_self_staff_names', { p_organization_id: organization }];
const connectionError = '処理できませんでした。接続状態を確認し、必要なら再接続してください。';

test('tracked form and workspace entries distinguish a denied or unavailable read', async t => {
  const sdk = new URL('./fixtures/mcp-form-sdk.mjs', import.meta.url).href;
  const replacements = new Map([
    ['jsr:@supabase/functions-js/edge-runtime.d.ts', new URL('./fixtures/deno-types.mjs', import.meta.url).href],
    ['npm:@modelcontextprotocol/server@^2.0.0', sdk],
    ['npm:@supabase/server@^1.6.0', sdk],
    ['npm:zod@^4.3.6', import.meta.resolve('zod')],
  ]);
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (replacements.has(specifier)) return { shortCircuit: true, url: replacements.get(specifier) };
      assert.doesNotMatch(specifier, /^(npm:|jsr:|https?:)/);
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hook.deregister());
  t.mock.method(globalThis, 'fetch', () => { throw new Error('synthetic_network_forbidden'); });
  t.mock.method(console, 'info', () => {});
  let handle;
  const priorDeno = Object.getOwnPropertyDescriptor(globalThis, 'Deno');
  Object.defineProperty(globalThis, 'Deno', { configurable: true, value: {
    env: { get: key => { assert.equal(key, 'APP_ORIGIN'); return 'https://fixture.invalid'; } },
    serve: handler => { assert.equal(handle, undefined); handle = handler; },
  } });
  t.after(() => {
    if (priorDeno) Object.defineProperty(globalThis, 'Deno', priorDeno);
    else delete globalThis.Deno;
  });

  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.deepEqual(adapters, ['user', 'oauth']);

  function invoke(outcomes, name = 'get_record_form', args = { organization_id: organization }) {
    assert.equal(outcomeQueue.length, 0);
    outcomeQueue.push(...outcomes);
    return handle(new Request('https://fixture.invalid/mcp', {
      method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name, arguments: args } }),
    }));
  }
  async function reject(outcomes, message) {
    const before = rpcCalls.length;
    await assert.rejects(invoke(outcomes), { message });
    assert.deepEqual(rpcCalls.slice(before), outcomes.length === 1 ? [workspaceCall] : [workspaceCall, staffCall]);
    assert.equal(outcomeQueue.length, 0);
  }

  await t.test('public manual guidance reuses published content without RPC or query echo', async () => {
    const before = rpcCalls.length;
    for (const [query, guide, path] of [
      ['先月の記録が出ない', 'past', '/app/reports'],
      ['MCPで承認案が出ない', 'mcp-approval-help', '/app/settings?tab=ai&feature=report-transition'],
      ['規程条件の設定先', 'work-payroll-setting-help', '/app/attendance-v2/settings'],
      ['担当スタッフの交通費を変更したい', 'client-assignment-help', '/app/clients'],
      ['AIの担当候補を確認', 'client-assignment-help', '/app/clients'],
      ['職員のロールを変更したい', 'account-role-help', '/app/accounts'],
      ['未承認記録を毎週通知したい', 'business-alert-help', '/app/profile'],
      ['給与明細を公開したい', 'payroll-release-help', '/app/attendance-v2/payroll'],
    ]) {
      const { result } = await (await invoke([], 'search_manual', { query })).json();
      const output = result.structuredContent;
      assert.equal(output.source, 'public-manual');
      assert.equal(output.current_state, 'unverified');
      assert.equal(output.guides[0].guide_id, guide);
      assert.ok(output.guides[0].web_links.some(link => link.url === 'https://fixture.invalid' + path));
      assert.equal(output.guides[0].manual_url, `https://fixture.invalid/manual#${guide}/1`);
      assert.deepEqual(JSON.parse(result.content[0].text), output);
      if (guide === 'mcp-approval-help') {
        assert.deepEqual(output.guides[0].suggested_check, { tool: 'get_workspace_capabilities', purpose: 'record_review' });
        assert.ok(output.guides[0].web_links.some(link => link.url === 'https://fixture.invalid/app/reports?status=unapproved'));
      }
    }
    const { result } = await (await invoke([], 'search_manual', { query: 'synthetic-unknown-person-xyz' })).json();
    assert.equal(result.structuredContent.guides.length, 0);
    assert.equal(result.structuredContent.match_status, 'no_match');
    assert.doesNotMatch(result.content[0].text, /synthetic-unknown-person-xyz/);
    for (const [screen_id, expected] of [['settings.ai', 'mcp-approval-help'], ['settings.attendance', 'work-payroll-setting-help']]) {
      const { result: { structuredContent } } = await (await invoke([], 'search_manual', { query: screen_id })).json();
      assert.deepEqual(structuredContent.guides.map(guide => guide.guide_id), [expected]);
    }
    for (const [query, guideId, path] of [['接続済みAIアプリ', 'mcp-approval-help', '/app/ai-connections'], ['職員詳細', 'work-payroll-setting-help', '/app/staff']]) {
      const { result: { structuredContent } } = await (await invoke([], 'search_manual', { query })).json();
      const guide = structuredContent.guides.find(item => item.guide_id === guideId);
      assert.ok(guide?.web_links.some(link => link.url === 'https://fixture.invalid' + path));
    }
    await assert.rejects(invoke([], 'search_manual', { query: ' ' }), { name: 'ZodError' });
    await assert.rejects(invoke([], 'search_manual', {}), { name: 'ZodError' });
    await assert.rejects(invoke([], 'search_manual', { query: 'x', screen_id: 'settings.ai' }), { name: 'ZodError' });
    await assert.rejects(invoke([], 'search_manual', { query: 'MCP', organization_id: organization }), { name: 'ZodError' });
    assert.equal(rpcCalls.length, before);
  });

  await t.test('person search failure explains feature condition without exposing provider errors or requiring reconnection', async () => {
    for (const response of [{error:{message:'private_marker'}},{reject:'private_marker'}]) {
      await assert.rejects(invoke([response],'search_people',{organization_id:organization,kind:'staff',name:'合成職員'}), error => {
        assert.match(error.message,/利用者・スタッフ検索/);
        assert.match(error.message,/接続が失敗している場合だけ/);
        assert.doesNotMatch(error.message,/private_marker/);
        return true;
      });
      assert.equal(outcomeQueue.length,0);
    }
  });
  await t.test('a valid membership still permits exactly the own-staff hint lookup and publishes the same form', async () => {
    for (const names of [['合成職員'], null]) {
      const before = rpcCalls.length;
      const response = await invoke([{ data: [nonMember, workspace] }, { data: names }]);
      const { result } = await response.json();
      assert.deepEqual(rpcCalls.slice(before), [workspaceCall, staffCall]);
      assert.deepEqual(result.structuredContent.self_staff_names, names ?? []);
      assert.ok(result.structuredContent.form.length && result.structuredContent.expected_inputs.length);
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    }
  });
  await t.test('missing membership remains a specific denial with no staff lookup', async () => {
    for (const data of [[nonMember], [], null]) {
      await reject([{ data }], 'この事業所へのアクセス権がありません');
    }
  });
  await t.test('invalid workspace results and transport failures stop before staff lookup', async () => {
    for (const reply of [{ data: {} }, { data: [null, workspace] }, { data: [{ id: organization }] },
      { data: [{ id: 'invalid-id', name: '不正な形式' }, workspace] },
      { reject: 'synthetic_workspace_detail' }, { error: { message: 'synthetic_workspace_error' } }]) {
      await reject([reply], connectionError);
    }
  });
  await t.test('invalid own-staff hint results and transport failures do not produce a successful form', async () => {
    for (const reply of [{ data: {} }, { data: [null] }, { reject: 'synthetic_staff_detail' },
      { error: { message: 'synthetic_staff_error' } }]) {
      await reject([{ data: [workspace] }, reply], connectionError);
    }
  });
  await t.test('capability checks reveal no other workspace, never infer a feature approval, and do not query feature controls', async () => {
    async function capability(purpose, outcomes, expectedStatus, expectedCalls, failedRead = false) {
      const before = rpcCalls.length;
      const response = await invoke(outcomes, 'get_workspace_capabilities', { organization_id: organization, purpose });
      const { result } = await response.json();
      assert.equal(result.structuredContent.status, expectedStatus);
      assert.equal(result.structuredContent.purpose, purpose);
      assert.equal(result.isError === true, failedRead);
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
      assert.deepEqual(rpcCalls.slice(before), expectedCalls);
      assert.equal(outcomeQueue.length, 0);
      assert.doesNotMatch(JSON.stringify(result), /合成事業所|別の合成事業所|private_marker/);
      return result.structuredContent;
    }
    const unavailable = await capability('payroll', [{ data: [nonMember] }], 'unavailable', [workspaceCall]);
    const absent = await capability('payroll', [{ data: [] }], 'unavailable', [workspaceCall]);
    assert.deepEqual(unavailable, absent);
    assert.equal(unavailable.web_url, 'https://fixture.invalid/app/profile');
    assert.doesNotMatch(unavailable.message, /照会許可/);
    const switchInstruction = /選択した事業所に切り替えてから確認/;
    const selected = await capability('workspace', [{ data: [workspace] }], 'available', [workspaceCall]);
    assert.match(selected.message, switchInstruction);
    const paths = {
      record_import: '/app/record', record_review: '/app/reports', shifts: '/app/shifts/manage',
      attendance: '/app/attendance-v2/me/connector', payroll: '/app/attendance-v2/me/connector', statistics: '/app/statistics',
    };
    for (const [purpose, path] of Object.entries(paths)) {
      const guidance = await capability(purpose, [{ data: [workspace] }], 'unverified', [workspaceCall]);
      assert.equal(guidance.web_url, 'https://fixture.invalid' + path);
      assert.match(guidance.message, switchInstruction);
      if (purpose === 'attendance' || purpose === 'payroll') {
        assert.match(guidance.message, /勤怠・給与データの照会許可/);
        assert.match(guidance.message, /接続先・資料・許可の期限/);
        assert.match(guidance.message, /全明細の参照を許可するものではありません/);
      }
    }
    for (const reply of [{ data: null }, { data: [workspace, workspace] }, { data: [workspace, null] },
      { reject: 'private_marker' }, { error: { code: '42501', message: 'private_marker' } }]) {
      await capability('workspace', [reply], 'unverified', [workspaceCall], true);
    }
    for (const [purpose, tool, path] of [
      ['attendance','read_my_work_overview','/app/attendance-v2/me/connector'],
      ['payroll','read_my_work_overview','/app/attendance-v2/me/connector'],
      ['own_work','read_my_work_overview','/app/attendance-v2/me/connector'],
      ['admin_attendance','read_admin_attendance','/app/attendance-v2/me/connector'],
      ['payroll_target','read_payroll_target_status','/app/attendance-v2/payroll'],
      ['attendance_material','get_attendance_review','/app/attendance-v2/me/connector'],
      ['client_assignments','prepare_client_assignments','/app/clients'],
      ['account_roles','prepare_role_update','/app/accounts'],
    ]) {
      const guidance=await capability(purpose,[{data:[workspace]}],'unverified',[workspaceCall]);
      assert.equal(guidance.suggested_tool,tool);
      assert.equal(guidance.web_url,'https://fixture.invalid'+path);
      if(purpose==='payroll_target')assert.match(guidance.message,/consent_url/);
    }
    const alertsCall = ['get_mcp_business_alert_status', { p_organization_id: organization }];
    for (const enabled of [true, false]) {
      const guidance = await capability('business_alerts', [{ data: [workspace] },
        { data: { enabled, frequency: 'daily', pending_reports: false, unassigned_shifts: false } }],
      'available', [workspaceCall, alertsCall]);
      assert.equal(guidance.web_url, 'https://fixture.invalid/app/profile');
      assert.match(guidance.message, switchInstruction);
    }
    const failedAlert = await capability('business_alerts', [{ data: [workspace] }, { error: { message: 'private_marker' } }],
      'unverified', [workspaceCall, alertsCall], true);
    assert.match(failedAlert.message, switchInstruction);
    await capability('business_alerts', [{ data: [workspace] }, { data: null }],
      'unverified', [workspaceCall, alertsCall], true);
    const before = rpcCalls.length;
    await assert.rejects(invoke([], 'get_workspace_capabilities', { organization_id: organization, purpose: 'arbitrary' }), { name: 'ZodError' });
    await assert.rejects(invoke([], 'get_workspace_capabilities', { organization_id: organization, purpose: 'workspace', extra: true }), { name: 'ZodError' });
    assert.equal(rpcCalls.length, before);
  });
  await t.test('workspace records use the same public fields and order through the registered read', async () => {
    for (const [data, workspaces] of [
      [[{ ...nonMember, metadata: 'must not be returned' }, workspace], [nonMember, workspace]],
      [[], []],
      [null, []],
    ]) {
      const before = rpcCalls.length;
      const reply = await invoke([{ data }], 'list_workspaces', {});
      assert.equal(reply.status, 200);
      const { result } = await reply.json();
      assert.deepEqual(rpcCalls.slice(before), [workspaceCall]);
      assert.deepEqual(result.structuredContent, { workspaces });
      assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify({ workspaces }) }]);
    }
  });
  await t.test('invalid identifier, duplicate workspace and failed lookup do not look like a successful empty list', async () => {
    const alpha = { ...workspace, id: '00000000-0000-4000-8000-00000000000a' };
    for (const failure of [
      { data: [workspace, { ...nonMember, id: 'invalid-organization' }] },
      { data: [alpha, { ...alpha, id: alpha.id.toUpperCase(), name: '不一致の合成名' }] },
      { data: [{ ...workspace, name: null }] }, { data: {} }, {}, { reject: 'synthetic_transport_error' },
      { data: [workspace], error: { message: 'synthetic_rpc_error' } },
    ]) {
      const before = rpcCalls.length;
      await assert.rejects(invoke([failure], 'list_workspaces', {}), { message: connectionError });
      assert.deepEqual(rpcCalls.slice(before), [workspaceCall]);
    }
    const before = rpcCalls.length;
    const next = await invoke([{ data: [workspace] }], 'list_workspaces', {});
    const { result } = await next.json();
    assert.deepEqual(result.structuredContent, { workspaces: [workspace] });
    assert.deepEqual(rpcCalls.slice(before), [workspaceCall]);
  });
  await t.test('a different UUID still denies before staff lookup and an invalid UUID performs no lookup', async () => {
    const before = rpcCalls.length;
    await assert.rejects(invoke([{ data: [workspace] }], 'get_record_form',
      { organization_id: 'a0000000-0000-4000-8000-00000000000F' }),
    { message: 'この事業所へのアクセス権がありません' });
    assert.deepEqual(rpcCalls.slice(before), [workspaceCall]);
    await assert.rejects(invoke([], 'get_record_form', { organization_id: 'not-a-uuid' }), { name: 'ZodError' });
    assert.deepEqual(rpcCalls.slice(before), [workspaceCall]);
    assert.equal(outcomeQueue.length, 0);
  });
  await t.test('either UUID letter case reaches the same authorized form and canonical staff lookup', async () => {
    const id = 'a0000000-0000-4000-8000-00000000000f';
    const member = { ...workspace, id };
    const alphaStaffCall = ['get_mcp_self_staff_names', { p_organization_id: id }];
    const names = ['合成職員'];
    let expected;
    for (const [workspaceId, requestId] of [[id, id], [id, id.toUpperCase()], [id.toUpperCase(), id]]) {
      const before = rpcCalls.length;
      const response = await invoke([{ data: [{ ...member, id: workspaceId }] }, { data: names }],
        'get_record_form', { organization_id: requestId });
      const { result } = await response.json();
      assert.deepEqual(rpcCalls.slice(before), [workspaceCall, alphaStaffCall]);
      assert.deepEqual(result.structuredContent.self_staff_names, names);
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
      expected ??= result;
      assert.deepEqual(result, expected);
    }
  });

  for (const tool of ['submit_record_candidate', 'submit_record_candidates_batch']) {
    await t.test(tool + ' uses the same workspace UUID as the form when asking for clarification', async () => {
      const id = 'a0000000-0000-4000-8000-00000000000f';
      const record = {
        meta: { date: '2026-12-12', start_at: '09:15', end_at: '10:30', client_name: null, helper_names: ['合成職員'] },
        values: {},
      };
      const payload = tool === 'submit_record_candidate' ? { record } : { items: [{ request_id: organization, record }] };
      const args = { organization_id: id.toUpperCase(), ...payload };
      const valid = { ...workspace, id };
      // For the batch rejection cases use a submission-ready item: a partial
      // membership match must not even attempt the write RPC.
      const rejectedArgs = tool === 'submit_record_candidate' ? args
        : { organization_id: args.organization_id, items: [{ request_id: organization, record, send_anyway: true }] };
      for (const failure of [
        { data: [nonMember] }, { data: [] }, { data: null }, {}, { data: [valid], error: { code: '42501' } },
        { reject: 'private-transport-detail' }, { data: valid }, { data: [valid, null] },
        { data: [valid, { ...nonMember, name: null }] }, { data: [{ ...nonMember, id: 'bad' }, valid] },
        { data: [valid, { ...valid, id: id.toUpperCase() }] },
      ]) {
        const before = rpcCalls.length;
        await assert.rejects(invoke([failure], tool, rejectedArgs), { message: connectionError });
        assert.deepEqual(rpcCalls.slice(before), [workspaceCall]);
        assert.equal(outcomeQueue.length, 0);
      }
      let expected;
      for (const [member, requested] of [[id, id], [id, id.toUpperCase()], [id.toUpperCase(), id]]) {
        const before = rpcCalls.length;
        const reply = await invoke([{ data: [nonMember, { ...workspace, id: member }] }], tool, { ...args, organization_id: requested });
        const { result } = await reply.json();
        assert.deepEqual(rpcCalls.slice(before), [workspaceCall]);
        const item = tool === 'submit_record_candidate' ? result.structuredContent : result.structuredContent.items[0];
        assert.equal(item.status, 'needs_clarification');
        assert.ok(item.questions.some(question => question.field_id === 'client_name'));
        assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
        expected ??= result;
        assert.deepEqual(result, expected);
      }
    });
  }

});
