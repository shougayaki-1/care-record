import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { adapters, calls, outcomes } from './fixtures/mcp-business-alert-status-sdk.mjs';

const organization = '00000000-0000-4000-8000-000000000001';
const stopped = { enabled: false, frequency: 'daily', pending_reports: false, unassigned_shifts: false };
const enabled = { enabled: true, frequency: 'weekly', pending_reports: true, unassigned_shifts: false };
const connectionError = '処理できませんでした。接続状態を確認し、必要なら再接続してください。';

test('existing business notification status calls the authenticated own-preference RPC', async t => {
  const sdk = new URL('./fixtures/mcp-business-alert-status-sdk.mjs', import.meta.url).href;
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
    env: { get: key => { if (key === 'CARE_RECORD_ATTENDANCE_V2_ENABLED') return undefined; assert.equal(key, 'APP_ORIGIN'); return 'https://fixture.invalid'; } },
    serve: handler => { assert.equal(handle, undefined); handle = handler; },
  } });
  t.after(() => {
    if (priorDeno) Object.defineProperty(globalThis, 'Deno', priorDeno);
    else delete globalThis.Deno;
  });

  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.deepEqual(adapters, ['user', 'oauth']);

  function invoke(outcome) {
    assert.equal(outcomes.length, 0);
    outcomes.push(outcome);
    return handle(new Request('https://fixture.invalid/mcp', {
      method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'get_business_alert_status', arguments: { organization_id: organization } } }),
    }));
  }

  await t.test('retains a confirmation of stopped by default and normal enabled value unchanged', async () => {
    for (const preferences of [stopped, enabled]) {
      const before = calls.length;
      const response = await invoke({ data: preferences });
      const { result } = await response.json();
      assert.deepEqual(calls.slice(before), [['get_mcp_business_alert_status', { p_organization_id: organization }]]);
      assert.deepEqual(result.structuredContent, { preferences, settings_url: 'https://fixture.invalid/app/profile' });
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    }
  });

  await t.test('does not fabricate a stopped preference or retry an unreadable response', async () => {
    const cases = [
      { data: null }, { data: { enabled: false } }, { data: { ...enabled, frequency: null } },
      { data: { ...enabled, readStatus: 'unconfirmed' } }, { error: { message: 'synthetic upstream error' } },
      { reject: true },
    ];
    for (const reply of cases) {
      const before = calls.length;
      await assert.rejects(invoke(reply), { message: connectionError });
      assert.deepEqual(calls.slice(before), [['get_mcp_business_alert_status', { p_organization_id: organization }]]);
      assert.equal(outcomes.length, 0);
    }
  });
});
