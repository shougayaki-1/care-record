import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { adapters, outcomeQueue, rpcCalls } from './fixtures/mcp-record-workflow-sdk.mjs';
import { recordWorkflowGuidance, editProposalReviewUrl, recordEntryGuidance } from '../../supabase/functions/_shared/mcp-record-workflow.ts';

const org = '00000000-0000-4000-8000-000000000001';
const report = '00000000-0000-4000-8000-000000000002';
const client = '00000000-0000-4000-8000-000000000003';
const proposal = '00000000-0000-4000-8000-000000000004';
const origin = 'https://fixture.invalid';
const args = { organization_id: org, record_id: report };

test('record handoff selects only an authorized result identity and a configured HTTPS origin', () => {
  assert.equal(recordWorkflowGuidance({ id: client, client_id: report }, report, origin), null);
  assert.equal(recordWorkflowGuidance(null, report, origin), null);
  assert.equal(recordWorkflowGuidance({ id: report, client_id: 'invalid' }, report, origin), null);
  for (const bad of ['http://fixture.invalid', 'https://fixture.invalid/path', 'https://user@fixture.invalid', 'https://fixture.invalid?q=x']) {
    assert.equal(recordEntryGuidance(bad).web_url, null);
    assert.equal(recordWorkflowGuidance({ id: report, client_id: client }, report, bad).web_url, null);
    assert.equal(editProposalReviewUrl({ status: 'confirmation_required', proposal_id: proposal }, bad), null);
  }
  assert.equal(editProposalReviewUrl({ status: 'confirmation_required', proposal_id: '../other' }, origin), null);
});

