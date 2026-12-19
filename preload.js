'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const data = ipcRenderer.sendSync('db:load');
contextBridge.exposeInMainWorld('jhIpc', {
  data,
  set: (col, id, d) => ipcRenderer.invoke('db:set', col, id, d),
  del: (col, id) => ipcRenderer.invoke('db:del', col, id),
  save: (filename, d) => ipcRenderer.invoke('file:save', filename, d),
  relay: o => ipcRenderer.invoke('relay', o),
  folder: () => ipcRenderer.invoke('app:folder'),
  upd: {
    status: () => ipcRenderer.invoke('update:status'),
    configure: () => ipcRenderer.invoke('update:configure'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install')
  }
});
