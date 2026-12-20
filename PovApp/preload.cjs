'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('povBridge', {
  call: (op, input) => ipcRenderer.invoke('pov', op, input),
  relayVideo: input => ipcRenderer.invoke('relay-video', input),
  onEvent: fn => ipcRenderer.on('pov-event', (_e, data) => fn(data))
});
