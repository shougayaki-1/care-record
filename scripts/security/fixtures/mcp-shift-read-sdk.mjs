// This transport only dispatches read-only synthetic callbacks. It never
// starts an HTTP server or creates an SDK, database, or authentication client.
import assert from 'node:assert/strict';

export const readOperations = new Map([
  ['list_staff_availability', 'list_mcp_staff_availability'],
  ['propose_shift_change', 'propose_mcp_shift_change'],
  ['list_shifts', 'list_mcp_shifts'],
  ['find_import_shift_candidates', 'list_mcp_shifts'],
]);
export const rpcCalls = [];
export const results = new Map();
export const failures = new Map();
export const wiring = [];

export class McpServer {
  registerResource() { /* static resource not exercised in this tool-only fixture */ }
  tools = new Map();

  registerTool(name, config, run) {
    assert.ok(!this.tools.has(name), 'duplicate registration');
    this.tools.set(name, { config, run });
  }
}

export function createMcpHandler(factory) {
  return {
    async fetch(request) {
      const { jsonrpc, id, method, params } = await request.json();
      assert.equal(jsonrpc, '2.0');
      assert.equal(method, 'tools/call');
      assert.ok(readOperations.has(params.name), 'synthetic read tool only');
      const tool = factory().tools.get(params.name);
      assert.ok(tool, 'tool is registered');
      assert.deepEqual(tool.config.annotations, {
        readOnlyHint: true, openWorldHint: false, destructiveHint: false,
      });
      const result = await tool.run(tool.config.inputSchema.parse(params.arguments));
      return Response.json({ jsonrpc, id, result });
    },
  };
}

export function withSupabase(options, handler) {
  assert.deepEqual(options, { auth: 'user' });
  wiring.push('user-adapter');
  return request => handler(request, { supabase: Object.freeze({
    rpc(name, args) {
      assert.ok(results.has(name) || failures.has(name), 'unconfigured RPC is outside the synthetic read flow');
      rpcCalls.push({ name, args });
      const failure = failures.get(name);
      if (failure?.reject) return Promise.reject(new Error(failure.reject));
      if (failure?.error) return { data: results.get(name), error: failure.error };
      return { data: results.get(name), error: null };
    },
  }) });
}

export function withOAuthProtectedResource(handler) {
  wiring.push('protected-resource-adapter');
  return handler;
}
