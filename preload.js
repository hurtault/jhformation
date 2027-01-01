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
  agenda: {
    status: () => ipcRenderer.invoke('agenda:status'),
    set: url => ipcRenderer.invoke('agenda:set', url),
    events: (from, to) => ipcRenderer.invoke('agenda:events', from, to),
    file: () => ipcRenderer.invoke('agenda:file')
  },
  quiz: {
    open: () => ipcRenderer.invoke('quiz:open'),
    load: () => ipcRenderer.invoke('quiz:load'),
    save: d => ipcRenderer.invoke('quiz:save', d),
    import: () => ipcRenderer.invoke('quiz:import'),
    export: q => ipcRenderer.invoke('quiz:export', q)
  },
  cockpit: change => ipcRenderer.invoke('cockpit:open', change),
  drive: (filename, text) => ipcRenderer.invoke('backup:drive', filename, text),
  upd: {
    status: () => ipcRenderer.invoke('update:status'),
    configure: () => ipcRenderer.invoke('update:configure'),
    check: () => ipcRenderer.invoke('update:check'),
    install: () => ipcRenderer.invoke('update:install')
  }
});
