import assert from 'node:assert/strict';

// Capture the real form and workspace tools; inject read-only synthetic RPC replies.
export const outcomeQueue = [];
export const rpcCalls = [];
export const adapters = [];

export class McpServer {
  readTools = new Map();

  registerTool(name, config, run) {
    if (name !== 'get_record_form' && name !== 'list_workspaces') return;
    assert.ok(!this.readTools.has(name));
    assert.deepEqual(config.annotations, { readOnlyHint: true, openWorldHint: false, destructiveHint: false });
    this.readTools.set(name, args => run(config.inputSchema.parse(args)));
  }
}

export function createMcpHandler(factory) {
  return {
    async fetch(request) {
      const { method, id, params } = await request.json();
      assert.equal(method, 'tools/call');
      const tool = factory().readTools.get(params.name);
      assert.ok(tool, 'only the two mock read paths are allowed');
      return Response.json({ jsonrpc: '2.0', id, result: await tool(params.arguments) });
    },
  };
}

export function withSupabase(options, handler) {
  assert.deepEqual(options, { auth: 'user' });
  adapters.push('user');
  return request => handler(request, { supabase: Object.freeze({
    async rpc(name, ...args) {
      assert.ok(['list_mcp_workspaces', 'get_mcp_self_staff_names'].includes(name));
      rpcCalls.push([name, ...args]);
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
