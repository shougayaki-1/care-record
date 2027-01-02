import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkMcpContract, validateToolContract } from './check-mcp-contract.mjs';

const endpoint = 'https://xhvvfovvlqzlkirpjocv.supabase.co/functions/v1/care-record-mcp';
const token = 'synthetic-token';
function contract() {
  const organization = { type: 'string', format: 'uuid' };
  return ['prepare_work_action_prefill','read_work_receipt','prepare_role_update','propose_shift_create_segments','get_shift_update_batch_result','prepare_payroll_operation','get_payroll_operation_receipt','prepare_record_prefill', 'prepare_internal_work_prefill', 'prepare_client_assignments', 'prepare_business_alert_preferences', 'review_supplied_policy', 'draft_shift_patterns', 'prepare_form_document_candidate', 'read_admin_attendance', 'read_payroll_target_status', 'read_my_work_overview', 'review_import_candidates', 'get_my_dashboard', 'search_manual', 'get_workspace_capabilities', 'get_business_alert_status', 'get_master_edit_result', 'prepare_master_edit', 'find_import_shift_candidates', 'submit_record_candidates_batch', 'prepare_record_transition_batch', 'get_record_transition_batch_result', 'prepare_record_transition', 'get_record_transition_result', 'get_record_edit_template', 'prepare_record_edit', 'get_record_edit_result', 'propose_shift_create', 'get_shift_create_result', 'get_shift_update_template', 'prepare_shift_update', 'prepare_shift_updates_batch', 'get_shift_update_result', 'get_monthly_statistics', 'list_billing_unrecorded_shifts', 'review_billing_records', 'check_record_quality', 'list_workspaces', 'get_record_form', 'submit_record_candidate', 'list_shifts', 'get_shift', 'search_people', 'list_records', 'get_record', 'list_approval_queue', 'list_staff_availability', 'propose_shift_change', 'prepare_shift_cancel', 'get_shift_cancel_result', 'get_attendance_review'].map(name => ({
    name, ...(name === 'get_monthly_statistics' ? { _meta: { ui: { resourceUri: 'ui://carerecord/monthly-statistics-v1.html' } } } : {}), ...(name === 'get_my_dashboard' ? { _meta: { ui: { resourceUri: 'ui://carerecord/my-overview-v1.html' } } } : {}), ...(name === 'list_approval_queue' ? { _meta: { ui: { resourceUri: 'ui://carerecord/approval-queue-v1.html' } } } : {}), annotations: { readOnlyHint: !['submit_record_candidate', 'submit_record_candidates_batch', 'prepare_master_edit', 'prepare_record_transition_batch', 'prepare_record_transition', 'prepare_record_edit', 'prepare_shift_update', 'prepare_shift_updates_batch', 'prepare_shift_cancel', 'propose_shift_create','propose_shift_create_segments'].includes(name), openWorldHint: false, destructiveHint: false },
    inputSchema: name === 'get_attendance_review' ? {
      type: 'object', additionalProperties: false, required: ['organization_id', 'purpose', 'resource_id'],
      properties: { organization_id: organization, resource_id: organization,
        purpose: { enum: ['own-payroll', 'rate-proposal', 'aggregate', 'leave-plan', 'shift-alternative'] } },
    } : name === 'read_my_work_overview' ? {
      type: 'object', additionalProperties: false, required: ['organization_id', 'start', 'end', 'section'],
      properties: { organization_id: organization, start: { type: 'string', format: 'date' }, end: { type: 'string', format: 'date' }, section: { enum: ['schedule', 'records', 'attendance', 'statements'] } },
    } : name === 'review_import_candidates' ? {
      type: 'object', required: ['organization_id'], additionalProperties: false,
      properties: { organization_id: organization, candidate_id: organization,
        limit: { type: 'integer', minimum: 1, maximum: 50 }, offset: { type: 'integer', minimum: 0, maximum: 10000 } },
    } : name === 'get_my_dashboard' ? {
      type: 'object', additionalProperties: false, required: ['organization_id'], properties: { organization_id: organization, own_payroll_resource_id: organization, day: { type: 'string', format: 'date' } },
    } : name === 'search_manual' ? {
      type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string', maxLength: 200, pattern: '\\S' } },
    } : name === 'get_workspace_capabilities' ? {
      type: 'object', additionalProperties: false, required: ['organization_id', 'purpose'],
      properties: { organization_id: organization, purpose: { enum: ['workspace', 'record_import', 'record_review', 'shifts', 'attendance', 'payroll', 'statistics', 'business_alerts', 'own_work', 'admin_attendance', 'payroll_target', 'attendance_material', 'client_assignments', 'account_roles'] } },
    } : name === 'list_workspaces' ? { type: 'object', properties: {} } : {
      type: 'object', required: name === 'get_business_alert_status' ? ['organization_id'] : name === 'prepare_master_edit' ? ['organization_id', 'kind', 'target_id', 'changes'] : name === 'get_master_edit_result' ? ['organization_id', 'proposal_id'] : name === 'submit_record_candidates_batch' ? ['organization_id', 'items'] : name === 'find_import_shift_candidates' ? ['organization_id', 'client_id', 'start_at', 'end_at'] : name === 'prepare_record_transition_batch' ? ['organization_id', 'records', 'transition'] : name === 'get_record_transition_batch_result' ? ['organization_id', 'batch_id'] : name === 'prepare_record_transition' ? ['organization_id', 'record_id', 'expected_version', 'transition'] : name === 'get_record_transition_result' ? ['organization_id', 'proposal_id'] : name === 'prepare_record_edit' ? ['organization_id', 'record_id', 'expected_version', 'values', 'reason'] : name === 'get_record_edit_result' ? ['organization_id', 'proposal_id'] : name === 'prepare_shift_cancel' ? ['organization_id', 'shift_id', 'operation', 'reason'] : name === 'get_shift_cancel_result' ? ['organization_id', 'proposal_id'] : name === 'propose_shift_create' ? ['organization_id', 'client_id', 'staff_id', 'start_at', 'end_at'] : name === 'get_shift_create_result' ? ['organization_id', 'proposal_id'] : name === 'prepare_shift_updates_batch' ? ['organization_id', 'items'] : name === 'prepare_shift_update' ? ['organization_id', 'shift_id', 'start_at', 'end_at', 'segments'] : name === 'get_shift_update_result' ? ['organization_id', 'proposal_id'] : name === 'get_monthly_statistics' ? ['organization_id', 'month'] : name === 'propose_shift_change' ? ['organization_id', 'shift_id', 'staff_id', 'start_at', 'end_at'] : name === 'list_staff_availability' ? ['organization_id', 'start_at', 'end_at'] : name === 'search_people' ? ['organization_id', 'kind', 'name'] : name === 'get_record_form' ? ['organization_id'] : ['list_shifts', 'list_records', 'list_approval_queue', 'review_billing_records', 'list_billing_unrecorded_shifts'].includes(name) ? ['organization_id', 'start_date', 'end_date'] : ['get_record', 'get_record_edit_template', 'check_record_quality'].includes(name) ? ['organization_id', 'record_id'] : ['get_shift', 'get_shift_update_template'].includes(name) ? ['organization_id', 'shift_id'] : ['organization_id', 'record'],
      properties: { organization_id: organization, ...(name === 'prepare_master_edit' ? { kind: { enum: ['client', 'staff'] }, target_id: organization, changes: { type: 'object', additionalProperties: false } } : {}), ...(name === 'get_master_edit_result' ? { proposal_id: organization } : {}), ...(name === 'submit_record_candidates_batch' ? { items: { type: 'array', minItems: 1, maxItems: 10, items: { properties: { request_id: organization }, required: ['request_id'] } } } : {}), ...(name === 'find_import_shift_candidates' ? { client_id: organization, start_at: { type: 'string', format: 'date-time' }, end_at: { type: 'string', format: 'date-time' } } : {}), ...(name === 'prepare_record_transition_batch' ? { records: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', properties: { record_id: organization, expected_version: { type: 'integer' } }, required: ['record_id', 'expected_version'] } }, transition: { enum: ['approve', 'remand'] } } : {}), ...(name === 'get_record_transition_batch_result' ? { batch_id: organization } : {}), ...(name === 'prepare_record_transition' ? { record_id: organization, expected_version: { type: 'integer' }, transition: { enum: ['approve', 'remand'] }, reason: { type: 'string', maxLength: 500 } } : {}), ...(name === 'get_record_transition_result' ? { proposal_id: organization } : {}), ...(name === 'prepare_record_edit' ? { record_id: organization, expected_version: { type: 'integer' }, values: { type: 'object' }, changes: { type: 'object', additionalProperties: false }, reason: { type: 'string', maxLength: 500 } } : {}), ...(name === 'get_record_edit_result' ? { proposal_id: organization } : {}), ...(name === 'prepare_shift_cancel' ? { shift_id: organization, operation: { enum: ['cancel', 'soft_delete','restore'] }, reason: { type: 'string', maxLength: 500 } } : {}), ...(name === 'get_shift_cancel_result' ? { proposal_id: organization } : {}), ...(name === 'propose_shift_create' ? { client_id: organization, staff_id: organization, start_at: { type: 'string', format: 'date-time' }, end_at: { type: 'string', format: 'date-time' } } : {}), ...(name === 'get_shift_create_result' ? { proposal_id: organization } : {}), ...(name === 'prepare_shift_updates_batch' ? { items: { type: 'array', minItems: 1, maxItems: 10, items: { type: 'object', additionalProperties: false } } } : {}), ...(name === 'prepare_shift_update' ? { shift_id: organization, start_at: { type: 'string', format: 'date-time' }, end_at: { type: 'string', format: 'date-time' }, segments: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object', additionalProperties: false } } } : {}), ...(name === 'get_shift_update_result' ? { proposal_id: organization } : {}), ...(name === 'get_monthly_statistics' ? { month: { type: 'string', pattern: '^(19|20)' } } : {}), ...(name === 'propose_shift_change' ? { shift_id: organization, staff_id: organization, start_at: { type: 'string', format: 'date-time' }, end_at: { type: 'string', format: 'date-time' } } : {}), ...(name === 'list_staff_availability' ? { start_at: { type: 'string', format: 'date-time' }, end_at: { type: 'string', format: 'date-time' } } : {}), ...(name === 'search_people' ? { name: { type: 'string' }, kind: { enum: ['client', 'staff'] } } : {}), ...(['list_shifts', 'list_records', 'list_approval_queue', 'review_billing_records', 'list_billing_unrecorded_shifts'].includes(name) ? { start_date: { type: 'string', format: 'date' }, end_date: { type: 'string', format: 'date' } } : {}), ...(['get_shift', 'get_shift_update_template'].includes(name) ? { shift_id: organization } : {}), ...(['get_record', 'get_record_edit_template', 'check_record_quality'].includes(name) ? { record_id: organization } : {}), ...(name === 'submit_record_candidate' ? {
        record: { type: 'object' }, send_anyway: { type: 'boolean', default: false },
        source_file_name: { type: 'string', maxLength: 255 },
      } : {}) },
    },
  }));
}
function fakeServer({ sse = false, mutate = tools => tools, page = {} } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    assert.equal(url, endpoint);
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    const call = JSON.parse(options.body); calls.push(call);
    if (call.method === 'notifications/initialized') return new Response(null, { status: 202 });
    const result = call.method === 'initialize'
      ? { protocolVersion: '2025-11-25', capabilities: { tools: {} } }
      : { tools: mutate(contract()), ...page };
    if (call.method === 'tools/list') {
      assert.equal(options.headers['Mcp-Session-Id'], 'synthetic-session');
      assert.equal(options.headers['MCP-Protocol-Version'], '2025-11-25');
    }
    const message = JSON.stringify({ jsonrpc: '2.0', id: call.id, result });
    return new Response(sse ? `event: message\r\ndata: ${message}\r\n\r\n` : message, {
      headers: { 'content-type': sse ? 'text/event-stream' : 'application/json', 'mcp-session-id': 'synthetic-session' },
    });
  };
  return { fetchImpl, calls };
}

