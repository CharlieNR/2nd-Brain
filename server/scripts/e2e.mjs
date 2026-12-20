// Live end-to-end check against the deployed connector.
//   SECOND_BRAIN_URL=https://… SECOND_BRAIN_TOKEN=sb_… node scripts/e2e.mjs
// Creates one memory, finds it, updates it, reads the hook context, then deletes it.
const base = (process.env.SECOND_BRAIN_URL ?? '').replace(/\/+$/, '');
const token = process.env.SECOND_BRAIN_TOKEN;
if (!base || !token) {
  console.error('Set SECOND_BRAIN_URL and SECOND_BRAIN_TOKEN');
  process.exit(1);
}
let id = 0;
async function rpc(method, params, via = 'header') {
  const url = via === 'path' ? `${base}/mcp/${token}` : `${base}/mcp`;
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (via === 'header') headers.authorization = `Bearer ${token}`;
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
  const body = await r.json();
  if (!r.ok || body.error) throw new Error(`${method}: HTTP ${r.status} ${JSON.stringify(body)}`);
  return body.result;
}
const call = async (name, args) => {
  const res = await rpc('tools/call', { name, arguments: args });
  if (res.isError) throw new Error(`${name}: ${res.content[0].text}`);
  return res.content[0].text;
};
const ok = (cond, msg) => {
  if (!cond) throw new Error('FAILED: ' + msg);
  console.log('✓ ' + msg);
};

const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } }, 'path');
ok(init.serverInfo.name === 'second-brain', `initialize via URL token (protocol ${init.protocolVersion})`);
const tools = await rpc('tools/list');
ok(tools.tools.length === 9, `tools/list via Bearer header (${tools.tools.map((t) => t.name).join(', ')})`);

const marker = `e2e-${Date.now()}`;
const saved = await call('remember', { title: `E2E check ${marker}`, content: `Temporary memory written by scripts/e2e.mjs (${marker}).`, kind: 'note', tags: ['e2e'], project: 'second-brain-e2e' });
const mid = saved.match(/id: ([A-Za-z0-9]+)/)?.[1];
ok(!!mid, `remember → ${mid}`);
ok((await call('search_memories', { query: marker })).includes(mid), 'search_memories finds it');
await call('update_memory', { id: mid, content: 'appended line', append: true });
ok((await call('get_memory', { id: mid })).includes('appended line'), 'update_memory(append) + get_memory');
const ctx = await (await fetch(`${base}/context?project=second-brain-e2e`, { headers: { authorization: `Bearer ${token}` } })).text();
ok(ctx.includes(marker), 'GET /context (SessionStart hook) includes it');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
ok(/Attached/.test(await call('attach_file', { memory_id: mid, filename: 'pixel.png', content_base64: png })), 'attach_file (image)');
ok(/Attached/.test(await call('attach_file', { memory_id: mid, filename: 'notes.md', text: '# hello from e2e' })), 'attach_file (text)');
const full = await call('get_memory', { id: mid });
const fileIds = [...full.matchAll(/file_id: ([A-Za-z0-9]+)/g)].map((x) => x[1]);
ok(fileIds.length === 2, 'get_memory lists 2 attachments');
const imgRes = await rpc('tools/call', { name: 'get_attachment', arguments: { file_id: fileIds[0] } });
ok(imgRes.content.some((c) => c.type === 'image' && c.mimeType === 'image/png'), 'get_attachment returns the image');
ok((await call('get_attachment', { file_id: fileIds[1] })).includes('hello from e2e'), 'get_attachment returns text');
await call('delete_memory', { id: mid });
ok((await rpc('tools/call', { name: 'get_attachment', arguments: { file_id: fileIds[0] } })).isError, 'delete_memory also deletes attachments');
ok((await call('search_memories', { query: marker })).startsWith('No memories'), 'delete_memory removes it');
console.log('\nAll live checks passed.');
