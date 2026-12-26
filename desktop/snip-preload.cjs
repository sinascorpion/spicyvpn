const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('snipBridge', {
  onInit: callback => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('snip-init', handler);
    return () => ipcRenderer.removeListener('snip-init', handler);
  },
  done: dataUrl => ipcRenderer.send('snip-done', dataUrl),
  cancel: () => ipcRenderer.send('snip-cancel')
});