test('checks JSON and SSE metadata contracts without calling business tools', async () => {
  for (const sse of [false, true]) {
    const server = fakeServer({ sse });
    assert.deepEqual(await checkMcpContract({ token, fetchImpl: server.fetchImpl }), {
      status: 'passed', checked: 'initialize/tools/list', toolCount: 57,
    });
    assert.deepEqual(server.calls.map(call => call.method), ['initialize', 'notifications/initialized', 'tools/list']);
  }
});

test('mock staging requires an absent cursor for a terminal tools page', async () => {
  for (const [nextCursor, code] of [
    ['', 'invalid_next_cursor'],
    [0, 'invalid_next_cursor'],
    [null, 'invalid_next_cursor'],
    ['synthetic-next-page', 'tools_pagination_changed'],
  ]) {
    const server = fakeServer({ page: { nextCursor } });
    await assert.rejects(checkMcpContract({ token, fetchImpl: server.fetchImpl }), error => error.message === code);
    assert.deepEqual(server.calls.map(call => call.method), ['initialize', 'notifications/initialized', 'tools/list']);
  }
});

test('rejects wrong environments and missing credentials before any request', async () => {
  const fetchImpl = () => assert.fail('network must not be called');
  await assert.rejects(checkMcpContract({ endpoint: 'https://production.invalid', token, fetchImpl }), /staging_endpoint_required/);
  await assert.rejects(checkMcpContract({ token: '', fetchImpl }), /token_required/);
});

