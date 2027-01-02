import assert from 'node:assert/strict';

// Allow candidate clarification paths too, but keep the synthetic RPC allowlist read-only.
export const outcomeQueue = [];
export const rpcCalls = [];
export const adapters = [];

export class McpServer {
  registerResource() { /* static resource not exercised in this tool-only fixture */ }
  tools = new Map();

  registerTool(name, config, run) {
    const candidate = name === 'submit_record_candidate' || name === 'submit_record_candidates_batch';
    if (!candidate && name !== 'get_record_form' && name !== 'list_workspaces' && name !== 'get_workspace_capabilities' && name !== 'search_manual' && name !== 'review_import_candidates' && name !== 'search_people') return;
    assert.ok(!this.tools.has(name));
    assert.deepEqual(config.annotations, { readOnlyHint: !candidate, openWorldHint: false, destructiveHint: false });
    this.tools.set(name, args => run(config.inputSchema.parse(args)));
  }
}

export function createMcpHandler(factory) {
  return {
    async fetch(request) {
      const { method, id, params } = await request.json();
      assert.equal(method, 'tools/call');
      const tool = factory().tools.get(params.name);
      assert.ok(tool, 'unexpected tool');
      return Response.json({ jsonrpc: '2.0', id, result: await tool(params.arguments) });
    },
  };
}

export function withSupabase(options, handler) {
  assert.deepEqual(options, { auth: 'user' });
  adapters.push('user');
  return request => handler(request, { supabase: Object.freeze({
    async rpc(name, ...args) {
      rpcCalls.push([name, ...args]);
      assert.ok(['list_mcp_workspaces', 'get_mcp_self_staff_names', 'get_mcp_business_alert_status', 'review_mcp_import_candidates', 'search_mcp_people'].includes(name));
      const next = outcomeQueue.shift();
      assert.ok(next, 'unexpected or implicitly retried RPC');
      if (next.reject) throw new Error(next.reject);
      return { data: next.data, error: next.error ?? null };
    },
  }) });
}

export function withOAuthProtectedResource(handler) {
  adapters.push('oauth');
  return handler;
}
