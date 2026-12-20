import { randomUUID } from 'node:crypto';
import { ID, Permission, Query, Role, type Storage, type TablesDB } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';
import type { Attachment, Memory, MemoryPatch, Store, TokenInfo } from './types';

export const DATABASE_ID = 'brain';
export const MEMORIES = 'memories';
export const TOKENS = 'tokens';
export const BUCKET = 'attachments';

const ownerPerms = (uid: string) => [Permission.read(Role.user(uid)), Permission.update(Role.user(uid)), Permission.delete(Role.user(uid))];

/**
 * Rows carry a `userId` column *and* row-level permissions. A client can only grant
 * permissions to roles it holds, so we trust a row's userId only when the row also
 * grants read to that same user. That stops one account from forging rows that
 * claim to belong to another.
 */
const ownedBy = (row: any, userId: string) =>
  row?.userId === userId && Array.isArray(row.$permissions) && row.$permissions.includes(`read("user:${userId}")`);

function toMemory(r: any): Memory {
  return {
    id: r.$id,
    title: r.title ?? '',
    content: r.content ?? '',
    kind: r.kind ?? null,
    tags: r.tags ?? [],
    project: r.project ?? null,
    source: r.source ?? null,
    sourceUrl: r.sourceUrl ?? null,
    pinned: !!r.pinned,
    attachments: r.attachments ?? [],
    owner: r.userId,
    createdAt: r.$createdAt,
    updatedAt: r.$updatedAt,
  };
}

export class AppwriteStore implements Store {
  constructor(private db: TablesDB, private storage?: Storage, private databaseId = DATABASE_ID) {}

  // ---- attachments (Appwrite Storage; a file is owned when it grants read to the user)
  private async fileMeta(owner: string, fileId: string): Promise<Attachment | null> {
    if (!this.storage || !fileId) return null;
    try {
      const f = await this.storage.getFile({ bucketId: BUCKET, fileId });
      if (!f.$permissions.includes(`read("user:${owner}")`)) return null;
      return { id: f.$id, name: f.name, mimeType: f.mimeType, size: f.sizeOriginal };
    } catch (e: any) {
      if (e?.code === 404) return null;
      throw e;
    }
  }

  attachmentInfo(owner: string, fileId: string) {
    return this.fileMeta(owner, fileId);
  }

  async readAttachment(owner: string, fileId: string) {
    const info = await this.fileMeta(owner, fileId);
    if (!info) return null;
    const buf = await this.storage!.getFileDownload({ bucketId: BUCKET, fileId });
    return { info, data: Buffer.from(buf) };
  }

  async uploadAttachment(owner: string, name: string, mimeType: string, data: Buffer): Promise<Attachment> {
    if (!this.storage) throw new Error('Storage is not configured');
    const f = await this.storage.createFile({
      bucketId: BUCKET,
      fileId: ID.unique(),
      file: InputFile.fromBuffer(new Uint8Array(data), name),
      permissions: ownerPerms(owner),
    });
    return { id: f.$id, name: f.name, mimeType: f.mimeType || mimeType, size: f.sizeOriginal };
  }

  async deleteAttachment(owner: string, fileId: string) {
    if (!(await this.fileMeta(owner, fileId))) return false;
    await this.storage!.deleteFile({ bucketId: BUCKET, fileId });
    return true;
  }

  async resolveToken(tokenHash: string): Promise<TokenInfo | null> {
    const res = await this.db.listRows({
      databaseId: this.databaseId,
      tableId: TOKENS,
      queries: [Query.equal('tokenHash', tokenHash), Query.limit(1)],
    });
    const row: any = res.rows[0];
    if (!row || !ownedBy(row, row.userId)) return null;
    return { id: row.$id, owner: row.userId, label: row.label ?? 'Claude' };
  }

  async touchToken(token: TokenInfo): Promise<void> {
    await this.db.updateRow({
      databaseId: this.databaseId,
      tableId: TOKENS,
      rowId: token.id,
      data: { lastUsedAt: new Date().toISOString() },
    });
  }

