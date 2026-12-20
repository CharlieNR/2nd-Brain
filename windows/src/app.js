// 2nd Brain for Windows: renderer. Talks to the main process through window.brain (see preload.js).
import { marked } from 'marked';
import DOMPurify from 'dompurify';

const api = window.brain;
const KINDS = ['note', 'fact', 'decision', 'insight', 'snippet', 'link', 'todo', 'person', 'reference'];
const KIND_ICON = { note: '📝', fact: '✔️', decision: '🔀', insight: '💡', snippet: '⌨️', link: '🔗', todo: '☑️', person: '👤', reference: '📚' };
const LABELS = ['Claude Code', 'Claude.ai', 'Claude Desktop', 'Claude (other)'];

const state = {
  screen: 'loading', // loading | server | auth | main
  authMode: 'signin',
  user: null,
  config: null,
  memories: [],
  filter: { type: 'all', value: null },
  search: '',
  selectedId: null,
  dialog: null, // { type: 'edit' | 'settings' | 'connect', ... }
  tokens: [],
  error: '',
  busy: false,
};

// ---------- tiny DOM helper ----------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2200);
}

function relative(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const s = (Date.now() - d.getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return d.toLocaleDateString();
}

function human(bytes) {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const isClaude = (m) => /claude/i.test(m.source || '');

marked.setOptions({ gfm: true, breaks: false });
function markdown(text) {
  const div = document.createElement('div');
  div.className = 'content';
  div.innerHTML = DOMPurify.sanitize(marked.parse(text || ''), { USE_PROFILES: { html: true } });
  for (const a of div.querySelectorAll('a[href]')) a.setAttribute('target', '_blank');
  return div;
}

// ---------- data ----------
async function boot() {
  try {
    state.config = await api.config.get();
    if (!state.config) { state.screen = 'server'; return render(); }
    state.user = await api.auth.current();
    if (!state.user) { state.screen = 'auth'; return render(); }
    state.screen = 'main';
    await refresh();
  } catch (e) {
    state.screen = state.config ? 'auth' : 'server';
    state.error = e.message;
    render();
  }
}

async function refresh(quiet = false) {
  try {
    state.memories = await api.memories.list();
    if (state.selectedId && !state.memories.some((m) => m.id === state.selectedId)) state.selectedId = null;
  } catch (e) {
    if (/not signed in|unauthorized|401|missing scope/i.test(e.message)) {
      state.user = null;
      state.screen = 'auth';
    } else if (!quiet) toast(e.message);
  }
  render();
}

setInterval(() => {
  if (state.screen === 'main' && !state.dialog && document.visibilityState === 'visible') refresh(true);
}, 30000);

function filtered() {
  const { type, value } = state.filter;
  let list = state.memories;
  if (type === 'pinned') list = list.filter((m) => m.pinned);
  else if (type === 'claude') list = list.filter(isClaude);
  else if (type === 'kind') list = list.filter((m) => m.kind === value);
  else if (type === 'project') list = list.filter((m) => m.project === value);
  else if (type === 'tag') list = list.filter((m) => m.tags.includes(value));
  const q = state.search.trim().toLowerCase();
  if (q) {
    const words = q.split(/\s+/);
    list = list.filter((m) => {
      const hay = `${m.title}\n${m.content}\n${m.tags.join(' ')}\n${m.project || ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  return [...list].sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

// ---------- screens ----------
function render() {
  const root = document.getElementById('app');
  root.replaceChildren(
    state.screen === 'server' ? serverScreen()
      : state.screen === 'auth' ? authScreen()
        : state.screen === 'main' ? mainScreen()
          : h('div', { class: 'center muted' }, 'Loading…'),
  );
  if (state.dialog) root.append(dialog());
}

function serverScreen() {
  const c = state.config || {};
  const endpoint = h('input', { value: c.endpoint || 'https://fra.cloud.appwrite.io/v1', placeholder: 'https://<region>.cloud.appwrite.io/v1' });
  const projectId = h('input', { value: c.projectId || '', placeholder: 'Appwrite project ID' });
  const connector = h('input', { value: c.connectorUrl || '', placeholder: 'https://<your-function>.appwrite.run' });
  const save = async () => {
    try {
      await api.config.set({ endpoint: endpoint.value, projectId: projectId.value, connectorUrl: connector.value });
      state.error = '';
      await boot();
    } catch (e) { state.error = e.message; render(); }
  };
  return h('div', { class: 'center' },
    h('div', { class: 'card' },
      h('img', { src: 'icon.png', alt: '' }),
      h('h1', {}, 'Connect your 2nd Brain'),
      h('p', { class: 'sub' }, 'Enter the Appwrite server your 2nd Brain runs on. You find these values in server/.env after running npm run setup.'),
      h('label', {}, 'Appwrite endpoint'), endpoint,
      h('label', {}, 'Project ID'), projectId,
      h('label', {}, 'Connector URL (for Claude)'), connector,
      state.error && h('div', { class: 'error' }, state.error),
      h('button', { class: 'primary', onclick: save }, 'Continue'),
    ));
}

function authScreen() {
  const signup = state.authMode === 'signup';
  const email = h('input', { type: 'email', placeholder: 'you@example.com', autocomplete: 'email' });
  const password = h('input', { type: 'password', placeholder: signup ? 'At least 8 characters' : 'Password', autocomplete: signup ? 'new-password' : 'current-password' });
  const submit = async () => {
    state.busy = true; state.error = ''; render();
    try {
      state.user = signup ? await api.auth.signUp(email.value.trim(), password.value) : await api.auth.signIn(email.value.trim(), password.value);
      state.screen = 'main';
      state.busy = false;
      await refresh();
    } catch (e) {
      state.busy = false; state.error = e.message; render();
    }
  };
  password.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  const card = h('div', { class: 'card' },
    h('img', { src: 'icon.png', alt: '' }),
    h('h1', {}, '2nd Brain'),
    h('p', { class: 'sub' }, 'One memory for you and every Claude.'),
    h('label', {}, 'Email'), email,
    h('label', {}, 'Password'), password,
    state.error && h('div', { class: 'error' }, state.error),
    h('button', { class: 'primary', onclick: submit, disabled: state.busy }, state.busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'),
    h('div', { class: 'switch small' },
      h('button', { class: 'link', onclick: () => { state.authMode = signup ? 'signin' : 'signup'; state.error = ''; render(); } },
        signup ? 'I already have an account' : 'Create an account')),
    h('div', { class: 'switch small' },
      h('button', { class: 'link', onclick: () => { state.screen = 'server'; state.error = ''; render(); } }, 'Server settings')),
  );
  setTimeout(() => email.focus(), 0);
  return h('div', { class: 'center' }, card);
}

function sideItem(label, type, value, count) {
  const active = state.filter.type === type && state.filter.value === value;
  return h('button', {
    class: `item${active ? ' active' : ''}`,
    onclick: () => { state.filter = { type, value }; render(); },
  }, h('span', {}, label), h('span', { class: 'count' }, count));
}

function mainScreen() {
  const ms = state.memories;
  const projects = [...new Set(ms.map((m) => m.project).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const kinds = KINDS.filter((k) => ms.some((m) => m.kind === k));
  const side = h('nav', { class: 'side' },
    h('div', { class: 'brand' }, h('img', { src: 'icon.png', alt: '' }), '2nd Brain'),
    sideItem('All memories', 'all', null, ms.length),
    sideItem('📌 Pinned', 'pinned', null, ms.filter((m) => m.pinned).length),
    sideItem('✨ Saved by Claude', 'claude', null, ms.filter(isClaude).length),
    kinds.length && h('h3', {}, 'Kinds'),
    kinds.map((k) => sideItem(`${KIND_ICON[k]} ${k[0].toUpperCase()}${k.slice(1)}`, 'kind', k, ms.filter((m) => m.kind === k).length)),
    projects.length && h('h3', {}, 'Projects'),
    projects.map((p) => sideItem(p, 'project', p, ms.filter((m) => m.project === p).length)),
    h('div', { class: 'foot' },
      h('button', { class: 'item', onclick: openSettings }, h('span', {}, '⚙️ Settings'), h('span', {}))),
  );

  const search = h('input', { type: 'search', placeholder: 'Search memories', value: state.search });
  search.addEventListener('input', () => {
    state.search = search.value;
    const pos = search.selectionStart;
    render();
    const s = document.querySelector('.list input[type=search]');
    s.focus(); s.setSelectionRange(pos, pos);
  });
  const items = filtered();
  const list = h('section', { class: 'list' },
    h('div', { class: 'bar' }, search, h('button', { class: 'primary', title: 'New memory (Ctrl+N)', onclick: () => openEditor(null) }, '+ New')),
    h('div', { class: 'items' },
      items.length ? items.map((m) => h('div', {
        class: `mem${m.id === state.selectedId ? ' active' : ''}`,
        onclick: () => { state.selectedId = m.id; render(); },
      },
      h('div', { class: 't' }, m.pinned ? '📌 ' : '', m.title),
      h('div', { class: 'p' }, m.content.replace(/[#*_`>]/g, '').slice(0, 220)),
      h('div', { class: 'm' }, [KIND_ICON[m.kind], m.project, m.attachments.length ? `📎${m.attachments.length}` : null, relative(m.updatedAt)].filter(Boolean).join(' · ')),
      )) : h('div', { class: 'empty' }, state.memories.length ? 'Nothing matches.' : 'No memories yet. Add one, or ask Claude to remember something.')),
  );

  const selected = ms.find((m) => m.id === state.selectedId);
  const detail = h('main', { class: 'detail' }, selected ? detailView(selected) : h('div', { class: 'empty' }, 'Select a memory'));
  return h('div', { class: 'shell' }, side, list, detail);
}

