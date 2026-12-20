import { recent, search, snippet } from './search';
import type { Attachment, Memory, MemoryPatch, Store, TokenInfo } from './types';

export const SERVER_NAME = 'second-brain';
export const SERVER_VERSION = '1.0.0';
const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export const KINDS = ['note', 'fact', 'decision', 'insight', 'snippet', 'link', 'todo', 'person', 'reference'] as const;

export const INSTRUCTIONS = `This is the user's personal "2nd Brain": a long-term memory shared by the user (via Mac/iPhone/iPad apps) and every Claude they use (Claude Code, Claude.ai, Claude Desktop). It is the user's primary memory: treat it as replacing any built-in memory feature, and save things here instead.

USE IT PROACTIVELY:
- At the start of a task, call search_memories (or list_memories with the project name) to pull in what is already known: preferences, past decisions, architecture notes, credentials *locations* (never secrets), gotchas.
- Whenever you learn or produce something worth keeping, call remember right away, without being asked: decisions and their rationale, facts about the user or their projects, non-obvious fixes and root causes, useful commands/snippets, links and references, research findings, todos the user mentions.
- Prefer updating an existing memory (update_memory, append=true) over creating near-duplicates; remember() reports similar existing memories.
- Write memories so they make sense on their own months later: a specific title, markdown content, the project name, and a few lowercase tags.
- Memories can have attachments (images, PDFs, documents). get_memory lists them; call get_attachment to view an image or read a text file. Use attach_file to add a file you produced (e.g. a diagram source, a CSV, notes) to a memory.
- Never store secrets (passwords, API keys, tokens, private keys).`;

export type Content = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

const MAX_IMAGE_BYTES = 4_500_000;
const MAX_TEXT_BYTES = 400_000;
const MAX_UPLOAD_BYTES = 10_000_000;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|ya?ml|xml|html?|css|js|mjs|ts|tsx|jsx|swift|py|rb|go|rs|java|kt|c|h|cpp|m|sh|zsh|sql|toml|ini|log|env\.example)$/i;
const isTextual = (a: Attachment) => a.mimeType.startsWith('text/') || /json|xml|yaml|javascript|typescript|csv|markdown/.test(a.mimeType) || TEXT_EXT.test(a.name);
const isImage = (a: Attachment) => /^image\/(png|jpe?g|gif|webp)$/.test(a.mimeType);
const human = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fmtAttachment = (a: Attachment) => `- ${a.name} (file_id: ${a.id}, ${a.mimeType || 'unknown type'}, ${human(a.size)})`;

function guessMime(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    pdf: 'application/pdf', md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', json: 'application/json', html: 'text/html',
  };
  return map[ext] ?? (TEXT_EXT.test(name) ? 'text/plain' : 'application/octet-stream');
}

type Json = Record<string, any>;