  async listAll(owner: string): Promise<Memory[]> {
    const out: Memory[] = [];
    let cursor: string | undefined;
    for (;;) {
      const queries = [Query.equal('userId', owner), Query.orderDesc('$updatedAt'), Query.limit(500)];
      if (cursor) queries.push(Query.cursorAfter(cursor));
      const res = await this.db.listRows({ databaseId: this.databaseId, tableId: MEMORIES, queries });
      for (const r of res.rows) if (ownedBy(r, owner)) out.push(toMemory(r));
      if (res.rows.length < 500) break;
      cursor = res.rows[res.rows.length - 1].$id;
    }
    return out;
  }

  private async getRaw(owner: string, id: string): Promise<any | null> {
    if (!id) return null;
    try {
      const r = await this.db.getRow({ databaseId: this.databaseId, tableId: MEMORIES, rowId: id });
      return ownedBy(r, owner) ? r : null;
    } catch (e: any) {
      if (e?.code === 404) return null;
      throw e;
    }
  }

  async get(owner: string, id: string): Promise<Memory | null> {
    const r = await this.getRaw(owner, id);
    return r ? toMemory(r) : null;
  }

  async create(owner: string, fields: MemoryPatch & { title: string; content: string }): Promise<Memory> {
    const r = await this.db.createRow({
      databaseId: this.databaseId,
      tableId: MEMORIES,
      rowId: ID.unique(),
      data: { ...fields, userId: owner },
      permissions: ownerPerms(owner),
    });
    return toMemory(r);
  }

  async update(owner: string, id: string, patch: MemoryPatch): Promise<Memory | null> {
    if (!(await this.getRaw(owner, id))) return null;
    const r = await this.db.updateRow({ databaseId: this.databaseId, tableId: MEMORIES, rowId: id, data: patch });
    return toMemory(r);
  }

  async delete(owner: string, id: string): Promise<boolean> {
    if (!(await this.getRaw(owner, id))) return false;
    await this.db.deleteRow({ databaseId: this.databaseId, tableId: MEMORIES, rowId: id });
    return true;
  }
}

/** In-memory store used by tests and local runs. */
export class MemoryStore implements Store {
  memories = new Map<string, Memory>();
  tokens = new Map<string, TokenInfo>();
  files = new Map<string, { owner: string; info: Attachment; data: Buffer }>();

  async attachmentInfo(owner: string, id: string) {
    const f = this.files.get(id);
    return f && f.owner === owner ? f.info : null;
  }
  async readAttachment(owner: string, id: string) {
    const f = this.files.get(id);
    return f && f.owner === owner ? { info: f.info, data: f.data } : null;
  }
  async uploadAttachment(owner: string, name: string, mimeType: string, data: Buffer) {
    const info = { id: randomUUID().replace(/-/g, '').slice(0, 20), name, mimeType, size: data.length };
    this.files.set(info.id, { owner, info, data });
    return info;
  }
  async deleteAttachment(owner: string, id: string) {
    const f = this.files.get(id);
    if (!f || f.owner !== owner) return false;
    this.files.delete(id);
    return true;
  }

  async resolveToken(h: string) {
    return this.tokens.get(h) ?? null;
  }
  async touchToken() {}
  async listAll(owner: string) {
    return [...this.memories.values()].filter((m) => m.owner === owner);
  }
  async get(owner: string, id: string) {
    const m = this.memories.get(id);
    return m && m.owner === owner ? m : null;
  }
  async create(owner: string, fields: MemoryPatch & { title: string; content: string }) {
    const now = new Date().toISOString();
    const m: Memory = { id: randomUUID(), ...fields, owner, createdAt: now, updatedAt: now };
    this.memories.set(m.id, m);
    return m;
  }
  async update(owner: string, id: string, patch: MemoryPatch) {
    const m = await this.get(owner, id);
    if (!m) return null;
    const merged = { ...m, ...patch, updatedAt: new Date().toISOString() };
    this.memories.set(id, merged);
    return merged;
  }
  async delete(owner: string, id: string) {
    const m = await this.get(owner, id);
    if (!m) return false;
    this.memories.delete(id);
    return true;
  }
}
