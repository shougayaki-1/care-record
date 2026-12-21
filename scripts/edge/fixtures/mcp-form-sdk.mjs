import assert from 'node:assert/strict';

// Capture just the real form tool and inject read-only synthetic RPC replies.
export const outcomeQueue = [];
export const rpcCalls = [];
export const adapters = [];

export class McpServer {
  registerTool(name, config, run) {
    if (name !== 'get_record_form') return;
    assert.equal(this.form, undefined);
    assert.deepEqual(config.annotations, { readOnlyHint: true, openWorldHint: false, destructiveHint: false });
    this.form = args => run(config.inputSchema.parse(args));
  }
}

export function createMcpHandler(factory) {
  return {
    async fetch(request) {
      const { method, id, params } = await request.json();
      assert.equal(method, 'tools/call');
      assert.equal(params.name, 'get_record_form');
      return Response.json({ jsonrpc: '2.0', id, result: await factory().form(params.arguments) });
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
