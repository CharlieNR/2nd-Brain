// Imports Claude Code's built-in auto-memory (~/.claude/projects/*/memory/*.md) into the 2nd Brain.
//   SECOND_BRAIN_URL=… SECOND_BRAIN_TOKEN=… node scripts/import-claude-memory.mjs [--apply]
// Without --apply it only prints what it would import. Skips titles that already exist
// and any file that looks like it contains a secret.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const apply = process.argv.includes('--apply');
const base = (process.env.SECOND_BRAIN_URL ?? '').replace(/\/+$/, '');
const token = process.env.SECOND_BRAIN_TOKEN;
if (!base || !token) throw new Error('Set SECOND_BRAIN_URL and SECOND_BRAIN_TOKEN');

const SECRET = /(sk-[A-Za-z0-9]{20,}|sb_[A-Za-z0-9_-]{30,}|standard_[0-9a-f]{40,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{30,}|xox[bap]-[A-Za-z0-9-]{20,}|password\s*[:=]\s*\S{6,})/i;
const KIND = { user: 'fact', feedback: 'insight', project: 'note', reference: 'reference' };

/** Claude encodes "/Users/x/My_App" as "-Users-x-My-App"; walk the disk to recover the real folder name. */
function projectName(dir) {
  const parts = dir.replace(/^-/, '').split('-');
  const walk = (base, i) => {
    if (i === parts.length) return base;
    let entries = [];
    try { entries = readdirSync(base); } catch { return null; }
    for (let j = parts.length; j > i; j--) {
      const want = parts.slice(i, j);
      for (const e of entries) {
        if (e.split(/[-_ .]/).join('-') === want.join('-') || e.replace(/[_ .]/g, '-') === want.join('-')) {
          const r = walk(join(base, e), j);
          if (r) return r;
        }
      }
    }
    return null;
  };
  const real = walk('/', 0);
  return real ? real.split('/').pop() : parts.slice(-2).join('-');
}

function parse(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: text.trim() };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^\s*(name|description|type):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return { meta, body: m[2].trim() };
}

async function rpc(name, args) {
  const r = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const j = await r.json();
  if (j.error || j.result?.isError) throw new Error(JSON.stringify(j.error ?? j.result.content));
  return j.result.content[0].text;
}

const listing = await rpc('list_memories', { limit: 100 });
const projectsDir = join(homedir(), '.claude', 'projects');
let imported = 0, skipped = 0;
for (const dir of readdirSync(projectsDir)) {
  const memDir = join(projectsDir, dir, 'memory');
  if (!existsSync(memDir) || dir.includes('scratch') || dir.startsWith('-private-tmp')) continue;
  for (const file of readdirSync(memDir).filter((f) => f.endsWith('.md') && f !== 'MEMORY.md')) {
    const raw = readFileSync(join(memDir, file), 'utf8');
    const { meta, body } = parse(raw);
    const type = meta.type ?? 'project';
    const from = projectName(dir);
    const project = type === 'project' || type === 'reference' ? from : undefined;
    const title = (meta.description || meta.name || file.replace(/\.md$/, '')).replace(/\\"/g, '"').slice(0, 200);
    if (SECRET.test(raw)) {
      console.log(`  ! skip (possible secret) ${dir}/${file}`);
      skipped++;
      continue;
    }
    if (listing.includes(`**${title}**`)) {
      console.log(`  = exists  ${title}`);
      skipped++;
      continue;
    }
    const tags = ['imported', type === 'user' ? 'about-user' : type === 'feedback' ? 'preference' : null, type === 'feedback' ? from.toLowerCase() : null].filter(Boolean);
    console.log(`  + ${KIND[type] ?? 'note'} ${project ? `[${project}] ` : ''}${title}`);
    if (apply) {
      await rpc('remember', {
        title,
        content: `${body}\n\n_Imported from Claude Code memory: ${from}/${file}_`,
        kind: KIND[type] ?? 'note',
        tags,
        project,
        source: 'Claude Code (imported)',
      });
    }
    imported++;
  }
}
console.log(`\n${apply ? 'Imported' : 'Would import'} ${imported}, skipped ${skipped}.${apply ? '' : ' Re-run with --apply.'}`);
