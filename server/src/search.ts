import type { Memory } from './types';

const STOP = new Set(
  'a an and are as at be by for from has have how i in is it of on or that the this to was what when where which who why with'.split(' '),
);

export function tokenize(s: string): string[] {
  return (s.toLowerCase().match(/[\p{L}\p{N}_.#+-]+/gu) ?? [])
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function count(hay: string, needle: string): number {
  let n = 0;
  let i = hay.indexOf(needle);
  while (i !== -1 && n < 10) {
    n++;
    i = hay.indexOf(needle, i + needle.length);
  }
  return n;
}

/** Keyword relevance score: title > tags > project > kind > content, with a phrase bonus. */
export function score(m: Memory, query: string): number {
  const terms = tokenize(query);
  if (terms.length === 0) return 0;
  const title = m.title.toLowerCase();
  const content = m.content.toLowerCase();
  const tags = (m.tags ?? []).map((t) => t.toLowerCase());
  const project = (m.project ?? '').toLowerCase();
  const kind = (m.kind ?? '').toLowerCase();

  let total = 0;
  let matched = 0;
  for (const t of terms) {
    let s = 0;
    s += count(title, t) * 6;
    s += tags.some((tag) => tag === t) ? 6 : tags.some((tag) => tag.includes(t)) ? 3 : 0;
    s += project.includes(t) ? 3 : 0;
    s += kind === t ? 2 : 0;
    s += Math.min(count(content, t), 5);
    if (s > 0) matched++;
    total += s;
  }
  if (matched === 0) return 0;
  // Reward covering more of the query, and exact phrase hits.
  total *= 0.5 + matched / terms.length;
  const phrase = query.toLowerCase().trim();
  if (phrase.length > 3 && (title.includes(phrase) || content.includes(phrase))) total += 8;
  if (m.pinned) total *= 1.15;
  return total;
}

export interface Filters {
  project?: string;
  kind?: string;
  tag?: string;
  pinnedOnly?: boolean;
}

export function applyFilters(ms: Memory[], f: Filters): Memory[] {
  const eq = (a?: string | null, b?: string) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
  return ms.filter(
    (m) =>
      (!f.project || eq(m.project, f.project)) &&
      (!f.kind || eq(m.kind, f.kind)) &&
      (!f.tag || (m.tags ?? []).some((t) => eq(t, f.tag))) &&
      (!f.pinnedOnly || m.pinned),
  );
}

export function search(ms: Memory[], query: string, f: Filters, limit: number) {
  return applyFilters(ms, f)
    .map((m) => ({ m, s: score(m, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || b.m.updatedAt.localeCompare(a.m.updatedAt))
    .slice(0, limit);
}

export function recent(ms: Memory[], f: Filters, limit: number): Memory[] {
  return applyFilters(ms, f)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

export function snippet(content: string, query: string | undefined, len = 220): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  if (flat.length <= len) return flat;
  if (query) {
    const t = tokenize(query).find((t) => flat.toLowerCase().includes(t));
    if (t) {
      const i = flat.toLowerCase().indexOf(t);
      const start = Math.max(0, i - Math.floor(len / 3));
      return (start > 0 ? '…' : '') + flat.slice(start, start + len) + (start + len < flat.length ? '…' : '');
    }
  }
  return flat.slice(0, len) + '…';
}