function detailView(m) {
  const meta = h('div', { class: 'meta' },
    h('span', { class: 'chip' }, `${KIND_ICON[m.kind]} ${m.kind}`),
    m.project && h('span', { class: 'chip plain' }, `📁 ${m.project}`),
    m.tags.map((t) => h('span', { class: 'chip plain', style: 'cursor:pointer', onclick: () => { state.filter = { type: 'tag', value: t }; render(); } }, `#${t}`)),
  );
  const actions = h('div', { class: 'actions' },
    h('button', { onclick: () => openEditor(m) }, 'Edit'),
    h('button', { onclick: () => togglePin(m) }, m.pinned ? 'Unpin' : 'Pin'),
    h('button', { onclick: () => { api.copy(`# ${m.title}\n\n${m.content}`); toast('Copied'); } }, 'Copy'),
    h('button', { class: 'danger', onclick: () => remove(m) }, 'Delete'),
  );
  const info = h('div', { class: 'muted small' },
    [m.source ? `Saved by ${m.source}` : null, `updated ${relative(m.updatedAt)}`, m.createdAt ? `created ${new Date(m.createdAt).toLocaleString()}` : null].filter(Boolean).join(' · '));
  const source = m.sourceUrl && h('p', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); api.openExternal(m.sourceUrl).catch((er) => toast(er.message)); } }, m.sourceUrl));
  return [h('h1', {}, m.title), meta, actions, markdown(m.content), source, m.attachments.length ? attachmentsView(m.attachments) : null, h('p', {}), info];
}

