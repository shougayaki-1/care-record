// Synthetic registration adapter: no listener, real OAuth, or database calls.
export const invocations = [];
export class McpServer {
  tools = [];
  constructor(identity) {
    invocations.push(['server', identity.name]);
  }
  registerTool(name, config) {
    this.tools.push({ name, annotations: config.annotations, inputSchema: config.inputSchema });
  }
}
export function createMcpHandler(factory) {
  return {
    async fetch(request) {
      if ((await request.json()).method !== 'tools/list') throw new Error('synthetic_tools_list_only');
      return Response.json({ tools: factory().tools.map(({ name, annotations, inputSchema }) => ({
        name, annotations, inputSchema: inputSchema.toJSONSchema({ target: 'draft-2020-12', io: 'input' }),
      })) });
    },
  };
}
export function withSupabase(options, handler) {
  invocations.push(['supabase', options.auth]);
  return request => handler(request, { supabase: {
    rpc() { throw new Error('synthetic_database_forbidden'); },
  } });
}
export function withOAuthProtectedResource(handler) {
  invocations.push(['oauth']);
  return handler;
}