test('catches stale send_anyway and privilege-hint changes', () => {
  const stale = contract(); delete stale.find(tool => tool.name === 'submit_record_candidate').inputSchema.properties.send_anyway;
  assert.throws(() => validateToolContract(stale), /send_anyway_changed/);
  const misleading = contract(); misleading.find(tool => tool.name === 'submit_record_candidate').annotations.readOnlyHint = true;
  assert.throws(() => validateToolContract(misleading), /annotations_changed/);
  assert.throws(() => validateToolContract(contract().slice(0, 2)), /tools_changed/);
});

test('treats HTTP and JSON-RPC failures as failures without leaking response details', async () => {
  for (const [response, code] of [
    [new Response('private-provider-details', { status: 401 }), 'authentication_required'],
    [Response.json({ jsonrpc: '2.0', id: 1, error: { message: 'private-provider-details' } }), 'protocol_failure'],
    [new Response('private-provider-details'), 'invalid_response'],
  ]) {
    await assert.rejects(checkMcpContract({ token, fetchImpl: async () => response }), error => error.message === code);
  }
  await assert.rejects(checkMcpContract({ token, fetchImpl: async () => { throw new Error('private-provider-details'); } }),
    error => error.message === 'transport_failure');
});

test('classifies authentication and forbidden responses at the notification as well as metadata requests', async () => {
  for (const [status, classification] of [[401, 'authentication_required'], [403, 'access_forbidden'], [503, 'http_failure']]) {
    for (const stage of ['initialize', 'notifications/initialized', 'tools/list']) {
      const server = fakeServer();
      const methods = [];
      await assert.rejects(checkMcpContract({
        token,
        async fetchImpl(url, options) {
          const { method } = JSON.parse(options.body);
          methods.push(method);
          if (method === stage) return new Response('private synthetic provider detail', { status });
          return server.fetchImpl(url, options);
        },
      }), { message: classification });
      assert.equal(methods.at(-1), stage, 'failure neither retries nor goes on to another request');
      assert.equal(new Set(methods).size, methods.length);
    }
  }
});

