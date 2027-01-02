import assert from 'node:assert/strict';

export const calls = [];
export const replies = [];
export const adapters = [];

export class McpServer {
  registerResource() { /* static resource not exercised in this tool-only fixture */ }
  registerTool(name, config, run) {
    if (name !== 'get_shift') return;
    assert.equal(this.detail, undefined);
    assert.deepEqual(config.annotations, { readOnlyHint: true, openWorldHint: false, destructiveHint: false });
    this.detail = args => run(config.inputSchema.parse(args));
  }
}

export function createMcpHandler(factory) {
  return {
    async fetch(request) {
      const { jsonrpc, method, id, params } = await request.json();
      assert.equal(jsonrpc, '2.0');
      assert.equal(method, 'tools/call');
      assert.equal(params.name, 'get_shift');
      return Response.json({ jsonrpc, id, result: await factory().detail(params.arguments) });
    },
  };
}

export function withSupabase(options, handler) {
  assert.deepEqual(options, { auth: 'user' });
  adapters.push('user');
  return request => handler(request, { supabase: Object.freeze({
    rpc(name, args) {
      assert.ok(name === 'check_mcp_shift_read' || name === 'get_mcp_shift', 'read entry cannot write');
      calls.push([name, args]);
      const reply = replies.shift();
      assert.ok(reply, 'unexpected RPC');
      if (reply.reject) return Promise.reject(new Error(reply.reject));
      return { data: reply.data, error: reply.error ?? null };
    },
  }) });
}

export function withOAuthProtectedResource(handler) {
  adapters.push('oauth');
  return handler;
}
