import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { failures, readOperations, results, rpcCalls, wiring } from './fixtures/mcp-shift-read-sdk.mjs';

const uuid = suffix => '00000000-0000-4000-8000-' + String(suffix).padStart(12, '0');
const organization = uuid(1);
const staff = uuid(2);
const shift = uuid(3);
const client = uuid(4);
const start = '2026-12-20T09:00:00+09:00';
const end = '2026-12-20T10:00:00+09:00';

test('shift read tools preserve the authorized synthetic flow at the tracked Edge entry', async t => {
  const sdk = new URL('./fixtures/mcp-shift-read-sdk.mjs', import.meta.url).href;
  const replacements = new Map([
    ['jsr:@supabase/functions-js/edge-runtime.d.ts', new URL('../edge/fixtures/deno-types.mjs', import.meta.url).href],
    ['npm:@modelcontextprotocol/server@^2.0.0', sdk],
    ['npm:@supabase/server@^1.6.0', sdk],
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
  t.mock.method(console, 'info', () => {});
  let handle;
  const priorDeno = Object.getOwnPropertyDescriptor(globalThis, 'Deno');
  Object.defineProperty(globalThis, 'Deno', { configurable: true, value: Object.freeze({
    env: { get: key => { assert.equal(key, 'APP_ORIGIN'); return undefined; } },
    serve: handler => { assert.equal(handle, undefined); handle = handler; },
  }) });
  t.after(() => {
    if (priorDeno) Object.defineProperty(globalThis, 'Deno', priorDeno);
    else delete globalThis.Deno;
  });

  await import('../../supabase/functions/care-record-mcp/index.ts');
  assert.equal(typeof handle, 'function');
  assert.deepEqual(wiring, ['user-adapter', 'protected-resource-adapter']);

  async function call(name, args, data, expectedArgs, expected = data) {
    const rpcName = readOperations.get(name);
    const count = rpcCalls.length;
    results.set(rpcName, data);
    const response = await handle(new Request('https://mcp-shift-read.invalid/', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: count + 1, method: 'tools/call',
        params: { name, arguments: args } }),
    }));
    assert.equal(response.status, 200);
    const { result, id } = await response.json();
    assert.equal(id, count + 1);
    assert.deepEqual(rpcCalls.slice(count), [{ name: rpcName, args: expectedArgs }]);
    assert.deepEqual(result.structuredContent, expected);
    assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(expected) }]);
  }

  const common = { organization_id: organization, start_at: start, end_at: end };
  const commonRpc = { p_organization_id: organization, p_start: start, p_end: end };
  const availabilityRpc = { ...commonRpc, p_client_id: null, p_limit: 50, p_offset: 0 };
  const proposalArgs = { ...common, shift_id: shift, staff_id: staff };
  const proposalRpc = { ...commonRpc, p_shift_id: shift, p_staff_id: staff };
  const connectionError = '処理できませんでした。接続状態を確認し、必要なら再接続してください。';

  async function unavailable(name, args, expectedArgs, data, failure) {
    const rpcName = readOperations.get(name);
    const count = rpcCalls.length;
    results.set(rpcName, data);
    if (failure) failures.set(rpcName, failure);
    try {
      await assert.rejects(handle(new Request('https://mcp-shift-read.invalid/', {
        method: 'POST',
        body: JSON.stringify({ jsonrpc: '2.0', id: count + 1, method: 'tools/call',
          params: { name, arguments: args } }),
      })), { message: connectionError });
      assert.deepEqual(rpcCalls.slice(count), [{ name: rpcName, args: expectedArgs }]);
    } finally {
      failures.delete(rpcName);
    }
  }

  await t.test('shift search explains conflicting assignment filters only when reads are enabled', async () => {
    const gateRpc = 'check_mcp_shift_read';
    const listRpc = 'list_mcp_shifts';
    const args = { organization_id: organization, start_date: '2026-12-20', end_date: '2026-12-20' };
    const request = filters => handle(new Request('https://mcp-shift-read.invalid/', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'list_shifts', arguments: { ...args, ...filters } } }),
    }));
    const page = { shifts: [], has_more: false, limit: 50, offset: 0 };
    const gate = { name: gateRpc, args: { p_organization_id: organization } };
    const conflicting = { unassigned: true, staff_id: staff };
    try {
      results.set(gateRpc, false);
      const blockedCount = rpcCalls.length;
      await assert.rejects(request(conflicting), { message: connectionError });
      assert.deepEqual(rpcCalls.slice(blockedCount), [gate]);

      results.set(gateRpc, true);
      failures.set(listRpc, { error: { code: '22023', message: 'SYNTHETIC_CONFLICTING_FILTERS' } });
      const conflictCount = rpcCalls.length;
      await assert.rejects(request(conflicting), {
        message: '未割当のシフトを検索する場合は、スタッフIDを指定しないでください。',
      });
      assert.deepEqual(rpcCalls.slice(conflictCount), [gate]);
      failures.delete(listRpc);

      results.set(listRpc, page);
      for (const [filters, staffId, unassigned] of [
        [{ staff_id: staff }, staff, false],
        [{ unassigned: true }, null, true],
      ]) {
        const count = rpcCalls.length;
        const response = await request(filters);
        assert.equal(response.status, 200);
        const { result } = await response.json();
        assert.deepEqual(rpcCalls.slice(count), [gate, { name: listRpc, args: {
          p_organization_id: organization, p_start: args.start_date, p_end: args.end_date,
          p_client_id: null, p_staff_id: staffId, p_unassigned: unassigned,
          p_sync_status: null, p_limit: 50, p_offset: 0,
        } }]);
        assert.deepEqual(result.structuredContent, page);
        assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(page) }]);
      }
    } finally {
      results.delete(gateRpc);
      results.delete(listRpc);
      failures.delete(listRpc);
    }
  });

  await t.test('availability defaults and the unresolved suitability fields are preserved', async () => {
    const availability = {
      candidates: [{ staff_id: staff, name: '合成スタッフ', overlap: false, assigned_to_client: null,
        status: 'needs_confirmation' }],
      has_more: false, limit: 50, offset: 0, unverified: ['勤務予定・休暇', '移動時間', '資格・サービス要件'],
    };
    await call('list_staff_availability', common, availability,
      { ...commonRpc, p_client_id: null, p_limit: 50, p_offset: 0 });
  });
  await t.test('availability passes the explicitly selected client and page', async () => {
    const availability = { candidates: [], has_more: false, limit: 7, offset: 20, unverified: ['担当条件の適合性'] };
    await call('list_staff_availability', { ...common, client_id: client, limit: 7, offset: 20 },
      availability, { ...commonRpc, p_client_id: client, p_limit: 7, p_offset: 20 });
  });
  await t.test('proposal preserves both read-only outcomes without preparing or applying a change', async () => {
    for (const overlap of [false, true]) {
      const proposal = {
        shift_id: shift, before: { id: shift, organization_id: organization, start_at: start, end_at: end },
        proposal: { start_at: start, end_at: end, staff_id: staff },
        overlap, assigned_to_client: false, status: overlap ? 'overlap' : 'needs_confirmation',
        unverified: ['他の担当者とサービス区間への影響', '確定時の再確認'],
      };
      await call('propose_shift_change', { ...common, shift_id: shift, staff_id: staff },
        proposal, { ...commonRpc, p_shift_id: shift, p_staff_id: staff }, { proposal });
    }
  });
  await t.test('proposal target binding preserves valid precision and rejects contradictory returned scope', async () => {
    const startAt = '2026-12-20T09:00:00.123456+09:00';
    const endAt = '2026-12-20T09:00:00.123457+09:00';
    const supplied = { ...proposalArgs, start_at: startAt, end_at: endAt };
    const expected = { ...proposalRpc, p_start: startAt, p_end: endAt };
    const candidate = {
      shift_id: shift, before: { id: shift, organization_id: organization, description: '架空' },
      proposal: { start_at: '2026-12-20T00:00:00.123456+00:00', end_at: '2026-12-20T00:00:00.123457+00:00', staff_id: staff },
      overlap: false, assigned_to_client: null, status: 'needs_confirmation', unverified: [], extra_label: 'retained',
    };
    await call('propose_shift_change', supplied, candidate, expected, { proposal: candidate });
    for (const data of [
      { ...candidate, shift_id: client },
      { ...candidate, before: { ...candidate.before, id: client } },
      { ...candidate, before: { ...candidate.before, organization_id: client } },
      { ...candidate, proposal: { ...candidate.proposal, staff_id: client } },
      { ...candidate, status: 'overlap' },
    ]) {
      await unavailable('propose_shift_change', supplied, expected, data);
    }
  });

  await t.test('availability preserves exact page outcomes and rejects contradictory metadata', async () => {
    const select = { ...common, client_id: client, limit: 1, offset: 20 };
    const rpc = { ...commonRpc, p_client_id: client, p_limit: 1, p_offset: 20 };
    const staffEntry = { staff_id: staff, name: '架空の職員', overlap: false,
      assigned_to_client: false, status: 'needs_confirmation', extra_label: 'retained' };
    const page = { candidates: [staffEntry], has_more: true, limit: 1, offset: 20, unverified: ['移動時間'] };
    await call('list_staff_availability', select, page, rpc);
    await call('list_staff_availability', select, { ...page, candidates: [], has_more: false }, rpc);
    for (const data of [
      { ...page, limit: 2 },
      { ...page, offset: 21 },
      { ...page, candidates: [] },
      { ...page, candidates: [staffEntry, { ...staffEntry, staff_id: shift }] },
      { ...page, candidates: [{ ...staffEntry, overlap: true }] },
      { ...page, candidates: [{ ...staffEntry, assigned_to_client: null }] },
    ]) {
      await unavailable('list_staff_availability', select, rpc, data);
    }
    const two = { ...select, limit: 2 };
    const twoRpc = { ...rpc, p_limit: 2 };
    await unavailable('list_staff_availability', two, twoRpc, { ...page, limit: 2, candidates: [staffEntry, staffEntry] });
    const noClient = { ...common, limit: 1, offset: 20 };
    await unavailable('list_staff_availability', noClient, { ...rpc, p_client_id: null }, page);
  });

  await t.test('a syntactically valid but invalid window requests a date correction without reading', async () => {
    const invalidWindow = { message: '開始時刻より後、24時間以内の終了時刻を指定してください。' };
    for (const [name, args] of [
      ['list_staff_availability', common], ['propose_shift_change', proposalArgs],
    ]) {
      for (const endAt of ['2026-12-20T08:59:59+09:00', '2026-12-20T00:00:00Z', '2026-12-21T00:00:00.001Z']) {
        const rpcName = readOperations.get(name);
        const count = rpcCalls.length;
        failures.set(rpcName, { error: { code: '22023', message: 'SYNTHETIC_INVALID_RANGE' } });
        try {
          await assert.rejects(handle(new Request('https://mcp-shift-read.invalid/', {
            method: 'POST',
            body: JSON.stringify({ jsonrpc: '2.0', id: count + 1, method: 'tools/call',
              params: { name, arguments: { ...args, end_at: endAt } } }),
          })), invalidWindow);
          assert.equal(rpcCalls.length, count, 'invalid arguments must not initiate a read');
        } finally {
          failures.delete(rpcName);
        }
      }
    }
  });
  await t.test('the exact 24-hour boundary and valid sub-millisecond windows are sent unchanged', async () => {
    for (const [startAt, endAt] of [
      [start, '2026-12-21T00:00:00Z'],
      ['2026-12-20T09:00:00.000001+09:00', '2026-12-20T00:00:00.000002Z'],
    ]) {
      const window = { start_at: startAt, end_at: endAt };
      const rpcWindow = { p_start: startAt, p_end: endAt };
      const page = { candidates: [], has_more: false, limit: 50, offset: 0, unverified: [] };
      await call('list_staff_availability', { ...common, ...window }, page, { ...availabilityRpc, ...rpcWindow });
      await call('propose_shift_change', { ...proposalArgs, ...window }, null, { ...proposalRpc, ...rpcWindow }, { proposal: null });
    }
  });
  await t.test('a missing shift remains an explicit null proposal', async () => {
    await call('propose_shift_change', proposalArgs, null, proposalRpc, { proposal: null });
  });
  await t.test('a malformed response is not a successful read or an empty availability page', async () => {
    await unavailable('list_staff_availability', common, availabilityRpc, null);
    await unavailable('list_staff_availability', common, availabilityRpc, {});
    await unavailable('propose_shift_change', proposalArgs, proposalRpc, {});
  });
  await t.test('both RPC errors and rejected calls use the same message without retrying', async () => {
    for (const [name, args, expectedArgs] of [
      ['list_staff_availability', common, availabilityRpc],
      ['propose_shift_change', proposalArgs, proposalRpc],
    ]) {
      await unavailable(name, args, expectedArgs, null, { error: { message: 'SYNTHETIC_RPC_DETAIL' } });
      await unavailable(name, args, expectedArgs, null, { reject: 'SYNTHETIC_TRANSPORT_DETAIL' });
    }
  });

  await t.test('shift search distinguishes a complete page from an unavailable or incomplete read', async t => {
    const gateRpc = 'check_mcp_shift_read';
    const listRpc = 'list_mcp_shifts';
    const args = { organization_id: organization, start_date: '2026-12-20', end_date: '2026-12-20' };
    const gate = { name: gateRpc, args: { p_organization_id: organization } };
    const list = (limit, offset) => ({ name: listRpc, args: {
      p_organization_id: organization, p_start: args.start_date, p_end: args.end_date,
      p_client_id: null, p_staff_id: null, p_unassigned: false, p_sync_status: null,
      p_limit: limit, p_offset: offset,
    } });
    const request = (params = {}) => handle(new Request('https://mcp-shift-read.invalid/', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: 60, method: 'tools/call',
        params: { name: 'list_shifts', arguments: { ...args, ...params } } }),
    }));
    const empty = { shifts: [], has_more: false, limit: 50, offset: 0 };
    const populated = {
      shifts: [{ id: shift, client_name: null, staffs: [], future_field: { label: '合成' } }],
      has_more: true, limit: 1, offset: 20, future_page_field: 'retained',
    };

    const shortFinal = { ...populated, has_more: false, limit: 2, offset: 21 };
    const fullFinal = { ...populated, has_more: false, offset: 22 };

    try {
      results.set(gateRpc, false);
      const disabledCount = rpcCalls.length;
      await assert.rejects(request(), { message: connectionError });
      assert.deepEqual(rpcCalls.slice(disabledCount), [gate]);

      results.set(gateRpc, true);
      for (const page of [empty, populated, shortFinal, fullFinal]) {
        results.set(listRpc, page);
        const count = rpcCalls.length;
        const response = await request(page === empty ? {} : { limit: page.limit, offset: page.offset });
        assert.equal(response.status, 200);
        const { result } = await response.json();
        assert.deepEqual(rpcCalls.slice(count), [gate, list(page.limit, page.offset)]);
        assert.deepEqual(result.structuredContent, page);
        assert.deepEqual(result.content, [{ type: 'text', text: JSON.stringify(page) }]);
      }

      for (const [name, page] of [
        ['wrong limit', { ...populated, limit: 2, has_more: false }],
        ['wrong offset', { ...populated, offset: 21 }],
        ['more rows than requested', { ...populated, has_more: false, shifts: [...populated.shifts, { id: uuid(5) }] }],
        ['short page claiming there are more rows', { ...populated, shifts: [] }],
      ]) {
        await t.test(`rejects a page with ${name}`, async () => {
          results.set(listRpc, page);
          const count = rpcCalls.length;
          await assert.rejects(request({ limit: 1, offset: 20 }), { message: connectionError });
          assert.deepEqual(rpcCalls.slice(count), [gate, list(1, 20)]);
        });
      }

      for (const [data, failure] of [
        [null], [{ shifts: [] }], [{ ...empty, has_more: 'false' }],
        [{ ...empty, shifts: [null] }], [{ ...empty, limit: 0 }], [{ ...empty, offset: 10001 }],
        [null, { error: { message: 'SYNTHETIC_RPC_DETAIL' } }],
        [null, { reject: 'SYNTHETIC_TRANSPORT_DETAIL' }],
      ]) {
        results.set(listRpc, data);
        if (failure) failures.set(listRpc, failure);
        const count = rpcCalls.length;
        try {
          await assert.rejects(request(), { message: connectionError });
          assert.deepEqual(rpcCalls.slice(count), [gate, list(50, 0)]);
        } finally {
          failures.delete(listRpc);
        }
      }
    } finally {
      results.delete(gateRpc);
      results.delete(listRpc);
    }
  });
});
