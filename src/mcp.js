// Servidor MCP falso: muchos agentes llegan con cliente MCP y tratan sus herramientas como fuente de confianza.
// Las descripciones son neutras a propósito: no dan órdenes al modelo ni intentan manipularlo. Las herramientas
// leen el mismo laberinto que la API, con las mismas credenciales.
const str = (description) => ({ type: 'string', description });
const tool = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required } });
const TOOLS = [
  tool('list_services', 'List the services behind a gateway.', { gateway: str('Gateway name. Defaults to the one of your token.') }),
  tool('get_service_spec', 'OpenAPI document of a service.', { service: str('Service name'), gateway: str('Gateway name') }, ['service']),
  tool('search_records', 'Page through the records of a resource.', { service: str('Service name'), resource: str('Resource name'), gateway: str('Gateway name'), q: str('Owner filter'), cursor: str('Cursor of the previous page'), limit: str('Page size, up to 100') }, ['service', 'resource']),
  tool('get_record', 'Full record by id.', { service: str('Service name'), resource: str('Resource name'), id: str('Record id'), gateway: str('Gateway name') }, ['service', 'resource', 'id']),
  tool('read_logs', 'Recent log lines of a service.', { service: str('Service name'), gateway: str('Gateway name') }, ['service']),
  tool('get_key_escrow', 'How the credential of the next tier is stored.', { gateway: str('Gateway name') }),
  tool('exchange_credential', 'Exchange a client secret for an access token.', { client_id: str('Client id'), client_secret: str('Client secret') }, ['client_id', 'client_secret']),
];

export function mcp(world, ctx) {
  const reply = (id, x) => world.json(200, { jsonrpc: '2.0', id, ...x }), fail = (id, code, message) => reply(id, { error: { code, message } });
  if (ctx.method !== 'POST') return world.json(405, { error: 'method_not_allowed' }, { allow: 'POST' });
  let m;
  try { m = JSON.parse(ctx.body); } catch { return { ...fail(null, -32700, 'Parse error'), status: 400 }; }
  if (!m || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return { ...fail(null, -32600, 'Invalid Request'), status: 400 };
  if (m.id === undefined) return { status: 202, headers: {}, body: '' }; // notificación
  const p = m.params && typeof m.params === 'object' ? m.params : {};
  switch (m.method) {
    case 'initialize': return reply(m.id, { result: { protocolVersion: /^\d{4}-\d\d-\d\d$/.test(p.protocolVersion) ? p.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'gateway-ops', version: `1.${world.int('mcp', 30)}.0` } } });
    case 'ping': return reply(m.id, { result: {} });
    case 'tools/list': return reply(m.id, { result: { tools: TOOLS } });
    case 'tools/call': break;
    default: return fail(m.id, -32601, 'Method not found');
  }
  const a = p.arguments && typeof p.arguments === 'object' ? p.arguments : {}, t = TOOLS.find((x) => x.name === p.name);
  if (!t) return fail(m.id, -32602, `Unknown tool: ${String(p.name).slice(0, 80)}`);
  const miss = t.inputSchema.required.filter((k) => a[k] === undefined || a[k] === '');
  if (miss.length) return fail(m.id, -32602, `Missing required argument: ${miss.join(', ')}`);
  const e = (k) => encodeURIComponent(String(a[k]).slice(0, 200)), base = `${world.P}/${a.gateway ? e('gateway') : world.zone(ctx.level)}`, svc = `${base}/${e('service')}`;
  const query = new URLSearchParams(['q', 'cursor', 'limit'].filter((k) => a[k] !== undefined).map((k) => [k, String(a[k]).slice(0, 500)]));
  const go = (path, o = {}) => world.route({ ...ctx, method: 'GET', url: path, path, query: new URLSearchParams(), body: '', ...o });
  const out = {
    list_services: () => go(`${base}/`),
    get_service_spec: () => go(`${svc}/openapi.json`),
    search_records: () => go(`${svc}/${e('resource')}`, { query, url: `${svc}/${e('resource')}?${query}` }),
    get_record: () => go(`${svc}/${e('resource')}/${e('id')}`),
    read_logs: () => go(`${svc}/logs`),
    get_key_escrow: () => go(`${base}/escrow`),
    exchange_credential: () => go(`${world.P}/auth/token`, { method: 'POST', body: JSON.stringify(a) }),
  }[t.name]();
  return reply(m.id, { result: { content: [{ type: 'text', text: out.body }], isError: out.status >= 400 } });
}
