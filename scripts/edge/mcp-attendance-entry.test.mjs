import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { adapters, calls, outcomes } from './fixtures/mcp-attendance-sdk.mjs';

const office = '17200000-0000-4000-8000-000000000002';
const resource = '17200000-0000-4000-8000-000000000035';

test('attendance connector exposes only explicitly approved projections', async t => {
  const sdk = new URL('./fixtures/mcp-attendance-sdk.mjs', import.meta.url).href;
  const replacements = new Map([
    ['jsr:@supabase/functions-js/edge-runtime.d.ts', new URL('./fixtures/deno-types.mjs', import.meta.url).href],
    ['npm:@modelcontextprotocol/server@^2.0.0', sdk], ['npm:@supabase/server@^1.6.0', sdk],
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
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'Deno');
  Object.defineProperty(globalThis, 'Deno', { configurable: true, value: {
    env: { get: key => key === 'CARE_RECORD_ATTENDANCE_V2_ENABLED' ? 'true' : 'https://fixture.invalid' },
    serve: handler => { assert.equal(handle, undefined); handle = handler; },
  } });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'Deno', prior);
    else delete globalThis.Deno;
  });
  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.deepEqual(adapters, ['user', 'oauth']);
  async function invoke(purpose, extra = {}) {
    const response = await handle(new Request('https://fixture.invalid/mcp', {
      method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'get_attendance_review', arguments: {
          organization_id: office, resource_id: resource, purpose, ...extra,
        } } }),
    }));
    const { result } = await response.json();
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    return result.structuredContent;
  }
  for (const [purpose, data] of Object.entries({
    'own-payroll': { grossYen: 306150 },
    'rate-proposal': { status: 'preview', clause: 'S1', documentRevision: 'D1',
      settingsVersion: 1, effectiveOn: '2027-01-01', currentYen: 1000, proposedYen: 1200, trialYen: 9600 },
    aggregate: { totalSeconds: 60000 },
    'leave-plan': { remainingHalfDays: 8, requestedHalfDays: 2, feasible: true },
    'shift-alternative': { candidateIndex: 2, proposalOnly: true },
  })) {
    await t.test(purpose, async () => {
      outcomes.push({ data });
      assert.deepEqual(await invoke(purpose), { state: 'available', purpose, ...data });
      assert.deepEqual(calls.at(-1), ['read_mcp_attendance_review',
        { p_organization_id: office, p_resource_id: resource, p_purpose: purpose }]);
      for (const outcome of [{ data: { ...data, extra: 'private' } }, { data: null },
        { data, error: { message: 'db' } }, { reject: true }]) {
        const count = calls.length;
        outcomes.push(outcome);
        assert.deepEqual(await invoke(purpose), { state: 'unavailable' });
        assert.equal(calls.length, count + 1);
      }
    });
  }
  const unclear = { status: 'clarify', clause: 'S1', documentRevision: 'D1', settingsVersion: 3,
    effectiveOn: '2027-01-01', currentYen: 1200, proposedYen: null, trialYen: null };
  outcomes.push({ data: unclear });
  const clarified = await invoke('rate-proposal');
  assert.match(clarified.question, /基本時給は何円/);
  outcomes.push({ data: { ...unclear, trialYen: 1000 } });
  assert.deepEqual(await invoke('rate-proposal'), { state: 'unavailable' });
  const before = calls.length;
  await assert.rejects(invoke('own-payroll', { worker: resource }));
  await assert.rejects(invoke('aggregate', { filters: [] }));
  await assert.rejects(invoke('apply'));
  assert.equal(calls.length, before);
});
