import assert from 'node:assert/strict';

export const adapters = [];
export const outcomes = [];
export const calls = [];

export class McpServer {
  registerResource() { /* static resource not exercised in this tool-only fixture */ }
  registerTool(name, config, run) {
    if (name !== 'get_my_dashboard') return;
    assert.equal(this.status, undefined);
    assert.deepEqual(config.annotations, { readOnlyHint: true, openWorldHint: false, destructiveHint: false });
    this.status = args => run(config.inputSchema.parse(args));
  }
}

export function createMcpHandler(factory) {
  return {
    async fetch(request) {
      const { method, id, params } = await request.json();
      assert.equal(method, 'tools/call');
      assert.equal(params.name, 'get_my_dashboard');
      return Response.json({ jsonrpc: '2.0', id, result: await factory().status(params.arguments) });
    },
  };
}

export function withSupabase(options, handler) {
  assert.deepEqual(options, { auth: 'user' });
  adapters.push('user');
  return request => handler(request, { supabase: Object.freeze({
    async rpc(name, args) {
      assert.ok(['list_mcp_workspaces', 'read_mcp_attendance_review'].includes(name));
      calls.push([name, args]);
      const outcome = outcomes.shift();
      assert.ok(outcome, 'unexpected or retried RPC');
      if (outcome.reject) throw new Error('synthetic upstream transport');
      return { data: outcome.data, error: outcome.error ?? null };
    },
  }) });
}

export function withOAuthProtectedResource(handler) {
  adapters.push('oauth');
  return handler;
}