function attachmentsView(ids) {
  const grid = h('div', { class: 'grid' });
  const files = h('div', {});
  for (const id of ids) {
    const slot = h('div', {});
    api.files.info(id).then(async (info) => {
      if (/^image\/(png|jpe?g|gif|webp|bmp|svg\+xml)$/.test(info.mimeType)) {
        const img = h('img', { alt: info.name, title: info.name });
        const t = h('div', { class: 'thumb', title: info.name, onclick: () => api.files.open(id).catch((e) => toast(e.message)) }, img);
        grid.append(t);
        slot.remove();
        img.src = await api.files.dataUrl(id);
      } else {
        slot.replaceWith(h('div', { class: 'file', onclick: () => api.files.open(id).catch((e) => toast(e.message)) },
          h('span', { class: 'icon' }, /pdf/.test(info.mimeType) ? '📕' : /^text|json|markdown/.test(info.mimeType) ? '📄' : '📦'),
          h('div', { class: 'grow' }, h('div', {}, info.name), h('div', { class: 'muted small' }, `${info.mimeType} · ${human(info.size)}`)),
          h('span', { class: 'muted small' }, 'Open')));
      }
    }).catch(() => slot.replaceWith(h('div', { class: 'file muted' }, '⚠️ Attachment unavailable')));
    files.append(slot);
  }
  return h('div', { class: 'attachments' }, h('h2', {}, `Attachments (${ids.length})`), grid, files);
}

