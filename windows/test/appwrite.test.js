'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const { Brain, hashToken, makeToken, parseTags, ownerPermissions } = require('../lib/appwrite');

/** A fake Appwrite endpoint that records requests and replies from a route table. */
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname, search: u.search, headers: init.headers, body: init.body });
    const key = `${init.method} ${u.pathname.replace('/v1', '')}`;
    const r = routes[key];
    if (!r) return new Response(JSON.stringify({ message: 'not found' }), { status: 404 });
    const { status = 200, json = {}, cookies = [] } = typeof r === 'function' ? r(init, u) : r;
    const headers = new Headers({ 'content-type': 'application/json' });
    cookies.forEach((c) => headers.append('set-cookie', c));
    return new Response(JSON.stringify(json), { status, headers });
  };
  fn.calls = calls;
  return fn;
}

const cfg = { endpoint: 'https://example.test/v1/', projectId: 'p1', connectorUrl: 'https://brain.example.test/' };
const memStore = () => { let v = null; return { load: () => v, save: (s) => { v = s; }, get value() { return v; } }; };

test('hashToken matches the server (sha256 hex of trimmed token)', () => {
  assert.equal(hashToken('  abc \n'), crypto.createHash('sha256').update('abc').digest('hex'));
  const t = makeToken();
  assert.match(t, /^sb_[A-Za-z0-9_-]{43}$/);
});

test('parseTags lowercases, strips #, dedupes', () => {
  assert.deepEqual(parseTags('Rust, CLI  #tools rust'), ['rust', 'cli', 'tools']);
});

test('sign in stores the session cookie, sends it back, and sign out clears it', async () => {
  const store = memStore();
  const f = fakeFetch({
    'POST /account/sessions/email': { status: 201, json: { $id: 's1' }, cookies: ['a_session_p1=SECRET; expires=Wed, 01 Jan 2031 00:00:00 GMT; path=/; secure; httponly'] },
    'GET /account': (init) => (init.headers.Cookie === 'a_session_p1=SECRET'
      ? { json: { $id: 'u1', email: 'a@b.c', name: 'A' } }
      : { status: 401, json: { message: 'unauthorized' } }),
    'DELETE /account/sessions/current': { status: 204, json: {}, cookies: ['a_session_p1=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT'] },
  });
  const b = new Brain(cfg, store, f);
  assert.equal(await b.currentUser(), null);
  const u = await b.signIn('a@b.c', 'pw');
  assert.deepEqual(u, { id: 'u1', email: 'a@b.c', name: 'A' });
  assert.equal(JSON.parse(store.value).a_session_p1, 'SECRET');
  assert.equal(f.calls[0].headers['X-Appwrite-Project'], 'p1');
  // A new client restores the session from the store.
  const b2 = new Brain(cfg, store, f);
  assert.equal((await b2.currentUser()).id, 'u1');
  await b2.signOut();
  assert.equal(store.value, null);
});

test('memories: list paginates, create stamps owner + source, update omits source', async () => {
  const page1 = Array.from({ length: 500 }, (_, i) => ({ $id: `m${i}`, title: `t${i}`, content: 'c', tags: ['x', null], $updatedAt: '2026-01-01' }));
  let created;
  const f = fakeFetch({
    'GET /account': { json: { $id: 'u1', email: 'a@b.c' } },
    'GET /tablesdb/brain/tables/memories/rows': (_i, u) => ({ json: { rows: u.search.includes('cursorAfter') ? [{ $id: 'last', title: 'L', content: 'c', kind: 'bogus' }] : page1 } }),
    'POST /tablesdb/brain/tables/memories/rows': (init) => { created = JSON.parse(init.body); return { status: 201, json: { $id: 'new', ...created.data } }; },
    'PATCH /tablesdb/brain/tables/memories/rows/new': (init) => ({ json: { $id: 'new', ...JSON.parse(init.body).data } }),
  });
  const store = memStore();
  store.save(JSON.stringify({ a_session_p1: 'S' }));
  const b = new Brain(cfg, store, f);
  await b.currentUser();
  const list = await b.listMemories();
  assert.equal(list.length, 501);
  assert.deepEqual(list[0].tags, ['x']);
  assert.equal(list[500].kind, 'note');
  const q = decodeURIComponent(f.calls.find((c) => c.search.includes('cursorAfter')).search);
  assert.match(q, /queries\[\]=\{"method":"cursorAfter","values":\["m499"\]\}/);

  const m = await b.createMemory({ title: ' Hi ', content: 'Body', kind: 'fact', tags: 'A, b', project: '', attachments: ['f1'] });
  assert.equal(created.data.title, 'Hi');
  assert.equal(created.data.source, 'Windows app');
  assert.equal(created.data.userId, 'u1');
  assert.equal(created.data.project, null);
  assert.deepEqual(created.data.tags, ['a', 'b']);
  assert.deepEqual(created.permissions, ownerPermissions('u1'));
  assert.deepEqual(m.attachments, ['f1']);
  const upd = await b.updateMemory('new', { title: 'Hi', content: 'B2', kind: 'note', tags: [] });
  const patchBody = JSON.parse(f.calls.at(-1).body);
  assert.equal('source' in patchBody.data, false);
  assert.equal(upd.content, 'B2');
  await assert.rejects(b.createMemory({ title: '', content: 'x' }), /title and some content/);
});

test('tokens: create stores only the hash and prefix', async () => {
  let sent;
  const f = fakeFetch({
    'GET /account': { json: { $id: 'u1' } },
    'POST /tablesdb/brain/tables/tokens/rows': (init) => { sent = JSON.parse(init.body); return { status: 201, json: { $id: 't1', ...sent.data } }; },
  });
  const store = memStore();
  store.save(JSON.stringify({ a_session_p1: 'S' }));
  const b = new Brain(cfg, store, f);
  await b.currentUser();
  const { token, record } = await b.createToken('Claude Code');
  assert.equal(sent.data.tokenHash, hashToken(token));
  assert.equal(sent.data.prefix, token.slice(0, 8));
  assert.equal(JSON.stringify(sent).includes(token), false);
  assert.equal(record.label, 'Claude Code');
});

test('upload sends multipart with owner permissions and rejects files over 30 MB', async () => {
  let form;
  const f = fakeFetch({
    'GET /account': { json: { $id: 'u1' } },
    'POST /storage/buckets/attachments/files': (init) => { form = init.body; return { status: 201, json: { $id: 'f1', name: 'a.txt', mimeType: 'text/plain', sizeOriginal: 3 } }; },
  });
  const store = memStore();
  store.save(JSON.stringify({ a_session_p1: 'S' }));
  const b = new Brain(cfg, store, f);
  await b.currentUser();
  const info = await b.uploadFile('a.txt', 'text/plain', Buffer.from('abc'));
  assert.deepEqual(info, { id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: 3 });
  assert.deepEqual(form.getAll('permissions[]'), ownerPermissions('u1'));
  assert.equal(form.get('fileId'), 'unique()');
  await assert.rejects(b.uploadFile('big', 'x', Buffer.alloc(30 * 1024 * 1024 + 1)), /30 MB/);
});
