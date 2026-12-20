import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearTokenCache, hashToken, route, type HttpRequest } from '../src/http';
import { MemoryStore } from '../src/store';

const TOKEN = 'sb_test_token_abcdefghijklmnopqrstuvwxyz';
const OWNER = 'sub-123::sub-123';

function setup() {
  clearTokenCache();
  const store = new MemoryStore();
  store.tokens.set(hashToken(TOKEN), { id: 'tok1', owner: OWNER, label: 'Claude Code' });
  return store;
}

function ev(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, qs: Record<string, string> = {}): HttpRequest {
  return { method, path, headers, query: qs, body: body === undefined ? undefined : JSON.stringify(body) };
}

let nextId = 1;
async function rpc(store: MemoryStore, method: string, params?: unknown, via: 'path' | 'header' = 'path') {
  const r = await route(
    via === 'path'
      ? ev('POST', `/mcp/${TOKEN}`, { jsonrpc: '2.0', id: nextId++, method, params })
      : ev('POST', '/mcp', { jsonrpc: '2.0', id: nextId++, method, params }, { authorization: `Bearer ${TOKEN}` }),
    store,
  );
  assert.equal(r.status, 200, String(r.body));
  return JSON.parse(String(r.body));
}
const call = async (store: MemoryStore, name: string, args: unknown) => {
  const res = await rpc(store, 'tools/call', { name, arguments: args });
  return { text: res.result.content[0].text as string, isError: res.result.isError as boolean };
};

test('rejects missing/invalid tokens', async () => {
  const store = setup();
  const r = await route(ev('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' }), store);
  assert.equal(r.status, 401);
  const r2 = await route(ev('POST', '/mcp/sb_wrong_token_xxxxxxxxxxxxxxxxxx', { jsonrpc: '2.0', id: 1, method: 'ping' }), store);
  assert.equal(r2.status, 401);
});

