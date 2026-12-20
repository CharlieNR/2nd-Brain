'use strict';
const { contextBridge, ipcRenderer } = require('electron');

/** Calls the main process and turns {ok,error} results back into thrown errors. */
async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

contextBridge.exposeInMainWorld('brain', {
  config: { get: () => call('config:get'), set: (c) => call('config:set', c) },
  auth: {
    current: () => call('auth:current'),
    signIn: (e, p) => call('auth:signIn', e, p),
    signUp: (e, p) => call('auth:signUp', e, p),
    signOut: () => call('auth:signOut'),
  },
  memories: {
    list: () => call('memories:list'),
    create: (d) => call('memories:create', d),
    update: (id, d) => call('memories:update', id, d),
    pin: (id, p) => call('memories:pin', id, p),
    remove: (id, files) => call('memories:delete', id, files),
  },
  files: {
    info: (id) => call('files:info', id),
    dataUrl: (id) => call('files:dataUrl', id),
    open: (id) => call('files:open', id),
    pickAndUpload: () => call('files:pickAndUpload'),
    uploadData: (name, mime, b64) => call('files:uploadData', name, mime, b64),
    remove: (id) => call('files:delete', id),
  },
  tokens: { list: () => call('tokens:list'), create: (l) => call('tokens:create', l), remove: (id) => call('tokens:delete', id) },
  copy: (t) => call('clipboard:write', t),
  openExternal: (u) => call('shell:openExternal', u),
  info: () => call('app:info'),
});