// ---------- actions ----------
async function togglePin(m) {
  try {
    const u = await api.memories.pin(m.id, !m.pinned);
    Object.assign(m, u);
    render();
  } catch (e) { toast(e.message); }
}

async function remove(m) {
  if (!confirm(`Delete "${m.title}"${m.attachments.length ? ` and its ${m.attachments.length} attachment(s)` : ''}? This can't be undone.`)) return;
  try {
    await api.memories.remove(m.id, m.attachments);
    state.memories = state.memories.filter((x) => x.id !== m.id);
    state.selectedId = null;
    render();
    toast('Deleted');
  } catch (e) { toast(e.message); }
}

function openEditor(m) {
  state.dialog = {
    type: 'edit',
    id: m?.id || null,
    draft: {
      title: m?.title || '',
      content: m?.content || '',
      kind: m?.kind || 'note',
      tags: (m?.tags || []).join(', '),
      project: m?.project || '',
      sourceUrl: m?.sourceUrl || '',
      pinned: !!m?.pinned,
      attachments: [...(m?.attachments || [])],
    },
    original: [...(m?.attachments || [])],
    uploaded: [],
    names: {},
    error: '',
  };
  render();
}

async function openSettings() {
  state.dialog = { type: 'settings', label: 'Claude Code' };
  render();
  try { state.tokens = await api.tokens.list(); } catch (e) { toast(e.message); }
  render();
}

function closeDialog() {
  const d = state.dialog;
  // Files uploaded in a cancelled edit are removed again.
  if (d?.type === 'edit' && d.uploaded.length && !d.saved) d.uploaded.forEach((id) => api.files.remove(id).catch(() => {}));
  state.dialog = null;
  render();
}

function dialog() {
  const d = state.dialog;
  const body = d.type === 'edit' ? editDialog(d) : d.type === 'connect' ? connectDialog(d) : settingsDialog(d);
  const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay && d.type !== 'edit') closeDialog(); } }, body);
  return overlay;
}

