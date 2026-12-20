import { Client, Storage, TablesDB } from 'node-appwrite';
import { route } from './http';
import { AppwriteStore } from './store';

/**
 * Appwrite Function entrypoint. Served on the function's public domain, e.g.
 *   https://<id>.<region>.appwrite.run/mcp/<token>
 * Uses the per-execution dynamic API key (x-appwrite-key) limited to the
 * function's scopes (rows.read, rows.write).
 */
export default async ({ req, res, error }: any) => {
  try {
    const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT || process.env.BRAIN_ENDPOINT;
    const client = new Client()
      .setEndpoint(endpoint!)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID!)
      .setKey(req.headers['x-appwrite-key']);
    const store = new AppwriteStore(new TablesDB(client), new Storage(client));
    const out = await route(
      {
        method: req.method,
        path: req.path,
        headers: req.headers ?? {},
        query: req.query ?? {},
        body: req.bodyText,
      },
      store,
    );
    return res.text(out.body, out.status, out.headers);
  } catch (e: any) {
    error(e?.stack ?? String(e));
    return res.text(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }), 500, {
      'content-type': 'application/json',
    });
  }
};