test('rejects malformed SSE or UTF-8 and never treats a stream interruption as a result', async () => {
  const enc = new TextEncoder();
  for (const [body, contentType, classification] of [
    ['data: null\n\n', 'text/event-stream', 'invalid_response'],
    [new Uint8Array([...enc.encode('{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-11-25","capabilities":{"tools":{}},"detail":"'), 195, 40,
      ...enc.encode('"}}')]), 'application/json', 'invalid_response'],
    [new ReadableStream({ start(controller) { controller.error(new Error('private synthetic interruption')); } }),
      'text/event-stream', 'transport_failure'],
  ]) {
    const methods = [];
    await assert.rejects(checkMcpContract({
      token,
      async fetchImpl(_url, options) {
        methods.push(JSON.parse(options.body).method);
        return new Response(body, { headers: { 'content-type': contentType } });
      },
    }), { message: classification });
    assert.deepEqual(methods, ['initialize']);
  }
});

test('requires the absence of JSON-RPC error even when a result is present', async () => {
  const methods = [];
  const fetchImpl = async (_url, options) => {
    const { method, id } = JSON.parse(options.body);
    methods.push(method);
    if (method === 'notifications/initialized') return new Response(null, { status:202 });
    return Response.json({ jsonrpc:'2.0', id, error:null,
      result: method === 'initialize' ? { protocolVersion:'2025-11-25', capabilities:{tools:{}} } : { tools:contract() } });
  };
  await assert.rejects(checkMcpContract({ token, fetchImpl }), { message:'protocol_failure' });
  assert.deepEqual(methods, ['initialize']);
});