function editDialog(d) {
  const f = d.draft;
  const bind = (el, key) => { el.addEventListener('input', () => { f[key] = el.type === 'checkbox' ? el.checked : el.value; }); return el; };
  const title = bind(h('input', { value: f.title, placeholder: 'A specific, searchable title' }), 'title');
  const content = bind(h('textarea', { placeholder: 'Markdown is supported' }), 'content');
  content.value = f.content;
  const kind = bind(h('select', {}, KINDS.map((k) => h('option', { value: k, selected: k === f.kind }, `${KIND_ICON[k]} ${k}`))), 'kind');
  const project = bind(h('input', { value: f.project, placeholder: 'Optional', list: 'projects' }), 'project');
  const projects = h('datalist', { id: 'projects' }, [...new Set(state.memories.map((m) => m.project).filter(Boolean))].map((p) => h('option', { value: p })));
  const tags = bind(h('input', { value: f.tags, placeholder: 'comma, separated' }), 'tags');
  const url = bind(h('input', { value: f.sourceUrl, placeholder: 'https://…' }), 'sourceUrl');
  const pinned = bind(h('input', { type: 'checkbox', checked: f.pinned }), 'pinned');

  const chips = h('div', { class: 'pending' });
  const drawChips = () => {
    chips.replaceChildren(...f.attachments.map((id) => {
      const chip = h('span', { class: 'chip plain' }, d.names[id] || '📎 …',
        h('button', { title: 'Remove', onclick: () => { f.attachments = f.attachments.filter((x) => x !== id); drawChips(); } }, '✕'));
      if (!d.names[id]) api.files.info(id).then((i) => { d.names[id] = `📎 ${i.name}`; chip.firstChild.textContent = d.names[id]; }).catch(() => {});
      return chip;
    }));
  };
  drawChips();
  const attach = h('button', {
    onclick: async () => {
      attach.disabled = true; attach.textContent = 'Uploading…';
      try {
        const up = await api.files.pickAndUpload();
        for (const i of up) { f.attachments.push(i.id); d.uploaded.push(i.id); d.names[i.id] = `📎 ${i.name}`; }
        drawChips();
      } catch (e) { toast(e.message); }
      attach.disabled = false; attach.textContent = '📎 Add images or files';
    },
  }, '📎 Add images or files');

  // Paste an image straight from the clipboard.
  content.addEventListener('paste', async (e) => {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    const blob = item.getAsFile();
    const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
    try {
      const i = await api.files.uploadData(`pasted-${Date.now()}.png`, blob.type || 'image/png', b64);
      f.attachments.push(i.id); d.uploaded.push(i.id); d.names[i.id] = `📎 ${i.name}`; drawChips();
      toast('Image attached');
    } catch (er) { toast(er.message); }
  });

  const err = h('div', { class: 'error' }, d.error);
  const save = h('button', {
    class: 'primary',
    onclick: async () => {
      save.disabled = true;
      try {
        const saved = d.id ? await api.memories.update(d.id, f) : await api.memories.create(f);
        d.saved = true;
        // Attachments removed during this edit are deleted from storage.
        const removed = [...d.original, ...d.uploaded].filter((id) => !f.attachments.includes(id));
        removed.forEach((id) => api.files.remove(id).catch(() => {}));
        state.memories = [saved, ...state.memories.filter((m) => m.id !== saved.id)];
        state.selectedId = saved.id;
        state.dialog = null;
        render();
        toast('Saved');
      } catch (e) {
        save.disabled = false;
        err.textContent = e.message;
      }
    },
  }, 'Save');
  setTimeout(() => title.focus(), 0);
  return h('div', { class: 'dialog', onkeydown: (e) => { if (e.key === 'Escape') closeDialog(); if (e.key === 's' && e.ctrlKey) { e.preventDefault(); save.click(); } } },
    h('h2', {}, d.id ? 'Edit memory' : 'New memory'),
    h('label', {}, 'Title'), title,
    h('label', {}, 'Content'), content,
    h('div', { class: 'two' },
      h('div', {}, h('label', {}, 'Kind'), kind),
      h('div', {}, h('label', {}, 'Project'), project, projects),
      h('div', {}, h('label', {}, 'Tags'), tags),
      h('div', {}, h('label', {}, 'Source link'), url)),
    h('label', {}, 'Images and files (up to 30 MB each, or paste an image into the content)'),
    h('div', { class: 'row' }, attach, h('label', { class: 'pin' }, pinned, 'Pin to top')),
    chips,
    err,
    h('div', { class: 'foot' }, h('button', { onclick: closeDialog }, 'Cancel'), save),
  );
}

function copyBox(value) {
  return h('div', { class: 'copybox' }, h('code', {}, value), h('button', { onclick: () => { api.copy(value); toast('Copied'); } }, 'Copy'));
}

