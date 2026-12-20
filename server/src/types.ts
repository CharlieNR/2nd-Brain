export interface Memory {
  id: string;
  title: string;
  content: string;
  kind?: string | null;
  tags?: string[] | null;
  project?: string | null;
  source?: string | null;
  sourceUrl?: string | null;
  pinned?: boolean | null;
  /** Storage file ids of images/files attached to this memory. */
  attachments?: string[] | null;
  owner: string;
  createdAt: string;
  updatedAt: string;
}

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface TokenInfo {
  id: string;
  owner: string;
  label: string;
}

export type MemoryPatch = Partial<
  Pick<Memory, 'title' | 'content' | 'kind' | 'tags' | 'project' | 'source' | 'sourceUrl' | 'pinned' | 'attachments'>
>;

/** Storage abstraction so the MCP logic can be unit-tested without a backend. */
export interface Store {
  resolveToken(tokenHash: string): Promise<TokenInfo | null>;
  touchToken(token: TokenInfo): Promise<void>;
  listAll(owner: string): Promise<Memory[]>;
  get(owner: string, id: string): Promise<Memory | null>;
  create(owner: string, fields: MemoryPatch & { title: string; content: string }): Promise<Memory>;
  update(owner: string, id: string, patch: MemoryPatch): Promise<Memory | null>;
  delete(owner: string, id: string): Promise<boolean>;

  /** Attachment metadata, or null if missing / not owned. */
  attachmentInfo(owner: string, fileId: string): Promise<Attachment | null>;
  readAttachment(owner: string, fileId: string): Promise<{ info: Attachment; data: Buffer } | null>;
  uploadAttachment(owner: string, name: string, mimeType: string, data: Buffer): Promise<Attachment>;
  deleteAttachment(owner: string, fileId: string): Promise<boolean>;
}