test('bounds provider response size', async () => {
  await assert.rejects(checkMcpContract({ token, fetchImpl: async () => new Response('x'.repeat(1_000_001)) }), /response_too_large/);
});

test('cancels an open SSE stream after receiving the matching metadata response', async () => {
  let cancelled = 0;
  const server = fakeServer();
  const fetchImpl = async (url, options) => {
    const response = await server.fetchImpl(url, options);
    if (!response.body) return response;
    const message = await response.text();
    return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode(`data: ${message}\n\n`)); },
      cancel() { cancelled++; },
    }), { headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 'synthetic-session' } });
  };
  await checkMcpContract({ token, fetchImpl });
  assert.equal(cancelled, 2);
});

const checkerPath = fileURLToPath(new URL('./check-mcp-contract.mjs', import.meta.url));
const checkOffline = input => spawnSync(process.execPath, [checkerPath, '--offline'], {
  input, encoding: 'utf8', env: {},
});
const metadataResponse = tools => ({ jsonrpc: '2.0', id: 'local-fixture', result: { tools } });

test('offline CLI validates a tools/list snapshot without any credentials', () => {
  const run = checkOffline(JSON.stringify(metadataResponse(contract())));
  assert.equal(run.status, 0);
  assert.equal(run.stderr, '');
  assert.deepEqual(JSON.parse(run.stdout), { status: 'passed', checked: 'offline/tools/list', toolCount: 57 });
});

test('offline CLI distinguishes incomplete, paginated and stale client metadata', () => {
  const stale = contract();
  delete stale.find(tool => tool.name === 'submit_record_candidate').inputSchema.properties.send_anyway;
  const paginated = metadataResponse(contract());
  paginated.result.nextCursor = 'opaque-synthetic-marker';
  for (const [message, code] of [
    [metadataResponse(contract().slice(0, 1)), 'tools_changed'],
    [paginated, 'tools_pagination_changed'],
    [metadataResponse(stale), 'send_anyway_changed'],
  ]) {
    const run = checkOffline(JSON.stringify(message));
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr, `MCP contract: ${code}\n`);
  }
});

test('offline CLI rejects explicitly present empty and non-string cursors', () => {
  for (const nextCursor of ['', 0, false, null, {}]) {
    const message = metadataResponse(contract());
    message.result.nextCursor = nextCursor;
    const run = checkOffline(JSON.stringify(message));
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr, 'MCP contract: invalid_next_cursor\n');
  }
});

test('offline CLI bounds and redacts invalid input', () => {
  const internal = 'private-synthetic-provider-message';
  for (const [input, code] of [
    [internal, 'invalid_response'],
    [Buffer.from([0xc3, 0x28]), 'invalid_response'],
    [JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: internal } }), 'protocol_failure'],
    ['x'.repeat(1_000_001), 'response_too_large'],
  ]) {
    const run = checkOffline(input);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr, `MCP contract: ${code}\n`);
  }
});

test('unrecognized CLI arguments do not fall through to the staging client', () => {
  const run = spawnSync(process.execPath, [checkerPath, '--offine'], {
    input: '', encoding: 'utf8', env: {},
  });
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr, 'MCP contract: invalid_arguments\n');
});

const comparisonPath = fileURLToPath(new URL('./compare-mcp-inventories.mjs', import.meta.url));
const compareOffline = (reference, observed) => spawnSync(process.execPath, [comparisonPath], {
  input: JSON.stringify({ reference, observed }), encoding: 'utf8', env: {},
});
const fixtureEvidence = tools => ({ deployment: 'synthetic-deployment', scope: 'synthetic-scope', tools });

test('offline comparison matches the same contract despite presentation order', () => {
  const run = compareOffline(fixtureEvidence(contract()), fixtureEvidence(contract().reverse()));
  assert.equal(run.status, 0);
  assert.equal(run.stderr, '');
  assert.deepEqual(JSON.parse(run.stdout), {
    status: 'matched', referenceCount: 57, observedCount: 57, missing: [], extraCount: 0,
    differentMetadata: [], unavailableMetadata: [],
  });
});

