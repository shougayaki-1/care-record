import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { adapters, calls, outcomes } from './fixtures/mcp-my-overview-sdk.mjs';

const office = '17200000-0000-4000-8000-000000000002';
const resource = '17200000-0000-4000-8000-000000000035';

test('my overview never expands the existing OAuth read contracts', async t => {
  const sdk = new URL('./fixtures/mcp-my-overview-sdk.mjs', import.meta.url).href;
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
    env: { get: key => { assert.equal(key, 'APP_ORIGIN'); return 'https://fixture.invalid'; } },
    serve: handler => { assert.equal(handle, undefined); handle = handler; },
  } });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'Deno', prior);
    else delete globalThis.Deno;
  });
  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.deepEqual(adapters, ['user', 'oauth']);

  async function invoke(input = {}, supplied = [], name = 'get_my_dashboard') {
    outcomes.push(...supplied);
    const response = await handle(new Request('https://fixture.invalid/mcp', {
      method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name, arguments: { organization_id: office, ...input } } }),
    }));
    const { result } = await response.json();
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    assert.equal(outcomes.length, 0);
    return result.structuredContent;
  }
  const membership = { data: [{ id: office, name: 'synthetic office' }] };
  const day = '2027-01-02';
  const plain = await invoke({ day }, [membership]);
  assert.equal(plain.state, 'links_available');
  assert.deepEqual(plain.payroll, { state: 'not_requested' });
  assert.ok(plain.links.every(x => x.state === 'web_only'));
  assert.deepEqual(plain.links.map(x => x.url), [
    'https://fixture.invalid/app/shifts/my?month=2027-01',
    'https://fixture.invalid/app/history',
    'https://fixture.invalid/app/attendance-v2/me/work?day=2027-01-02',
    'https://fixture.invalid/app/attendance-v2/me/statements?month=2027-01',
    'https://fixture.invalid/app/attendance-v2/me/connector',
  ]);
  assert.deepEqual(calls, [['list_mcp_workspaces', undefined]]);
  for (const grossYen of [0, 123456]) {
    const got = await invoke({ day, own_payroll_resource_id: resource }, [membership, { data: { grossYen } }]);
    assert.deepEqual(got.payroll, { state: 'available', grossYen });
    assert.deepEqual(calls.at(-1), ['read_mcp_attendance_review', {
      p_organization_id: office, p_resource_id: resource, p_purpose: 'own-payroll',
    }]);
    assert.match(got.payroll_note, /締め月・内訳・手取額・支給状況は未取得/);
  }
  for (const bad of [{ data: null }, { data: { grossYen: 99, private: 'secret' } },
    { data: { grossYen: -1 } }, { error: { message: 'db' } }, { reject: true }]) {
    assert.deepEqual((await invoke({ own_payroll_resource_id: resource }, [membership, bad])).payroll, { state: 'unavailable' });
  }
  for (const bad of [{ data: null }, { data: [membership.data[0], membership.data[0]] },
    { data: [], error: { message: 'db' } }, { reject: true }]) {
    const before = calls.length;
    const r = await invoke({ own_payroll_resource_id: resource }, [bad]);
    assert.equal(r.state, 'unverified');
    assert.deepEqual(r.links, []);
    assert.equal(calls.length, before + 1);
  }
  const denied = await invoke({ own_payroll_resource_id: resource }, [{ data: [] }]);
  assert.equal(denied.state, 'unavailable');
  assert.deepEqual(denied.links, []);
  const before = calls.length;
  await assert.rejects(invoke({ staff_id: resource }));
  await assert.rejects(invoke({ purpose: 'aggregate' }));
  await assert.rejects(invoke({ day: '2027-02-30' }));
  assert.equal(calls.length, before);
  const own = { start: day, end: '2027-01-03', section: 'schedule' };
  const rows = [{ id: resource, status: 'published', start_at: '2027-01-02T09:00:00+09:00', end_at: '2027-01-02T10:00:00+09:00' }];
  const result = { section: own.section, start: own.start, end: own.end, rows, hasMore: false };
  const overview=await invoke(own,[{data:result}],'read_my_work_overview');
  assert.equal(overview.state,'available');assert.equal(overview.web_url,'https://fixture.invalid/app/shifts/my?month=2027-01');assert.equal('staff_id' in overview,false);
  assert.deepEqual(calls.at(-1), ['read_mcp_my_overview', {p_org:office,p_start:own.start,p_end:own.end,p_section:own.section}]);
  assert.equal((await invoke(own,[{error:{message:'denied'}}],'read_my_work_overview')).state,'unavailable');
  const attendance={section:'attendance',start:day,end:'2027-01-03',staff_id:resource,hasMore:false,
    rows:[{day,status:'held',workedSeconds:null,plannedSeconds:3600,paidLeaveSeconds:null,pendingCount:0,leaveStatuses:[],revisedEventStatuses:[]}]};
  const self=await invoke({...own,section:'attendance'},[{data:attendance}],'read_my_work_overview');
  assert.equal(self.state,'available');assert.equal(self.staff_id,resource);
  assert.match(self.message,/原本の承認待ちを含みません/);
  const deniedSelf=await invoke({...own,section:'attendance'},[{error:{message:'denied'}}],'read_my_work_overview');
  assert.equal('staff_id' in deniedSelf,false);assert.equal(deniedSelf.permit_url,'https://fixture.invalid/app/attendance-v2/me/connector');
  const readBefore = calls.length;
  await assert.rejects(invoke({...own,staff_id:resource}, [], 'read_my_work_overview'));
  assert.equal((await invoke({...own,end:'2027-03-01'}, [], 'read_my_work_overview')).state,'unavailable');
  assert.equal(calls.length,readBefore);
});
