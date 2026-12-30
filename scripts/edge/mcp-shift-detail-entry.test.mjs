import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { adapters, calls, replies } from './fixtures/mcp-shift-detail-sdk.mjs';

const org = '00000000-0000-4000-8000-00000000000a';
const shift = '00000000-0000-4000-8000-00000000000b';
const client = '00000000-0000-4000-8000-00000000000c';
const args = { organization_id: org.toUpperCase(), shift_id: shift.toUpperCase() };
const gateCall = ['check_mcp_shift_read', { p_organization_id: args.organization_id }];
const detailCall = ['get_mcp_shift', { p_organization_id: args.organization_id, p_shift_id: args.shift_id }];
const publicError = '処理できませんでした。接続状態を確認し、必要なら再接続してください。';
const fixtureId = suffix => `00000000-0000-4000-8000-00000000000${suffix}`;
const staff = { id: fixtureId('d'), name: 'Synthetic staff' };
const row = {
  id: shift, organization_id: org, client_id: client,
  client_name: 'Synthetic client', title: 'Synthetic shift',
  start_at: '2026-12-19T15:00:00.123456+00:00', end_at: '2026-12-19T16:00:00.123456+00:00',
  business_date: '2026-12-20', status: 'published', cancel_reason: null, google_sync_status: 'synced',
  report_statuses: [{ id: fixtureId('e'), status: 'approved', is_primary: true }],
  staffs: [staff],
  segments: [{
    id: fixtureId('f'), service_type_id: null,
    start_at: '2026-12-19T15:00:00.123456+00:00', end_at: '2026-12-19T15:00:00.123457+00:00',
    sort_order: 0, staffs: [{ ...staff, future_nested_field: 'kept' }],
  }],
  future_field: 'kept',
};

test('the registered Edge shift detail read validates scope and never converts unavailable data into null', async t => {
  const sdk = new URL('./fixtures/mcp-shift-detail-sdk.mjs', import.meta.url).href;
  const replacements = new Map([
    ['jsr:@supabase/functions-js/edge-runtime.d.ts', new URL('./fixtures/deno-types.mjs', import.meta.url).href],
    ['npm:@modelcontextprotocol/server@^2.0.0', sdk],
    ['npm:@supabase/server@^1.6.0', sdk],
    ['npm:zod@^4.3.6', import.meta.resolve('zod')],
  ]);
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (replacements.has(specifier)) return { shortCircuit: true, url: replacements.get(specifier) };
      assert.doesNotMatch(specifier, /^(npm:|jsr:|https?:)/, 'offline fixture only');
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hook.deregister());
  t.mock.method(globalThis, 'fetch', () => { throw new Error('synthetic_network_forbidden'); });
  t.mock.method(console, 'info', () => {});
  let handle;
  const deno = Object.getOwnPropertyDescriptor(globalThis, 'Deno');
  Object.defineProperty(globalThis, 'Deno', { configurable: true, value: Object.freeze({
    env: { get: key => { if (key === 'CARE_RECORD_ATTENDANCE_V2_ENABLED') return undefined; assert.equal(key, 'APP_ORIGIN'); return undefined; } },
    serve: handler => { assert.equal(handle, undefined); handle = handler; },
  }) });
  t.after(() => {
    if (deno) Object.defineProperty(globalThis, 'Deno', deno);
    else delete globalThis.Deno;
  });
  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.deepEqual(adapters, ['user', 'oauth']);

  const run = (...outcomes) => {
    assert.equal(replies.length, 0);
    replies.push(...outcomes);
    return handle(new Request('https://shift-detail-fixture.invalid/mcp', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_shift', arguments: args } }),
    }));
  };

  await t.test('the authenticated gate must succeed before issuing the detail RPC', async () => {
    for (const gate of [{ data: false }, { data: null }, { error: { message: 'synthetic-denial' } }, { reject: 'synthetic-gate-detail' }]) {
      const offset = calls.length;
      await assert.rejects(run(gate), { message: publicError });
      assert.deepEqual(calls.slice(offset), [gateCall]);
    }
  });
  await t.test('healthy detail including extension fields, explicit null, and cancellation retain their output', async () => {
    for (const data of [
      row, null, { ...row, status: 'cancelled', cancel_reason: 'Synthetic cancellation' },
      { ...row, title: null, client_name: null, status: null, google_sync_status: null,
        report_statuses: [{ id: fixtureId('e'), status: null, is_primary: false }], staffs: [], segments: [] },
    ]) {
      const offset = calls.length;
      const transport = await run({ data: true }, { data });
      const { result } = await transport.json();
      assert.equal(transport.status, 200);
      assert.deepEqual(calls.slice(offset), [gateCall, detailCall]);
      assert.deepEqual(result.structuredContent, { shift: data });
      assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify({ shift: data }) }]);
    }
  });
  await t.test('different target, malformed data, and failed reads all stop without retry', async () => {
    for (const outcome of [
      { data: { ...row, id: client } }, { data: { ...row, organization_id: client } },
      { data: { ...row, client_id: undefined } }, { data: { ...row, start_at: 'not-time' } },
      { data: { ...row, business_date: '2026-02-30' } }, { data: { ...row, end_at: '2026-12-19T16:00:00' } },
      { data: { ...row, client_name: undefined } }, { data: { ...row, staffs: null } },
      { data: { ...row, report_statuses: [{ ...row.report_statuses[0], is_primary: null }] } },
      { data: { ...row, segments: [{ ...row.segments[0], service_type_id: undefined }] } },
      { data: { ...row, segments: [{ ...row.segments[0], staffs: [{ id: staff.id, name: null }] }] } },
      { data: [] }, {}, { data: null, error: { message: 'synthetic-db-detail' } }, { reject: 'synthetic-transport-detail' },
    ]) {
      const offset = calls.length;
      await assert.rejects(run({ data: true }, outcome), { message: publicError });
      assert.deepEqual(calls.slice(offset), [gateCall, detailCall]);
    }
  });
});
