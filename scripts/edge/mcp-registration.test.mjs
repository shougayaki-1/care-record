import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { validateToolContract } from '../security/check-mcp-contract.mjs';
import { invocations } from './fixtures/mcp-sdk.mjs';

test('Edge entry registers the existing MCP tool contract (synthetic SDK)', async t => {
  const stub = new URL('./fixtures/mcp-sdk.mjs', import.meta.url).href;
  const replacements = new Map([
    ['jsr:@supabase/functions-js/edge-runtime.d.ts', new URL('./fixtures/deno-types.mjs', import.meta.url).href],
    ['npm:@modelcontextprotocol/server@^2.0.0', stub],
    ['npm:@supabase/server@^1.6.0', stub],
    ['npm:zod@^4.3.6', import.meta.resolve('zod')],
  ]);
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      const replacement = replacements.get(specifier);
      if (replacement) return { shortCircuit: true, url: replacement };
      assert.doesNotMatch(specifier, /^(npm:|jsr:|https?:)/, 'No remote imports in synthetic check');
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hook.deregister());
  t.mock.method(globalThis, 'fetch', () => { throw new Error('synthetic_network_forbidden'); });
  let handler;
  const oldDeno = Object.getOwnPropertyDescriptor(globalThis, 'Deno');
  Object.defineProperty(globalThis, 'Deno', { configurable: true, value: Object.freeze({
    env: { get: name => {
      if (name === 'CARE_RECORD_ATTENDANCE_V2_ENABLED') return undefined; assert.equal(name, 'APP_ORIGIN');
      return undefined;
    } },
    serve: candidate => {
      assert.equal(handler, undefined, 'Only one Edge handler is registered');
      handler = candidate;
    },
  }) });
  t.after(() => {
    if (oldDeno) Object.defineProperty(globalThis, 'Deno', oldDeno);
    else delete globalThis.Deno;
  });

  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.equal(typeof handler, 'function');
  assert.deepEqual(invocations, [['supabase', 'user'], ['oauth']]);
  const response = await handler(new Request('https://edge-contract.invalid/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  }));
  assert.equal(response.status, 200);
  const { tools } = await response.json();
  validateToolContract(tools);
  assert.deepEqual(invocations, [['supabase', 'user'], ['oauth'], ['server', 'care-record-import']]);
});
