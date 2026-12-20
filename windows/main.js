// Electron main process for 2nd Brain on Windows (also runs on macOS/Linux for development).
'use strict';

const { app, BrowserWindow, ipcMain, shell, safeStorage, dialog, clipboard, nativeTheme, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Brain } = require('./lib/appwrite');

const userDir = () => app.getPath('userData');
const configPath = () => path.join(userDir(), 'config.json');
const sessionPath = () => path.join(userDir(), 'session.bin');

/** Server settings: the user's own copy wins, then the config.json written by `npm run setup`. */
function loadConfig() {
  for (const p of [configPath(), path.join(__dirname, 'config.json')]) {
    try {
      const c = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (c.endpoint && c.projectId) return c;
    } catch { /* try next */ }
  }
  return null;
}

/** The session cookie is encrypted with the OS keychain (DPAPI on Windows) when available. */
const sessionStore = {
  load() {
    try {
      const buf = fs.readFileSync(sessionPath());
      return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
    } catch { return null; }
  },
  save(s) {
    try {
      if (s == null) return fs.rmSync(sessionPath(), { force: true });
      fs.mkdirSync(userDir(), { recursive: true });
      const data = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s) : Buffer.from(s, 'utf8');
      fs.writeFileSync(sessionPath(), data, { mode: 0o600 });
    } catch { /* best effort */ }
  },
};

let brain = null;
let win = null;

function makeBrain() {
  const cfg = loadConfig();
  brain = cfg ? new Brain(cfg, sessionStore) : null;
  return brain;
}

function need() {
  if (!brain) throw new Error('The app is not connected to a server yet.');
  return brain;
}

/** Wrap handlers so errors reach the renderer as plain messages. */
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; } catch (e) { return { ok: false, error: e.message || String(e) }; }
  });
}

const fileCache = new Map();

handle('config:get', () => {
  const c = loadConfig();
  return c ? { endpoint: c.endpoint, projectId: c.projectId, databaseId: c.databaseId || 'brain', connectorUrl: c.connectorUrl || '' } : null;
});
handle('config:set', (c) => {
  if (!/^https:\/\//.test(c.endpoint || '') || !c.projectId) throw new Error('Enter an https endpoint and a project ID.');
  fs.mkdirSync(userDir(), { recursive: true });
  const clean = { endpoint: c.endpoint.trim(), projectId: c.projectId.trim(), databaseId: (c.databaseId || 'brain').trim(), connectorUrl: (c.connectorUrl || '').trim() };
  fs.writeFileSync(configPath(), JSON.stringify(clean, null, 2));
  makeBrain();
  return true;
});

handle('auth:current', () => (brain ? brain.currentUser() : null));
handle('auth:signIn', (email, password) => need().signIn(email, password));
handle('auth:signUp', (email, password) => need().signUp(email, password));
handle('auth:signOut', () => need().signOut());

handle('memories:list', () => need().listMemories());
handle('memories:create', (d) => need().createMemory(d));
handle('memories:update', (id, d) => need().updateMemory(id, d));
handle('memories:pin', (id, p) => need().setPinned(id, p));
handle('memories:delete', (id, files) => need().deleteMemory(id, files));

handle('files:info', async (id) => {
  if (!fileCache.has(id)) fileCache.set(id, { info: await need().fileInfo(id) });
  return fileCache.get(id).info;
});
handle('files:dataUrl', async (id) => {
  const info = fileCache.get(id)?.info || (await need().fileInfo(id));
  if (!/^image\//.test(info.mimeType)) throw new Error('Not an image.');
  const data = await need().fileData(id);
  return `data:${info.mimeType};base64,${data.toString('base64')}`;
});
handle('files:open', async (id) => {
  const info = await need().fileInfo(id);
  const dir = path.join(os.tmpdir(), '2nd-brain', id);
  fs.mkdirSync(dir, { recursive: true });
  const safeName = info.name.replace(/[\\/:*?"<>|]/g, '_');
  const file = path.join(dir, safeName);
  fs.writeFileSync(file, await need().fileData(id));
  const err = await shell.openPath(file);
  if (err) throw new Error(err);
  return true;
});
handle('files:pickAndUpload', async () => {
  const res = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], title: 'Attach files' });
  if (res.canceled) return [];
  const out = [];
  for (const p of res.filePaths) {
    const data = fs.readFileSync(p);
    out.push(await need().uploadFile(path.basename(p), mimeFor(p), data));
  }
  return out;
});
handle('files:uploadData', async (name, mimeType, base64) => need().uploadFile(name, mimeType, Buffer.from(base64, 'base64')));
handle('files:delete', (id) => need().deleteFile(id));

handle('tokens:list', () => need().listTokens());
handle('tokens:create', (label) => need().createToken(label));
handle('tokens:delete', (id) => need().deleteToken(id));

handle('clipboard:write', (text) => { clipboard.writeText(String(text)); return true; });
handle('shell:openExternal', (url) => {
  if (!/^https?:\/\//.test(url)) throw new Error('Only web links can be opened.');
  return shell.openExternal(url);
});
handle('app:info', () => ({ platform: process.platform, version: app.getVersion(), dark: nativeTheme.shouldUseDarkColors }));

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.heic': 'image/heic', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown',
  '.json': 'application/json', '.csv': 'text/csv', '.html': 'text/html', '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
function mimeFor(p) {
  return MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 820,
    minHeight: 520,
    title: '2nd Brain',
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1b22' : '#f5f5f8',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  // Links in memories open in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
}

app.setAppUserModelId('com.NeedlerC.SecondBrain');
if (process.platform !== 'darwin') Menu.setApplicationMenu(null);

app.whenReady().then(() => {
  makeBrain();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
