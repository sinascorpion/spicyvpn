const $ = selector => document.querySelector(selector);
let data, connection = {}, tab = 'auto', selected = { manual: null, custom: null }, editing = null, testing = false, sortLatency = false;
const api = window.spicy;
function el(tag, text, className) { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
function iconButton(icon, title, action) { const button = el('button', undefined, 'icon'); button.title = title; button.setAttribute('aria-label', title); const i = el('i'); i.dataset.lucide = icon; button.append(i); button.onclick = event => { event.stopPropagation(); Promise.resolve(action()).catch(error); }; return button; }
function icons() { lucide.createIcons(); }
function error(e) { $('#toast').textContent = e.message || String(e); $('#toast').hidden = false; clearTimeout(error.timer); error.timer = setTimeout(() => $('#toast').hidden = true, 7000); }
async function decodeQrDataUrl(dataUrl) {
  if (!window.jsQR) throw new Error('QR decoder library not loaded.');
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Invalid image for QR decoding.'));
    img.src = dataUrl;
  });
  const tryScan = (scale, threshold = false, dotted = false) => {
    const pad = 24;
    const w = Math.max(1, Math.round(image.naturalWidth * scale));
    const h = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w + pad * 2;
    canvas.height = h + pad * 2;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (scale > 1) ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, pad, pad, w, h);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (dotted) {
      // Join gaps between round modules, then restore their original edges.
      const pixels = imgData.data, stride = canvas.width, size = pixels.length / 4;
      const dark = new Uint8Array(size), temp = new Uint8Array(size);
      for (let i=0; i<size; i++) dark[i] = +(pixels[4*i]+pixels[4*i+1]+pixels[4*i+2] < 570);
      for (const expand of [true,false]) {
        for (let i=1; i<size-1; i++) temp[i] = expand
          ? dark[i-1] | dark[i] | dark[i+1] : dark[i-1] & dark[i] & dark[i+1];
        for (let i=stride; i<size-stride; i++) dark[i] = expand
          ? temp[i-stride] | temp[i] | temp[i+stride] : temp[i-stride] & temp[i] & temp[i+stride];
      }
      for (let i=0; i<size; i++) pixels[4*i] = pixels[4*i+1] = pixels[4*i+2] = dark[i] ? 0 : 255;
    } else if (threshold) {
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const v = (d[i] + d[i + 1] + d[i + 2]) < 384 ? 0 : 255;
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
    return window.jsQR(imgData.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
  };
  const maxDim = Math.max(image.naturalWidth, image.naturalHeight);
  const fitScale = maxDim > 2200 ? 2200 / maxDim : 1;
  return tryScan(fitScale, false)
    || tryScan(fitScale, true)
    || tryScan(fitScale, false, true)
    || (maxDim < 600 ? (tryScan(2, false) || tryScan(2, true) || tryScan(2, false, true)) : null);
}
function toast(msg) { error(msg); }
function run(handler) { return (...args) => Promise.resolve().then(() => handler(...args)).catch(error); }
function flag(code) { return /^[A-Za-z]{2}$/.test(code || '') ? String.fromCodePoint(...code.toUpperCase().split('').map(v => 127397 + v.charCodeAt(0))) : ''; }
function rate(n) { if (n < 1024) return `${Math.round(n || 0)} B/s`; if (n < 1048576) return `${(n / 1024).toFixed(1)} KB/s`; return `${(n / 1048576).toFixed(1)} MB/s`; }
function paintConnection(value) {
  connection = value;
  const connected = value.status === 'connected';
  document.body.classList.toggle('connected', connected);
  document.body.classList.toggle('connecting', value.status === 'connecting');
  const switching = connected && tab !== 'auto' && selected[tab] && selected[tab] !== value.profileId;
  const label = switching ? 'Switch' : connected ? 'Disconnect' : value.status === 'connecting' ? 'Connecting...' : 'Connect';
  const status = value.status[0].toUpperCase() + value.status.slice(1);
  const translate = key => I18N[document.documentElement.lang]?.[key] || key;
  $('#connect-label').textContent = translate(label);
  $('#list-connect').title = translate(label);
  $('#list-connect').setAttribute('aria-label',translate(label));
  $('#status').textContent = value.error || translate(status);
  $('#engine-status').textContent = $('#status').textContent;
  $('#telemetry').hidden = !connected;
  $('#download').textContent = rate(value.download); $('#upload').textContent = rate(value.upload);
  $('#exit-ip').textContent = value.ip || 'Fetching IP...';
  $('#exit-country').textContent = [flag(value.countryCode), value.country].filter(Boolean).join(' ');
  $('#ping').textContent = value.latency ? `${value.latency} ms` : '';
  $('#proxy-port').textContent = connected && value.proxyPort ? `127.0.0.1:${value.proxyPort}` : '';
  $('#auto-connect').disabled = value.status === 'disconnecting';
}
async function connect() {
  if (connection.status === 'connecting' || (connection.status === 'connected' && (tab === 'auto' || !selected[tab] || selected[tab] === connection.profileId))) return api.call('disconnect');
  const p = data.profiles.find(p => p.id === selected[tab]);
  if (p?.requiresCredentials && !p.data?.username) {
    const credentials = await new Promise(resolve => {
      const dialog = $('#credentials');
      $('#credentials-form').onsubmit = event => {
        event.preventDefault();
        resolve({ username: $('#auth-user').value, password: $('#auth-password').value, save: $('#auth-save').checked });
        dialog.close();
      };
      dialog.onclose = () => { $('#auth-password').value = ''; resolve(null); };
      dialog.showModal();
    });
    if (!credentials) return;
    return api.call('connect', selected[tab], tab, credentials);
  }
  return api.call('connect', selected[tab], tab);
}
function render() {
  if (!data) return;
  document.body.classList.toggle('light', data.settings.theme === 'light');
  const s = data.settings || {};
  const sActive = Boolean(s.fragment?.enabled || s.mux?.enabled || s.fakeHost?.enabled || s.torBefore || (s.warpMode && s.warpMode !== 'off') || (s.psiphonMode && s.psiphonMode !== 'off') || (s.torMode && s.torMode !== 'off'));
  $('#advanced').classList.toggle('s-active', sActive);
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === data.settings.mode));
  $('#auto').hidden = tab !== 'auto'; $('#list-view').hidden = tab === 'auto';
  $('#add').hidden = tab !== 'custom'; $('#new-folder').hidden = tab !== 'custom';
  $('#get-config').style.display = tab === 'manual' ? 'inline-flex' : 'none';
  if (tab === 'auto') return;
  let profiles = tab === 'manual' ? [...data.profiles.filter(p => p.manualFavorite), ...data.manual.filter(p => !data.profiles.some(q => q.manualFavorite && q.id === p.id))] : data.profiles.filter(p => !p.manualFavorite);
  const query = $('#search').value.toLowerCase();
  profiles = profiles.filter(p => `${p.name} ${p.protocol} ${p.country || ''}`.toLowerCase().includes(query));
  if (sortLatency) profiles.sort((a, b) => (a.latency > 0 ? a.latency : Infinity) - (b.latency > 0 ? b.latency : Infinity));
  const root = $('#profiles'); root.replaceChildren();
  function row(profile) {
    const node = el('article', undefined, `profile-row${selected[tab] === profile.id ? ' selected' : ''}`); node.dataset.id = profile.id; node.tabIndex = 0;
    const body = el('div');
    const h3 = el('h3');
    if (tab === 'manual' && profile.countryCode && /^[a-z]{2}$/i.test(profile.countryCode)) {
      const img = document.createElement('img');
      img.className = 'flag-icon';
      img.src = `../node_modules/flag-icons/flags/4x3/${profile.countryCode.toLowerCase()}.svg`;
      img.alt = profile.countryCode.toUpperCase();
      h3.append(img);
    }
    h3.append(document.createTextNode(profile.name));
    body.append(h3);
    const meta = el('div', undefined, 'meta'); meta.append(el('span', profile.protocol, 'protocol'));
    const latency = el('span', profile.latency === null || profile.latency === undefined ? 'Not tested' : profile.latency < 0 ? 'Timeout' : `${profile.latency} ms`);
    if (profile.latency > 0) latency.className = 'healthy';
    else if (profile.latency < 0) latency.className = 'timeout';
    meta.append(latency); body.append(meta); node.append(body);
    const actions = el('div', undefined, 'row-actions');
    const star = iconButton('star', 'Favorite', () => api.call('favorite', profile.id)); if (profile.favorite) star.classList.add('favorite'); actions.append(star);
    if (tab === 'custom') {
      actions.append(iconButton('folder-input', 'Move to folder', () => folderPicker(profile)));
      if (profile.locked) actions.append(iconButton('lock', 'Unlock configuration', () => unlockProfile(profile)));
      else if (profile.chainIds) actions.append(iconButton('pencil', 'Edit proxy chain', () => chainEditor(profile)));
      else {
        actions.append(iconButton('pencil', 'Edit configuration', () => window.SpicyAndroidParity ? window.SpicyAndroidParity.openEditProfileForm(profile, editor) : editor(profile)));
        actions.append(iconButton('share-2', 'Share configuration', () => share('profile', profile.id)));
      }
      actions.append(iconButton('trash-2', 'Delete configuration', async () => { if (confirm(`Delete ${profile.name}?`)) await api.call('delete', 'profile', profile.id); }));
    }
    node.append(actions);
    const choose = () => { selected[tab] = profile.id; render(); paintConnection(connection); };
    node.onclick = choose; node.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } };
    return node;
  }
  if (tab === 'manual' || query) profiles.forEach(p => root.append(row(p)));
  else {
    for (const group of [...data.subscriptions.map(g => ({ ...g, kind: 'subscription' })), ...data.folders.map(g => ({ ...g, kind: 'folder' }))]) {
      const groupRows = profiles.filter(p => group.kind === 'folder' ? p.folderId === group.id : !p.folderId && p.subscriptionId === group.id);
      const section = el('section', undefined, 'profile-group');
      const header = el('div', undefined, 'group-header'); const toggle = el('button', `${group.expanded !== false ? '▾' : '▸'} ${group.kind === 'subscription' ? '🔗 ' : '📁 '}${group.name} (${groupRows.length})`);
      toggle.onclick = run(() => api.call('expand', group.id, group.expanded === false)); header.append(toggle);
      if (group.kind === 'subscription') {
        header.append(iconButton('refresh-cw', 'Update subscription', () => api.call('refresh', group.id)));
        header.append(iconButton('copy', 'Copy subscription URL', async () => { await api.call('copy', group.url); toast('Subscription URL copied'); }));
      }
      if (group.kind === 'folder') header.append(iconButton('share-2', 'Share folder', () => share('folder', group.id)));
      header.append(iconButton('trash-2', 'Delete group', async () => { if (confirm(`Delete ${group.name}?`)) await api.call('delete', group.kind, group.id); }));
      section.append(header);
      if (group.expanded !== false) { const items = el('div', undefined, 'group-items'); groupRows.forEach(p => items.append(row(p))); section.append(items); }
      root.append(section);
    }
    profiles.filter(p => !p.folderId && !p.subscriptionId).forEach(p => root.append(row(p)));
  }
  $('#empty').hidden = profiles.length > 0 || (tab === 'custom' && data.folders.length);
  icons();
  if (tab === 'custom' && !sortLatency && !query) new Sortable(root, { animation: 150, draggable: '.profile-row', delay: 180, onEnd: run(async () => {
    const ids = [...root.querySelectorAll('.profile-row')].map(n => n.dataset.id);
    const rest = data.profiles.filter(p => !ids.includes(p.id)).map(p => p.id); await api.call('order', [...ids, ...rest]);
  }) });
}
function chainEditor(profile) {
  const form = el('form');
  const name = el('input'); name.required = true; name.maxLength = 100; name.value = profile?.name || '';
  const nameLabel = el('label', 'Name'); nameLabel.append(name);
  const rows = el('div');
  const candidates = data.profiles.filter(p => !p.manualFavorite && !p.locked && !p.chainIds &&
    !p.transport && !p.requiresCredentials && ['xray', 'mihomo'].includes(p.engine));
  function addHop(id) {
    if (rows.children.length >= 32) return;
    const row = el('div', undefined, 'setting-row');
    const select = el('select'); select.required = true; select.setAttribute('aria-label', 'Chain hop');
    const placeholder = el('option', 'Select configuration'); placeholder.value = ''; select.append(placeholder);
    for (const item of candidates) {
      const option = el('option', `${item.name} (${item.protocol})`); option.value = item.id; select.append(option);
    }
    select.value = candidates.some(p => p.id === id) ? id : '';
    const remove = iconButton('minus', 'Remove hop', () => { if (rows.children.length > 2) row.remove(); });
    remove.type = 'button';
    row.append(select, remove); rows.append(row);
  }
  for (const id of profile?.chainIds || ['', '']) addHop(id);
  const add = el('button', 'Add hop'); add.type = 'button'; add.onclick = () => addHop();
  const save = el('button', 'Save', 'primary'); save.type = 'submit';
  form.append(nameLabel, rows, add, save);
  form.onsubmit = run(async event => {
    event.preventDefault();
    await api.call('save-chain', profile?.id || null, name.value, [...rows.querySelectorAll('select')].map(s => s.value));
    $('#panel').close();
  });
  panel(profile ? 'Edit Proxy Chain' : 'Add Proxy Chain', form);
}
function unlockProfile(profile) {
  const form = el('form');
  const label = el('label', 'Password'), input = el('input');
  input.type = 'password'; input.required = true; input.maxLength = 1024;
  label.append(input);
  const button = el('button', 'Unlock', 'primary'); button.type = 'submit';
  form.append(label, button);
  form.onsubmit = run(async event => {
    event.preventDefault();
    const password = input.value;
    input.value = '';
    await api.call('unlock-profile', profile.id, password);
    $('#panel').close();
  });
  panel('Unlock configuration', form);
}
function editor(profile = null) {
  editing = profile?.id || null; $('#editor-title').textContent = profile ? 'Edit Configuration' : 'Add Configuration';
  $('#profile-name').value = profile?.name || ''; $('#profile-text').value = profile?.original || ''; $('#editor').showModal();
}
function manualConfigPicker(localized) {
  const content = el('div');
  const labels = localized ? { raw: 'متن یا فایل کانفیگ', server: 'سرور', port: 'پورت', user: 'نام کاربری', password: 'رمز عبور', save: 'ادامه' }
    : { raw: 'Configuration text or file', server: 'Server', port: 'Port', user: 'Username', password: 'Password', save: 'Continue' };
  const select = el('select');
  select.setAttribute('aria-label', 'Protocol');
  for (const [value, name] of [['raw', labels.raw], ['vless', 'VLESS'], ['trojan', 'Trojan'], ['hy2', 'Hysteria2'], ['ssh', 'SSH'], ['ssh+tls', 'SSH+TLS'], ['openconnect', 'OpenConnect'], ['ikev2', 'IKEv2'], ['socks5', 'SOCKS5'], ['http', 'HTTP']]) {
    const option = el('option', name); option.value = value; select.append(option);
  }
  const form = el('form');
  const field = (title, type) => {
    const label = el('label', title), input = el('input');
    input.type = type; label.append(input); form.append(label); return input;
  };
  const host = field(labels.server, 'text'); host.required = true;
  const port = field(labels.port, 'number'); port.min = 1; port.max = 65535;
  const user = field(labels.user, 'text'), password = field(labels.password, 'password');
  const sni = field('TLS server name (SNI)', 'text');
  const tlsLabel = el('label', 'TLS'), tls = el('input'); tls.type = 'checkbox'; tlsLabel.prepend(tls); form.append(tlsLabel);
  const next = el('button', labels.save, 'primary'); next.type = 'submit';
  form.append(next);
  const update = () => {
    form.hidden = select.value === 'raw';
    const keyOnly = ['vless', 'trojan', 'hy2'].includes(select.value);
    user.parentElement.firstChild.textContent = keyOnly ? (select.value === 'vless' ? 'UUID' : labels.password) : labels.user;
    user.type = keyOnly && select.value !== 'vless' ? 'password' : 'text';
    user.required = keyOnly || select.value === 'ikev2';
    password.parentElement.hidden = keyOnly;
    password.required = select.value === 'ikev2';
    tlsLabel.hidden = select.value !== 'vless';
    tls.checked = select.value === 'vless';
    sni.parentElement.hidden = !['vless', 'trojan', 'hy2', 'ssh+tls', 'openconnect'].includes(select.value);
    port.disabled = select.value === 'ikev2';
    port.value = ({ vless: 443, trojan: 443, hy2: 443, ssh: 22, 'ssh+tls': 443, openconnect: 443, ikev2: 500, socks5: 1080, http: 8080 })[select.value] || '';
  };
  const raw = el('button', labels.raw);
  raw.onclick = () => { $('#panel').close(); editor(); };
  select.onchange = () => { update(); raw.hidden = select.value !== 'raw'; };
  form.onsubmit = run(event => {
    event.preventDefault();
    const address = host.value.trim();
    if (!address || /[\s/@?#%\\]/.test(address)) throw new Error('Invalid server address.');
    const bare = address.replace(/^\[|\]$/g, '');
    const server = bare.includes(':') ? `[${bare}]` : bare;
    const protocol = select.value;
    const keyOnly = ['vless', 'trojan', 'hy2'].includes(protocol);
    const credentials = keyOnly ? `${encodeURIComponent(user.value)}@` :
      user.value || password.value ? `${encodeURIComponent(user.value)}:${encodeURIComponent(password.value)}@` : '';
    const url = new URL(`${protocol}://${credentials}${server}${port.disabled || !port.value ? '' : ':' + port.value}`);
    if (protocol === 'trojan' || (protocol === 'vless' && tls.checked)) url.searchParams.set('security', 'tls');
    if (!sni.parentElement.hidden && sni.value.trim()) url.searchParams.set('sni', sni.value.trim());
    $('#panel').close(); editor(); $('#profile-text').value = url.href;
  });
  update();
  content.append(select, form, raw);
  panel(localized ? 'انتخاب پروتکل' : 'Choose protocol', content);
}
function panel(title, contents) { $('#panel-title').textContent = title; $('#panel-content').replaceChildren(contents); if (!$('#panel').open) $('#panel').showModal(); icons(); }
async function share(kind, id) {
  if (kind === 'folder') {
    const form = el('form');
    const password = el('input'); password.type = 'password'; password.required = true; password.maxLength = 1024;
    const message = el('textarea'); message.rows = 3; message.maxLength = 500;
    const passwordLabel = el('label', 'Password'); passwordLabel.append(password);
    const messageLabel = el('label', 'Message (optional)'); messageLabel.append(message);
    const create = el('button', 'Create encrypted link', 'primary'); create.type = 'submit';
    const plain = el('button', 'Share configuration text'); plain.type = 'button';
    plain.onclick = run(async () => showShare(await api.call('share', 'folder', id)));
    form.onsubmit = run(async event => {
      event.preventDefault();
      const secret = password.value;
      password.value = '';
      showShare(await api.call('share', 'protected-folder', id, { password: secret, message: message.value }));
    });
    form.append(passwordLabel, messageLabel, plain, create);
    panel('Share folder with SpicyVPN Desktop', form);
    return;
  }
  showShare(await api.call('share', kind, id));
}
function showShare(value) {
  const content = el('div');
  if (value.qr) { const img = el('img'); img.src = value.qr; img.alt = 'Configuration QR code'; img.width = 260; img.height = 260; content.append(img); }
  const area = el('textarea'); area.value = value.text; area.readOnly = true; area.rows = 6; content.append(area);
  const copy = el('button', 'Copy'); copy.onclick = run(() => api.call('copy', value.text)); content.append(copy); panel('Share', content);
}
function folderPicker(profile) {
  const content = el('div');
  for (const folder of [{ id: '', name: 'No folder' }, ...data.folders]) { const b = el('button', folder.name); b.onclick = run(async () => { await api.call('assign', profile.id, folder.id); $('#panel').close(); }); content.append(b); }
  panel('Move to folder', content);
}
async function openPanel(view) {
  const content = el('div');
  if (view === 'about') for (const [name, version] of Object.entries(data.versions)) { const row = el('div', undefined, 'setting-row'); row.append(el('strong', name), el('span', version)); content.append(row); }
  if (view === 'logs') { content.className = 'log-lines'; content.textContent = (await api.call('logs')).map(l => `${new Date(l.time).toLocaleTimeString()} ${l.line}`).join('\n'); }
  if (view === 'subscriptions') for (const sub of data.subscriptions) { const row = el('div', undefined, 'setting-row'); row.append(el('strong', sub.name), iconButton('refresh-cw', 'Update', () => api.call('refresh', sub.id)), iconButton('trash-2', 'Delete', () => api.call('delete', 'subscription', sub.id))); content.append(row); }
  if (view === 'routing') {
    content.className = 'country-grid'; const names = new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'region' });
    const codes = ['ir', 'ru', 'cn'];
    for (const code of codes) { const label = el('label', `${flag(code)} ${names.of(code.toUpperCase())}`); const input = el('input'); input.type = 'checkbox'; input.checked = (data.settings.countries || []).includes(code); input.onchange = run(() => { const countries = new Set(data.settings.countries || []); input.checked ? countries.add(code) : countries.delete(code); return api.call('settings', { countries: [...countries] }); }); label.prepend(input); content.append(label); }
  }
  if (view === 'killswitch') {
    const row = el('label', undefined, 'setting-row');
    const input = el('input'); input.type = 'checkbox'; input.checked = Boolean(data.settings.killSwitch);
    input.onchange = run(() => api.call('settings', { killSwitch: input.checked }));
    row.append(el('strong', 'Kill Switch'), input);
    content.append(row);
  }
  if (view === 'processes' && window.SpicyAndroidParity) { return window.SpicyAndroidParity.openAppRoutingPanel(data); }
  if (view === 'dns' && window.SpicyAndroidParity) { return window.SpicyAndroidParity.openDnsSettingsPanel(data); }
  if (['dns', 'processes'].includes(view)) {
    const area = el('textarea'); area.rows = 7; area.value = (view === 'dns' ? data.settings.dns || [] : data.settings.processes || []).join('\n');
    if (view === 'processes') { area.setAttribute('aria-label', 'Process names for System Tunnel'); area.placeholder = 'Process names (one per line)'; }
    const label = el('label', view === 'dns' ? 'DNS resolvers' : 'Process names'); label.append(area); content.append(label);
    if (view === 'processes') { const select = el('select'); for (const [value, name] of [['bypass', 'Bypass selected processes'], ['include', 'Only selected processes']]) { const option = el('option', name); option.value = value; select.append(option); } select.value = data.settings.processMode || 'bypass'; select.onchange = run(() => api.call('settings', { processMode: select.value })); content.append(select); }
    const save = el('button', 'Save', 'primary'); save.onclick = run(async () => { await api.call('settings', { [view === 'dns' ? 'dns' : 'processes']: area.value.split('\n').map(s => s.trim()).filter(Boolean) }); $('#panel').close(); }); content.append(save);
  }
  panel(({ about: 'About SpicyVPN', logs: 'Connection Logs', subscriptions: 'Subscriptions', routing: 'Country Routing', dns: 'DNS Settings', killswitch: 'Kill Switch', processes: 'Split Tunneling (System Tunnel)' })[view], content);
}
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; document.querySelectorAll('[data-tab]').forEach(n => { n.classList.toggle('active', n === b); n.setAttribute('aria-selected', n === b ? 'true' : 'false'); }); render(); paintConnection(connection); });
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = run(async () => {
  if (b.dataset.mode === 'tun' && data.platform === 'win32' && !(await api.call('is-admin'))) {
    window.SpicyAndroidParity?.showAdminRequiredDialog();
    return;
  }
  const prevMode = data.settings.mode;
  await api.call('settings', { mode: b.dataset.mode });
  if (prevMode !== b.dataset.mode && connection.status === 'connected' && connection.profileId) {
    const activeId = connection.profileId;
    await api.call('disconnect');
    await api.call('connect', activeId);
  }
}));
document.querySelectorAll('[data-view]').forEach(b => b.onclick = run(() => openPanel(b.dataset.view)));
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());
$('#theme').onclick = run(() => api.call('settings', { theme: data.settings.theme === 'light' ? 'dark' : 'light' }));
$('#btn-telegram').onclick = e => { e.preventDefault(); run(() => api.call('open-community-link', 'telegram'))(); };
$('#btn-donate').onclick = e => { e.preventDefault(); run(() => api.call('open-community-link', 'donate'))(); };
$('#auto-connect').onclick = run(connect); $('#list-connect').onclick = run(connect);
$('#add').onclick = () => {
  const content = el('div', undefined, 'editor-tools');
  const localized = document.documentElement.lang === 'fa';
  for (const [label, action] of [
    [localized ? 'از کلیپ‌بورد' : 'Clipboard', async () => {
      const text = await api.call('clipboard');
      if (!text?.trim()) throw new Error(localized ? 'کلیپ‌بورد خالی است.' : 'Clipboard is empty.');
      $('#panel').close(); editor(); $('#profile-text').value = text; syncBundlePassword();
    }],
    [localized ? 'از فایل' : 'File', async () => {
      const file = await api.call('file');
      if (!file) return;
      $('#panel').close(); editor(); $('#profile-name').value = file.name; $('#profile-text').value = file.text; syncBundlePassword();
    }],
    [localized ? 'اسنیپ QR از صفحه' : 'Snip QR from Screen', async () => {
      $('#panel').close();
      const img = await api.call('snip-qr-screen', document.documentElement.lang || 'en');
      if (!img?.dataUrl) return;
      const decoded = await decodeQrDataUrl(img.dataUrl);
      if (!decoded?.data) throw new Error(localized ? 'کد QR معتبری در ناحیه انتخاب‌شده پیدا نشد.' : 'No valid QR code found in the selected screen area.');
      await api.call('import', decoded.data.trim());
      toast(localized ? 'کانفیگ / اشتراک از QR اضافه شد.' : 'Imported from screen QR.');
    }],
    [localized ? 'QR از تصویر کلیپ‌بورد' : 'QR from Clipboard', async () => {
      const img = await api.call('clipboard-image');
      if (!img?.dataUrl) throw new Error(localized ? 'تصویری در کلیپ‌بورد نیست. از دکمه «اسنیپ QR از صفحه» استفاده کنید.' : 'No image found in clipboard. Use "Snip QR from Screen" or copy a QR image first.');
      const decoded = await decodeQrDataUrl(img.dataUrl);
      if (!decoded?.data) throw new Error(localized ? 'کد QR معتبری در تصویر کلیپ‌بورد پیدا نشد.' : 'No valid QR code found in clipboard image.');
      await api.call('import', decoded.data.trim());
      $('#panel').close();
      toast(localized ? 'کانفیگ / اشتراک از QR اضافه شد.' : 'Imported from QR code.');
    }]
  ]) {
    const button = el('button', label);
    button.onclick = run(action);
    content.append(button);
  }
  const chain = el('button', 'Proxy Chain'); chain.onclick = () => chainEditor();
  const manualBtn = el('button', localized ? 'ورود دستی' : 'Manual');
  manualBtn.onclick = () => window.SpicyAndroidParity ? window.SpicyAndroidParity.openManualProtocolGrid(() => editor()) : manualConfigPicker(localized);
  content.append(chain, manualBtn);
  panel(localized ? 'افزودن کانفیگ' : 'Add Configuration', content);
};
$('#paste').onclick = run(async () => { $('#profile-text').value = await api.call('clipboard'); syncBundlePassword(); });
$('#profile-text').addEventListener('paste', event => {
  const image = [...(event.clipboardData?.files || [])].find(file => file.type.startsWith('image/'));
  if (!image) return;
  event.preventDefault();
  run(async () => {
    if (image.size > 24 * 1024 * 1024) throw new Error('Screenshot is too large.');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read pasted image.'));
      reader.readAsDataURL(image);
    });
    const qr = await decodeQrDataUrl(dataUrl);
    if (!qr?.data) throw new Error('No QR code found in the screenshot.');
    $('#profile-text').value = qr.data;
    syncBundlePassword();
  })();
});
$('#import-file').onclick = run(async () => { const file = await api.call('file'); if (file) { $('#profile-name').value = file.name; $('#profile-text').value = file.text; syncBundlePassword(); } });
$('#editor-form').onsubmit = run(async event => {
  event.preventDefault();
  const name = $('#profile-name').value, text = $('#profile-text').value;
  if (editing) await api.call('edit', editing, name, text);
  else {
    const password = $('#bundle-password').value;
    const result = await api.call('import', text, name, password);
    if (result?.message) {
      if (!confirm(result.message)) return;
      await api.call('import', text, name, password, true);
    }
  }
  $('#bundle-password').value = '';
  $('#editor').close();
});
const bundleLabel = el('label', 'Folder password');
const bundlePassword = el('input');
bundlePassword.id = 'bundle-password'; bundlePassword.type = 'password'; bundlePassword.maxLength = 1024;
bundleLabel.append(bundlePassword); bundleLabel.hidden = true;
$('#profile-text').parentElement.after(bundleLabel);
const syncBundlePassword = () => { bundleLabel.hidden = !/^spicy:\/\/bundle\/e[12]\./.test($('#profile-text').value.trim()); };
$('#profile-text').addEventListener('input', syncBundlePassword);
$('#editor').addEventListener('close', () => { bundlePassword.value = ''; bundleLabel.hidden = true; });
$('#new-folder').onclick = () => { const content = el('form'); const input = el('input'); input.placeholder = 'Folder name'; input.required = true; const submit = el('button', 'Create', 'primary'); content.append(input, submit); content.onsubmit = run(async e => { e.preventDefault(); await api.call('folder', input.value); $('#panel').close(); }); panel('New Folder', content); };
$('#get-config').onclick = run(() => api.call('discover'));
$('#search').oninput = render;
$('#sort').onclick = () => { sortLatency = !sortLatency; render(); };
$('#test').onclick = run(async () => { if (testing) return; testing = true; sortLatency = true; $('#test').disabled = true; try { await api.call('test', tab); } finally { testing = false; $('#test').disabled = false; } });
$('#google-play')?.remove();
let bannerState = { slots: {} };
const hiddenAdSignatures = new Set();
function slotAdSignature(id, s, active) {
  return active ? `${id}:active:${s?.updatedAt || 0}:${s?.linkUrl || ''}` : `${id}:empty`;
}
function renderSponsorSlots() {
  const now = Date.now();
  const lang = document.documentElement.lang || 'en';
  const hideTitles = {
    en: 'Hide banner until app restart',
    fa: 'مخفی کردن بنر تا بازگشایی مجدد برنامه',
    ru: 'Скрыть баннер до перезапуска',
    zh: '隐藏横幅（下次重启恢复）'
  };
  const visibleBottom = { 2: false, 3: false };
  for (const id of ['1', '2', '3']) {
    const host = $(`#sponsor-slot-${id}`);
    if (!host) continue;
    const s = bannerState?.slots?.[id];
    const active = Boolean(s && s.isActive && (!s.startAt || now >= s.startAt) && (!s.endAt || now < s.endAt));
    const sig = slotAdSignature(id, s, active);
    host.hidden = hiddenAdSignatures.has(sig);
    if (host.hidden) continue;
    if (id === '2' || id === '3') visibleBottom[id] = true;
    host.replaceChildren();
    if (active && s.mode !== 'link' && s.dataUrl) {
      const btn = el('button', undefined, 'sponsor-ad-btn');
      const img = el('img');
      img.src = s.dataUrl;
      img.alt = s.linkText || `Sponsor Slot ${id}`;
      btn.title = s.linkUrl || s.linkText || '';
      if (s.linkUrl) btn.onclick = run(() => api.call('open-ad-link', s.linkUrl));
      btn.append(img);
      host.append(btn);
    } else if (active && s.linkUrl) {
      const btn = el('button', undefined, 'sponsor-ad-btn sponsor-ad-link');
      btn.textContent = s.linkText || s.linkUrl;
      btn.title = s.linkUrl;
      btn.onclick = run(() => api.call('open-ad-link', s.linkUrl));
      host.append(btn);
    } else {
      const split = el('div', undefined, 'sponsor-split');
      const manualLabels = {
        en: 'Your ad here — Manual (Email)',
        fa: 'رزرو دستی (ایمیل) — جایگاه تبلیغ شما',
        ru: 'Ваша реклама — Вручную (Email)',
        zh: '广告位招租 — 人工联系（邮件）'
      };
      const onlineLabels = {
        en: `Reserve Slot ${id}`,
        fa: `رزرو آنلاین (جایگاه ${id})`,
        ru: `Забронировать слот ${id}`,
        zh: `在线预订（广告位 ${id}）`
      };
      const left = el('button', manualLabels[lang] || manualLabels.en, 'sponsor-half');
      left.title = 'spicyprx@gmail.com';
      left.onclick = run(() => api.call('sponsor-action', Number(id), 'manual', lang));
      const right = el('button', onlineLabels[lang] || onlineLabels.en, 'sponsor-half');
      right.title = `https://spicyvpnad.vercel.app/?slot=${id}&lang=${lang}`;
      right.onclick = run(() => api.call('sponsor-action', Number(id), 'online', lang));
      right.style.paddingRight = '26px';
      split.append(left, right);
      host.append(split);
    }
    const hideBtn = el('button', '×', 'sponsor-hide-btn');
    hideBtn.type = 'button';
    hideBtn.title = hideTitles[lang] || hideTitles.en;
    hideBtn.setAttribute('aria-label', hideBtn.title);
    hideBtn.onclick = event => {
      event.stopPropagation();
      hiddenAdSignatures.add(sig);
      renderSponsorSlots();
    };
    host.append(hideBtn);
  }
  const bottomWrap = $('#sponsor-bottom');
  if (bottomWrap) bottomWrap.hidden = !visibleBottom[2] && !visibleBottom[3];
}
let lastBannerFetchAt = 0;
async function refreshBanners(force = false) {
  const now = Date.now();
  if (!force && now - lastBannerFetchAt < 4000) return;
  lastBannerFetchAt = now;
  try {
    bannerState = await api.call('desktop-banners');
    renderSponsorSlots();
  } catch {
    renderSponsorSlots();
  }
}
renderSponsorSlots();
refreshBanners(true);
setInterval(() => refreshBanners(true), 25000);
setInterval(renderSponsorSlots, 15000);
api.on('refresh-banners', () => refreshBanners(false));
window.addEventListener('focus', () => refreshBanners(false));
$('#menu').onclick = () => { $('#sidebar').hidden = !$('#sidebar').hidden; $('.shell').style.gridTemplateColumns = $('#sidebar').hidden ? 'minmax(0,1fr)' : ''; };
let updateState = { currentVersion: '', latestVersion: '', hasUpdate: false, releaseUrl: 'https://github.com/sinascorpion/spicyvpn/releases/latest', downloadUrl: '', notes: '' };
function paintUpdateStatus(info) {
  if (!info) return;
  updateState = { ...updateState, ...info };
  const has = Boolean(updateState.hasUpdate);
  const badge = $('#update-badge');
  const bell = $('#updates');
  if (badge) { badge.hidden = !has; badge.textContent = '1'; }
  if (bell) bell.classList.toggle('has-update', has);
  if (info.openDialog) openUpdatesModal();
}
function openUpdatesModal() {
  const lang = document.documentElement.lang || 'en';
  const copy = {
    en: { title: 'App Updates', cur: 'Current Version', latest: 'Latest GitHub Release', has: `A new version (v${updateState.latestVersion}) is available on GitHub.`, ok: 'You are running the latest version.', dl: `Download Update (v${updateState.latestVersion})`, gh: 'Open GitHub Releases', chk: 'Check Now' },
    fa: { title: 'به‌روزرسانی برنامه', cur: 'نسخه فعلی', latest: 'آخرین نسخه در گیت‌هاب', has: `نسخه جدید v${updateState.latestVersion} منتشر شده است و آماده دانلود می‌باشد.`, ok: 'شما در حال استفاده از آخرین نسخه هستید.', dl: `دانلود نسخه جدید (v${updateState.latestVersion})`, gh: 'مشاهده در گیت‌هاب', chk: 'بررسی مجدد' },
    ru: { title: 'Обновления', cur: 'Текущая версия', latest: 'Последний релиз GitHub', has: `Доступна новая версия (v${updateState.latestVersion}) на GitHub.`, ok: 'У вас установлена последняя версия.', dl: `Скачать (v${updateState.latestVersion})`, gh: 'Открыть GitHub Releases', chk: 'Проверить' },
    zh: { title: '应用更新', cur: '当前版本', latest: 'GitHub 最新版本', has: `GitHub 已发布新版本 (v${updateState.latestVersion})，可供下载。`, ok: '您当前使用的已是最新版本。', dl: `下载更新 (v${updateState.latestVersion})`, gh: '打开 GitHub 发布页', chk: '立即检查' }
  }[lang] || { title: 'App Updates', cur: 'Current Version', latest: 'Latest GitHub Release', has: `A new version (v${updateState.latestVersion}) is available on GitHub.`, ok: 'You are running the latest version.', dl: `Download Update (v${updateState.latestVersion})`, gh: 'Open GitHub Releases', chk: 'Check Now' };

  const box = el('div', undefined, 'stack');
  const row1 = el('div', undefined, 'setting-row');
  row1.append(el('strong', copy.cur), el('span', `v${updateState.currentVersion || data?.versions?.desktop || '2.4.6'}`));
  const row2 = el('div', undefined, 'setting-row');
  row2.append(el('strong', copy.latest), el('span', updateState.latestVersion ? `v${updateState.latestVersion}` : '—'));
  const msg = el('p', updateState.hasUpdate ? copy.has : copy.ok, updateState.hasUpdate ? 'healthy' : 'muted-note');
  box.append(row1, row2, msg);
  const cleanNotes = String(updateState.notes || '').replace(/<table[\s\S]*?<\/table>/gi, '').replace(/<[^>]+>/g, ' ').trim();
  if (updateState.hasUpdate && cleanNotes) {
    const notes = el('pre', cleanNotes, 'log-lines');
    notes.style.maxHeight = '160px';
    box.append(notes);
  }
  const actions = el('div', undefined, 'editor-tools');
  if (updateState.hasUpdate) {
    const dl = el('button', copy.dl, 'primary');
    dl.onclick = run(() => api.call('open-update-url', updateState.downloadUrl || updateState.releaseUrl));
    actions.append(dl);
  }
  const ghBtn = el('button', copy.gh);
  ghBtn.onclick = run(() => api.call('open-update-url', updateState.releaseUrl));
  const checkBtn = el('button', copy.chk);
  checkBtn.onclick = run(async () => {
    checkBtn.disabled = true;
    try {
      const next = await api.call('check-update', true);
      paintUpdateStatus(next);
      openUpdatesModal();
    } finally { checkBtn.disabled = false; }
  });
  actions.append(ghBtn, checkBtn);
  box.append(actions);
  panel(copy.title, box);
}
$('#updates').onclick = run(async () => {
  openUpdatesModal();
  try {
    const next = await api.call('check-update', true);
    paintUpdateStatus(next);
    if ($('#panel').open && $('#panel-title').textContent.match(/Updates|به‌روزرسانی/)) openUpdatesModal();
  } catch {}
});
api.on('update-status', paintUpdateStatus);
api.call('check-update', false).then(paintUpdateStatus).catch(() => {});
$('#advanced').onclick = run(() => {
  if (window.SpicyAndroidParity) return window.SpicyAndroidParity.openSSettingsPanel(data);
  const content = el('div');
  const s = data.settings || {};
  const fragEnabled = Boolean(s.fragment?.enabled);
  const muxEnabled = Boolean(s.mux?.enabled);
  const makeToggle = (label, checked, onChange) => {
    const row = el('label', undefined, 'setting-row');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = checked;
    cb.onchange = run(() => onChange(cb.checked));
    row.append(el('strong', label), cb);
    return row;
  };
  const makeSelect = (label, value, options, onChange) => {
    const row = el('label', undefined, 'setting-row');
    const sel = document.createElement('select');
    for (const [val, text] of options) {
      const opt = document.createElement('option');
      opt.value = val; opt.textContent = text; opt.selected = val === value;
      sel.append(opt);
    }
    sel.onchange = run(() => onChange(sel.value));
    row.append(el('strong', label), sel);
    return row;
  };
  content.append(
    makeToggle('TLS Fragment (tlshello 10-20 / 10-20ms)', fragEnabled, enabled =>
      api.call('settings', { fragment: { ...(data.settings.fragment || {}), enabled } })
    ),
    makeToggle('Mux (Concurrency: 8)', muxEnabled, enabled =>
      api.call('settings', { mux: { ...(data.settings.mux || {}), enabled } })
    ),
    makeSelect('WARP Routing', s.warpMode || 'off', [['off', 'Off'], ['before', 'WARP Before'], ['after', 'WARP After']], warpMode =>
      api.call('settings', { warpMode })
    ),
    makeSelect('Psiphon', s.psiphonMode || 'off', [['off', 'Off'], ['only', 'Psiphon Only'], ['after', 'Psiphon After']], psiphonMode =>
      api.call('settings', { psiphonMode })
    ),
    makeSelect('Tor', s.torMode || 'off', [['off', 'Off'], ['only', 'Tor Only'], ['after', 'Tor After']], torMode =>
      api.call('settings', { torMode })
    ),
    makeSelect('Tor Bridge Transport', s.torBridge || 'none', [['none', 'Direct (No Bridge)'], ['obfs4', 'obfs4'], ['meek_lite', 'meek_lite'], ['webtunnel', 'webtunnel'], ['snowflake', 'Snowflake']], torBridge =>
      api.call('settings', { torBridge })
    )
  );
  const bridges = el('textarea');
  bridges.rows = 4; bridges.maxLength = 16384; bridges.value = s.torBridgesText || '';
  const bridgeLabel = el('label', 'Tor bridge lines'); bridgeLabel.append(bridges);
  bridges.onchange = run(() => api.call('settings', { torBridgesText: bridges.value }));
  content.append(bridgeLabel);
  for (const [name, value] of [['Xray', data.versions.Xray], ['Mihomo', data.versions.Mihomo], ['Aether', data.versions.Aether], ['sing-box', data.versions['sing-box']]]) {
    if (!value) continue;
    const row = el('div', undefined, 'setting-row'); row.append(el('strong', name), el('span', value)); content.append(row);
  }
  panel('S — Advanced Engine Settings', content);
});
$('#more').onclick = () => {
  if (tab !== 'custom') return;
  const content = el('div', undefined, 'editor-tools');
  for (const [action, label] of [['duplicates', 'Delete duplicates'], ['failed', 'Delete failed tests'], ['all', 'Delete all Custom profiles']]) {
    const button = el('button', label);
    button.onclick = () => {
      const confirmContent = el('div', undefined, 'editor-tools');
      const cancel = el('button', 'Cancel');
      cancel.onclick = () => $('#panel').close();
      const remove = el('button', 'Delete', 'primary');
      remove.onclick = run(async () => {
        await api.call('custom-cleanup', action);
        selected.custom = null;
        $('#panel').close();
        render();
      });
      confirmContent.append(cancel, remove);
      panel(label + '?', confirmContent);
    };
    content.append(button);
  }
  panel('Custom configurations', content);
};
api.on('data', value => { data = { ...data, ...value }; render(); });
api.on('connection', paintConnection);
const fa = {
  'Auto Connect': 'اتصال خودکار', 'Manual Selection': 'انتخاب دستی', Custom: 'سفارشی',
  Subscriptions: 'اشتراک‌ها', 'Country Routing': 'مسیریابی کشور', 'Split Tunneling': 'مسیریابی برنامه‌ها',
  'DNS Settings': 'تنظیمات DNS', Logs: 'گزارش‌ها', About: 'درباره', Proxy: 'پراکسی', 'Local Proxy': 'پروکسی لوکال', 'System Proxy': 'پراکسی سیستم',
  'System Tunnel': 'تونل کل سیستم', 'System proxy': 'پراکسی سیستم', Connect: 'اتصال',
  Disconnect: 'قطع اتصال', Switch: 'تغییر سرور', 'Connecting...': 'در حال اتصال…', Connected: 'متصل',
  Disconnected: 'قطع', Disconnecting: 'در حال قطع…', Download: 'دانلود', Upload: 'آپلود',
  'Add Configuration': 'افزودن کانفیگ', 'Get Config': 'دریافت کانفیگ', Test: 'تست',
  'No configurations': 'کانفیگی وجود ندارد'
};
const translated = new Map();
for (const parent of document.querySelectorAll('nav button, .tabs button, .connection-mode button, .connection-mode label, .toolbar button, .speed-grid span, #empty')) {
  for (const node of parent.childNodes) if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) translated.set(node, node.textContent.trim());
}
const I18N = {
  fa,
  ru: { 'Auto Connect': 'Автоподключение', 'Manual Selection': 'Выбор вручную', Custom: 'Свои', Subscriptions: 'Подписки', 'Country Routing': 'Маршрутизация стран', 'Split Tunneling': 'Приложения', 'DNS Settings': 'Настройки DNS', Logs: 'Журнал', About: 'О программе', 'Local Proxy': 'Локальный прокси', 'System Proxy': 'Системный прокси', 'System Tunnel': 'Системный туннель', Connect: 'Подключить', Disconnect: 'Отключить', 'Connecting...': 'Подключение...', Connected: 'Подключено', Disconnected: 'Отключено', Disconnecting: 'Отключение...', Download: 'Загрузка', Upload: 'Отдача', 'Add Configuration': 'Добавить', 'Get Config': 'Получить', Test: 'Тест', 'No configurations': 'Нет конфигураций' },
  zh: { 'Auto Connect': '自动连接', 'Manual Selection': '手动选择', Custom: '自定义', Subscriptions: '订阅', 'Country Routing': '国家路由', 'Split Tunneling': '应用分流', 'DNS Settings': 'DNS 设置', Logs: '日志', About: '关于', 'Local Proxy': '本地代理', 'System Proxy': '系统代理', 'System Tunnel': '系统隧道', Connect: '连接', Disconnect: '断开', 'Connecting...': '连接中...', Connected: '已连接', Disconnected: '未连接', Disconnecting: '断开中...', Download: '下载', Upload: '上传', 'Add Configuration': '添加配置', 'Get Config': '获取配置', Test: '测速', 'No configurations': '暂无配置' }
};
I18N.ru.Switch = 'Сменить сервер';
I18N.zh.Switch = '切换服务器';
function applyLanguage(language) {
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'fa' ? 'rtl' : 'ltr';
  const dict = I18N[language];
  for (const [node, key] of translated) node.textContent = dict ? dict[key] || key : key;
  if (typeof languageButton !== 'undefined') languageButton.textContent = LANG_BTN_TEXT[language] || 'Language';
  paintConnection(connection);
  if (typeof renderSponsorSlots === 'function') renderSponsorSlots();
}
function chooseLanguage() {
  const picker = document.createElement('dialog');
  const title = el('h2', 'Choose language / انتخاب زبان');
  const grid = el('div', undefined, 'proto-grid');
  for (const [language, label] of [
    ['en', 'English'], ['fa', 'فارسی'], ['zh', '中文'], ['ru', 'Русский']
  ]) {
    const button = el('button', label);
    button.onclick = run(async () => { await api.call('settings', { language }); applyLanguage(language); picker.close(); picker.remove(); });
    grid.append(button);
  }
  picker.append(title, grid);
  picker.addEventListener('cancel', event => event.preventDefault());
  document.body.append(picker);
  picker.showModal();
}
const LANG_BTN_TEXT = { en: 'Language', fa: 'زبان', zh: '语言', ru: 'Язык' };
const languageButton = el('button', 'Language');
languageButton.onclick = chooseLanguage;
$('#sidebar nav').append(languageButton);
api.call('initial').then(value => {
  data = value;
  connection = value.connection;
  applyLanguage(value.settings.language || 'en');
  render();
  icons();
  if (!value.settings.language) chooseLanguage();
}).catch(error);

// Global Ctrl+V / Cmd+V shortcut to import config, subscription, or QR image from clipboard
document.addEventListener('keydown', event => {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'v') return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
  if (document.querySelector('dialog[open]')) return;
  event.preventDefault();
  run(async () => {
    const text = await api.call('clipboard');
    if (text && text.trim()) {
      await api.call('import', text.trim());
      toast(document.documentElement.lang === 'fa' ? 'از کلیپ‌بورد اضافه شد.' : 'Imported from clipboard.');
      return;
    }
    const img = await api.call('clipboard-image');
    if (img?.dataUrl && window.jsQR) {
      const decoded = await decodeQrDataUrl(img.dataUrl);
      if (decoded?.data) {
        await api.call('import', decoded.data.trim());
        toast(document.documentElement.lang === 'fa' ? 'از QR کلیپ‌بورد اضافه شد.' : 'Imported from clipboard QR.');
        return;
      }
    }
    toast(document.documentElement.lang === 'fa' ? 'کلیپ‌بورد خالی است.' : 'Clipboard is empty.');
  })();
});
