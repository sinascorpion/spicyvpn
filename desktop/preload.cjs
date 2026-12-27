const { contextBridge, ipcRenderer } = require('electron');
const commands = new Set(['initial', 'settings', 'import', 'clipboard', 'file', 'edit', 'delete', 'folder', 'assign', 'favorite', 'order', 'expand', 'refresh', 'discover', 'test', 'connect', 'disconnect', 'share', 'copy', 'logs', 'sponsor-contact']);
commands.add('custom-cleanup');
commands.add('manage-firefox');
commands.add('firefox-api');
commands.add('firefox-close');
commands.add('fetch-cert-pin');
commands.add('unlock-profile');
commands.add('save-chain');
commands.add('is-admin');
commands.add('relaunch-admin');
commands.add('pick-app');
commands.add('scan-dns');
commands.add('scan-ip');
commands.add('clipboard-image');
commands.add('desktop-banners');
commands.add('sponsor-action');
commands.add('open-ad-link');
commands.add('check-update');
commands.add('open-update-url');
commands.add('snip-qr-screen');
commands.add('open-community-link');
contextBridge.exposeInMainWorld('spicy', {
  call: async (name, ...args) => { if (!commands.has(name)) throw new Error('Unknown command'); const result = await ipcRenderer.invoke(name, ...args); if (!result.ok) throw new Error(result.error); return result.value; },
  on: (channel, callback) => { if (!['data', 'connection', 'log', 'update-status', 'refresh-banners'].includes(channel)) return; const listener = (_event, data) => callback(data); ipcRenderer.on(channel, listener); return () => ipcRenderer.removeListener(channel, listener); }
});