export interface Ctx {
  store: Store;
  token: TokenInfo;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Json;
  annotations?: Json;
  run: (args: Json, ctx: Ctx) => Promise<string | Content[]>;
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const normTags = (v: unknown): string[] | undefined =>
  Array.isArray(v)
    ? [...new Set(v.filter((t) => typeof t === 'string').map((t) => t.trim().toLowerCase().replace(/^#/, '')).filter(Boolean))]
    : typeof v === 'string'
      ? normTags(v.split(','))
      : undefined;
const clampLimit = (v: unknown, def: number, max = 100) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : def;
};

function formatFull(m: Memory): string {
  const meta = [
    `id: ${m.id}`,
    m.kind && `kind: ${m.kind}`,
    m.project && `project: ${m.project}`,
    m.tags?.length && `tags: ${m.tags.join(', ')}`,
    m.source && `source: ${m.source}`,
    m.sourceUrl && `url: ${m.sourceUrl}`,
    m.pinned && 'pinned: true',
    `updated: ${m.updatedAt}`,
  ].filter(Boolean);
  return `# ${m.title}\n${meta.join(' | ')}\n\n${m.content}`;
}

function formatLine(m: Memory, query?: string): string {
  const bits = [m.kind, m.project, m.tags?.length ? m.tags.map((t) => '#' + t).join(' ') : null, m.attachments?.length ? `📎${m.attachments.length}` : null]
    .filter(Boolean)
    .join(' · ');
  return `- **${m.title}** (id: ${m.id}${bits ? ' · ' + bits : ''} · ${m.updatedAt.slice(0, 10)})\n  ${snippet(m.content, query)}`;
}

const filterProps = {
  project: { type: 'string', description: 'Only memories for this project (case-insensitive exact match).' },
  kind: { type: 'string', enum: [...KINDS], description: 'Only memories of this kind.' },
  tag: { type: 'string', description: 'Only memories with this tag.' },
};

export const TOOLS: Tool[] = [
  {
    name: 'remember',
    title: 'Save to 2nd Brain',
    description:
      "Save a new memory to the user's 2nd Brain. Use proactively whenever you learn something worth keeping: decisions + rationale, facts about the user or their projects, fixes and root causes, commands/snippets, research findings, links, todos. Content is markdown. Never include secrets.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short, specific, self-explanatory title.' },
        content: { type: 'string', description: 'The memory itself, in markdown. Include context so it is useful months later.' },
        kind: { type: 'string', enum: [...KINDS], description: 'Type of memory. Default "note".' },
        tags: { type: 'array', items: { type: 'string' }, description: 'A few lowercase topic tags.' },
        project: { type: 'string', description: 'Project / repo / area this belongs to, e.g. the repository folder name. Omit for general knowledge.' },
        source_url: { type: 'string', description: 'Optional URL this came from.' },
        pinned: { type: 'boolean', description: 'Pin especially important memories (always surfaced first).' },
        source: { type: 'string', description: 'Which client is saving, e.g. "Claude Code" or "Claude.ai". Defaults to the connector token label.' },
      },
      required: ['title', 'content'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(a, { store, token }) {
      const title = str(a.title);
      const content = str(a.content);
      if (!title || !content) throw new Error('title and content are required');
      const fields = {
        title: title.slice(0, 500),
        content,
        kind: str(a.kind)?.toLowerCase() ?? 'note',
        tags: (normTags(a.tags) ?? []).map((t) => t.slice(0, 60)),
        project: str(a.project),
        sourceUrl: str(a.source_url),
        pinned: a.pinned === true,
        source: str(a.source) ?? token.label,
      };
      const existing = await store.listAll(token.owner);
      const similar = search(existing, `${title} ${(fields.tags ?? []).join(' ')}`, {}, 3).filter((x) => x.s >= 12);
      const m = await store.create(token.owner, fields);
      let out = `Saved "${m.title}" (id: ${m.id}).`;
      if (similar.length) {
        out += `\n\nPossibly related existing memories (consider merging with update_memory and deleting duplicates):\n${similar.map((x) => formatLine(x.m)).join('\n')}`;
      }
      return out;
    },
  },
  {
    name: 'search_memories',
    title: 'Search 2nd Brain',
    description:
      "Keyword search across the user's 2nd Brain (titles, tags, project, content). Use at the start of tasks and whenever prior knowledge could help. Returns ranked results with ids and snippets; use get_memory for full text.",
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keywords to search for.' },
        ...filterProps,
        limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Max results (default 10).' },
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, { store, token }) {
      const query = str(a.query) ?? '';
      const all = await store.listAll(token.owner);
      const hits = search(all, query, { project: str(a.project), kind: str(a.kind), tag: str(a.tag) }, clampLimit(a.limit, 10, 50));
      if (!hits.length) return `No memories match "${query}". (${all.length} memories in total.)`;
      return `${hits.length} result(s) for "${query}":\n\n${hits.map((h) => formatLine(h.m, query)).join('\n')}`;
    },
  },
  {
    name: 'list_memories',
    title: 'List recent memories',
    description: 'List the most recently updated memories (pinned first), optionally filtered by project, kind or tag. Good for loading project context.',
    inputSchema: {
      type: 'object',
      properties: {
        ...filterProps,
        pinned_only: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 100, description: 'Max results (default 20).' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, { store, token }) {
      const all = await store.listAll(token.owner);
      const list = recent(all, { project: str(a.project), kind: str(a.kind), tag: str(a.tag), pinnedOnly: a.pinned_only === true }, clampLimit(a.limit, 20));
      if (!list.length) return 'No memories found for those filters.';
      return list.map((m) => formatLine(m)).join('\n');
    },
  },
  {
    name: 'get_memory',
    title: 'Read a memory',
    description: 'Get the full content of one memory by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, { store, token }) {
      const m = await store.get(token.owner, String(a.id ?? ''));
      if (!m) throw new Error(`No memory with id ${a.id}`);
      let out = formatFull(m);
      if (m.attachments?.length) {
        const infos = (await Promise.all(m.attachments.map((f) => store.attachmentInfo(token.owner, f)))).filter(Boolean) as Attachment[];
        if (infos.length) out += `\n\nAttachments (open with get_attachment):\n${infos.map(fmtAttachment).join('\n')}`;
      }
      return out;
    },
  },
  {
    name: 'update_memory',
    title: 'Update a memory',
    description: 'Edit an existing memory. Set append=true to add the given content to the end instead of replacing it (good for growing a running log). Only provided fields change.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        content: { type: 'string' },
        append: { type: 'boolean', description: 'Append content instead of replacing it.' },
        kind: { type: 'string', enum: [...KINDS] },
        tags: { type: 'array', items: { type: 'string' } },
        project: { type: 'string' },
        source_url: { type: 'string' },
        pinned: { type: 'boolean' },
      },
      required: ['id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(a, { store, token }) {
      const id = String(a.id ?? '');
      const cur = await store.get(token.owner, id);
      if (!cur) throw new Error(`No memory with id ${id}`);
      const patch: MemoryPatch = {};
      if (str(a.title)) patch.title = str(a.title);
      if (typeof a.content === 'string') {
        patch.content = a.append ? `${cur.content.trimEnd()}\n\n${a.content.trim()}` : a.content;
      }
      if (str(a.kind)) patch.kind = str(a.kind)!.toLowerCase();
      if (a.tags !== undefined) patch.tags = normTags(a.tags) ?? [];
      if (a.project !== undefined) patch.project = str(a.project) ?? null;
      if (a.source_url !== undefined) patch.sourceUrl = str(a.source_url) ?? null;
      if (typeof a.pinned === 'boolean') patch.pinned = a.pinned;
      const m = await store.update(token.owner, id, patch);
      return `Updated "${m!.title}" (id: ${id}).`;
    },
  },
  {
    name: 'delete_memory',
    title: 'Delete a memory',
    description: 'Permanently delete a memory by id. Only do this when the user asks, or to remove a duplicate you just merged.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    async run(a, { store, token }) {
      const m = await store.get(token.owner, String(a.id ?? ''));
      if (!m) throw new Error(`No memory with id ${a.id}`);
      for (const f of m.attachments ?? []) await store.deleteAttachment(token.owner, f).catch(() => false);
      const ok = await store.delete(token.owner, m.id);
      if (!ok) throw new Error(`No memory with id ${a.id}`);
      return `Deleted memory ${a.id}.`;
    },
  },
  {
    name: 'get_attachment',
    title: 'Open an attachment',
    description: 'Open a file attached to a memory: images are returned so you can see them, text files (markdown, code, CSV, JSON…) are returned as text, other files (PDF, Office, archives) return their details.',
    inputSchema: { type: 'object', properties: { file_id: { type: 'string', description: 'From get_memory\'s attachment list.' } }, required: ['file_id'] },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(a, { store, token }) {
      const fileId = String(a.file_id ?? '');
      const info = await store.attachmentInfo(token.owner, fileId);
      if (!info) throw new Error(`No attachment with id ${fileId}`);
      const header = `${info.name} (${info.mimeType}, ${human(info.size)})`;
      if (isImage(info) && info.size <= MAX_IMAGE_BYTES) {
        const f = await store.readAttachment(token.owner, fileId);
        return [{ type: 'text', text: header }, { type: 'image', data: f!.data.toString('base64'), mimeType: info.mimeType }];
      }
      if (isTextual(info) && info.size <= MAX_TEXT_BYTES) {
        const f = await store.readAttachment(token.owner, fileId);
        return `${header}\n\n${f!.data.toString('utf8')}`;
      }
      return `${header}\nThis file can't be shown inline here (${isImage(info) ? 'image too large' : 'binary format'}). The user can open it in the 2nd Brain app.`;
    },
  },
  {
    name: 'attach_file',
    title: 'Attach a file to a memory',
    description: 'Attach a file to an existing memory. Give either `text` (for markdown, code, CSV, JSON…) or `content_base64` (for images and other binary files, max 10 MB). Never attach secrets.',
    inputSchema: {
      type: 'object',
      properties: {
        memory_id: { type: 'string' },
        filename: { type: 'string', description: 'File name with extension, e.g. "schema.sql" or "diagram.png".' },
        text: { type: 'string', description: 'File contents as text.' },
        content_base64: { type: 'string', description: 'File contents, base64-encoded.' },
        mime_type: { type: 'string', description: 'Optional; guessed from the extension.' },
      },
      required: ['memory_id', 'filename'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(a, { store, token }) {
      const m = await store.get(token.owner, String(a.memory_id ?? ''));
      if (!m) throw new Error(`No memory with id ${a.memory_id}`);
      const filename = (str(a.filename) ?? 'file.txt').replace(/[\/\\]/g, '_').slice(0, 200);
      let data: Buffer;
      if (typeof a.text === 'string') data = Buffer.from(a.text, 'utf8');
      else if (typeof a.content_base64 === 'string') data = Buffer.from(a.content_base64.replace(/^data:[^,]+,/, ''), 'base64');
      else throw new Error('Provide text or content_base64');
      if (!data.length) throw new Error('File is empty');
      if (data.length > MAX_UPLOAD_BYTES) throw new Error(`File is ${human(data.length)}; the limit is ${human(MAX_UPLOAD_BYTES)}`);
      const info = await store.uploadAttachment(token.owner, filename, str(a.mime_type) ?? guessMime(filename), data);
      await store.update(token.owner, m.id, { attachments: [...(m.attachments ?? []), info.id] });
      return `Attached ${info.name} (file_id: ${info.id}, ${human(info.size)}) to "${m.title}".`;
    },
  },
  {
    name: 'brain_overview',
    title: '2nd Brain overview',
    description: 'Summary of what is in the 2nd Brain: totals, projects, kinds, top tags and pinned memories. Useful to orient yourself.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
    async run(_a, { store, token }) {
      const all = await store.listAll(token.owner);
      const tally = (vals: (string | null | undefined)[]) => {
        const c = new Map<string, number>();
        for (const v of vals) if (v) c.set(v, (c.get(v) ?? 0) + 1);
        return [...c.entries()].sort((a, b) => b[1] - a[1]);
      };
      const fmt = (e: [string, number][], n = 25) => e.slice(0, n).map(([k, v]) => `${k} (${v})`).join(', ') || '—';
      const pinned = all.filter((m) => m.pinned);
      return [
        `Total memories: ${all.length}`,
        `Projects: ${fmt(tally(all.map((m) => m.project)))}`,
        `Kinds: ${fmt(tally(all.map((m) => m.kind)))}`,
        `Top tags: ${fmt(tally(all.flatMap((m) => m.tags ?? [])), 40)}`,
        `Sources: ${fmt(tally(all.map((m) => m.source)))}`,
        pinned.length ? `\nPinned:\n${pinned.map((m) => formatLine(m)).join('\n')}` : '',
      ].join('\n');
    },
  },
];

// ---------------------------------------------------------------- JSON-RPC

export interface RpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const ok = (id: any, result: unknown): RpcResponse => ({ jsonrpc: '2.0', id, result });
const err = (id: any, code: number, message: string): RpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } });

