import { createHash } from 'node:crypto';
import { handleRpc, projectContext, SERVER_NAME, SERVER_VERSION, TOOLS } from './mcp';
import type { Store, TokenInfo } from './types';

/** Platform-neutral request/response so the router can run on Appwrite, Node, or tests. */
export interface HttpRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  query: Record<string, string | undefined>;
  body?: string;
}
export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const json = (status: number, body: unknown): HttpResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
const text = (status: number, body: string, type = 'text/plain; charset=utf-8'): HttpResponse => ({
  status,
  headers: { 'content-type': type },
  body,
});
const empty = (status: number): HttpResponse => ({ status, headers: {}, body: '' });

/** Must match the apps: sha256(token.trim()) as lowercase hex. */
export const hashToken = (t: string) => createHash('sha256').update(t.trim()).digest('hex');

// Small warm-container cache so each JSON-RPC call doesn't re-query the token table.
const tokenCache = new Map<string, { info: TokenInfo | null; at: number }>();
const touched = new Map<string, number>();

export function clearTokenCache() {
  tokenCache.clear();
  touched.clear();
}

async function authenticate(store: Store, raw: string | undefined): Promise<TokenInfo | null> {
  if (!raw || raw.length < 20) return null;
  const h = hashToken(raw);
  const hit = tokenCache.get(h);
  let info: TokenInfo | null;
  if (hit && Date.now() - hit.at < 60_000) info = hit.info;
  else {
    info = await store.resolveToken(h);
    tokenCache.set(h, { info, at: Date.now() });
  }
  if (info && Date.now() - (touched.get(info.id) ?? 0) > 300_000) {
    touched.set(info.id, Date.now());
    await store.touchToken(info).catch(() => {});
  }
  return info;
}

function bearer(req: HttpRequest): string | undefined {
  const auth = req.headers['authorization'] ?? req.headers['Authorization'];
  const m = auth?.match(/^Bearer\s+(.+)$/i);
  return m?.[1]?.trim() || req.headers['x-brain-token'] || req.query.token;
}

const parse = (body?: string) => (body ? JSON.parse(body) : undefined);

export async function route(req: HttpRequest, store: Store): Promise<HttpResponse> {
  const method = req.method.toUpperCase();
  const path = (req.path || '/').replace(/\/+$/, '') || '/';

  if (method === 'OPTIONS') {
    return {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
        'access-control-allow-headers': '*',
      },
      body: '',
    };
  }

  if (path === '/' || path === '/health') {
    return json(200, { name: SERVER_NAME, version: SERVER_VERSION, ok: true, mcp: '/mcp/<token>' });
  }

  // --- MCP Streamable HTTP endpoint (stateless, JSON responses) ----------
  const mcpMatch = path.match(/^\/mcp(?:\/([A-Za-z0-9_-]+))?$/);
  if (mcpMatch) {
    if (method === 'GET') return text(405, 'This server does not offer an SSE stream.');
    if (method === 'DELETE') return empty(200);
    if (method !== 'POST') return text(405, 'Method not allowed');

    const token = await authenticate(store, mcpMatch[1] ?? bearer(req));
    if (!token) {
      return json(401, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32001, message: 'Missing or invalid 2nd Brain token. Create one in the 2nd Brain app → Settings → Claude connections.' },
      });
    }

    let payload: any;
    try {
      payload = parse(req.body);
    } catch {
      return json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const ctx = { store, token };
    if (Array.isArray(payload)) {
      const results = (await Promise.all(payload.map((m) => handleRpc(m, ctx)))).filter(Boolean);
      return results.length ? json(200, results) : empty(202);
    }
    const result = await handleRpc(payload, ctx);
    return result ? json(200, result) : empty(202);
  }

  // --- Plain REST helpers for hooks & scripts ---------------------------
  if (path === '/context' && method === 'GET') {
    const token = await authenticate(store, bearer(req));
    if (!token) return text(401, 'invalid token');
    const limit = Math.min(Number(req.query.limit) || 15, 50);
    return text(200, await projectContext(store, token.owner, req.query.project || undefined, limit), 'text/markdown; charset=utf-8');
  }

  if (path === '/api/memories' && method === 'POST') {
    const token = await authenticate(store, bearer(req));
    if (!token) return json(401, { error: 'invalid token' });
    let args: any;
    try {
      args = parse(req.body) ?? {};
    } catch {
      return json(400, { error: 'invalid JSON' });
    }
    const remember = TOOLS.find((t) => t.name === 'remember')!;
    try {
      return json(200, { ok: true, message: (await remember.run(args, { store, token })) as string });
    } catch (e: any) {
      return json(400, { error: e?.message ?? String(e) });
    }
  }

  if (path === '/api/search' && method === 'GET') {
    const token = await authenticate(store, bearer(req));
    if (!token) return text(401, 'invalid token');
    const tool = TOOLS.find((t) => t.name === 'search_memories')!;
    return text(
      200,
      (await tool.run({ query: req.query.q ?? '', project: req.query.project, limit: req.query.limit }, { store, token })) as string,
      'text/markdown; charset=utf-8',
    );
  }

  return text(404, 'Not found');
}