test('record workflow entry uses existing RPCs and truthful state receipts', async t => {
  const sdk = new URL('./fixtures/mcp-record-workflow-sdk.mjs', import.meta.url).href;
  const replacements = new Map([
    ['jsr:@supabase/functions-js/edge-runtime.d.ts', new URL('./fixtures/deno-types.mjs', import.meta.url).href],
    ['npm:@modelcontextprotocol/server@^2.0.0', sdk],
    ['npm:@supabase/server@^1.6.0', sdk],
    ['npm:zod@^4.3.6', import.meta.resolve('zod')],
  ]);
  const hook = registerHooks({ resolve(specifier, context, nextResolve) {
    if (replacements.has(specifier)) return { shortCircuit: true, url: replacements.get(specifier) };
    assert.doesNotMatch(specifier, /^(npm:|jsr:|https?:)/);
    return nextResolve(specifier, context);
  } });
  t.after(() => hook.deregister());
  t.mock.method(globalThis, 'fetch', () => { throw new Error('synthetic_network_forbidden'); });
  t.mock.method(console, 'info', () => {});
  let handle;
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'Deno');
  Object.defineProperty(globalThis, 'Deno', { configurable: true, value: {
    env: { get: key => { assert.equal(key, 'APP_ORIGIN'); return origin; } },
    serve: handler => { assert.equal(handle, undefined); handle = handler; },
  } });
  t.after(() => { if (prior) Object.defineProperty(globalThis, 'Deno', prior); else delete globalThis.Deno; });
  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.deepEqual(adapters, ['user', 'oauth']);
  async function call(name, input, ...outcomes) {
    assert.equal(outcomeQueue.length, 0);
    outcomeQueue.push(...outcomes);
    const response = await handle(new Request(origin + '/mcp', { method: 'POST', body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input },
    }) }));
    const { result } = await response.json();
    assert.deepEqual(result.structuredContent, JSON.parse(result.content[0].text));
    assert.equal(outcomeQueue.length, 0);
    return result.structuredContent;
  }
  const form = await call('get_record_form', { organization_id: org }, { data: [{ id: org, name: '合成' }] }, { data: [] });
  assert.equal(form.record_creation.web_url, origin + '/app/record');
  assert.match(form.record_creation.message, /利用者固有の正式記録フォームではありません/);
  const custom = { id: 'note', label: '合成備考', type: 'text', required: true, hasDetail: true, detailLabel: '合成補足', internal: 'not exposed' };
  const selected = { organization_id: org, client_id: client };
  const customResult = await call('get_record_form', selected, { data: { client_id: client, schema: [custom, {id:'travel_time', label:'時間',type:'time',required:false}] } });
  assert.deepEqual(customResult.form, [{ id: 'note', label: '合成備考', type: 'text', required: true, hasDetail: true, detailLabel: '合成補足' }]);
  assert.equal(customResult.source, 'client');
  assert.equal(customResult.formal_write_supported, false);
  assert.equal(customResult.web_url, origin + '/app/record/' + client);
  assert.deepEqual(rpcCalls.at(-1), ['get_mcp_record_form', {p_org:org,p_client:client}]);
  const defaults = await call('get_record_form', selected, { data: { client_id: client, schema: null } });
  assert.equal(defaults.source, 'default');
  assert.ok(defaults.form.length > 0);
  const empty = await call('get_record_form', selected, { data: { client_id: client, schema: [] } });
  assert.equal(empty.source, 'client');
  assert.deepEqual(empty.form, []);
  for (const outcome of [{data:null},{data:{client_id:report,schema:null}},{data:{client_id:client,schema:[custom,custom]}},{data:{client_id:client,schema:[{...custom,type:'unsupported'}]}},{error:{message:'synthetic_sensitive'}},{reject:'synthetic_sensitive'}]) {
    await assert.rejects(call('get_record_form', selected, outcome), /既定フォームで代用しない/);
    assert.equal(outcomeQueue.length,0);
  }
  for (const [status, next] of [['draft','edit_or_submit_draft'], ['pending','web_review_or_edit'], ['remanded','web_correct_and_resubmit'], ['approved','propose_correction'], ['unknown','web_check_status']]) {
    const record = { id: report, client_id: client, status, current_version: 3, values: { field: 'synthetic' } };
    const out = await call('get_record', args, { data: record });
    assert.deepEqual(out.record, record);
    assert.equal(out.workflow.next, next);
    if(['draft','pending','remanded'].includes(status))assert.match(out.workflow.message,/prepare_record_prefill/);
    if(status==='approved')assert.doesNotMatch(out.workflow.message,/prepare_record_prefill/);
    assert.equal(out.workflow.web_url, origin + '/app/record/' + client + '?reportId=' + report);
  }
  assert.deepEqual((await call('get_record', args, { data: null })), { record: null, workflow: null });
  const template = { record_id: report, current_version: 3, status: 'draft', values: { field: 'synthetic' }, references: { form_schema: [] } };
  assert.deepEqual(await call('get_record_edit_template',args,{data:template}), { template });
  const edit = { ...args, expected_version: 3, values: { field: 'changed' }, reason: '合成' };
  const handoff = await call('prepare_record_edit', edit, { data: { status: 'confirmation_required', proposal_id: proposal } });
  assert.equal(handoff.review_url, origin + '/app/mcp-record-edit/' + proposal);
  assert.match(handoff.message,/まだ変更されていません/);
  assert.deepEqual(rpcCalls.at(-1), ['prepare_mcp_record_edit', { p_org: org, p_report: report, p_expected_version: 3, p_values: edit.values, p_reason: edit.reason, p_changes: {} }]);
  const receiptArgs = { organization_id: org, proposal_id: proposal };
  for (const [status, label] of [['confirmation_required', /本人確認待ち/], ['updated', /正式提出されたことを意味しません/], ['correction_proposed', /原本の修正完了ではありません/], ['changed', /記録が変わりました/], ['expired', /期限が切れました/], [null,/結果を確認できません/]]) {
    const data = status ? { status } : null;
    const got = await call('get_record_edit_result', receiptArgs, { data });
    assert.deepEqual(got.result, data);
    assert.match(got.message, label);
  }
  const before = rpcCalls.length;
  await assert.rejects(call('prepare_record_edit', edit, { reject: 'synthetic_sensitive_transport' }), /自動で再作成せず/);
  assert.equal(rpcCalls.length, before+1);
  assert.equal(outcomeQueue.length,0);
});
