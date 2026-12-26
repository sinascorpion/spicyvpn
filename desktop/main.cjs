const { app, BrowserWindow, ipcMain, dialog, clipboard, safeStorage, shell, Notification, Tray, Menu, nativeImage, desktopCapturer, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const QRCode = require('qrcode');
const { fetch } = require('undici');
const { Store } = require('./lib/storage.cjs');
const { EngineHost } = require('./lib/engine-host.cjs');
const { testProfiles } = require('./lib/latency-pool.cjs');
const { parseInput } = require('./lib/profiles.cjs');

let window, tray, engine, store, state, allowQuit = false;
if (!app.isPackaged && process.env.SPICY_TEST_DIRECTORY) app.setPath('userData', process.env.SPICY_TEST_DIRECTORY);
if (!app.isPackaged && process.env.SPICY_SMOKE === '1') app.disableHardwareAcceleration();
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
const API = 'https://admin-panel-ten-iota-82.vercel.app/api/healthy-proxies';
const engines = app.isPackaged ? path.join(process.resourcesPath, 'engines') : path.join(__dirname, 'engines');
let manual = [], autoCandidates = [], logs = [], autoCancelled = false;
const testers = new Set();
let quitting = false;
let latencyTesting = false;
function send(channel, value) { if (window && !window.isDestroyed()) window.webContents.send(channel, value); }
const { publicProfile, verifyEditLock } = require('./lib/folder-bundle.cjs');
const { resolveChain } = require('./lib/proxy-chain.cjs');
function rendererState() { return { ...state, profiles: state.profiles.map(publicProfile), manual }; }
async function persist() { await store.write(state); send('data', rendererState()); }
async function getText(url) {
  const address = new URL(url);
  if (!['https:', 'http:'].includes(address.protocol) || address.username || address.password) throw new Error('Only HTTP(S) subscription URLs are supported.');
  const response = await fetch(address, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'SpicyVPN-Desktop' } });
  if (!response.ok) throw new Error(`Download failed (${response.status})`);
  const reader = response.body.getReader(); let length = 0; const parts = [];
  try { while (true) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 4 * 1024 * 1024) throw new Error('Subscription is too large.'); parts.push(Buffer.from(value)); } }
  finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(parts).toString('utf8');
}
async function refreshSubscription(sub) {
  const imported = parseInput(await getText(sub.url));
  if (imported.some(p => p.subscriptionUrl)) throw new Error('Nested subscription URLs are not accepted.');
  const previous = new Map(state.profiles.filter(p => p.subscriptionId === sub.id).map(p => [p.original, p]));
  const next = imported.map(p => ({ ...p, id: previous.get(p.original)?.id || p.id, favorite: previous.get(p.original)?.favorite || false, folderId: previous.get(p.original)?.folderId, subscriptionId: sub.id }));
  state.profiles = [...state.profiles.filter(p => p.subscriptionId !== sub.id), ...next];
  sub.updatedAt = new Date().toISOString();
  await persist();
}
async function discover() {
  const payload = JSON.parse(await getText(API));
  const nextAuto = (payload.auto_connect || []).flatMap(text => { try { return parseInput(text); } catch { return []; } });
  const discovered = Array.isArray(payload.manual) ? payload.manual : Object.entries(payload.manual || {}).flatMap(([countryCode, rows]) => (Array.isArray(rows) ? rows : []).map(row => typeof row === 'string' ? { url: row, country_code: countryCode } : { ...row, country_code: countryCode }));
  const rows = [...(payload.pinned_servers || []).map(p => ({ ...p, pinned: true })),
    ...(discovered.length ? discovered : (payload.auto_connect || []))];
  const seen = new Set();
  const nextManual = rows.flatMap((row, index) => {
    const original = typeof row === 'string' ? row : row.url || row.link || row.config;
    if (!original || seen.has(original)) return [];
    seen.add(original);
    try {
      const p = parseInput(original)[0];
      const metadata = payload.exit_metadata?.[original] || {};
      return [{ ...p, id: crypto.createHash('sha256').update(original).digest('hex'), name: row.pinned ? `SpicyVPN${index + 1}` : `Server${index + 1}`, countryCode: metadata.country || row.country_code, country: row.country, pinned: Boolean(row.pinned) }];
    } catch { return []; }
  }).slice(0, 50);
  if (!nextManual.length) throw new Error('Empty server list, previous servers retained.');
  manual = nextManual;
  autoCandidates = nextAuto;
  send('data', rendererState()); return manual;
}
function register(name, handler) {
  ipcMain.handle(name, async (event, ...args) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Untrusted IPC sender');
    try { return { ok: true, value: await handler(...args) }; }
    catch (error) { return { ok: false, error: error.message }; }
  });
}
app.whenReady().then(async () => {
  const directory = app.getPath('userData');
  store = new Store(directory, safeStorage); state = await store.read();
  engine = new EngineHost(path.join(directory, 'runtime'), engines);
  await engine.system.recover();
  engine.on('state', value => { send('connection', value); if (value.status === 'connected' && Notification.isSupported()) new Notification({ title: 'SpicyVPN', body: 'Connected', silent: true }).show(); });
  engine.on('log', line => { logs.push({ time: Date.now(), line }); logs = logs.slice(-300); send('log', logs.at(-1)); });
  window = new BrowserWindow({ width: 1100, height: 820, minWidth: 760, minHeight: 640, show: process.env.SPICY_SMOKE !== '1', title: 'SpicyVPN', backgroundColor: '#111111', icon: path.join(__dirname, 'assets/logo.png'), autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true } });
  window.setMenuBarVisibility(false);
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  register('initial', async () => ({ ...rendererState(), connection: engine.state, logs, versions: JSON.parse(await fs.readFile(path.join(engines, 'versions.json'), 'utf8')), platform: process.platform }));
  register('settings', async value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid settings');
    if (Object.hasOwn(value, 'language')) {
      if (!['en', 'fa', 'zh', 'ru'].includes(value.language)) throw new Error('Unsupported language.');
      state.settings.language = value.language;
      if (typeof updateTrayMenu === 'function') updateTrayMenu(value.language);
    }
    for (const key of ['theme', 'mode', 'countries', 'dns', 'dnsMode', 'dnsCustom', 'processes', 'processMode', 'processEnabled', 'systemProxy', 'psiphonConfig', 'warpConfig', 'fakeHost', 'torBefore', 'killSwitch']) if (Object.hasOwn(value, key)) state.settings[key] = value[key];
    const normalize = require('./lib/advanced-transports.cjs').normalizeAdvancedSettings;
    const advanced = normalize({ ...state.settings, ...value });
    for (const [key, entry] of Object.entries(advanced)) if (Object.hasOwn(value, key)) state.settings[key] = entry;
    if (Object.hasOwn(value, 'fragment')) {
      const fragment = value.fragment || {};
      const range = (v, fallback) => typeof v === 'string' && /^\d{1,5}(?:-\d{1,5})?$/.test(v) ? v : fallback;
      state.settings.fragment = {
        enabled: fragment.enabled === true,
        auto: fragment.auto === true,
        packets: ['tlshello', '1-1', '1-2', '1-3', '1-5'].includes(fragment.packets) ? fragment.packets : range(fragment.packets, 'tlshello'),
        length: range(fragment.length, '10-20'),
        interval: range(fragment.interval, '10-20'),
        maxSplit: Number(fragment.maxSplit) > 0 ? Number(fragment.maxSplit) : 10
      };
    }
    if (Object.hasOwn(value, 'mux')) {
      const count = Number(value.mux?.concurrency);
      state.settings.mux = { enabled: value.mux?.enabled === true, concurrency: Number.isInteger(count) && count >= 1 && count <= 1024 ? count : 8 };
    }
    await persist();
  });
  register('import', async (text, name, password, accepted = false) => {
    if (typeof text !== 'string') throw new Error('Invalid configuration');
    const { decodeFolderBundle, sharedProfileSource, prefix } = require('./lib/folder-bundle.cjs');
    if (text.trim().startsWith(prefix)) {
      const bundle = await decodeFolderBundle(text.trim(), password);
      if (bundle.message && !accepted) return { message: bundle.message };
      const ids = new Map(bundle.profiles.map(entry => [entry.sourceId, crypto.randomUUID()]));
      const profiles = bundle.profiles.map(entry => {
        const chain = entry.profile?.proxyChainProfiles?.trim();
        if (chain) return { id: ids.get(entry.sourceId), name: entry.profile?.remarks || 'Proxy Chain',
          protocol: 'Proxy Chain', chainIds: chain.split(',').map(sourceId => ids.get(sourceId.trim())) };
        const result = parseInput(sharedProfileSource(entry), entry.profile?.remarks);
        if (result.length !== 1 || result[0].subscriptionUrl) throw new Error('Unsupported profile in folder bundle.');
        return { ...result[0], id: ids.get(entry.sourceId), name: entry.profile?.remarks?.trim() || result[0].name };
      });
      for (const profile of profiles.filter(p => p.chainIds)) {
        profile.engine = profiles.find(p => p.id === profile.chainIds[0])?.engine;
        resolveChain(profile, profiles);
      }
      const folder = { id: crypto.randomUUID(), name: bundle.name.trim().slice(0, 100), expanded: true };
      state.folders.push(folder);
      state.profiles.push(...profiles.map(profile => ({ ...profile, folderId: folder.id, editLock: bundle.editLock || undefined })));
      await persist();
      return;
    }
    const profiles = parseInput(text, name);
    if (profiles[0]?.subscriptionUrl) {
      const url = profiles[0].subscriptionUrl;
      const sub = state.subscriptions.find(s => s.url === url) || { id: crypto.randomUUID(), url, name: name || new URL(url).hostname, expanded: true };
      const fresh = !state.subscriptions.some(s => s.id === sub.id);
      if (fresh) state.subscriptions.push(sub);
      try { await refreshSubscription(sub); } catch (e) { if (fresh) state.subscriptions = state.subscriptions.filter(s => s.id !== sub.id); throw e; }
    } else { state.profiles.push(...profiles); await persist(); }
  });
  register('clipboard', () => clipboard.readText());
  register('manage-firefox', async () => {
    const url = await engine.command('manageFirefox');
    await shell.openExternal(url);
  });
  register('firefox-api', (route, body) => engine.command('firefoxApi', route, body));
  register('firefox-close', () => engine.command('closeFirefoxManager'));
  register('fetch-cert-pin', require('./lib/cert-pin.cjs').fetchPin);
  register('fetch-cert-info', require('./lib/cert-pin.cjs').fetchCertificateInfo);
  register('clipboard-image', () => {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) return null;
    return { dataUrl: img.toDataURL() };
  });
  register('snip-qr-screen', async (lang = 'en') => {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor) || screen.getPrimaryDisplay();
    const scale = display.scaleFactor || 1;
    const thumbW = Math.round(display.size.width * scale);
    const thumbH = Math.round(display.size.height * scale);
    const wasVisible = window && window.isVisible();
    if (wasVisible) window.hide();
    await new Promise(r => setTimeout(r, 240));
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: thumbW, height: thumbH } });
      if (!sources.length) throw new Error('Screen capture is unavailable on this system.');
      const source = sources.find(s => String(s.display_id) === String(display.id)) || sources[0];
      const dataUrl = source.thumbnail.toDataURL();
      if (!dataUrl || source.thumbnail.isEmpty()) throw new Error('Screen capture returned an empty image.');

      return await new Promise(resolve => {
        let settled = false;
        const finish = value => {
          if (settled) return;
          settled = true;
          ipcMain.removeListener('snip-done', onDone);
          ipcMain.removeListener('snip-cancel', onCancel);
          if (!snipWin.isDestroyed()) snipWin.destroy();
          resolve(value);
        };
        const snipWin = new BrowserWindow({
          x: display.bounds.x,
          y: display.bounds.y,
          width: display.bounds.width,
          height: display.bounds.height,
          frame: false,
          transparent: false,
          resizable: false,
          movable: false,
          alwaysOnTop: true,
          skipTaskbar: true,
          fullscreen: process.platform !== 'win32',
          backgroundColor: '#000000',
          webPreferences: {
            preload: path.join(__dirname, 'snip-preload.cjs'),
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false
          }
        });
        const onDone = (ev, croppedUrl) => {
          if (ev.sender !== snipWin.webContents) return;
          finish(typeof croppedUrl === 'string' && croppedUrl.startsWith('data:image/') ? { dataUrl: croppedUrl } : null);
        };
        const onCancel = ev => {
          if (ev.sender !== snipWin.webContents) return;
          finish(null);
        };
        ipcMain.on('snip-done', onDone);
        ipcMain.on('snip-cancel', onCancel);
        snipWin.on('closed', () => finish(null));
        snipWin.loadFile(path.join(__dirname, 'ui/snip.html'));
        snipWin.webContents.once('did-finish-load', () => {
          snipWin.webContents.send('snip-init', { dataUrl, lang });
          snipWin.show();
          snipWin.focus();
        });
      });
    } finally {
      if (wasVisible && window && !window.isDestroyed()) {
        window.show();
        window.focus();
      }
    }
  });
  register('save-chain', async (id, name, chainIds) => {
    if (typeof name !== 'string' || !name.trim() || name.length > 100 ||
        !Array.isArray(chainIds) || chainIds.some(hop => typeof hop !== 'string' || hop === id)) {
      throw new Error('Invalid proxy chain.');
    }
    const existing = id ? state.profiles.find(p => p.id === id) : null;
    if (id && (!existing?.chainIds || existing.editLock)) throw new Error('This chain cannot be edited.');
    const candidates = state.profiles.filter(p => !p.manualFavorite && !p.editLock);
    const profile = { ...existing, id: id || crypto.randomUUID(), name: name.trim(), protocol: 'Proxy Chain',
      engine: candidates.find(p => p.id === chainIds[0])?.engine, chainIds: [...chainIds], latency: null };
    resolveChain(profile, candidates);
    if (existing) state.profiles[state.profiles.indexOf(existing)] = profile;
    else state.profiles.push(profile);
    await persist();
  });
  register('custom-cleanup', async action => {
    const previous = state.profiles.length;
    state.profiles = require('./lib/custom-cleanup.cjs').cleanupCustom(state.profiles, action);
    await persist();
    return previous - state.profiles.length;
  });
  register('file', async () => {
    const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: [{ name: 'Configurations', extensions: ['json', 'yaml', 'yml', 'conf', 'ovpn', 'txt'] }] });
    return result.canceled ? null : { name: path.basename(result.filePaths[0]), text: await fs.readFile(result.filePaths[0], 'utf8') };
  });
  register('edit', async (id, name, text) => {
    const index = state.profiles.findIndex(p => p.id === id);
    if (index < 0) throw new Error('Profile not found');
    if (state.profiles[index].chainIds) throw new Error('Proxy chain editing is not available yet.');
    if (state.profiles[index].editLock) throw new Error('Unlock this profile before editing.');
    const next = parseInput(text, name);
    if (next.length !== 1 || next[0].subscriptionUrl) throw new Error('Edit one profile at a time.');
    state.profiles[index] = { ...state.profiles[index], ...next[0], id, name: name || next[0].name }; await persist();
  });
  register('unlock-profile', async (id, password) => {
    const profile = state.profiles.find(p => p.id === id);
    if (!await verifyEditLock(profile?.editLock, password)) throw new Error('Incorrect profile password.');
    delete profile.editLock;
    await persist();
  });
  register('delete', async (kind, id) => {
    if (kind === 'profile') state.profiles = state.profiles.filter(p => p.id !== id);
    else if (kind === 'subscription') { state.subscriptions = state.subscriptions.filter(s => s.id !== id); state.profiles = state.profiles.filter(p => p.subscriptionId !== id); }
    else if (kind === 'folder') { state.folders = state.folders.filter(f => f.id !== id); state.profiles.forEach(p => { if (p.folderId === id) delete p.folderId; }); }
    else throw new Error('Invalid deletion target');
    await persist();
  });
  register('folder', async name => { if (typeof name !== 'string' || !name.trim()) throw new Error('Folder name is required'); state.folders.push({ id: crypto.randomUUID(), name: name.slice(0, 100), expanded: true }); await persist(); });
  register('assign', async (id, folderId) => { const p = state.profiles.find(p => p.id === id); if (!p || (folderId && !state.folders.some(f => f.id === folderId))) throw new Error('Folder or profile not found'); p.folderId = folderId || undefined; await persist(); });
  register('favorite', async id => { const p = state.profiles.find(p => p.id === id) || manual.find(p => p.id === id); if (!p) return; p.favorite = !p.favorite; if (p.favorite && !state.profiles.some(q => q.id === p.id)) state.profiles.push({ ...p, manualFavorite: true }); else if (!p.favorite && p.manualFavorite) state.profiles = state.profiles.filter(q => q.id !== id); await persist(); });
  register('order', async ids => { if (!Array.isArray(ids) || ids.length !== state.profiles.length || new Set(ids).size !== ids.length || ids.some(id => !state.profiles.some(p => p.id === id))) throw new Error('Invalid order'); const map = new Map(state.profiles.map(p => [p.id, p])); state.profiles = ids.map(id => map.get(id)); await persist(); });
  register('expand', async (id, expanded) => { const group = [...state.folders, ...state.subscriptions].find(g => g.id === id); if (group) { group.expanded = Boolean(expanded); await persist(); } });
  register('refresh', async id => { const sub = state.subscriptions.find(s => s.id === id); if (!sub) throw new Error('Subscription not found'); await refreshSubscription(sub); });
  register('discover', discover);
  register('test', async tab => {
    if (latencyTesting) return;
    latencyTesting = true;
    const profiles = tab === 'manual' ? manual : state.profiles;
    try {
      await testProfiles(profiles, {
        createTester: () => {
          const testDir = path.join(directory, 'tests', crypto.randomUUID());
          const tester = new EngineHost(testDir, engines);
          testers.add(tester);
          const close = tester.close.bind(tester);
          tester.close = async () => {
            const exited = tester.child.exitCode !== null || tester.child.signalCode
              ? Promise.resolve() : new Promise(resolve => tester.child.once('exit',resolve));
            close();
            await exited;
            testers.delete(tester);
            await fs.rm(testDir,{recursive:true,force:true}).catch(()=>{});
          };
          return tester;
        },
        resolveProfile:p => resolveChain(p,state.profiles),
        settings:state.settings,
        stopped:() => quitting,
        onResult:(p,latency) => { p.latency=latency; send('data',rendererState()); }
      });
      await persist();
    } finally { latencyTesting = false; }
  });
  register('connect', async (id, tab, credentials) => {
    if (state.settings.torMode === 'only' || state.settings.psiphonMode === 'only') {
      const label = state.settings.torMode === 'only' ? 'Tor Only' : 'Psiphon Only';
      return engine.connect({ id: 'standalone', name: label, engine: 'mihomo', data: {} }, state.settings);
    }
    if (tab === 'auto') {
      autoCancelled = false;
      if (!manual.length) {
        try { await discover(); } catch { /* Built-in candidates do not depend on discovery. */ }
      }
      const candidates = [...autoCandidates, ...manual].slice(0, 12);
      candidates.push(...parseInput('aether://?protocol=gool&scan=balanced&ip=v4#Aether'), ...parseInput('aether://?protocol=wg&scan=balanced&ip=v4#WARP'));
      for (const p of candidates) { if (autoCancelled || quitting) break; try { return await engine.connect(p, state.settings); } catch {} }
      throw new Error('No tested server connected on this network.');
    }
    const p = (tab === 'manual' ? [...state.profiles.filter(p => p.manualFavorite), ...manual] : state.profiles).find(p => p.id === id);
    if (!p) throw new Error('Select a profile first.');
    if (p.requiresCredentials && !p.data.username) {
      if (!credentials || typeof credentials.username !== 'string' || typeof credentials.password !== 'string') throw new Error('OpenVPN credentials are required.');
      const authenticated = { ...p, data: { ...p.data, username: credentials.username, password: credentials.password } };
      if (credentials.save === true) { p.data = authenticated.data; await persist(); }
      return engine.connect(authenticated, state.settings);
    }
    return engine.connect(resolveChain(p, state.profiles), state.settings);
  });
  register('disconnect', () => { autoCancelled = true; return engine.disconnect(); });
  register('share', async (kind, id, options) => {
    const isFolder = kind === 'folder' || kind === 'protected-folder';
    const profiles = isFolder ? state.profiles.filter(p => p.folderId === id) : state.profiles.filter(p => p.id === id);
    if (!profiles.length) throw new Error('Nothing to share');
    if (profiles.some(p => p.editLock)) throw new Error('Unlock all profiles before sharing.');
    let text;
    if (kind === 'protected-folder') {
      const folder = state.folders.find(f => f.id === id);
      if (!folder) throw new Error('Folder not found.');
      const { encodeDesktopFolder, collectShareProfiles } = require('./lib/folder-bundle.cjs');
      text = await encodeDesktopFolder(folder.name, collectShareProfiles(profiles, state.profiles), options?.password, options?.message);
    } else {
      if (profiles.some(p => p.chainIds)) throw new Error('Use an encrypted folder link to preserve proxy chains.');
      text = profiles.map(p => p.original).join('\n');
    }
    return { text, qr: text.length <= 1800 ? await QRCode.toDataURL(text, { margin: 2, width: 360 }) : null };
  });
  register('copy', text => { if (typeof text === 'string' && text.length < 4 * 1024 * 1024) clipboard.writeText(text); });
  register('logs', () => logs);
  let activeBannerLinks = new Set();
  async function fetchBannerDataUrl(rawUrl) {
    const abs = rawUrl.startsWith('/') ? `https://admin-panel-ten-iota-82.vercel.app${rawUrl}` : rawUrl;
    const u = new URL(abs);
    if (!['https:', 'http:'].includes(u.protocol)) return '';
    const res = await fetch(u, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'SpicyVPN-Desktop' } });
    if (!res.ok) return '';
    const ct = (res.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('image/')) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 1024 * 1024) return '';
    return `data:${ct};base64,${buf.toString('base64')}`;
  }
  register('desktop-banners', async () => {
    const payload = JSON.parse(await getText('https://admin-panel-ten-iota-82.vercel.app/api/desktop-banner'));
    const nextLinks = new Set();
    const slots = {};
    for (const key of ['1', '2', '3']) {
      const s = payload?.slots?.[key] || { slot: Number(key), isActive: false };
      let dataUrl = '';
      if (s.isActive && s.mode !== 'link' && s.imageUrl) {
        try { dataUrl = await fetchBannerDataUrl(s.imageUrl); } catch {}
      }
      if (s.isActive && s.linkUrl) nextLinks.add(s.linkUrl);
      slots[key] = { ...s, dataUrl };
    }
    activeBannerLinks = nextLinks;
    return { slots, pricing: payload?.pricing || {}, purchaseUrl: payload?.purchaseUrl || 'https://spicyvpnad.vercel.app' };
  });
  register('sponsor-action', (slot = 1, kind = 'manual', lang = 'en') => {
    const s = [1, 2, 3].includes(Number(slot)) ? Number(slot) : 1;
    const safeLang = ['en', 'fa', 'ru', 'zh'].includes(lang) ? lang : 'en';
    if (kind === 'online' || kind === 'crypto') return shell.openExternal(`https://spicyvpnad.vercel.app/?slot=${s}&lang=${safeLang}`);
    return shell.openExternal(`mailto:spicyprx@gmail.com?subject=${encodeURIComponent(`SpicyVPN Desktop Ad Slot ${s}`)}`);
  });
  register('open-ad-link', url => {
    if (typeof url !== 'string' || !activeBannerLinks.has(url)) throw new Error('Invalid sponsor link.');
    const u = new URL(url);
    if (!['https:', 'http:'].includes(u.protocol)) throw new Error('Invalid sponsor link.');
    return shell.openExternal(u.href);
  });
  let notifiedUpdateTag = null;
  let lastUpdateInfo = { currentVersion: app.getVersion(), latestVersion: app.getVersion(), hasUpdate: false, releaseUrl: 'https://github.com/sinascorpion/spicyvpn/releases/latest', downloadUrl: '', notes: '', publishedAt: '' };
  function isNewerVersion(latestTag, currentVer) {
    const parse = v => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map(n => parseInt(n, 10) || 0);
    const a = parse(latestTag);
    const b = parse(currentVer);
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      if ((a[i] || 0) > (b[i] || 0)) return true;
      if ((a[i] || 0) < (b[i] || 0)) return false;
    }
    return false;
  }
  function platformAssetSuffix() {
    if (process.platform === 'win32') return 'win-x64-portable.zip';
    if (process.platform === 'darwin') return process.arch === 'arm64' ? 'mac-arm64-portable.zip' : 'mac-x64-portable.zip';
    return process.arch === 'arm64' ? 'linux-arm64-portable.zip' : 'linux-x64-portable.zip';
  }
  async function checkGithubUpdate(notifyIfNew = false) {
    const res = await fetch('https://api.github.com/repos/sinascorpion/spicyvpn/releases/latest', {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': `SpicyVPN-Desktop/${app.getVersion()}`, Accept: 'application/vnd.github+json' }
    });
    if (!res.ok) throw new Error(`GitHub update check failed (${res.status})`);
    const rel = await res.json();
    const latestVersion = String(rel.tag_name || '').replace(/^v/i, '') || app.getVersion();
    const hasUpdate = isNewerVersion(latestVersion, app.getVersion());
    const suffix = platformAssetSuffix();
    const matchAsset = Array.isArray(rel.assets) ? rel.assets.find(a => String(a.name || '').endsWith(suffix)) : null;
    const cleanNotes = String(rel.body || '')
      .replace(/<table[\s\S]*?<\/table>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\r?\n{3,}/g, '\n\n')
      .trim()
      .slice(0, 1200);
    lastUpdateInfo = {
      currentVersion: app.getVersion(),
      latestVersion,
      hasUpdate,
      releaseUrl: rel.html_url || 'https://github.com/sinascorpion/spicyvpn/releases/latest',
      downloadUrl: matchAsset?.browser_download_url || rel.html_url || 'https://github.com/sinascorpion/spicyvpn/releases/latest',
      notes: cleanNotes,
      publishedAt: rel.published_at || ''
    };
    send('update-status', lastUpdateInfo);
    if (notifyIfNew && hasUpdate && notifiedUpdateTag !== latestVersion) {
      notifiedUpdateTag = latestVersion;
      if (Notification.isSupported()) {
        const n = new Notification({
          title: 'SpicyVPN Update Available',
          body: `Version ${latestVersion} is ready to download on GitHub.`
        });
        n.on('click', () => { showWindow(); send('update-status', { ...lastUpdateInfo, openDialog: true }); });
        n.show();
      }
    }
    return lastUpdateInfo;
  }
  register('check-update', async (force = false) => {
    if (!force && lastUpdateInfo.checkedAt && Date.now() - lastUpdateInfo.checkedAt < 60000) return lastUpdateInfo;
    const info = await checkGithubUpdate(true);
    lastUpdateInfo.checkedAt = Date.now();
    return info;
  });
  register('open-update-url', url => {
    const target = typeof url === 'string' && url ? url : lastUpdateInfo.downloadUrl || 'https://github.com/sinascorpion/spicyvpn/releases/latest';
    const u = new URL(target);
    if (u.protocol !== 'https:' || (u.hostname !== 'github.com' && !u.hostname.endsWith('.githubusercontent.com'))) {
      throw new Error('Untrusted update URL.');
    }
    return shell.openExternal(u.href);
  });
  setTimeout(() => { checkGithubUpdate(true).catch(() => {}); }, 4000);
  setInterval(() => { checkGithubUpdate(true).catch(() => {}); }, 30 * 60 * 1000);
  register('sponsor-contact', () => shell.openExternal('mailto:spicyprx@gmail.com?subject=SpicyVPN%20Desktop%20Ad%20Inquiry'));
  register('open-community-link', kind => {
    if (kind === 'telegram') return shell.openExternal('https://t.me/sinascorpiondev');
    if (kind === 'donate') return shell.openExternal('https://nowpayments.io/donation?api_key=8b06749b-45a1-43aa-983f-986d9d6f38cf');
    throw new Error('Unknown link target.');
  });
  register('is-admin', async () => {
    if (process.platform !== 'win32') return true;
    const { execFile } = require('node:child_process');
    return new Promise(resolve => execFile('net.exe', ['session'], { windowsHide: true, timeout: 5000 }, err => resolve(!err)));
  });
  register('relaunch-admin', async () => {
    if (process.platform !== 'win32') return false;
    const { spawn } = require('node:child_process');
    const exe = process.execPath.replace(/'/g, "''");
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${exe}' -Verb RunAs`], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    setTimeout(() => app.quit(), 300);
    return true;
  });
  register('pick-app', async () => {
    const filters = process.platform === 'win32'
      ? [{ name: 'Programs', extensions: ['exe'] }, { name: 'All Files', extensions: ['*'] }]
      : process.platform === 'darwin'
        ? [{ name: 'Applications', extensions: ['app'] }, { name: 'All Files', extensions: ['*'] }]
        : [{ name: 'All Files', extensions: ['*'] }];
    const result = await dialog.showOpenDialog(window, { properties: ['openFile'], filters });
    return result.canceled ? null : { name: path.basename(result.filePaths[0]), fullPath: result.filePaths[0] };
  });
  register('scan-dns', async rawText => require('./lib/scanners.cjs').scanDnsList(rawText));
  register('scan-ip', async opts => require('./lib/scanners.cjs').scanIpList(opts || {}));
  await window.loadFile(path.join(__dirname, 'ui/index.html'));
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets/logo.png')).resize({ width: 24, height: 24 });
  tray = new Tray(icon);
  tray.setToolTip('SpicyVPN');
  const TRAY_LABELS = {
    en: { open: 'Open SpicyVPN', quit: 'Quit' },
    fa: { open: 'باز کردن SpicyVPN', quit: 'خروج' },
    zh: { open: '打开 SpicyVPN', quit: '退出' },
    ru: { open: 'Открыть SpicyVPN', quit: 'Выход' }
  };
  const showWindow = () => { if (!window) return; if (window.isMinimized()) window.restore(); window.show(); window.focus(); send('refresh-banners'); };
  window.on('focus', () => send('refresh-banners'));
  function updateTrayMenu(lang) {
    if (!tray) return;
    const t = TRAY_LABELS[lang] || TRAY_LABELS.en;
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: t.open, click: showWindow },
      { type: 'separator' },
      { label: t.quit, click: () => { allowQuit = true; app.quit(); } }
    ]));
  }
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  updateTrayMenu(state.settings.language || 'en');
  window.on('close', event => {
    if (!allowQuit) {
      event.preventDefault();
      window.hide();
    }
  });
  window.on('closed', () => { window = null; });
}).catch(error => { dialog.showErrorBox('SpicyVPN', error.message); app.exit(1); });
app.on('before-quit', event => { if (!allowQuit && engine) { event.preventDefault(); quitting = true; Promise.allSettled([engine.disconnect(), ...[...testers].map(t => t.disconnect())]).finally(() => { engine.close(); allowQuit = true; app.quit(); }); } });
app.on('window-all-closed', () => app.quit());
