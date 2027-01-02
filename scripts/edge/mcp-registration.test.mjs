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
      assert.equal(name, 'APP_ORIGIN');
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
  const resourceUri = 'ui://carerecord/approval-queue-v1.html';
  const queue = tools.find(tool => tool.name === 'list_approval_queue');
  assert.equal(queue._meta.ui.resourceUri, resourceUri);
  assert.equal(queue._meta['ui/resourceUri'], resourceUri);
  const discover = (method, params) => handler(new Request('https://edge-contract.invalid/mcp', {
    method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 2, method, params }),
  }));
  const { resources } = await (await discover('resources/list')).json();
  assert.equal(resources.length, 6);
  assert.equal(tools.find(t=>t.name==="review_import_candidates")._meta.ui.resourceUri,"ui://carerecord/candidate-review-v1.html");
  assert.ok(resources.some(r=>r.uri==="ui://carerecord/candidate-review-v1.html"));
  const shiftResource = resources.find(r => r.uri === "ui://carerecord/shift-work-v1.html");
  assert.equal(shiftResource.mimeType, "text/html;profile=mcp-app");
  for (const name of ["list_shifts","propose_shift_create","prepare_shift_update","prepare_shift_updates_batch","prepare_shift_cancel"]) assert.equal(tools.find(t => t.name === name)._meta.ui.resourceUri,shiftResource.uri);
  const statisticsUri = 'ui://carerecord/monthly-statistics-v1.html';
  const statisticsTool=tools.find(t=>t.name==='get_monthly_statistics');
  assert.equal(statisticsTool._meta.ui.resourceUri,statisticsUri);
  assert.equal(statisticsTool._meta['ui/resourceUri'],statisticsUri);
  const statistics=resources.find(r=>r.uri===statisticsUri);
  assert.equal(statistics.mimeType,'text/html;profile=mcp-app');
  assert.deepEqual(statistics._meta.ui.csp,{connectDomains:[],resourceDomains:[]});
  const statisticsRead=await(await discover('resources/read',{uri:statisticsUri})).json();
  assert.match(statisticsRead.contents[0].text,/月次の運営集計/);
  const overviewUri = 'ui://carerecord/my-overview-v1.html';
  const overviewTool = tools.find(t => t.name === 'get_my_dashboard');
  assert.equal(overviewTool._meta.ui.resourceUri, overviewUri);
  assert.equal(overviewTool._meta['ui/resourceUri'], overviewUri);
  const overview = resources.find(r => r.uri === overviewUri);
  assert.equal(overview.mimeType, 'text/html;profile=mcp-app');
  assert.deepEqual(overview._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  const overviewRead = await (await discover('resources/read', { uri: overview.uri })).json();
  assert.match(overviewRead.contents[0].text, /マイ業務の確認先/);
  const queueResource = resources.find(r => r.uri === resourceUri);
  assert.equal(queueResource.uri, resourceUri);
  assert.equal(queueResource.mimeType, 'text/html;profile=mcp-app');
  assert.deepEqual(queueResource._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  const { contents } = await (await discover('resources/read', { uri: resourceUri })).json();
  assert.equal(contents.length, 1);
  assert.equal(contents[0].uri, resourceUri);
  assert.equal(contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.deepEqual(contents[0]._meta, queueResource._meta);
  assert.match(contents[0].text, /提供記録の承認待ち/);
  assert.doesNotMatch(contents[0].text, /<script[^>]*src=|https:\/\/edge-contract.invalid/);
  const importUri = 'ui://carerecord/import-receipt-v1.html';
  for (const name of ['submit_record_candidate', 'submit_record_candidates_batch']) {
    const tool = tools.find(t => t.name === name);
    assert.equal(tool._meta.ui.resourceUri, importUri);
    assert.equal(tool._meta['ui/resourceUri'], importUri);
  }
  const receipt = resources.find(resource => resource.uri === importUri);
  assert.equal(receipt.mimeType, 'text/html;profile=mcp-app');
  assert.deepEqual(receipt._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  const received = await (await discover('resources/read', { uri: importUri })).json();
  assert.equal(received.contents.length, 1);
  assert.match(received.contents[0].text, /AI取込の受付結果/);
  assert.doesNotMatch(received.contents[0].text, /<script[^>]*src=/);

});