function settingsDialog(d) {
  const picker = h('select', { style: 'width:auto' }, LABELS.map((l) => h('option', { value: l, selected: l === d.label }, l)));
  picker.addEventListener('change', () => { d.label = picker.value; });
  const base = state.config?.connectorUrl?.replace(/\/+$/, '');
  return h('div', { class: 'dialog' },
    h('h2', {}, 'Settings'),
    h('p', { class: 'muted' }, `Signed in as ${state.user?.email || ''} · ${state.memories.length} memories`),
    h('h3', {}, 'Claude connections'),
    h('p', { class: 'muted small' }, 'Each connection is a personal token that lets that Claude read and save memories as you. Revoke one at any time.'),
    h('div', { class: 'row' }, picker, h('button', {
      class: 'primary',
      disabled: !base,
      onclick: async () => {
        try {
          const { record, token } = await api.tokens.create(d.label);
          state.tokens = [record, ...state.tokens];
          state.dialog = { type: 'connect', label: d.label, token };
          render();
        } catch (e) { toast(e.message); }
      },
    }, 'Create connection')),
    !base && h('p', { class: 'error' }, 'No connector URL is set. Add it under Server settings.'),
    state.tokens.length ? h('div', {}, state.tokens.map((t) => h('div', { class: 'token-row' },
      h('div', {}, h('div', {}, t.label), h('div', { class: 'muted small' }, `${t.prefix || 'sb_'}…  ·  ${t.lastUsedAt ? `used ${relative(t.lastUsedAt)}` : 'never used'}`)),
      h('button', {
        class: 'danger',
        onclick: async () => {
          if (!confirm(`Revoke the "${t.label}" connection? That Claude will lose access.`)) return;
          try { await api.tokens.remove(t.id); state.tokens = state.tokens.filter((x) => x.id !== t.id); render(); } catch (e) { toast(e.message); }
        },
      }, 'Revoke')))) : null,
    h('h3', {}, 'Connector endpoint'),
    copyBox(base ? `${base}/mcp` : 'Not set'),
    h('div', { class: 'foot' },
      h('button', { onclick: () => { state.dialog = null; state.screen = 'server'; render(); } }, 'Server settings'),
      h('button', {
        class: 'danger',
        onclick: async () => { await api.auth.signOut(); state.user = null; state.memories = []; state.dialog = null; state.screen = 'auth'; render(); },
      }, 'Sign out'),
      h('button', { class: 'primary', onclick: closeDialog }, 'Done')),
  );
}

function connectDialog(d) {
  const base = state.config.connectorUrl.replace(/\/+$/, '');
  const ps = `[Environment]::SetEnvironmentVariable("SECOND_BRAIN_URL", "${base}", "User")\n[Environment]::SetEnvironmentVariable("SECOND_BRAIN_TOKEN", "${d.token}", "User")`;
  const cmd = `claude mcp add --transport http --scope user second-brain ${base}/mcp --header "Authorization: Bearer ${d.token}"`;
  return h('div', { class: 'dialog' },
    h('h2', {}, `Connect ${d.label}`),
    h('p', { class: 'warn' }, '⚠️ Copy these now. The token is shown only once.'),
    d.label === 'Claude Code'
      ? [
        h('h3', {}, '1. Install the plugin (recommended)'),
        h('p', { class: 'muted small' }, 'Run this in PowerShell, restart your terminal, then in Claude Code run /plugin marketplace add <path to the repo>/claude-plugin and /plugin install second-brain@second-brain.'),
        copyBox(ps),
        h('h3', {}, '…or just add the MCP server'),
        copyBox(cmd),
      ]
      : [
        h('h3', {}, 'Custom connector URL'),
        h('p', { class: 'muted small' }, `In ${d.label}: Settings → Connectors → Add custom connector. Name it "2nd Brain" and paste this URL (leave the OAuth fields empty).`),
        copyBox(`${base}/mcp/${d.token}`),
      ],
    h('h3', {}, 'Token'),
    copyBox(d.token),
    h('div', { class: 'foot' }, h('button', { class: 'primary', onclick: () => { state.dialog = null; render(); } }, 'Done')),
  );
}

document.addEventListener('keydown', (e) => {
  if (state.screen !== 'main' || state.dialog) return;
  if (e.ctrlKey && e.key === 'n') { e.preventDefault(); openEditor(null); }
  if (e.ctrlKey && e.key === 'f') { e.preventDefault(); document.querySelector('.list input[type=search]')?.focus(); }
  if (e.key === 'F5') { e.preventDefault(); refresh(); }
});

boot();