test('offline comparison separates a limited client, missing metadata and a known metadata change', () => {
  const tools = contract();
  const nameOnly = { name: 'list_workspaces' };
  const changed = structuredClone(tools.find(t => t.name === 'submit_record_candidate'));
  delete changed.inputSchema.properties.send_anyway;
  const run = compareOffline(fixtureEvidence(tools), fixtureEvidence([nameOnly, changed, { name: 'unknown_not_echoed' }]));
  assert.equal(run.status, 1);
  assert.doesNotMatch(run.stdout, /unknown_not_echoed|synthetic-scope/);
  const result = JSON.parse(run.stdout);
  assert.equal(result.status, 'different');
  assert.equal(result.referenceCount, 57);
  assert.equal(result.observedCount, 3);
  assert.equal(result.missing.length, tools.length - 2);
  assert.equal(result.extraCount, 1);
  assert.deepEqual(result.differentMetadata, ['submit_record_candidate']);
  assert.deepEqual(result.unavailableMetadata, ['list_workspaces']);
});

test('offline comparison does not count a same-name-only inventory as a contract match', () => {
  const tools = contract();
  const run = compareOffline(fixtureEvidence(tools), fixtureEvidence(tools.map(({ name }) => ({ name }))));
  assert.equal(run.status, 1);
  const result = JSON.parse(run.stdout);
  assert.equal(result.status, 'names_only');
  assert.equal(result.unavailableMetadata.length, 57);
  assert.deepEqual(result.missing, []);
});

test('offline comparison cannot infer Apps compatibility from old tool metadata alone', () => {
  const reference = fixtureEvidence(contract());
  const observed = fixtureEvidence(contract());
  delete observed.tools.find(t => t.name === 'list_approval_queue')._meta;
  const run = compareOffline(reference, observed);
  assert.equal(run.status, 1);
  assert.equal(JSON.parse(run.stdout).status, 'names_only');
  assert.deepEqual(JSON.parse(run.stdout).unavailableMetadata, ['list_approval_queue']);
  observed.tools.find(t => t.name === 'list_approval_queue')._meta = { ui: { resourceUri: 'ui://synthetic/other.html' } };
  const mismatched = compareOffline(reference, observed);
  assert.equal(mismatched.status, 1);
  assert.deepEqual(JSON.parse(mismatched.stdout).differentMetadata, ['list_approval_queue']);
});

test('offline comparison refuses to infer comparability without matching labels', () => {
  const tools = contract();
  const reference = fixtureEvidence(tools);
  for (const observed of [{ ...reference, deployment: 'different' }, { ...reference, scope: undefined }]) {
    const run = compareOffline(reference, observed);
    assert.equal(run.status, 1);
    assert.deepEqual(JSON.parse(run.stdout), {
      status: 'not_comparable', referenceCount: 57, observedCount: 57, reason: 'deployment_or_scope_unconfirmed',
    });
  }
});

test('offline comparison rejects malformed inventories and incomplete reference without echoing input', () => {
  const tools = contract();
  const reference = fixtureEvidence(tools);
  const cases = [
    [reference, { ...reference, nextCursor: 'private_marker' }, 'invalid_inventory'],
    [reference, fixtureEvidence([tools[0], tools[0]]), 'invalid_inventory'],
    [fixtureEvidence(tools.slice(1)), reference, 'invalid_reference_contract'],
  ];
  for (const [baseline, observed, error] of cases) {
    const run = compareOffline(baseline, observed);
    assert.equal(run.status, 2);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr.trim(), 'MCP inventory: ' + error);
  }
});

test('offline comparison reads only bounded stdin and reports fixed errors', () => {
  for (const [input, expected] of [
    ['secret-unparseable-content', 'invalid_json'], ['x'.repeat(1_000_001), 'inventory_too_large'],
  ]) {
    const run = spawnSync(process.execPath, [comparisonPath], { input, encoding: 'utf8', env: {} });
    assert.equal(run.status, 2);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr.trim(), 'MCP inventory: ' + expected);
  }
});