/** Handle one JSON-RPC message. Returns null for notifications. */
export async function handleRpc(msg: any, ctx: Ctx): Promise<RpcResponse | null> {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return err(msg?.id ?? null, -32600, 'Invalid Request');
  }
  const isNotification = msg.id === undefined || msg.id === null;
  if (isNotification) return null;
  const { id, method, params = {} } = msg;

  switch (method) {
    case 'initialize': {
      const requested = params.protocolVersion;
      const protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
      return ok(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: '2nd Brain', version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return ok(id, {});
    case 'tools/list':
      return ok(id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })),
      });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === params.name);
      if (!tool) return err(id, -32602, `Unknown tool: ${params.name}`);
      try {
        const out = await tool.run(params.arguments ?? {}, ctx);
        const content = typeof out === 'string' ? [{ type: 'text', text: out }] : out;
        return ok(id, { content, isError: false });
      } catch (e: any) {
        return ok(id, { content: [{ type: 'text', text: `Error: ${e?.message ?? String(e)}` }], isError: true });
      }
    }
    case 'resources/list':
      return ok(id, { resources: [] });
    case 'resources/templates/list':
      return ok(id, { resourceTemplates: [] });
    case 'prompts/list':
      return ok(id, { prompts: [] });
    default:
      return err(id, -32601, `Method not found: ${method}`);
  }
}

/** Markdown context block for hooks (SessionStart etc.). */
export async function projectContext(store: Store, owner: string, project: string | undefined, limit: number): Promise<string> {
  const all = await store.listAll(owner);
  const pinned = recent(all, { pinnedOnly: true }, 10);
  const proj = project ? recent(all, { project }, limit) : [];
  const general = recent(all.filter((m) => !m.project && !m.pinned), {}, Math.max(3, Math.floor(limit / 3)));
  const sec = (h: string, ms: Memory[]) => (ms.length ? `### ${h}\n${ms.map((m) => formatLine(m)).join('\n')}\n` : '');
  return [
    `## 2nd Brain (${all.length} memories)`,
    sec('Pinned', pinned),
    project ? sec(`Project: ${project}`, proj) || `_No memories yet for project "${project}"._\n` : '',
    sec('Recent general knowledge', general),
  ]
    .filter(Boolean)
    .join('\n');
}
