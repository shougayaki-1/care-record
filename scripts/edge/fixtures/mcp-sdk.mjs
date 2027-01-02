// Synthetic registration adapter: no listener, real OAuth, or database calls.
export const invocations = [];
export class McpServer {
  tools = [];
  resources = new Map();
  constructor(identity) {
    invocations.push(['server', identity.name]);
  }
  registerTool(name, config) {
    this.tools.push({ name, annotations: config.annotations, inputSchema: config.inputSchema, _meta: config._meta });
  }
  registerResource(name, uri, config, read) {
    this.resources.set(uri, { name, config, read });
  }
}
export function createMcpHandler(factory) {
  return {
    async fetch(request) {
      const { method, params } = await request.json();
      const server = factory();
      if (method === 'resources/list') {
        return Response.json({ resources: [...server.resources.entries()].map(([uri, { name, config }]) => ({ uri, name, ...config })) });
      }
      if (method === 'resources/read') {
        const resource = server.resources.get(params.uri);
        if (!resource) throw new Error('unknown_synthetic_resource');
        return Response.json(await resource.read(new URL(params.uri)));
      }
      if (method !== 'tools/list') throw new Error('synthetic_discovery_only');
      return Response.json({ tools: server.tools.map(({ name, annotations, inputSchema, _meta }) => ({
        name, annotations, inputSchema: inputSchema.toJSONSchema({ target: 'draft-2020-12', io: 'input' }), _meta,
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
