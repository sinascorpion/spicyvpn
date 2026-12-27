/* Android-parity Desktop UI modules: S-button, DNS Settings, App Picker, 20-protocol Manual Add Config, Windows TUN Admin check */
(function () {
  const b64text = value => btoa(Array.from(new TextEncoder().encode(value), b=>String.fromCharCode(b)).join(''));
  const unb64text = value => new TextDecoder().decode(Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')), c=>c.charCodeAt(0)));
  const uriHost = value => value.includes(':') && !value.startsWith('[') ? '['+value+']' : value;
  const POPULAR_DNS = [
    { name: 'Google DNS (DoH)', value: 'https://dns.google/dns-query' },
    { name: 'Google DNS (DoT)', value: 'tls://dns.google' },
    { name: 'Cloudflare DNS (DoH)', value: 'https://cloudflare-dns.com/dns-query' },
    { name: 'Cloudflare DNS (DoT)', value: 'tls://one.one.one.one' },
    { name: 'AdGuard DNS (DoH)', value: 'https://dns.adguard-dns.com/dns-query' },
    { name: 'AdGuard DNS (DoT)', value: 'tls://dns.adguard-dns.com' },
    { name: 'Quad9 DNS (DoH)', value: 'https://dns.quad9.net/dns-query' },
    { name: 'Quad9 DNS (DoT)', value: 'tls://dns.quad9.net' },
    { name: 'NextDNS (DoH)', value: 'https://dns.nextdns.io' },
    { name: 'OpenDNS', value: '208.67.222.222,208.67.220.220' },
    { name: 'Shecan DNS (Iran)', value: '178.22.122.100,185.51.200.2' },
    { name: 'Electro DNS (Iran)', value: '78.157.108.21,78.157.108.22' }
  ];

  const DEFAULT_SCAN_DNS = '1.1.1.1\n8.8.8.8\n9.9.9.9\nhttps://cloudflare-dns.com/dns-query\nhttps://dns.google/dns-query\ntls://dns.google';
  const DEFAULT_AKAMAI_IPS = '23.200.148.10\n23.200.148.20\n23.200.148.30\n23.200.148.40\n23.200.148.50\n104.100.100.10\n104.100.100.20\n104.100.100.30\n23.45.200.10\n23.45.200.20';
  const PSIPHON_COUNTRIES = [
    ['', 'Auto'], ['AT', '🇦🇹 Austria'], ['BE', '🇧🇪 Belgium'], ['BG', '🇧🇬 Bulgaria'], ['CA', '🇨🇦 Canada'],
    ['CH', '🇨🇭 Switzerland'], ['CZ', '🇨🇿 Czechia'], ['DE', '🇩🇪 Germany'], ['DK', '🇩🇰 Denmark'], ['EE', '🇪🇪 Estonia'],
    ['ES', '🇪🇸 Spain'], ['FI', '🇫🇮 Finland'], ['FR', '🇫🇷 France'], ['GB', '🇬🇧 United Kingdom'], ['HU', '🇭🇺 Hungary'],
    ['IE', '🇮🇪 Ireland'], ['IN', '🇮🇳 India'], ['IT', '🇮🇹 Italy'], ['JP', '🇯🇵 Japan'], ['LV', '🇱🇻 Latvia'],
    ['NL', '🇳🇱 Netherlands'], ['NO', '🇳🇴 Norway'], ['PL', '🇵🇱 Poland'], ['RO', '🇷🇴 Romania'], ['SE', '🇸🇪 Sweden'],
    ['SG', '🇸🇬 Singapore'], ['SK', '🇸🇰 Slovakia'], ['US', '🇺🇸 United States']
  ];

  const fa = () => document.documentElement.lang === 'fa';
  const mk = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const showPanel = (title, node) => {
    document.querySelector('#panel-title').textContent = title;
    document.querySelector('#panel-content').replaceChildren(node);
    const dlg = document.querySelector('#panel');
    if (!dlg.open) dlg.showModal();
    if (window.lucide) window.lucide.createIcons();
  };

  async function showAdminRequiredDialog() {
    const box = mk('div', undefined, 'stack');
    box.append(mk('p', fa()
      ? 'برای استفاده از تانل کل سیستم (TUN) و مسیریابی برنامه‌ها در ویندوز، باید برنامه را ببندید و با دسترسی ادمین (Run as Administrator) باز کنید.'
      : 'System Tunnel (TUN) and App Routing on Windows require Administrator privileges. Please close SpicyVPN and reopen it as Administrator.'));
    const btn = mk('button', fa() ? 'باز کردن مجدد با دسترسی ادمین' : 'Restart as Administrator', 'primary');
    btn.onclick = () => window.spicy.call('relaunch-admin');
    box.append(btn);
    showPanel(fa() ? 'نیاز به دسترسی ادمین' : 'Administrator Required', box);
  }

  // 1. App Routing (Split Tunneling) with native File Picker & Admin check
  async function openAppRoutingPanel(data) {
    const isAdmin = await window.spicy.call('is-admin');
    const box = mk('div', undefined, 'stack');
    if (data.platform === 'win32' && !isAdmin) {
      const warn = mk('div', undefined, 'admin-banner');
      warn.append(mk('span', fa()
        ? '⚠️ برای کارکرد مسیریابی برنامه‌ها و تانل کل سیستم، برنامه را ببندید و با دسترسی ادمین (Run as Administrator) باز کنید.'
        : '⚠️ App Routing & System Tunnel require running SpicyVPN as Administrator.'));
      const relaunch = mk('button', fa() ? 'اجرا با دسترسی ادمین' : 'Restart as Admin', 'primary');
      relaunch.onclick = () => window.spicy.call('relaunch-admin');
      warn.append(relaunch);
      box.append(warn);
    }

    const enableRow = mk('label', undefined, 'setting-row');
    const enableCb = mk('input'); enableCb.type = 'checkbox'; enableCb.checked = data.settings.processEnabled !== false;
    enableCb.onchange = () => window.spicy.call('settings', { processEnabled: enableCb.checked });
    enableRow.append(mk('strong', fa() ? 'فعال‌سازی مسیریابی برنامه‌ها (Split Tunneling)' : 'Enable Split Tunneling'), enableCb);
    box.append(enableRow);

    const modeSel = mk('select');
    for (const [val, label] of [
      ['bypass', fa() ? 'عدم عبور برنامه‌های انتخاب‌شده از VPN (Bypass)' : 'Bypass selected apps'],
      ['include', fa() ? 'فقط برنامه‌های انتخاب‌شده از VPN عبور کنند (Include)' : 'Only selected apps']
    ]) {
      const opt = mk('option', label); opt.value = val; modeSel.append(opt);
    }
    modeSel.value = data.settings.processMode || 'bypass';
    modeSel.onchange = () => window.spicy.call('settings', { processMode: modeSel.value });
    box.append(modeSel);

    const list = [...(data.settings.processes || [])];
    const listWrap = mk('div', undefined, 'chip-list');
    const renderList = () => {
      listWrap.replaceChildren();
      if (!list.length) {
        listWrap.append(mk('span', fa() ? 'هیچ برنامه‌ای انتخاب نشده است.' : 'No apps selected yet.', 'muted-note'));
        return;
      }
      for (const name of list) {
        const row = mk('div', undefined, 'setting-row');
        row.append(mk('strong', name));
        const rm = mk('button', '✕');
        rm.type = 'button';
        rm.onclick = async () => {
          const idx = list.indexOf(name);
          if (idx >= 0) list.splice(idx, 1);
          await window.spicy.call('settings', { processes: list });
          renderList();
        };
        row.append(rm);
        listWrap.append(row);
      }
    };

    const actions = mk('div', undefined, 'editor-tools');
    const browseBtn = mk('button', fa() ? '📁 انتخاب برنامه از سیستم (.exe)...' : '📁 Browse App (.exe)...', 'primary');
    browseBtn.type = 'button';
    browseBtn.onclick = async () => {
      const picked = await window.spicy.call('pick-app');
      if (picked?.name && !list.includes(picked.name)) {
        list.push(picked.name);
        await window.spicy.call('settings', { processes: list });
        renderList();
      }
    };
    const manualInput = mk('input');
    manualInput.placeholder = fa() ? 'یا نام فایل را بنویسید (مثلاً chrome.exe)' : 'Or type executable name (e.g. chrome.exe)';
    const addBtn = mk('button', fa() ? 'افزودن' : 'Add');
    addBtn.type = 'button';
    addBtn.onclick = async () => {
      const val = manualInput.value.trim();
      if (val && !list.includes(val)) {
        list.push(val);
        manualInput.value = '';
        await window.spicy.call('settings', { processes: list });
        renderList();
      }
    };
    actions.append(browseBtn, addBtn);
    box.append(actions, manualInput, listWrap);
    renderList();
    showPanel(fa() ? 'مسیریابی برنامه‌ها (تونل کل سیستم)' : 'App Routing (System Tunnel)', box);
  }

  // 2. Android-parity DNS Settings
  async function openDnsSettingsPanel(data) {
    const box = mk('div', undefined, 'stack');
    const currentDns = (data.settings.dns || ['https://dns.google/dns-query']).join(',');
    const isPreset = POPULAR_DNS.some(p => p.value === currentDns);
    let dnsMode = data.settings.dnsMode || (isPreset ? 'preset' : 'custom');
    let selectedPreset = isPreset ? currentDns : POPULAR_DNS[0].value;
    let customList = Array.isArray(data.settings.dnsCustom) && data.settings.dnsCustom.length
      ? [...data.settings.dnsCustom]
      : (!isPreset && data.settings.dns?.length ? [...data.settings.dns] : ['1.1.1.1']);

    const topRow = mk('div', undefined, 'setting-row');
    topRow.append(mk('strong', fa() ? 'پیکربندی DNS' : 'DNS Configuration'));
    const testBtn = mk('button', fa() ? 'تست پینگ DNSها' : 'Test DNS Latency', 'primary');
    testBtn.type = 'button';
    topRow.append(testBtn);
    box.append(topRow);

    const badges = new Map();

    // Custom DNS Radio + dynamic inputs
    const customRadioLabel = mk('label', undefined, 'setting-row');
    const customRadio = mk('input'); customRadio.type = 'radio'; customRadio.name = 'dns-choice'; customRadio.checked = dnsMode === 'custom';
    customRadioLabel.append(customRadio, mk('strong', fa() ? 'تنظیم DNS دلخواه (DoH / DoT / UDP / TCP)' : 'Custom DNS Setup (DoH / DoT / UDP / TCP)'));
    box.append(customRadioLabel);

    const customWrap = mk('div', undefined, 'stack');
    const renderCustom = () => {
      customWrap.hidden = dnsMode !== 'custom';
      customWrap.replaceChildren();
      customList.forEach((val, i) => {
        const row = mk('div', undefined, 'editor-tools');
        const inp = mk('input'); inp.value = val; inp.placeholder = '1.1.1.1 or https://dns.google/dns-query';
        inp.oninput = () => { customList[i] = inp.value; };
        const addOrDel = mk('button', i === customList.length - 1 ? '+' : '✕');
        addOrDel.type = 'button';
        addOrDel.onclick = () => {
          if (i === customList.length - 1) customList.push('');
          else customList.splice(i, 1);
          renderCustom();
        };
        row.append(inp, addOrDel);
        customWrap.append(row);
      });
    };
    customRadio.onchange = () => { dnsMode = 'custom'; renderCustom(); };
    box.append(customWrap);
    renderCustom();

    // Secure DNS guide
    const guide = mk('div', fa()
      ? 'راهنما: IP یا tcp:// (عادی) | https:// (DoH امن) | tls:// (DoT امن)'
      : 'Guide: IP or tcp:// (plain) | https:// (DoH) | tls:// (DoT)', 'muted-note');
    box.append(guide);

    // 12 Popular DNS Providers
    for (const p of POPULAR_DNS) {
      const row = mk('label', undefined, 'setting-row');
      const r = mk('input'); r.type = 'radio'; r.name = 'dns-choice';
      r.checked = dnsMode === 'preset' && selectedPreset === p.value;
      r.onchange = () => { dnsMode = 'preset'; selectedPreset = p.value; renderCustom(); };
      const titleWrap = mk('div', undefined, 'dns-label');
      titleWrap.append(mk('strong', p.name), mk('small', p.value));
      const badge = mk('span', '', 'latency-badge');
      badges.set(p.value, badge);
      row.append(r, titleWrap, badge);
      box.append(row);
    }

    testBtn.onclick = async () => {
      testBtn.disabled = true;
      testBtn.textContent = fa() ? 'در حال تست...' : 'Testing...';
      try {
        const targets = POPULAR_DNS.map(p => p.value.split(',')[0]).join('\n');
        const results = await window.spicy.call('scan-dns', targets);
        for (const res of results) {
          const match = POPULAR_DNS.find(p => p.value.split(',')[0] === res.server);
          if (match && badges.has(match.value)) {
            const b = badges.get(match.value);
            b.textContent = res.ms >= 0 ? `${res.ms} ms` : 'Fail';
            b.style.color = res.ms >= 0 ? '#48bd65' : '#f15150';
          }
        }
      } finally {
        testBtn.disabled = false;
        testBtn.textContent = fa() ? 'تست پینگ DNSها' : 'Test DNS Latency';
      }
    };

    const saveBtn = mk('button', fa() ? 'ذخیره تنظیمات DNS' : 'Save DNS Settings', 'primary');
    saveBtn.type = 'button';
    saveBtn.onclick = async () => {
      const dns = dnsMode === 'preset'
        ? selectedPreset.split(',').map(s => s.trim()).filter(Boolean)
        : customList.map(s => s.trim()).filter(Boolean);
      await window.spicy.call('settings', { dnsMode, dnsCustom: customList, dns: dns.length ? dns : ['https://dns.google/dns-query'] });
      document.querySelector('#panel').close();
    };
    box.append(saveBtn);
    showPanel(fa() ? 'تنظیمات DNS' : 'DNS Settings', box);
  }

  // 3. S-Button Sub-dialogs: DNS Scanner, IP Scanner, Psiphon Settings, Tor Bridge, WARP Settings
  function openDnsScanner(data, onBack) {
    const box = mk('div', undefined, 'stack');
    const area = mk('textarea'); area.rows = 5; area.value = DEFAULT_SCAN_DNS;
    const lbl = mk('label', 'DNS Resolvers (one per line or CIDR)'); lbl.append(area);
    const controls = mk('div', undefined, 'editor-tools');
    const scanBtn = mk('button', fa() ? 'شروع اسکن' : 'Scan', 'primary');
    const copyBtn = mk('button', fa() ? 'کپی سالم‌ها' : 'Copy working');
    const backBtn = mk('button', fa() ? 'بازگشت به S' : 'Back to S');
    backBtn.onclick = onBack;
    controls.append(scanBtn, copyBtn, backBtn);
    const resultsWrap = mk('div', undefined, 'stack');
    let lastWorking = [];
    copyBtn.onclick = () => window.spicy.call('copy', lastWorking.join('\n'));
    scanBtn.onclick = async () => {
      scanBtn.disabled = true;
      resultsWrap.replaceChildren(mk('span', fa() ? 'در حال اسکن...' : 'Scanning...'));
      try {
        const res = await window.spicy.call('scan-dns', area.value);
        lastWorking = res.filter(r => r.ms >= 0).map(r => r.server);
        resultsWrap.replaceChildren();
        for (const r of res) {
          const row = mk('div', undefined, 'setting-row');
          row.append(mk('strong', r.server));
          const btn = mk('button', r.ms >= 0 ? `${r.ms} ms` : 'Failed');
          btn.style.color = r.ms >= 0 ? '#48bd65' : '#f15150';
          btn.onclick = async () => {
            await window.spicy.call('settings', { dnsMode: 'custom', dnsCustom: [r.server], dns: [r.server] });
            onBack();
          };
          row.append(btn);
          resultsWrap.append(row);
        }
      } finally { scanBtn.disabled = false; }
    };
    box.append(lbl, controls, resultsWrap);
    showPanel('DNS Scanner', box);
  }

  function openIpScanner(data, onBack) {
    const box = mk('div', undefined, 'stack');
    const pc = data.settings.psiphonConfig || {};
    const ips = mk('textarea'); ips.rows = 5; ips.value = pc.akamaiIps || DEFAULT_AKAMAI_IPS;
    const sni = mk('input'); sni.value = pc.sni || 'www.akamai.com';
    const port = mk('input'); port.type = 'number'; port.value = 443;
    const threads = mk('input'); threads.type = 'number'; threads.value = 16;
    const timeout = mk('input'); timeout.type = 'number'; timeout.value = 1500;
    const l1 = mk('label', 'Target IPs / subnets'); l1.append(ips);
    const l2 = mk('label', 'TLS SNI'); l2.append(sni);
    const row3 = mk('div', undefined, 'editor-tools');
    const lp = mk('label', 'Port'); lp.append(port);
    const lt = mk('label', 'Threads'); lt.append(threads);
    const lto = mk('label', 'Timeout (ms)'); lto.append(timeout);
    row3.append(lp, lt, lto);
    const controls = mk('div', undefined, 'editor-tools');
    const scanBtn = mk('button', 'START SCAN', 'primary');
    const copyTop = mk('button', 'Copy top 16');
    const applyBtn = mk('button', 'Apply top 5');
    const backBtn = mk('button', fa() ? 'بازگشت' : 'Back');
    backBtn.onclick = onBack;
    controls.append(scanBtn, copyTop, applyBtn, backBtn);
    const resultsWrap = mk('div', undefined, 'stack');
    let found = [];
    copyTop.onclick = () => window.spicy.call('copy', found.slice(0, 16).map(r => r.ip).join('\n'));
    applyBtn.onclick = async () => {
      const top5 = found.slice(0, 5).map(r => r.ip).join(',');
      await window.spicy.call('settings', { psiphonConfig: { ...pc, akamaiIps: top5, sni: sni.value.trim() } });
      onBack();
    };
    scanBtn.onclick = async () => {
      scanBtn.disabled = true;
      resultsWrap.replaceChildren(mk('span', fa() ? 'در حال اسکن IPها...' : 'Scanning IPs...'));
      try {
        const res = await window.spicy.call('scan-ip', { targets: ips.value, sni: sni.value.trim(), port: Number(port.value), threads: Number(threads.value), timeout: Number(timeout.value) });
        found = res.results || [];
        resultsWrap.replaceChildren(mk('span', `Found ${found.length} / ${res.total} working IPs`));
        for (const r of found.slice(0, 30)) {
          const row = mk('div', undefined, 'setting-row');
          row.append(mk('strong', r.ip), mk('span', `${r.ms} ms`));
          resultsWrap.append(row);
        }
      } finally { scanBtn.disabled = false; }
    };
    box.append(l1, l2, row3, controls, resultsWrap);
    showPanel('Spicy IP Scanner', box);
  }

  function openPsiphonSettings(data, onBack) {
    const box = mk('div', undefined, 'stack');
    const pc = { country: data.settings.psiphonCountry || '', protocol: 'auto', aggressive: false, socksPort: 20808, httpPort: 20809, allowLan: false, cdnType: 'akamai', akamaiIps: '', disableSni: false, sni: 'www.python.org', ...(data.settings.psiphonConfig || {}) };
    const country = mk('select');
    for (const [code, label] of PSIPHON_COUNTRIES) { const o = mk('option', label); o.value = code; o.selected = code === pc.country; country.append(o); }
    const proto = mk('select');
    for (const p of ['auto', 'normal', 'conduit', 'cdn_fronting']) { const o = mk('option', p); o.value = p; o.selected = p === pc.protocol; proto.append(o); }
    const agg = mk('input'); agg.type = 'checkbox'; agg.checked = Boolean(pc.aggressive);
    const socks = mk('input'); socks.type = 'number'; socks.value = pc.socksPort;
    const http = mk('input'); http.type = 'number'; http.value = pc.httpPort;
    const allowLan = mk('input'); allowLan.type = 'checkbox'; allowLan.checked = Boolean(pc.allowLan);
    const disableSni = mk('input'); disableSni.type = 'checkbox'; disableSni.checked = Boolean(pc.disableSni);
    const sni = mk('input'); sni.value = pc.sni;
    const akamaiIps = mk('textarea'); akamaiIps.rows = 3; akamaiIps.value = pc.akamaiIps;

    const addField = (label, input) => { const l = mk('label', label); l.append(input); box.append(l); };
    const addCheck = (label, input) => { const l = mk('label', undefined, 'setting-row'); l.append(mk('strong', label), input); box.append(l); };
    addField('Country', country);
    addField('Protocol', proto);
    addCheck('Aggressive', agg);
    addField('SOCKS Port', socks);
    addField('HTTP Port', http);
    addCheck('Allow LAN', allowLan);
    addCheck('no-SNI (DisableSNI)', disableSni);
    addField('SNI Server Name', sni);
    addField('Akamai CDN IPs (for cdn_fronting)', akamaiIps);

    const actions = mk('div', undefined, 'editor-tools');
    const save = mk('button', 'SAVE PSIPHON SETTING', 'primary');
    const back = mk('button', fa() ? 'بازگشت' : 'Back');
    back.onclick = onBack;
    save.onclick = async () => {
      await window.spicy.call('settings', {
        psiphonCountry: country.value,
        psiphonConfig: { country: country.value, protocol: proto.value, aggressive: agg.checked, socksPort: Number(socks.value), httpPort: Number(http.value), allowLan: allowLan.checked, disableSni: disableSni.checked, sni: sni.value.trim(), akamaiIps: akamaiIps.value.trim() }
      });
      onBack();
    };
    actions.append(save, back);
    box.append(actions);
    showPanel('Psiphon Settings', box);
  }

  function openTorBridgeSettings(data, onBack) {
    const box = mk('div', undefined, 'stack');
    const country = mk('select');
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    const any = mk('option', 'Automatic'); any.value = ''; country.append(any);
    for (const code of 'US CA GB DE FR NL SE CH FI NO AT AU JP SG ES IT PL CZ RO BR'.split(' ')) {
      const option = mk('option', names.of(code)); option.value = code; country.append(option);
    }
    country.value = data.settings.torCountry || '';
    const region = mk('label', 'Exit country'); region.append(country);
    const mode = mk('select');
    for (const [val, label] of [['none', 'Direct (No Bridge)'], ['obfs4', 'obfs4'], ['snowflake', 'Snowflake'], ['meek_lite', 'meek_lite'], ['webtunnel', 'webtunnel']]) {
      const o = mk('option', label); o.value = val; o.selected = val === (data.settings.torBridge || 'none'); mode.append(o);
    }
    const bridges = mk('textarea'); bridges.rows = 5; bridges.value = data.settings.torBridgesText || '';
    const l1 = mk('label', 'Bridge Transport'); l1.append(mode);
    const l2 = mk('label', 'Custom bridges (one per line)'); l2.append(bridges);
    const actions = mk('div', undefined, 'editor-tools');
    const save = mk('button', fa() ? 'ذخیره' : 'Save', 'primary');
    const back = mk('button', fa() ? 'بازگشت' : 'Back');
    back.onclick = onBack;
    save.onclick = async () => {
      await window.spicy.call('settings', { torBridge: mode.value, torBridgesText: bridges.value, torCountry: country.value });
      onBack();
    };
    actions.append(save, back);
    box.append(region, l1, l2, actions);
    showPanel('Tor Settings', box);
  }

  function openWarpSettings(data, onBack) {
    const box = mk('div', undefined, 'stack');
    const w = { endpoint: 'engage.cloudflareclient.com', port: '2408', publicKey: '', privateKey: '', presharedKey: '', localAddress: '172.16.0.2/32', reserved: '0,0,0', mtu: '1280', keepAlive: '5', wnoise: 'quic', wnoisecount: '15', wnoisedelay: '1-2', wpayloadsize: '5-10', remark: 'warp', ...(data.settings.warpConfig || {}) };
    const fields = {};
    for (const [key, label] of [
      ['endpoint', 'IP (clean ip)'], ['port', 'Port (clean port)'], ['publicKey', 'Public Key'], ['privateKey', 'Private Key'],
      ['presharedKey', 'Preshared Key'], ['localAddress', 'Local Address'], ['reserved', 'Reserved'], ['mtu', 'MTU'],
      ['keepAlive', 'KeepAlive'], ['wnoise', 'wnoise'], ['wnoisecount', 'wnoisecount'], ['wnoisedelay', 'wnoisedelay'],
      ['wpayloadsize', 'wpayloadsize'], ['remark', 'Remark']
    ]) {
      const inp = mk('input'); inp.value = w[key] ?? '';
      fields[key] = inp;
      const l = mk('label', label); l.append(inp);
      box.append(l);
    }
    const actions = mk('div', undefined, 'editor-tools');
    const save = mk('button', fa() ? 'ذخیره' : 'Save', 'primary');
    const clear = mk('button', 'Clear');
    const back = mk('button', fa() ? 'بازگشت' : 'Back');
    back.onclick = onBack;
    clear.onclick = () => Object.values(fields).forEach(i => { i.value = ''; });
    save.onclick = async () => {
      const next = {};
      for (const [k, inp] of Object.entries(fields)) next[k] = inp.value.trim();
      await window.spicy.call('settings', { warpConfig: next });
      onBack();
    };
    actions.append(save, clear, back);
    box.append(actions);
    showPanel('WARP Settings', box);
  }

  // 4. Full Android-parity S-Button Dialog
  function openSSettingsPanel(data) {
    const s = data.settings || {};
    const box = mk('div', undefined, 'stack');

    const topBar = mk('div', undefined, 'editor-tools');
    const topSave = mk('button', fa() ? 'ذخیره تنظیمات S' : 'Save', 'primary');
    topSave.type = 'button';
    const topClose = mk('button', fa() ? 'بستن' : 'Close');
    topClose.type = 'button';
    topClose.onclick = () => document.querySelector('#panel').close();
    topBar.append(topSave, topClose);
    box.append(topBar);

    // Top 4 action buttons
    const topBtns = mk('div', undefined, 's-grid');
    for (const [label, fn] of [
      ['DNS Scanner', () => openDnsScanner(data, () => openSSettingsPanel(data))],
      ['IP Scanner', () => openIpScanner(data, () => openSSettingsPanel(data))],
      ['Psiphon Settings', () => openPsiphonSettings(data, () => openSSettingsPanel(data))],
      ['Tor Bridge', () => openTorBridgeSettings(data, () => openSSettingsPanel(data))]
    ]) {
      const b = mk('button', label); b.type = 'button'; b.onclick = fn; topBtns.append(b);
    }
    box.append(topBtns);

    // Mutually exclusive tunnel mode toggles
    const state = {
      psiphonOnly: s.psiphonMode === 'only',
      torOnly: s.torMode === 'only',
      torBefore: Boolean(s.torBefore),
      psiphonAfter: s.psiphonMode === 'after',
      torAfter: s.torMode === 'after',
      warpMasqueAfter: s.warpMode === 'after-masque',
      warpBefore: s.warpMode === 'before',
      warpAfter: s.warpMode === 'after'
    };
    const exclusiveInputs = {};
    const setExclusive = (key, checked) => {
      for (const k of Object.keys(exclusiveInputs)) {
        state[k] = k === key ? checked : false;
        exclusiveInputs[k].checked = state[k];
      }
    };
    const addExclusive = (key, label) => {
      const row = mk('label', undefined, 'setting-row');
      const cb = mk('input'); cb.type = 'checkbox'; cb.checked = state[key];
      cb.onchange = () => setExclusive(key, cb.checked);
      exclusiveInputs[key] = cb;
      row.append(mk('strong', label), cb);
      box.append(row);
    };

    addExclusive('psiphonOnly', 'Psiphon Only');
    addExclusive('torOnly', 'Tor Only');
    addExclusive('torBefore', 'Tor Before');
    addExclusive('psiphonAfter', 'Psiphon After');
    addExclusive('torAfter', 'Tor After');
    addExclusive('warpMasqueAfter', 'WARP After (MASQUE HTTP/2)');

    // Fragment section
    box.append(mk('h3', 'Fragment Settings', 's-section'));
    const fragEnabled = mk('input'); fragEnabled.type = 'checkbox'; fragEnabled.checked = Boolean(s.fragment?.enabled);
    const fragAuto = mk('input'); fragAuto.type = 'checkbox'; fragAuto.checked = Boolean(s.fragment?.auto);
    const fragRow = mk('div', undefined, 'setting-row');
    const fragAutoLbl = mk('label', ' Auto'); fragAutoLbl.prepend(fragAuto);
    fragRow.append(mk('strong', 'Fragment'), fragAutoLbl, fragEnabled);
    box.append(fragRow);

    // WARP section
    box.append(mk('h3', 'WARP Settings', 's-section'));
    addExclusive('warpBefore', 'WARP Before');
    addExclusive('warpAfter', 'WARP After');
    const warpBtn = mk('button', 'WARP SETTING'); warpBtn.type = 'button';
    warpBtn.onclick = () => openWarpSettings(data, () => openSSettingsPanel(data));
    box.append(warpBtn);

    // Mux section
    box.append(mk('h3', 'Mux Settings', 's-section'));
    const muxCb = mk('input'); muxCb.type = 'checkbox'; muxCb.checked = Boolean(s.mux?.enabled);
    const muxRow = mk('label', undefined, 'setting-row'); muxRow.append(mk('strong', 'Enable Mux'), muxCb);
    const muxConc = mk('input'); muxConc.type = 'number'; muxConc.value = s.mux?.concurrency || 8;
    const muxConcLbl = mk('label', 'Concurrency'); muxConcLbl.append(muxConc);
    box.append(muxRow, muxConcLbl);

    // FakeHost section
    box.append(mk('h3', 'FakeHost Settings', 's-section'));
    const fhCb = mk('input'); fhCb.type = 'checkbox'; fhCb.checked = Boolean(s.fakeHost?.enabled);
    const fhRow = mk('label', undefined, 'setting-row'); fhRow.append(mk('strong', 'Enable FakeHost'), fhCb);
    const fhDom = mk('input'); fhDom.value = s.fakeHost?.domain || 'cloudflare.com';
    const fhDomLbl = mk('label', 'Domain'); fhDomLbl.append(fhDom);
    box.append(fhRow, fhDomLbl);

    // Fragment Parameters
    box.append(mk('h3', 'Fragment Parameters', 's-section'));
    const fPackets = mk('select');
    for (const p of ['tlshello', '1-1', '1-2', '1-3', '1-5']) { const o = mk('option', p); o.value = p; o.selected = p === (s.fragment?.packets || 'tlshello'); fPackets.append(o); }
    const fLen = mk('input'); fLen.value = s.fragment?.length || '10-20';
    const fInt = mk('input'); fInt.value = s.fragment?.interval || '10-20';
    const fMax = mk('input'); fMax.type = 'number'; fMax.value = s.fragment?.maxSplit || 10;
    for (const [lbl, inp] of [['Packets', fPackets], ['Length (byte)', fLen], ['Interval (ms)', fInt], ['Max Split', fMax]]) {
      const l = mk('label', lbl); l.append(inp); box.append(l);
    }


    const saveBtn = mk('button', fa() ? 'ذخیره تنظیمات S' : 'Save Advanced Settings', 'primary');
    saveBtn.type = 'button';
    const doSave = async () => {
      const psiphonMode = state.psiphonOnly ? 'only' : state.psiphonAfter ? 'after' : 'off';
      const torMode = state.torOnly ? 'only' : state.torAfter ? 'after' : 'off';
      const warpMode = state.warpBefore ? 'before' : (state.warpAfter || state.warpMasqueAfter) ? 'after' : 'off';
      await window.spicy.call('settings', {
        psiphonMode, torMode, torBefore: state.torBefore, warpMode,
        fragment: { enabled: fragEnabled.checked, auto: fragAuto.checked, packets: fPackets.value, length: fLen.value.trim(), interval: fInt.value.trim(), maxSplit: Number(fMax.value) || 10 },
        mux: { enabled: muxCb.checked, concurrency: Number(muxConc.value) || 8 },
        fakeHost: { enabled: fhCb.checked, domain: fhDom.value.trim() || 'cloudflare.com' }
      });
      document.querySelector('#panel').close();
    };
    saveBtn.onclick = doSave;
    topSave.onclick = doSave;
    box.append(saveBtn);
    showPanel(fa() ? 'تنظیمات پیشرفته (S)' : 'Advanced Settings (S)', box);
  }

  // 5. Full 20-Protocol Manual Add Config Picker (Android parity)
  const PROTOCOLS_20 = [
    ['vless', 'VLESS'], ['vmess', 'VMess'], ['trojan', 'Trojan'], ['ss', 'Shadowsocks'],
    ['hy2', 'Hysteria2'], ['socks5', 'SOCKS5'], ['http', 'HTTP'], ['wireguard', 'WireGuard'],
    ['amneziawg', 'AmneziaWG'], ['openvpn', 'OpenVPN'], ['aether', 'Aether (Gool/MASQUE/MIM)'], ['ikev2', 'IKEv2'],
    ['mihomo', 'Mihomo (YAML)'], ['ssh', 'SSH + TLS'], ['dnstt', 'DNSTT'], ['masterdns', 'MasterDNS'],
    ['stormdns', 'StormDNS'], ['openconnect', 'OpenConnect'], ['xray-json', 'Xray JSON'], ['dns-only', 'DNS-Only'], ['firefox', 'Firefox']
  ];

  function openProtocolForm(proto, openRawEditor, editCtx = null) {
    const pre = editCtx?.prefill || {};
    if (!editCtx && ['wireguard', 'amneziawg', 'openvpn', 'mihomo', 'xray-json'].includes(proto)) {
      document.querySelector('#panel').close();
      openRawEditor();
      document.querySelector('#editor-title').textContent = `Add ${proto.toUpperCase()}`;
      return;
    }
    const form = mk('form', undefined, 'stack');
    const f = (label, type = 'text', def = '', required = false) => {
      const inp = mk('input'); inp.type = type; inp.value = def; inp.required = required;
      const l = mk('label', label); l.append(inp); form.append(l); return inp;
    };
    const name = f(fa() ? 'نام کانفیگ' : 'Config Name', 'text', pre.name ?? proto.toUpperCase());
    let buildUri;


    const selField = (label, options, defVal = '') => {
      const sel = mk('select');
      for (const item of options) {
        const [v, lbl] = Array.isArray(item) ? item : [item, item];
        const o = mk('option', lbl); o.value = v; o.selected = String(v) === String(defVal);
        sel.append(o);
      }
      if(defVal!==''&&![...sel.options].some(o=>o.value===String(defVal))){const o=mk('option',String(defVal));o.value=String(defVal);o.selected=true;sel.append(o);}
      const l = mk('label', label); l.append(sel); form.append(l);
      return sel;
    };
    const chkField = (label, defVal = false) => {
      const row = mk('div', undefined, 'setting-row');
      const chk = mk('input'); chk.type = 'checkbox'; chk.checked = Boolean(defVal);
      row.append(mk('span', label), chk); form.append(row);
      return chk;
    };
    if (proto === 'firefox') {
      const lang = document.documentElement.lang || 'en';
      const copy = {
        en: {
          hint: 'Manage your Firefox accounts right here inside SpicyVPN (automatic fallback in listed order). No account yet? Sign up at ',
          load: 'Load Accounts',
          refresh: 'Refresh',
          country: 'Preferred Country',
          empty: 'No Firefox accounts added yet.',
          up: '↑',
          down: '↓',
          on: 'Active',
          off: 'Disabled',
          remove: 'Remove'
        },
        fa: {
          hint: 'اکانت‌های Firefox خود را مستقیماً همین‌جا داخل SpicyVPN مدیریت کنید (جابه‌جایی خودکار / fallback به ترتیب لیست). اکانت ندارید؟ ثبت‌نام در ',
          load: 'بارگذاری اکانت‌ها',
          refresh: 'بروزرسانی',
          country: 'کشور ترجیحی',
          empty: 'هنوز اکانتی اضافه نشده است.',
          up: '↑',
          down: '↓',
          on: 'فعال',
          off: 'غیرفعال',
          remove: 'حذف'
        },
        ru: {
          hint: 'Управляйте аккаунтами Firefox прямо внутри SpicyVPN (автоматический fallback по порядку). Нет аккаунта? Регистрация: ',
          load: 'Загрузить аккаунты',
          refresh: 'Обновить',
          country: 'Страна',
          empty: 'Аккаунты Firefox ещё не добавлены.',
          up: '↑',
          down: '↓',
          on: 'Активен',
          off: 'Отключён',
          remove: 'Удалить'
        },
        zh: {
          hint: '直接在 SpicyVPN 内管理您的 Firefox 账号（按列表顺序自动 fallback）。还没有账号？前往注册：',
          load: '加载账号',
          refresh: '刷新',
          country: '首选国家',
          empty: '尚未添加 Firefox 账号。',
          up: '↑',
          down: '↓',
          on: '启用',
          off: '停用',
          remove: '删除'
        }
      }[lang] || {
        hint: 'Manage your Firefox accounts right here inside SpicyVPN (automatic fallback in listed order). No account yet? Sign up at ',
        load: 'Load Accounts',
        refresh: 'Refresh',
        country: 'Preferred Country',
        empty: 'No Firefox accounts added yet.',
        up: '↑',
        down: '↓',
        on: 'Active',
        off: 'Disabled',
        remove: 'Remove'
      };
      const note = mk('p', undefined, 'muted');
      note.style.margin = '0 0 10px';
      note.style.fontSize = '12px';
      note.style.lineHeight = '1.6';
      note.append(copy.hint);
      const link = mk('a', 'accounts.firefox.com');
      link.href = 'https://accounts.firefox.com';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.style.color = 'var(--accent, #ff5f52)';
      note.append(link);

      const country = selField(copy.country, [
        ['', 'Auto'], ['US', 'United States (US)'], ['DE', 'Germany (DE)'],
        ['NL', 'Netherlands (NL)'], ['GB', 'United Kingdom (GB)'], ['FR', 'France (FR)'],
        ['CA', 'Canada (CA)'], ['CH', 'Switzerland (CH)'], ['SE', 'Sweden (SE)'],
        ['JP', 'Japan (JP)'], ['SG', 'Singapore (SG)']
      ], pre.country || '');

      const [emailText, passwordText, addText, verifyText, cancelText, confirmText, doneText] = ({
        fa: ['ایمیل فایرفاکس','رمز عبور','افزودن حساب','تأیید','لغو','این حساب حذف شود؟','حساب اضافه شد'],
        ru: ['Почта Firefox','Пароль','Добавить аккаунт','Подтвердить','Отмена','Удалить аккаунт?','Аккаунт добавлен'],
        zh: ['Firefox 邮箱','密码','添加账号','验证','取消','删除此账号？','账号已添加']
      })[lang] || ['Firefox email','Password','Add account','Verify','Cancel','Remove this account?','Account added'];
      const box = mk('div', undefined, 'stack');
      const email = mk('input'), pass = mk('input'), answer = mk('input');
      const field = (label, input, type, autocomplete) => {
        input.type = type; input.autocomplete = autocomplete;
        const row = mk('label', label); row.append(input); box.append(row);
      };
      field(emailText, email, 'email', 'username');
      field(passwordText, pass, 'password', 'current-password');
      const status = mk('div', undefined, 'muted');
      status.setAttribute('role','status');
      const image = mk('img'); image.alt = 'CAPTCHA'; image.style.maxWidth = '100%';
      answer.autocomplete = 'one-time-code';
      const list = mk('div', undefined, 'stack');
      const button = (label, click) => {
        const b = mk('button', label); b.type = 'button'; b.onclick = click; return b;
      };
      let session = '', timer, busy = false, disposed = false, challenge;
      const api = (path, body) => window.spicy.call('firefox-api', path, body);
      const reload = button(copy.refresh, () => run(refresh));
      const run = async action => {
        if (busy || disposed) return;
        busy = true;
        add.disabled = verify.disabled = reload.disabled = true;
        try { await action(); } catch (error) {
          status.textContent = error.message;
          if (!session) box.hidden = false;
        } finally { busy = false; add.disabled = verify.disabled = reload.disabled = false; }
      };
      async function refresh() {
        const {accounts} = await api('/accounts');
        if (disposed) return;
        list.replaceChildren();
        if (!accounts.length) list.append(mk('span', copy.empty, 'muted'));
        accounts.forEach((acc, i) => {
          const row = mk('div', undefined, 'editor-tools');
          const label = button((i+1) + '. ' + (acc.email || acc.id), () => {
            if (session || busy) return;
            email.value = acc.email || ''; pass.value = ''; pass.focus();
          });
          label.title = addText;
          label.style.cssText = 'flex:1;overflow-wrap:anywhere;min-width:120px';
          row.append(label);
          const action = (title, path, body) => button(title, () => run(async () => {
            if (session || (body.remove && !window.confirm(confirmText))) return;
            await api(path, body);
            await refresh();
          }));
          const path = '/accounts/' + encodeURIComponent(acc.id);
          for (const delta of [-1,1]) {
            const ids = accounts.map(a => a.id);
            const j = i + delta;
            if (j < 0 || j >= ids.length) continue;
            [ids[i], ids[j]] = [ids[j], ids[i]];
            row.append(action(delta < 0 ? copy.up : copy.down, '/accounts/order', {ids}));
          }
          row.append(action(acc.enabled ? copy.on : copy.off, path+'/enabled', {enabled: !acc.enabled}),
            action(copy.refresh, path+'/refresh', {}), action(copy.remove, path, {remove:true}));
          list.append(row);
        });
      }
      function resetLogin() {
        clearTimeout(timer); session = ''; challenge = null; pass.value = answer.value = email.value = '';
        box.hidden = false; add.hidden = false; cancel.hidden = verify.hidden = answer.hidden = image.hidden = true;
        image.removeAttribute('src');
      }
      function pollLogin(previous, retries = 0) {
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (disposed || !session) return;
          if (busy) return pollLogin(previous, retries);
          run(async () => {
            try {
              const view = await api('/signin/'+session);
              // The answer is queued before the core publishes its next snapshot.
              if (previous && view.step === previous.step && view.updated === previous.updated && retries < 20)
                return pollLogin(previous, retries + 1);
              await showStep(view);
            } catch (error) {
              if (!disposed && retries < 3) return pollLogin(previous, retries + 1);
              resetLogin(); throw error;
            }
          });
        }, previous ? 400 : 750);
      }
      async function showStep(view) {
        if (disposed) return;
        session = view.id;
        status.textContent = view.error || view.message || '';
        if (['done','failed','cancelled'].includes(view.step)) {
          resetLogin();
          if (view.step === 'done') { status.textContent = doneText; await refresh(); }
          return;
        }
        box.hidden = add.hidden = true;
        cancel.hidden = false;
        image.hidden = view.step !== 'need_captcha';
        if (!image.hidden) image.src = view.captcha.startsWith('data:image/') ? view.captcha : 'data:image/png;base64,' + view.captcha;
        challenge = view;
        verify.hidden = view.step === 'working';
        answer.hidden = verify.hidden || view.step === 'need_email_link';
        if (!answer.hidden) {
          answer.placeholder = view.message || verifyText;
          answer.setAttribute('aria-label', answer.placeholder);
          answer.focus();
        }
        if (verify.hidden) pollLogin();
      }
      const add = button(addText, () => run(async () => {
        email.required = pass.required = true;
        const valid = email.reportValidity() && pass.reportValidity();
        email.required = pass.required = false;
        if (!valid) return;
        status.textContent = '…';
        const login = api('/signin', {email:email.value.trim(),password:pass.value});
        pass.value = '';
        await showStep(await login);
      }));
      add.className = 'primary';
      const verify = button(verifyText, () => run(async () => {
        if (!answer.hidden && !answer.value.trim()) return answer.focus();
        const value = answer.value.trim(); answer.value = '';
        const result = await api('/signin/'+session, {value});
        if (disposed) return;
        if (result.step === challenge.step && result.updated === challenge.updated) {
          verify.hidden = answer.hidden = image.hidden = true;
          status.textContent = '…';
          pollLogin(challenge);
        } else await showStep(result);
      }));
      const cancel = button(cancelText, () => run(async () => {
        try { await api('/signin/'+session, {remove:true}); } finally { resetLogin(); status.textContent = ''; }
      }));
      const buttons = mk('div', undefined, 'editor-tools');
      buttons.append(add, verify, cancel, reload);
      form.append(note, box, status, image, answer, buttons, list);
      resetLogin();
      form.addEventListener('keydown', e => {
        if (e.key === 'Enter' && [email,pass,answer].includes(e.target)) {
          e.preventDefault(); (session ? verify : add).click();
        }
      });
      const panel = document.querySelector('#panel');
      const cleanup = () => {
        disposed = true; resetLogin(); observer.disconnect(); panel.removeEventListener('close', cleanup);
        window.spicy.call('firefox-close').catch(() => {});
      };
      const observer = new MutationObserver(() => { if (!form.isConnected) cleanup(); });
      observer.observe(document.querySelector('#panel-content'), {childList:true});
      panel.addEventListener('close', cleanup);
      run(refresh);
      buildUri = () => country.value ? `firefox://local?country=${encodeURIComponent(country.value)}` : 'firefox://local';
    } else if (proto === 'aether') {
      const mode = selField('Protocol / Mode', [
        ['h2', 'MASQUE HTTP/2 (TCP)'], ['h3', 'MASQUE HTTP/3 (QUIC)'],
        ['gool', 'Gool (WARP-in-MASQUE)'], ['wiw', 'Classic Gool (WARP-in-WARP)'],
        ['mim', 'MASQUE-in-MASQUE (MIM)'], ['wg', 'WireGuard (WARP)']
      ], pre.mode || 'h2');
      const carrier = selField('Gool / MIM carrier', [['1','HTTP/2'],['0','HTTP/3']], pre.h2 || '1');
      const scan = selField('Scan Mode', [
        ['turbo', 'Turbo (fastest)'], ['balanced', 'Balanced (default)'],
        ['thorough', 'Thorough (strict networks)'], ['verified', 'Verified'], ['ironclad', 'Ironclad']
      ], pre.scan || 'balanced');
      const ip = selField('IP Version', [['v4', 'IPv4'], ['v6', 'IPv6'], ['both', 'Dual (IPv4 + IPv6)']], pre.ip || 'v4');
      const noize = selField('Obfuscation (Noize)', [
        ['', 'Default'], ['off', 'Off'], ['light', 'Light'], ['firewall', 'Firewall'],
        ['balanced', 'Balanced'], ['gfw', 'GFW (strict)'], ['aggressive', 'Aggressive']
      ], pre.noize || '');
      const peer = f('Custom Peer Endpoint (ip:port, optional)', 'text', pre.peer || '');
      const goolPeer = f('WireGuard-over-MASQUE inner endpoint (optional)', 'text', pre.goolPeer || '');
      const outer = f('Outer Hop Endpoint (Gool/MIM ip:port, optional)', 'text', pre.outer || '');
      const inner = f('Inner Hop Endpoint (Gool/MIM ip:port, optional)', 'text', pre.inner || '');
      const fragment = chkField('TLS ClientHello Fragment (--fragment)', pre.fragment === '1' || pre.fragment === 'true');
      const fragSize = f('Fragment Size (e.g. 8-16)', 'text', pre.fragmentSize || '');
      const fragDelay = f('Fragment Delay ms (e.g. 2-10)', 'text', pre.fragmentDelay || '');
      const masqueSni = f('MASQUE SNI (default masque.cloudflareclient.com)', 'text', pre.masqueSni || '');
      const ech = f('ECH (optional: auto or base64)', 'text', pre.ech || '');
      const echDns = f('ECH DNS Resolver (optional, e.g. udp://1.1.1.1)', 'text', pre.echDns || '');
      const echDomain = f('ECH Domain (optional, default cloudflare-ech.com)', 'text', pre.echDomain || '');
      const exitLoc = f('Exit Country Filter (optional, e.g. !IR,RU or DE,NL)', 'text', pre.exitLoc || '');
      const dns = f('Tunnel DNS (optional, default 1.1.1.1,1.0.0.1)', 'text', pre.dns || '');
      const upstream = f('Upstream Proxy URL (optional, e.g. socks5://127.0.0.1:1080)', 'text', pre.upstream || '');
      const tlsVerify = chkField('Verify MASQUE Certificate Pins', true);
      tlsVerify.disabled = true;
      const quickReconnect = chkField('Quick Reconnect (reuse last working gateway)', pre.quickReconnect === '1' || pre.quickReconnect === 'true');
      const noQuicV2 = chkField('Disable QUIC v2 Opener (--no-quic-v2)', pre.noQuicV2 === '1' || pre.noQuicV2 === 'true');
      const noDataCheck = chkField('Skip End-to-End Data Check (--no-data-check)', pre.noDataCheck === '1' || pre.noDataCheck === 'true');
      buildUri = () => {
        const u = new URL('aether://connect');
        u.searchParams.set('protocol', mode.value);
        if (['gool','mim'].includes(mode.value)) u.searchParams.set('h2', carrier.value);
        u.searchParams.set('scan', scan.value);
        u.searchParams.set('ip', ip.value);
        if (noize.value) u.searchParams.set('noize', noize.value);
        if (peer.value.trim()) u.searchParams.set('peer', peer.value.trim());
        if (['wiw','mim'].includes(mode.value)) {
          if (outer.value.trim()) u.searchParams.set('outer', outer.value.trim());
          if (inner.value.trim()) u.searchParams.set('inner', inner.value.trim());
        }
        if (mode.value === 'gool' && goolPeer.value.trim()) u.searchParams.set('goolPeer', goolPeer.value.trim());
        if (fragment.checked) {
          u.searchParams.set('fragment', '1');
          if (fragSize.value.trim()) u.searchParams.set('fragmentSize', fragSize.value.trim());
          if (fragDelay.value.trim()) u.searchParams.set('fragmentDelay', fragDelay.value.trim());
        }
        if (masqueSni.value.trim()) u.searchParams.set('masqueSni', masqueSni.value.trim());
        if (ech.value.trim()) {
          u.searchParams.set('ech', ech.value.trim());
          if (echDns.value.trim()) u.searchParams.set('echDns', echDns.value.trim());
          if (echDomain.value.trim()) u.searchParams.set('echDomain', echDomain.value.trim());
        }
        if (exitLoc.value.trim()) u.searchParams.set('exitLoc', exitLoc.value.trim());
        if (dns.value.trim()) u.searchParams.set('dns', dns.value.trim());
        if (upstream.value.trim()) u.searchParams.set('upstream', upstream.value.trim());
        if (tlsVerify.checked) u.searchParams.set('tlsVerify', '1');
        if (quickReconnect.checked) u.searchParams.set('quickReconnect', '1');
        if (noQuicV2.checked) u.searchParams.set('noQuicV2', '1');
        if (noDataCheck.checked) u.searchParams.set('noDataCheck', '1');
        u.hash = encodeURIComponent(name.value.trim() || 'Aether');
        return u.href;
      };
    } else if (proto === 'dnstt') {
      const srv = f('DNS Server', 'text', pre.srv || '1.1.1.1', true);
      const port = f('Port', 'number', pre.port || '53', true);
      const pubkey = f('Public Key (hex)', 'text', pre.pubkey || '', true);
      const domain = f('Domain', 'text', pre.domain || '', true);
      const sshUser = f('SSH Username (optional, for SlowDNS+SSH)', 'text', pre.sshUser || '');
      const sshPass = f('SSH Password (optional)', 'password', pre.sshPass || '');
      buildUri = () => {
        const u = new URL(`dnstt://${encodeURIComponent(pubkey.value.trim())}@${srv.value.trim()}:${port.value}`);
        u.searchParams.set('domain', domain.value.trim());
        if (sshUser.value.trim()) u.searchParams.set('ssh_user', sshUser.value.trim());
        if (sshPass.value) u.searchParams.set('ssh_pass', sshPass.value);
        u.hash = encodeURIComponent(name.value.trim() || 'DNSTT');
        return u.href;
      };
    } else if (proto === 'masterdns' || proto === 'stormdns') {
      const domain = f('Domain', 'text', '', true);
      const key = f('Key', 'text', '', true);
      const method = f('Method (0-5)', 'number', '0');
      const resolvers = f('Resolvers (comma-separated)', 'text', '1.1.1.1:53,8.8.8.8:53');
      buildUri = () => {
        const payload = btoa(JSON.stringify({ domain: domain.value.trim(), key: key.value.trim(), method: Number(method.value) || 0, resolvers: resolvers.value.split(',').map(s => s.trim()).filter(Boolean) }));
        return `${proto}://${payload}#${encodeURIComponent(name.value.trim() || proto)}`;
      };
    } else if (proto === 'dns-only') {
      const addr = f('DNS Address (IP / udp:// / tcp:// / tls:// / https://)', 'text', 'https://dns.google/dns-query', true);
      buildUri = () => 'dns-profile://local?resolver=' + encodeURIComponent(addr.value.trim()) + '#' + encodeURIComponent(name.value.trim() || 'DNS');
    } else if (proto === 'ikev2') {
      const host = f('Host', 'text', pre.host || '', true);
      const user = f('Username', 'text', pre.user || '', true);
      const pass = f('Password', 'password', pre.pass || '', true);
      const ident = f('Identity (optional)', 'text', pre.ident || '');
      const remote = f('Remote identity (optional)', 'text', pre.remote || '');
      const ca = mk('textarea'); ca.value=pre.ca || ''; ca.rows=4;
      const caLabel=mk('label','CA certificate (PEM or Base64 DER, optional)');caLabel.append(ca);form.append(caLabel);
      buildUri = () => {const params=new URLSearchParams();if(ident.value.trim())params.set('identity',ident.value.trim());if(remote.value.trim())params.set('remoteIdentity',remote.value.trim());if(ca.value.trim())params.set('ca',ca.value.trim());return `ikev2://${encodeURIComponent(user.value)}:${encodeURIComponent(pass.value)}@${host.value.trim()}${params.size?'?'+params:''}#${encodeURIComponent(name.value.trim() || 'IKEv2')}`;};
    } else if (proto === 'openconnect') {
      const host = f('Server (host:443/group)', 'text', pre.host || '', true);
      const user = f('Username', 'text', pre.user || '', true);
      const pass = f('Password', 'password', pre.pass || '');
      const method=selField('Protocol',['anyconnect','nc','gp','pulse','f5','fortinet','array'],pre.method||'anyconnect');
      const group=f('Authentication group (optional)','text',pre.group||'');
      const sni=f('TLS server name (optional)','text',pre.sni||'');
      const ca=mk('textarea');ca.value=pre.ca||'';ca.rows=4;const label=mk('label','CA certificate (PEM, optional)');label.append(ca);form.append(label);
      buildUri = () => {const params=new URLSearchParams({protocol:method.value});if(group.value.trim())params.set('group',group.value.trim());if(sni.value.trim())params.set('sni',sni.value.trim());if(ca.value.trim())params.set('ca',ca.value.trim());if(pre.pin)params.set('servercert',pre.pin);return `openconnect://${encodeURIComponent(user.value)}:${encodeURIComponent(pass.value)}@${host.value.trim()}?${params}#${encodeURIComponent(name.value.trim() || 'OpenConnect')}`;};
    } else if (proto === 'vmess') {
      const host = f('Address (Server)', 'text', pre.host || '', true);
      const port = f('Port', 'number', String(pre.port || '443'), true);
      const uuid = f('UUID (id)', 'text', pre.uuid || '', true);
      const aid = f('AlterId (aid)', 'number', String(pre.aid ?? '0'));
      const scy = selField('Security (Encryption)', ['auto', 'aes-128-gcm', 'chacha20-poly1305', 'none', 'zero'], pre.scy || 'auto');
      const net = selField('Transport Protocol (network)', ['tcp', 'kcp', 'ws', 'httpupgrade', 'xhttp', 'h2', 'quic', 'grpc'], pre.net || 'tcp');
      const headerType = selField('Camouflage Type (headerType)', ['none', 'http', 'srtp', 'utp', 'wechat-video', 'dtls', 'wireguard'], pre.headerType || 'none');
      const reqHost = f('Request Host / Authority', 'text', pre.reqHost || '');
      const reqPath = f('Path / ServiceName / Seed', 'text', pre.reqPath || '');
      const grpcMode = selField('gRPC / XHTTP Mode (optional)', ['', 'gun', 'multi', 'auto', 'packet-up', 'stream-up', 'stream-one'], pre.mode || '');
      const tlsSel = selField('Transport Layer Security (TLS)', [['', 'none'], ['tls', 'tls']], pre.tls || '');
      const sni = f('SNI (Server Name Indication)', 'text', pre.sni || '');
      const fp = selField('uTLS Fingerprint', ['', 'chrome', 'firefox', 'safari', 'ios', 'android', 'edge', '360', 'qq', 'random', 'randomized'], pre.fp ?? 'chrome');
      const alpn = f('ALPN (e.g. h2,http/1.1)', 'text', pre.alpn || '');
      const insecure = chkField('Allow Insecure (skip cert verify)', pre.insecure === '1' || pre.insecure === 'true');
      buildUri = () => {
        const obj = {
          v: '2', ps: name.value.trim() || 'VMess', add: host.value.trim(), port: String(port.value),
          id: uuid.value.trim(), aid: String(aid.value || 0), scy: scy.value, net: net.value,
          type: headerType.value, host: reqHost.value.trim(), path: reqPath.value.trim(),
          tls: tlsSel.value, sni: sni.value.trim(), fp: fp.value, alpn: alpn.value.trim()
        };
        if (grpcMode.value) obj.mode = grpcMode.value;
        if (insecure.checked) obj.allowInsecure = 1;
        return 'vmess://' + b64text(JSON.stringify(obj));
      };
    } else if (proto === 'vless') {
      const host = f('Address (Server)', 'text', pre.host || '', true);
      const port = f('Port', 'number', String(pre.port || '443'), true);
      const uuid = f('UUID (id)', 'text', pre.uuid || '', true);
      const flow = selField('Flow', ['', 'xtls-rprx-vision', 'xtls-rprx-vision-udp443'], pre.flow || '');
      const enc = f('Encryption', 'text', pre.encryption || 'none');
      const net = selField('Transport Protocol (network)', ['tcp', 'raw', 'kcp', 'ws', 'httpupgrade', 'xhttp', 'splithttp', 'h2', 'quic', 'grpc'], pre.net || 'tcp');
      const headerType = selField('Camouflage Type (headerType)', ['none', 'http', 'srtp', 'utp', 'wechat-video', 'dtls', 'wireguard'], pre.headerType || 'none');
      const reqHost = f('Request Host / Authority', 'text', pre.reqHost || '');
      const reqPath = f('Path / ServiceName', 'text', pre.reqPath || '');
      const xMode = selField('gRPC / XHTTP Mode (optional)', ['', 'auto', 'packet-up', 'stream-up', 'stream-one', 'gun', 'multi'], pre.mode || '');
      const extra = f('XHTTP Extra JSON (optional)', 'text', pre.extra || '');
      const sec = selField('Transport Layer Security', ['none', 'tls', 'reality'], pre.sec || 'tls');
      const sni = f('SNI (Server Name Indication)', 'text', pre.sni || '');
      const fp = selField('uTLS Fingerprint (fp)', ['', 'chrome', 'firefox', 'safari', 'ios', 'android', 'edge', '360', 'qq', 'random', 'randomized'], pre.fp ?? 'chrome');
      const alpn = f('ALPN (e.g. h2,http/1.1)', 'text', pre.alpn || '');
      const insecure = chkField('Allow Insecure (skip cert verify)', pre.insecure === '1' || pre.insecure === 'true');
      const pbk = f('Reality Public Key (pbk)', 'text', pre.pbk || '');
      const sid = f('Reality Short ID (sid)', 'text', pre.sid || '');
      const spx = f('Reality SpiderX (spx)', 'text', pre.spx || '');
      buildUri = () => {
        const u = new URL(`vless://${encodeURIComponent(uuid.value.trim())}@${uriHost(host.value.trim())}:${port.value}`);
        u.searchParams.set('encryption', enc.value.trim() || 'none');
        u.searchParams.set('type', net.value);
        u.searchParams.set('security', sec.value);
        if (flow.value) u.searchParams.set('flow', flow.value);
        if (headerType.value && headerType.value !== 'none') u.searchParams.set('headerType', headerType.value);
        if (reqHost.value.trim()) u.searchParams.set('host', reqHost.value.trim());
        if (reqPath.value.trim()) u.searchParams.set(net.value === 'grpc' ? 'serviceName' : 'path', reqPath.value.trim());
        if (xMode.value) u.searchParams.set('mode', xMode.value);
        if (extra.value.trim()) u.searchParams.set('extra', extra.value.trim());
        if (sni.value.trim()) u.searchParams.set('sni', sni.value.trim());
        if (fp.value) u.searchParams.set('fp', fp.value);
        if (alpn.value.trim()) u.searchParams.set('alpn', alpn.value.trim());
        if (insecure.checked) u.searchParams.set('allowInsecure', '1');
        if (pbk.value.trim()) u.searchParams.set('pbk', pbk.value.trim());
        if (sid.value.trim()) u.searchParams.set('sid', sid.value.trim());
        if (spx.value.trim()) u.searchParams.set('spx', spx.value.trim());
        u.hash = encodeURIComponent(name.value.trim() || 'VLESS');
        return u.href;
      };
    } else if (proto === 'trojan') {
      const host = f('Address (Server)', 'text', pre.host || '', true);
      const port = f('Port', 'number', String(pre.port || '443'), true);
      const pass = f('Password', 'password', pre.pass || '', true);
      const net = selField('Transport Protocol (network)', ['tcp', 'kcp', 'ws', 'httpupgrade', 'xhttp', 'h2', 'quic', 'grpc'], pre.net || 'tcp');
      const headerType = selField('Camouflage Type (headerType)', ['none', 'http'], pre.headerType || 'none');
      const reqHost = f('Request Host / Authority', 'text', pre.reqHost || '');
      const reqPath = f('Path / ServiceName', 'text', pre.reqPath || '');
      const xMode = selField('gRPC / XHTTP Mode (optional)', ['', 'gun', 'multi', 'auto', 'packet-up', 'stream-up'], pre.mode || '');
      const sec = selField('Transport Layer Security', ['tls', 'reality', 'none'], pre.sec || 'tls');
      const sni = f('SNI (Server Name Indication)', 'text', pre.sni || '');
      const fp = selField('uTLS Fingerprint (fp)', ['', 'chrome', 'firefox', 'safari', 'ios', 'android', 'edge', 'random', 'randomized'], pre.fp ?? 'chrome');
      const alpn = f('ALPN (e.g. h2,http/1.1)', 'text', pre.alpn || '');
      const insecure = chkField('Allow Insecure (skip cert verify)', pre.insecure === '1' || pre.insecure === 'true');
      const pbk = f('Reality Public Key (pbk, optional)', 'text', pre.pbk || '');
      const sid = f('Reality Short ID (sid, optional)', 'text', pre.sid || '');
      buildUri = () => {
        const u = new URL(`trojan://${encodeURIComponent(pass.value)}@${uriHost(host.value.trim())}:${port.value}`);
        u.searchParams.set('security', sec.value);
        u.searchParams.set('type', net.value);
        if (headerType.value && headerType.value !== 'none') u.searchParams.set('headerType', headerType.value);
        if (reqHost.value.trim()) u.searchParams.set('host', reqHost.value.trim());
        if (reqPath.value.trim()) u.searchParams.set(net.value === 'grpc' ? 'serviceName' : 'path', reqPath.value.trim());
        if (xMode.value) u.searchParams.set('mode', xMode.value);
        if (sni.value.trim()) u.searchParams.set('sni', sni.value.trim());
        if (fp.value) u.searchParams.set('fp', fp.value);
        if (alpn.value.trim()) u.searchParams.set('alpn', alpn.value.trim());
        if (insecure.checked) u.searchParams.set('allowInsecure', '1');
        if (pbk.value.trim()) u.searchParams.set('pbk', pbk.value.trim());
        if (sid.value.trim()) u.searchParams.set('sid', sid.value.trim());
        u.hash = encodeURIComponent(name.value.trim() || 'Trojan');
        return u.href;
      };
    } else if (proto === 'hy2') {
      const host = f('Address (Server)', 'text', pre.host || '', true);
      const port = f('Port', 'number', String(pre.port || '443'), true);
      const auth = f('Password / Auth', 'password', pre.auth || '', true);
      const sni = f('SNI (optional)', 'text', pre.sni || '');
      const obfs = f('Obfs (optional, e.g. salamander)', 'text', pre.obfs || '');
      const obfsPass = f('Obfs Password (optional)', 'text', pre.obfsPass || '');
      const pin = f('PinSHA256 (optional)', 'text', pre.pin || '');
      const insecure = chkField('Allow Insecure (skip cert verify)', pre.insecure === '1' || pre.insecure === 'true');
      buildUri = () => {
        const u = new URL(`hy2://${encodeURIComponent(auth.value)}@${host.value.trim()}:${port.value}`);
        if (sni.value.trim()) u.searchParams.set('sni', sni.value.trim());
        if (obfs.value.trim()) u.searchParams.set('obfs', obfs.value.trim());
        if (obfsPass.value.trim()) u.searchParams.set('obfs-password', obfsPass.value.trim());
        if (pin.value.trim()) u.searchParams.set('pinSHA256', pin.value.trim());
        if (insecure.checked) u.searchParams.set('insecure', '1');
        u.hash = encodeURIComponent(name.value.trim() || 'Hysteria2');
        return u.href;
      };
    } else if (proto === 'ss') {
      const host = f('Address (Server)', 'text', pre.host || '', true);
      const port = f('Port', 'number', String(pre.port || '8388'), true);
      const method = selField('Encryption Method', [
        'aes-256-gcm', 'aes-128-gcm', 'chacha20-poly1305','chacha20-ietf-poly1305','xchacha20-poly1305','xchacha20-ietf-poly1305',
        '2022-blake3-aes-128-gcm', '2022-blake3-aes-256-gcm', '2022-blake3-chacha20-poly1305', 'none','plain'
      ], pre.method || 'aes-256-gcm');
      const pass = f('Password', 'password', pre.pass || '', true);
      const plugin = f('Plugin (optional, e.g. obfs-local;obfs=http)', 'text', pre.plugin || '');
      const net=selField('Transport Protocol',['tcp','kcp','ws','httpupgrade','xhttp','grpc'],pre.net||'tcp');
      const header=selField('Camouflage Type',['none','http','srtp','utp','wechat-video','dtls','wireguard'],pre.headerType||'none');
      const reqHost=f('Request Host / Authority','text',pre.reqHost||'');
      const reqPath=f('Path / ServiceName / Seed','text',pre.reqPath||'');
      const mode=selField('gRPC / XHTTP Mode',['','gun','multi','auto','packet-up','stream-up','stream-one'],pre.mode||'');
      const sec=selField('Transport Layer Security',['none','tls'],pre.sec||'none');
      const sni=f('SNI','text',pre.sni||'');
      const fp=selField('uTLS Fingerprint',['','chrome','firefox','safari','ios','android','edge','random','randomized'],pre.fp||'');
      const alpn=f('ALPN','text',pre.alpn||'');
      const uot=chkField('UDP over TCP',pre.uot==='1');
      buildUri = () => {
        const u=new URL(`ss://${encodeURIComponent(b64text(method.value+':'+pass.value))}@${uriHost(host.value.trim())}:${port.value}`);
        if(plugin.value.trim())u.searchParams.set('plugin',plugin.value.trim());
        else {
          u.searchParams.set('type',net.value);u.searchParams.set('security',sec.value);
          if(header.value!=='none')u.searchParams.set('headerType',header.value);
          if(reqHost.value.trim())u.searchParams.set('host',reqHost.value.trim());
          if(reqPath.value.trim())u.searchParams.set(net.value==='grpc'?'serviceName':net.value==='kcp'?'seed':'path',reqPath.value.trim());
          if(mode.value)u.searchParams.set('mode',mode.value);
          if(sni.value.trim())u.searchParams.set('sni',sni.value.trim());
          if(fp.value)u.searchParams.set('fp',fp.value);
          if(alpn.value.trim())u.searchParams.set('alpn',alpn.value.trim());
        }
        if(uot.checked)u.searchParams.set('uot','1');
        u.hash=encodeURIComponent(name.value.trim()||'Shadowsocks');return u.href;
      };
    } else {
      const host = f('Server', 'text', pre.host || '', true);
      const defPort = ({ vless: 443, trojan: 443, hy2: 443, ssh: 22, socks5: 1080, http: 8080 })[proto] || 443;
      const port = f('Port', 'number', String(pre.port || defPort), true);
      const user = f(['vless', 'trojan', 'hy2'].includes(proto) ? (proto === 'vless' ? 'UUID' : 'Password') : 'Username', 'text', pre.user || '', ['vless', 'trojan', 'hy2', 'ssh'].includes(proto));
      const pass = ['vless', 'trojan', 'hy2'].includes(proto) ? null : f('Password', 'password', pre.pass || '');
      const sni = ['vless', 'trojan', 'hy2', 'ssh'].includes(proto) ? f('TLS SNI (optional)', 'text', pre.sni || '') : null;
      buildUri = () => {
        const scheme = proto === 'ssh' && sni?.value.trim() ? 'ssh+tls' : proto;
        const auth = pass ? (user.value || pass.value ? `${encodeURIComponent(user.value)}:${encodeURIComponent(pass.value)}@` : '') : `${encodeURIComponent(user.value)}@`;
        const u = new URL(`${scheme}://${auth}${host.value.trim()}:${port.value}`);
        if (proto === 'vless' || proto === 'trojan') u.searchParams.set('security', 'tls');
        if (sni?.value.trim()) u.searchParams.set('sni', sni.value.trim());
        u.hash = encodeURIComponent(name.value.trim() || proto.toUpperCase());
        return u.href;
      };
    }

    if (['vmess', 'vless', 'trojan','ss'].includes(proto)) {
      const original = editCtx?.prefill || {};
      const fields = [['ech', 'ECH Config'], ['vcn', 'Verify Peer Certificate by Name'], ['pcs', 'Pinned Peer Certificate SHA256'],
        ['fm','FinalMask JSON'],['mtu','KCP MTU'],['tti','KCP TTI'],
        ...(proto==='vless'?[]:[['extra','XHTTP Extra JSON']]),
        ...(proto==='trojan'?[['spx','Reality SpiderX'],['flow','Flow']]:[]),
        ...(proto==='ss'?[]:[['pqv','ML-DSA-65 Verify']])];
      const controls = fields.map(([key, title]) => [key, f(title, 'text', original[key] || '')]);
      const mux=chkField('Multiplexing',String(original.mux)==='1'||original.mux===true);
      const serialize = buildUri;
      const fetchPin = mk('button', 'Fetch certificate fingerprint');
      fetchPin.type = 'button';
      const chainSelect=mk('select');chainSelect.hidden=true;
      chainSelect.onchange=()=>{controls.find(([key])=>key==='pcs')[1].value=chainSelect.value;};
      fetchPin.onclick = async () => {
        fetchPin.disabled = true;
        try {
          const uri = serialize();
          const vm = proto === 'vmess' ? JSON.parse(unb64text(uri.slice(8))) : null;
          const u = vm ? null : new URL(uri);
          if ((vm ? vm.tls : u.searchParams.get('security')) !== 'tls') throw new Error('Select TLS first');
          const info = await window.spicy.call('fetch-cert-info', vm ? vm.add : u.hostname.replace(/^\[|\]$/g, ''), Number(vm ? vm.port : u.port || 443), vm ? vm.sni : u.searchParams.get('sni'));
          if (!info.verified && !window.confirm('Untrusted certificate: '+info.reason+'\nSHA-256: '+info.pin+'\nOnly continue if you have independently verified this fingerprint.')) return;
          controls.find(([key]) => key === 'pcs')[1].value = info.pin;
          chainSelect.replaceChildren();
          for(const [index,cert] of (info.chain||[]).entries()) {const option=mk('option',`${index===0?'Leaf':'Issuer'}: ${cert.subject||cert.pin} (${cert.pin.slice(0,12)}...)`);option.value=cert.pin;chainSelect.append(option);}
          chainSelect.hidden=chainSelect.options.length<2;
        } catch (error) { window.alert(error.message); }
        finally { fetchPin.disabled = false; }
      };
      form.append(fetchPin,chainSelect);
      buildUri = () => {
        const raw = serialize();
        if (proto === 'vmess') {
          const value = JSON.parse(unb64text(raw.slice(8)));
          for (const [key, input] of controls) if (input.value.trim()) value[key] = input.value.trim();
          if(mux.checked)value.mux='1';
          return 'vmess://' + b64text(JSON.stringify(value));
        }
        const u = new URL(raw);
        for (const [key, input] of controls) if (input.value.trim()) u.searchParams.set(key, input.value.trim());
        if(mux.checked)u.searchParams.set('mux','1');
        return u.href;
      };
    }
    const actions = mk('div', undefined, 'editor-tools');
    const save = mk('button', fa() ? 'ذخیره کانفیگ' : 'Save Config', 'primary'); save.type = 'submit';
    const back = mk('button', fa() ? 'بازگشت' : 'Back'); back.type = 'button';
    back.onclick = () => openManualProtocolGrid(openRawEditor);
    actions.append(save, back);
    form.append(actions);
    form.onsubmit = async e => {
      e.preventDefault();
      if (editCtx?.editId) {
        await window.spicy.call('edit', editCtx.editId, name.value.trim(), buildUri());
      } else {
        await window.spicy.call('import', buildUri(), name.value.trim());
      }
      document.querySelector('#panel').close();
    };
    showPanel(`${editCtx ? 'Edit' : 'Add'} ${proto.toUpperCase()}`, form);
  }

  function openManualProtocolGrid(openRawEditor) {
    const wrap = mk('div', undefined, 'stack');
    const back = mk('button', fa() ? '← بازگشت' : '← Back');
    back.type = 'button';
    back.onclick = () => document.querySelector('#add').click();
    const grid = mk('div', undefined, 'proto-grid');
    for (const [id, label] of PROTOCOLS_20) {
      const b = mk('button', label);
      b.type = 'button';
      b.onclick = () => openProtocolForm(id, openRawEditor);
      grid.append(b);
    }
    wrap.append(back, grid);
    showPanel(fa() ? 'انتخاب پروتکل' : 'Add Manually — Choose Protocol', wrap);
  }

  function parseForEdit(profile) {
    const raw = (profile.original || '').trim();
    const out = { name: profile.name || '' };
    try {
      if (raw.startsWith('vmess://')) {
        const j = JSON.parse(unb64text(raw.slice(8).trim()));
        return { proto: 'vmess', name: j.ps || out.name, host: j.add || '', port: j.port || '443', uuid: j.id || '', aid: j.aid ?? '0', scy: j.scy || 'auto', net: j.net || 'tcp', headerType: j.type || 'none', reqHost: j.host || '', reqPath: j.path || '', mode: j.mode || (j.net==='grpc'?j.type:''), tls: j.tls || '', sni: j.sni || '', fp: j.fp || '', alpn: j.alpn || '', insecure: ['1','true'].includes(String(j.insecure??j.allowInsecure)) ? '1' : '' };
      }
      if (raw.startsWith('ss://')) {
        if(!raw.split('#')[0].includes('@')&&profile.data?.type==='ss')return {proto:'ss',name:out.name,host:profile.data.server,port:profile.data.port,method:profile.data.cipher,pass:profile.data.password,plugin:''};
        const u = new URL(raw);
        let method = 'aes-256-gcm', pass = decodeURIComponent(u.password || '');
        if (!u.password && u.username) {
          const dec = unb64text(decodeURIComponent(u.username));
          const i = dec.indexOf(':');
          if (i > 0) { method = dec.slice(0, i); pass = dec.slice(i + 1); }
        } else if (u.username) method = decodeURIComponent(u.username);
        return { proto: 'ss', name: out.name, host: u.hostname, port: u.port || '8388', method, pass, plugin: u.searchParams.get('plugin') || '' };
      }
      const u = new URL(raw);
      const scheme = u.protocol.replace(':', '').toLowerCase();
      const p = u.searchParams;
      if (scheme === 'firefox' && u.hostname === 'local')
        return { proto:'firefox', name:out.name, country:p.get('country') || profile.data?.country || '' };
      if (scheme === 'vless') return { proto: 'vless', name: out.name, host: u.hostname, port: u.port || '443', uuid: decodeURIComponent(u.username), flow: p.get('flow') || '', encryption: p.get('encryption') || 'none', net: p.get('type') || 'tcp', headerType: p.get('headerType') || 'none', reqHost: p.get('host') || p.get('authority') || '', reqPath: p.get('path') || p.get('serviceName') || p.get('seed') || '', mode: p.get('mode') || '', extra: p.get('extra') || '', sec: p.get('security') || 'none', sni: p.get('sni') || '', fp: p.get('fp') || '', alpn: p.get('alpn') || '', insecure: p.get('allowInsecure') || p.get('insecure') || '', pbk: p.get('pbk') || '', sid: p.get('sid') || '', spx: p.get('spx') || '' };
      if (scheme === 'trojan') return { proto: 'trojan', name: out.name, host: u.hostname, port: u.port || '443', pass: decodeURIComponent(u.username), net: p.get('type') || 'tcp', headerType: p.get('headerType') || 'none', reqHost: p.get('host') || '', reqPath: p.get('path') || p.get('serviceName') || '', mode: p.get('mode') || '', sec: p.get('security') || 'tls', sni: p.get('sni') || '', fp: p.get('fp') || '', alpn: p.get('alpn') || '', insecure: p.get('allowInsecure') || p.get('insecure') || '', pbk: p.get('pbk') || '', sid: p.get('sid') || '' };
      if (scheme === 'hy2' || scheme === 'hysteria2') return { proto: 'hy2', name: out.name, host: u.hostname, port: u.port || '443', auth: decodeURIComponent(u.username), sni: p.get('sni') || '', obfs: p.get('obfs') || '', obfsPass: p.get('obfs-password') || '', pin: p.get('pinSHA256') || '', insecure: p.get('insecure') || p.get('allowInsecure') || '' };
      if (scheme === 'ikev2') return { proto: 'ikev2', name: out.name, host: u.hostname, user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password), ident: p.get('identity') || '',remote:p.get('remoteIdentity')||'',ca:p.get('ca')||'' };
      if (scheme === 'openconnect') return { proto: 'openconnect', name: out.name, host: `${u.hostname}${u.port ? ':' + u.port : ''}${u.pathname === '/' ? '' : u.pathname}`, user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password),group:p.get('group')||'',method:p.get('protocol')||'anyconnect',sni:p.get('sni')||'',ca:p.get('ca')||'',pin:p.get('servercert')||'' };
      if (scheme === 'dnstt') return { proto: 'dnstt', name: out.name, srv: u.hostname, port: u.port || '53', pubkey: decodeURIComponent(u.username), domain: p.get('domain') || '', sshUser: p.get('ssh_user') || '', sshPass: p.get('ssh_pass') || '' };
      if (scheme === 'aether') return { proto: 'aether', name: out.name, mode: p.get('protocol') || 'h2', scan: p.get('scan') || 'balanced', ip: p.get('ip') || 'v4', noize: p.get('noize') || '', peer: p.get('peer') || '', outer: p.get('outer') || '', inner: p.get('inner') || '', fragment: p.get('fragment') || '', fragmentSize: p.get('fragmentSize') || '', fragmentDelay: p.get('fragmentDelay') || '', masqueSni: p.get('masqueSni') || '', ech: p.get('ech') || '', echDns: p.get('echDns') || '', echDomain: p.get('echDomain') || '', exitLoc: p.get('exitLoc') || '', dns: p.get('dns') || '', upstream: p.get('upstream') || '', tlsVerify: p.get('tlsVerify') || '', quickReconnect: p.get('quickReconnect') || '', noQuicV2: p.get('noQuicV2') || '', noDataCheck: p.get('noDataCheck') || '' };
      if (['ssh', 'ssh+tls', 'socks5', 'http'].includes(scheme)) return { proto: scheme === 'ssh+tls' ? 'ssh' : scheme, name: out.name, host: u.hostname, port: u.port || (scheme === 'ssh' ? '22' : '443'), user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password), sni: p.get('sni') || '' };
    } catch {}
    return null;
  }

  function openEditProfileForm(profile, openRawEditor) {
    const parsed = parseForEdit(profile);
    if (parsed && ['vmess', 'vless', 'trojan','ss'].includes(parsed.proto)) {
      const raw = profile.original.trim();
      const values = parsed.proto === 'vmess' ? JSON.parse(unb64text(raw.slice(8))) : Object.fromEntries(new URL(raw).searchParams);
      for (const key of ['ech','vcn','pcs','pqv','fm','mtu','tti','extra','spx','flow','mux','uot']) parsed[key] = typeof values[key]==='object'&&values[key]!==null?JSON.stringify(values[key]):values[key] || '';
      if(!parsed.fm&&values.finalMask)parsed.fm=values.finalMask;
      if(parsed.proto==='ss')Object.assign(parsed,{net:values.type||'tcp',headerType:values.headerType||'none',
        reqHost:values.host||values.authority||'',reqPath:values.path||values.serviceName||values.seed||'',mode:values.mode||'',
        sec:values.security||'none',sni:values.sni||'',fp:values.fp||'',alpn:values.alpn||''});
    }
    if(parsed?.proto==='aether') {
      const p=new URL(profile.original).searchParams;
      parsed.h2=p.get('h2')||'1';
      parsed.goolPeer=p.get('goolPeer')||'';
    }
    if (!parsed) return openRawEditor(profile);
    openProtocolForm(parsed.proto, openRawEditor, { editId: profile.id, prefill: parsed });
  }

  window.SpicyAndroidParity = {
    showAdminRequiredDialog,
    openAppRoutingPanel,
    openDnsSettingsPanel,
    openSSettingsPanel,
    openManualProtocolGrid,
    openEditProfileForm
  };
})();
