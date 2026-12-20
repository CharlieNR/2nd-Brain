// Minimal Appwrite REST client for the 2nd Brain desktop app (runs in Electron's main process).
// It talks to the same Appwrite project, tables and bucket as the Apple apps and the Claude connector.
'use strict';

const crypto = require('node:crypto');

const KINDS = ['note', 'fact', 'decision', 'insight', 'snippet', 'link', 'todo', 'person', 'reference'];
const BUCKET = 'attachments';

class AppwriteError extends Error {
  constructor(message, status, type) {
    super(message);
    this.status = status;
    this.type = type;
  }
}

/** Owner-only permissions, the same as the Apple apps and the connector use. */
function ownerPermissions(uid) {
  return [`read("user:${uid}")`, `update("user:${uid}")`, `delete("user:${uid}")`];
}

/** A new connection token: "sb_" + 32 random bytes, base64url. */
function makeToken() {
  return 'sb_' + crypto.randomBytes(32).toString('base64url');
}

/** Must match the server: sha256(token.trim()) as lowercase hex. */
function hashToken(token) {
  return crypto.createHash('sha256').update(token.trim()).digest('hex');
}

/** Turns "Rust, CLI  #tools" into ["rust", "cli", "tools"]. */
function parseTags(text) {
  const seen = new Set();
  return String(text || '')
    .split(/[,\s]+/)
    .map((t) => t.trim().toLowerCase().replace(/#/g, ''))
    .filter((t) => t && !seen.has(t) && seen.add(t));
}

const q = {
  orderDesc: (attr) => JSON.stringify({ method: 'orderDesc', attribute: attr }),
  limit: (n) => JSON.stringify({ method: 'limit', values: [n] }),
  cursorAfter: (id) => JSON.stringify({ method: 'cursorAfter', values: [id] }),
};

function toMemory(row) {
  return {
    id: row.$id,
    title: row.title || '',
    content: row.content || '',
    kind: KINDS.includes(row.kind) ? row.kind : 'note',
    tags: (row.tags || []).filter(Boolean),
    project: row.project || null,
    source: row.source || null,
    sourceUrl: row.sourceUrl || null,
    pinned: !!row.pinned,
    attachments: (row.attachments || []).filter(Boolean),
    createdAt: row.$createdAt,
    updatedAt: row.$updatedAt,
  };
}

class Brain {
  /**
   * @param {{endpoint:string, projectId:string, databaseId?:string, connectorUrl?:string}} config
   * @param {{load():string|null, save(s:string|null):void}} [sessionStore] persists the session cookie
   * @param {typeof fetch} [fetchImpl]
   */
  constructor(config, sessionStore, fetchImpl = fetch) {
    this.endpoint = config.endpoint.replace(/\/+$/, '');
    this.projectId = config.projectId;
    this.db = config.databaseId || 'brain';
    this.connectorBase = (config.connectorUrl || '').replace(/\/+$/, '') || null;
    this.sessionStore = sessionStore;
    this.fetch = fetchImpl;
    this.cookies = {};
    const saved = sessionStore?.load();
    if (saved) {
      try { this.cookies = JSON.parse(saved); } catch { this.cookies = {}; }
    }
    this.user = null;
    this.source = 'Windows app';
  }

  // ---------- HTTP ----------

  async request(method, path, { body, query, form, raw } = {}) {
    let url = this.endpoint + path;
    if (query) {
      const sp = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (Array.isArray(v)) v.forEach((x) => sp.append(`${k}[]`, x));
        else if (v !== undefined) sp.append(k, v);
      }
      url += '?' + sp.toString();
    }
    const headers = {
      'X-Appwrite-Project': this.projectId,
      'X-Appwrite-Response-Format': '1.8.0',
      'User-Agent': '2ndBrainWindows/1.0',
    };
    const cookie = Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
    if (cookie) headers.Cookie = cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await this.fetch(url, { method, headers, body: payload });
    this.captureCookies(res);
    if (raw && res.ok) return Buffer.from(await res.arrayBuffer());
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const msg = (data && data.message) || `${res.status} ${res.statusText}`;
      throw new AppwriteError(msg, res.status, data && data.type);
    }
    return data;
  }

  captureCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    let changed = false;
    for (const c of list) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      if (i < 0) continue;
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (!name.startsWith('a_session')) continue;
      const expired = attrs.some((a) => /expires=thu, 01 jan 1970/i.test(a) || /max-age=0/i.test(a)) || value === '' || value === 'deleted';
      if (expired) delete this.cookies[name];
      else this.cookies[name] = value;
      changed = true;
    }
    if (changed) this.sessionStore?.save(Object.keys(this.cookies).length ? JSON.stringify(this.cookies) : null);
  }

  // ---------- Account ----------

  async currentUser() {
    if (!Object.keys(this.cookies).length) return null;
    try {
      this.user = await this.request('GET', '/account');
      return { id: this.user.$id, email: this.user.email, name: this.user.name };
    } catch (e) {
      if (e.status === 401) {
        this.cookies = {};
        this.sessionStore?.save(null);
        return null;
      }
      throw e;
    }
  }

  async signIn(email, password) {
    await this.request('POST', '/account/sessions/email', { body: { email, password } });
    return this.currentUser();
  }

  async signUp(email, password, name) {
    await this.request('POST', '/account', {
      body: { userId: 'unique()', email, password, name: name || email.split('@')[0] },
    });
    return this.signIn(email, password);
  }

  async signOut() {
    try { await this.request('DELETE', '/account/sessions/current'); } catch { /* already gone */ }
    this.cookies = {};
    this.user = null;
    this.sessionStore?.save(null);
  }

  requireUser() {
    if (!this.user) throw new AppwriteError('Not signed in.', 401);
    return this.user.$id;
  }

  // ---------- Memories ----------

  async listMemories() {
    const out = [];
    let cursor = null;
    do {
      const queries = [q.orderDesc('$updatedAt'), q.limit(500)];
      if (cursor) queries.push(q.cursorAfter(cursor));
      const page = await this.request('GET', `/tablesdb/${this.db}/tables/memories/rows`, { query: { queries } });
      out.push(...page.rows.map(toMemory));
      cursor = page.rows.length === 500 ? page.rows[page.rows.length - 1].$id : null;
    } while (cursor);
    return out;
  }

  fields(draft, withSource) {
    const project = String(draft.project || '').trim();
    const sourceUrl = String(draft.sourceUrl || '').trim();
    const f = {
      title: String(draft.title || '').trim(),
      content: String(draft.content || ''),
      kind: KINDS.includes(draft.kind) ? draft.kind : 'note',
      tags: Array.isArray(draft.tags) ? draft.tags : parseTags(draft.tags),
      pinned: !!draft.pinned,
      attachments: draft.attachments || [],
      project: project || null,
      sourceUrl: sourceUrl || null,
    };
    if (withSource) f.source = this.source;
    if (!f.title || !f.content.trim()) throw new AppwriteError('A memory needs a title and some content.', 400);
    return f;
  }

  async createMemory(draft) {
    const uid = this.requireUser();
    const data = { ...this.fields(draft, true), userId: uid };
    const row = await this.request('POST', `/tablesdb/${this.db}/tables/memories/rows`, {
      body: { rowId: 'unique()', data, permissions: ownerPermissions(uid) },
    });
    return toMemory(row);
  }

  async updateMemory(id, draft) {
    const row = await this.request('PATCH', `/tablesdb/${this.db}/tables/memories/rows/${id}`, {
      body: { data: this.fields(draft, false) },
    });
    return toMemory(row);
  }

  async setPinned(id, pinned) {
    const row = await this.request('PATCH', `/tablesdb/${this.db}/tables/memories/rows/${id}`, { body: { data: { pinned: !!pinned } } });
    return toMemory(row);
  }

  async deleteMemory(id, attachments = []) {
    for (const f of attachments) {
      try { await this.deleteFile(f); } catch { /* already gone */ }
    }
    await this.request('DELETE', `/tablesdb/${this.db}/tables/memories/rows/${id}`);
  }

  // ---------- Attachments ----------

  async fileInfo(id) {
    const f = await this.request('GET', `/storage/buckets/${BUCKET}/files/${id}`);
    return { id: f.$id, name: f.name, mimeType: f.mimeType, size: f.sizeOriginal };
  }

  async fileData(id) {
    return this.request('GET', `/storage/buckets/${BUCKET}/files/${id}/download`, { raw: true });
  }

  async uploadFile(name, mimeType, data) {
    const uid = this.requireUser();
    if (data.length > 30 * 1024 * 1024) throw new AppwriteError(`${name} is larger than 30 MB.`, 400);
    const form = new FormData();
    form.append('fileId', 'unique()');
    form.append('file', new Blob([data], { type: mimeType || 'application/octet-stream' }), name);
    for (const p of ownerPermissions(uid)) form.append('permissions[]', p);
    const f = await this.request('POST', `/storage/buckets/${BUCKET}/files`, { form });
    return { id: f.$id, name: f.name, mimeType: f.mimeType, size: f.sizeOriginal };
  }

  async deleteFile(id) {
    await this.request('DELETE', `/storage/buckets/${BUCKET}/files/${id}`);
  }

  // ---------- Claude connection tokens ----------

  async listTokens() {
    const page = await this.request('GET', `/tablesdb/${this.db}/tables/tokens/rows`, {
      query: { queries: [q.orderDesc('$createdAt'), q.limit(100)] },
    });
    return page.rows.map((r) => ({ id: r.$id, label: r.label || 'Claude', prefix: r.prefix, lastUsedAt: r.lastUsedAt, createdAt: r.$createdAt }));
  }

  async createToken(label) {
    const uid = this.requireUser();
    const token = makeToken();
    const row = await this.request('POST', `/tablesdb/${this.db}/tables/tokens/rows`, {
      body: {
        rowId: 'unique()',
        data: { label, tokenHash: hashToken(token), prefix: token.slice(0, 8), userId: uid },
        permissions: ownerPermissions(uid),
      },
    });
    return { record: { id: row.$id, label, prefix: row.prefix, lastUsedAt: null, createdAt: row.$createdAt }, token };
  }

  async deleteToken(id) {
    await this.request('DELETE', `/tablesdb/${this.db}/tables/tokens/rows/${id}`);
  }
}

module.exports = { Brain, AppwriteError, makeToken, hashToken, parseTags, ownerPermissions, KINDS };