test('initialize negotiates protocol and sends instructions (path + header auth)', async () => {
  const store = setup();
  const a = await rpc(store, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  assert.equal(a.result.protocolVersion, '2025-06-18');
  assert.match(a.result.instructions, /2nd Brain/);
  const b = await rpc(store, 'initialize', { protocolVersion: '1999-01-01' }, 'header');
  assert.equal(b.result.protocolVersion, '2025-11-25');
});

test('notifications get 202, unknown methods error', async () => {
  const store = setup();
  const r = await route(ev('POST', `/mcp/${TOKEN}`, { jsonrpc: '2.0', method: 'notifications/initialized' }), store);
  assert.equal(r.status, 202);
  const u = await rpc(store, 'bogus/method');
  assert.equal(u.error.code, -32601);
  assert.equal((await route(ev('GET', `/mcp/${TOKEN}`), store)).status, 405);
});

test('tools/list exposes all tools with schemas', async () => {
  const store = setup();
  const r = await rpc(store, 'tools/list');
  const names = r.result.tools.map((t: any) => t.name);
  assert.deepEqual(names, ['remember', 'search_memories', 'list_memories', 'get_memory', 'update_memory', 'delete_memory', 'get_attachment', 'attach_file', 'brain_overview']);
  for (const t of r.result.tools) assert.equal(t.inputSchema.type, 'object');
});

test('remember → search → get → update(append) → delete', async () => {
  const store = setup();
  const saved = await call(store, 'remember', {
    title: 'Amplify owner field format',
    content: 'Gen 2 owner auth stores the owner as `sub::username`.',
    kind: 'fact',
    tags: ['Amplify', '#aws'],
    project: '2nd_Brain',
  });
  assert.equal(saved.isError, false);
  const id = saved.text.match(/id: ([0-9a-f-]{36})/)![1];
  const m = store.memories.get(id)!;
  assert.equal(m.owner, OWNER);
  assert.equal(m.source, 'Claude Code');
  assert.deepEqual(m.tags, ['amplify', 'aws']);

  await call(store, 'remember', { title: 'Grocery list', content: 'eggs, milk', kind: 'todo' });

  const s = await call(store, 'search_memories', { query: 'amplify owner' });
  assert.match(s.text, /Amplify owner field format/);
  assert.doesNotMatch(s.text, /Grocery/);

  const filtered = await call(store, 'search_memories', { query: 'owner', project: 'other' });
  assert.match(filtered.text, /No memories match/);

  const g = await call(store, 'get_memory', { id });
  assert.match(g.text, /sub::username/);

  await call(store, 'update_memory', { id, content: 'Also applies to ApiToken.', append: true, pinned: true });
  assert.match(store.memories.get(id)!.content, /sub::username`\.\n\nAlso applies/);
  assert.equal(store.memories.get(id)!.pinned, true);

  const list = await call(store, 'list_memories', { limit: 5 });
  assert.ok(list.text.indexOf('Amplify owner') < list.text.indexOf('Grocery'), 'pinned first');

  const ov = await call(store, 'brain_overview', {});
  assert.match(ov.text, /Total memories: 2/);
  assert.match(ov.text, /2nd_Brain \(1\)/);

  const d = await call(store, 'delete_memory', { id });
  assert.equal(d.isError, false);
  assert.equal(store.memories.has(id), false);
  const d2 = await call(store, 'delete_memory', { id });
  assert.equal(d2.isError, true);
});

test('remember flags similar memories', async () => {
  const store = setup();
  await call(store, 'remember', { title: 'Deploy steps for brain backend', content: 'npx ampx sandbox', tags: ['deploy'] });
  const r = await call(store, 'remember', { title: 'Deploy steps for brain backend v2', content: 'npx ampx pipeline-deploy', tags: ['deploy'] });
  assert.match(r.text, /Possibly related/);
});

test('owners are isolated', async () => {
  const store = setup();
  const other = 'sb_other_token_zzzzzzzzzzzzzzzzzzzzzzz';
  store.tokens.set(hashToken(other), { id: 'tok2', owner: 'someone-else', label: 'x' });
  const saved = await call(store, 'remember', { title: 'Private', content: 'mine' });
  const id = saved.text.match(/id: ([0-9a-f-]{36})/)![1];
  const r = await route(ev('POST', `/mcp/${other}`, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'get_memory', arguments: { id } } }), store);
  assert.equal(JSON.parse(String(r.body)).result.isError, true);
});

test('REST helpers: context + save + search', async () => {
  const store = setup();
  const auth = { authorization: `Bearer ${TOKEN}` };
  const s = await route(ev('POST', '/api/memories', { title: 'Hook note', content: 'from hook', project: 'proj' }, auth), store);
  assert.equal(s.status, 200);
  const c = await route(ev('GET', '/context', undefined, auth, { project: 'proj' }), store);
  assert.equal(c.status, 200);
  assert.match(String(c.body), /Project: proj[\s\S]*Hook note/);
  const q = await route(ev('GET', '/api/search', undefined, auth, { q: 'hook' }), store);
  assert.match(String(q.body), /Hook note/);
  assert.equal((await route(ev('GET', '/context'), store)).status, 401);
});

test('batch requests', async () => {
  const store = setup();
  const r = await route(
    ev('POST', `/mcp/${TOKEN}`, [
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ]),
    store,
  );
  const arr = JSON.parse(String(r.body));
  assert.equal(arr.length, 2);
});

test('attachments: attach text + image, list, open, owner isolation, delete cascade', async () => {
  const store = setup();
  const saved = await call(store, 'remember', { title: 'Schema', content: 'db schema notes' });
  const id = saved.text.match(/id: ([0-9a-f-]{36})/)![1];
  const t = await call(store, 'attach_file', { memory_id: id, filename: 'schema.sql', text: 'CREATE TABLE x (id int);' });
  assert.equal(t.isError, false, t.text);
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
  const i = await call(store, 'attach_file', { memory_id: id, filename: 'shot.png', content_base64: png });
  assert.equal(i.isError, false, i.text);
  assert.equal(store.memories.get(id)!.attachments!.length, 2);

  const g = await call(store, 'get_memory', { id });
  assert.match(g.text, /schema\.sql/);
  const [sqlId, pngId] = store.memories.get(id)!.attachments!;
  const sql = await call(store, 'get_attachment', { file_id: sqlId });
  assert.match(sql.text, /CREATE TABLE/);
  const img = await rpc(store, 'tools/call', { name: 'get_attachment', arguments: { file_id: pngId } });
  assert.equal(img.result.content[1].type, 'image');
  assert.equal(img.result.content[1].mimeType, 'image/png');
  assert.match((await call(store, 'list_memories', {})).text, /📎2/);

  store.files.get(sqlId)!.owner = 'someone-else';
  assert.equal((await call(store, 'get_attachment', { file_id: sqlId })).isError, true);
  store.files.get(sqlId)!.owner = OWNER;

  await call(store, 'delete_memory', { id });
  assert.equal(store.files.size, 0);
  assert.equal((await call(store, 'attach_file', { memory_id: id, filename: 'a.txt', text: 'x' })).isError, true);
});
