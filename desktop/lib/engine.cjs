const { EventEmitter } = require('node:events');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
async function isWindowsAdmin() {
  if (process.platform !== 'win32') return true;
  try { await execFileAsync('net.exe', ['session'], { windowsHide: true, timeout: 5000 }); return true; }
  catch { return false; }
}
const net = require('node:net');
const dgram = require('node:dgram');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { ProxyAgent, fetch } = require('undici');
const { buildConfig, buildXray } = require('./config.cjs');
const { SystemProxy } = require('./system-proxy.cjs');
const { createTlsRelay } = require('./tls-relay.cjs');
const { buildOpenConnect } = require('./openconnect.cjs');
const { Ikev2Controller, buildIkev2Proxy } = require('./ikev2.cjs');
const { buildDnsttArgs, prepareNativeDnsFiles } = require('./dns-tunnels.cjs');
const { normalizeAdvancedSettings, buildWarpArgs, preparePsiphonConfig, prepareTorConfig } = require('./advanced-transports.cjs');

function aetherArgs(config, port) {
  const protocol = config.protocol || 'gool';
  if (!['gool', 'h2', 'h3', 'wg', 'wiw', 'mim', 'masque'].includes(protocol)) throw new Error('Unsupported Aether protocol');
  const classic = protocol === 'wiw' || (protocol === 'gool' && Boolean(config.outer || config.inner));
  const scan = ['turbo', 'balanced', 'thorough', 'verified', 'ironclad'].includes(config.scan) ? config.scan : 'balanced';
  const ip = ['v4', 'v6', 'both'].includes(config.ip) ? config.ip : 'v4';
  const args = ['--bind', `127.0.0.1:${port}`, '--protocol', ['h2', 'h3'].includes(protocol) ? 'masque' : classic ? 'gool' : protocol, '--scan', scan, '--ip', ip];
  if (classic) args.push('--gool-classic');
  else if (['gool', 'mim'].includes(protocol)) args.push(config.h2 === '0' || config.h2 === 'false' ? '--h3' : '--h2');
  else if (protocol === 'h2') args.push('--h2');
  else if (protocol === 'h3') args.push('--h3');
  if ((config.outer || config.inner) && !classic && protocol !== 'mim') throw new Error('Aether hop endpoints require Gool or MIM.');
  const peerFlag = classic || protocol === 'wg' ? '--wg-peer' : protocol === 'gool' && !config.goolPeer ? '--gool-peer' : protocol === 'h2' ? '--h2-peer' : '--peer';
  for (const [key, flag] of [['outer', classic ? '--wiw-outer' : '--mim-outer'], ['inner', classic ? '--wiw-inner' : '--mim-inner'], ['peer', peerFlag]]) if (config[key]) {
    if (!/^[\da-fA-F.:\[\]]+$/.test(config[key])) throw new Error('Invalid Aether endpoint');
    args.push(flag, config[key]);
  }
  if (config.goolPeer) {
    if (classic || protocol !== 'gool' || !/^[\da-fA-F.:\[\]]+$/.test(config.goolPeer)) throw new Error('Invalid Gool inner endpoint');
    args.push('--gool-peer', config.goolPeer);
  }
  if (config.noize && ['off', 'light', 'firewall', 'balanced', 'gfw', 'aggressive'].includes(config.noize)) args.push('--noize', config.noize);
  if (config.fragment === '1' || config.fragment === 'true') {
    args.push('--fragment');
    if (config.fragmentSize) args.push('--fragment-size', String(config.fragmentSize).trim());
    if (config.fragmentDelay) args.push('--fragment-delay', String(config.fragmentDelay).trim());
  }
  const masque = !classic && protocol !== 'wg';
  const sni = String(config.masqueSni || '').trim();
  if (masque) args.push('--masque-sni', sni || 'masque.cloudflareclient.com');
  if (config.ech) {
    args.push('--ech', String(config.ech).trim());
    if (config.echDns) args.push('--ech-dns', String(config.echDns).trim());
    if (config.echDomain) args.push('--ech-domain', String(config.echDomain).trim());
  }
  if (masque || config.tlsVerify === '1' || config.tlsVerify === 'true') args.push('--tls-verify');
  if (config.noQuicV2 === '1' || config.noQuicV2 === 'true') args.push('--no-quic-v2');
  if (config.noDataCheck === '1' || config.noDataCheck === 'true') args.push('--no-data-check');
  if (config.quickReconnect === '1' || config.quickReconnect === 'true') args.push('--quick-reconnect');
  else if (config.quickReconnect === '0' || config.quickReconnect === 'false') args.push('--no-quick-reconnect');
  if (config.exitLoc) args.push('--exit-loc', String(config.exitLoc).trim());
  if (config.dns) args.push('--dns', String(config.dns).trim());
  if (config.upstream || config.proxy) args.push('--upstream', String(config.upstream || config.proxy).trim());
  return args;
}

async function checkTcpPort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const boundPort = server.address().port;
      server.close(() => resolve(boundPort));
    });
  });
}

async function freePort({ udp = false, exclude = [] } = {}) {
  // Windows reserves different port ranges for TCP and UDP. Let the kernel
  // choose a UDP port first for listeners that need both transports.
  for (let attempt = 0; attempt < 32; attempt++) {
    if (!udp) {
      const port = await checkTcpPort(0);
      if (!exclude.includes(port)) return port;
      continue;
    }
    const socket = dgram.createSocket('udp4');
    let port;
    try {
      await new Promise((resolve, reject) => {
        socket.once('error', reject);
        socket.bind(0, '127.0.0.1', resolve);
      });
      port = socket.address().port;
      if (!exclude.includes(port)) return await checkTcpPort(port);
    } catch (error) {
      if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
    } finally {
      if (port !== undefined) await new Promise(resolve => socket.close(resolve));
      else socket.close();
    }
  }
  throw new Error('Could not allocate a free loopback port.');
}
async function waitPort(port, timeout, alive) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (!alive()) throw new Error('Tunnel engine stopped before it became ready.');
    const ready = await new Promise(resolve => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.setTimeout(300);
      socket.once('connect', () => { socket.destroy(); resolve(true); });
      socket.once('error', () => { socket.destroy(); resolve(false); });
      socket.once('timeout', () => { socket.destroy(); resolve(false); });
    });
    if (ready) return;
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('Tunnel engine startup timed out.');
}
class Engine extends EventEmitter {
  constructor(directory, engines) {
    super(); this.directory = directory; this.engines = engines;
    this.system = new SystemProxy(directory, engines); this.ikev2 = new Ikev2Controller(); this.children = []; this.queue = Promise.resolve();
    this.state = { status: 'disconnected', profileId: null, download: 0, upload: 0, ip: null };
  }
  serial(action) { const next = this.queue.then(action, action); this.queue = next.catch(() => {}); return next; }
  update(patch) { this.state = { ...this.state, ...patch }; this.emit('state', this.state); }
  executable(name) { return path.join(this.engines, name + (process.platform === 'win32' ? '.exe' : '')); }
  manageFirefox() { return this.serial(async () => {
    if (this.state.status !== 'disconnected') throw new Error('Disconnect first.');
    await this.closeFirefoxManager();
    const dir = path.join(this.directory, 'firefox');
    await fs.mkdir(dir, {recursive:true, mode:0o700});
    const file = path.join(dir,'config.json');
    const previous = await fs.readFile(file,'utf8').then(JSON.parse).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return {};
    });
    const proxyPort = await freePort(), dashboardPort = await freePort({exclude:[proxyPort]});
    const {firefoxConfig} = require('./firefox-config.cjs');
    const config = firefoxConfig({proxyPort,dashboardPort,previous,order:(previous.accounts?.order || []).map(x=>x.id)});
    await fs.writeFile(file,JSON.stringify(config),{mode:0o600});
    const tokenFile = path.join(dir,'local-api.token');
    await fs.rm(tokenFile,{force:true});
    const child = spawn(this.executable('arman-vpn-core'),['-data-dir',dir,'-plain'],{
      cwd:dir, windowsHide:true, stdio:'ignore', env:{...process.env,SPICY_FIREFOX_MANAGE:'1'}
    });
    this.firefoxManager = child;
    child.once('error',()=>{child.failed=true;});
    try {
      await waitPort(dashboardPort,20000,()=>child.exitCode===null && !child.failed);
      const token = (await fs.readFile(tokenFile,'utf8')).trim();
      const base = 'http://127.0.0.1:'+dashboardPort;
      this.firefoxManagerInfo = { base, token };
      const response = await fetch(base+'/api/session/link',{method:'POST',headers:{'X-Local-Token':token,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(5000)});
      if (!response.ok) throw new Error('Could not authorize Firefox account manager');
      const link = (await response.json()).path;
      if (!/^\/app\/login\/[a-f0-9]{64}$/.test(link)) throw new Error('Invalid local login link');
      return base+link;
    } catch (error) {await this.closeFirefoxManager();throw error;}
  }); }
  async firefoxApi(route, body) {
    const method = body == null ? 'GET' : body.remove === true ? 'DELETE' : 'POST';
    const allowed = {
      GET: /^\/(?:accounts|signin\/[a-zA-Z0-9_-]+)$/,
      POST: /^\/(?:signin(?:\/[a-zA-Z0-9_-]+)?|accounts\/(?:order|[a-zA-Z0-9_-]+\/(?:enabled|refresh)))$/,
      DELETE: /^\/(?:accounts|signin)\/[a-zA-Z0-9_-]+$/
    };
    if (typeof route !== 'string' || !allowed[method].test(route)) {
      throw new Error('Invalid Firefox API route');
    }
    if (!this.firefoxManagerInfo || !this.firefoxManager?.pid || this.firefoxManager.exitCode !== null) {
      await this.manageFirefox();
    }
    const { base, token } = this.firefoxManagerInfo;
    const response = await fetch(base + '/api' + route, {
      method, redirect: 'error',
      headers: { 'X-Local-Token': token, 'Content-Type': 'application/json' },
      body: method === 'POST' ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000)
    });
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
    if (!response.ok) throw new Error(json?.error || `Firefox API returned ${response.status}`);
    return json;
  }
  async closeFirefoxManager() {
    const child = this.firefoxManager;
    this.firefoxManagerInfo = null;
    this.firefoxManager = null;
    if (!child?.pid || child.exitCode!==null || child.signalCode) return;
    const exited = new Promise(resolve=>child.once('exit',resolve));
    child.kill();
    await Promise.race([exited,new Promise(resolve=>setTimeout(resolve,3000))]);
    if (child.exitCode===null && !child.signalCode) throw new Error('Firefox account manager did not stop');
  }
  launch(name, args, cwd) {
    const child = spawn(this.executable(name), args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, XRAY_LOCATION_ASSET: this.engines } });
    this.children.push(child);
    const protectedProfile = this.protectedProfile || name === 'arman-vpn-core';
    const log = bytes => { if (!protectedProfile) this.emit('log', bytes.toString().replace(/(password|token|private.?key)\s*[:=]\s*[^\s,]+/gi, '$1=[redacted]').slice(0, 1200)); };
    child.stdout.on('data', log); child.stderr.on('data', log);
    child.on('error', error => { if (!protectedProfile) this.emit('log', error.message); child.failed = true; });
    child.on('exit', () => {
      if (this.state.status === 'connected') this.serial(async () => { await this.stop(); this.update({ error: `${name} stopped unexpectedly.` }); });
    });
    return child;
  }
  connect(profile, settings, options = {}) { return this.serial(async () => {
    if (profile.chainHops && (settings.fragment?.enabled || settings.mux?.enabled ||
        [settings.warpMode, settings.torMode, settings.psiphonMode].some(mode => mode && mode !== 'off'))) {
      throw new Error('Disable S overrides before connecting a proxy chain.');
    }
    if (profile.engine === 'openconnect') {
      try { await fs.access(this.executable('sing-box')); }
      catch { throw new Error('The OpenConnect-capable sing-box engine is not installed in this package.'); }
    }
    await this.stop();
    this.latencyTest = Boolean(options.latencyTest && options.skipSystemProxy && settings.mode === 'proxy' &&
      !['ikev2','openconnect'].includes(profile.engine));
    this.protectedProfile = Boolean(profile.editLock);
    this.cancelled = false; this.abort = new AbortController();
    this.update({ status: 'connecting', profileId: profile.id, error: null, ip: null });
    try {
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      this.runDir = await fs.mkdtemp(path.join(this.directory, 'session-'));
      if (['ikev2','openconnect'].includes(profile.engine) && !options.handoverBackend) {
        // System-wide native VPN only: no Local Proxy and no second Mihomo TUN.
        if (profile.engine === 'ikev2') {
          await this.ikev2.connect(profile.data, this.abort.signal);
        } else {
          const file = path.join(this.runDir, 'openconnect.json');
          await fs.writeFile(file, JSON.stringify(buildOpenConnect(profile.data, settings)), { mode: 0o600 });
          const child = this.launch('sing-box', ['run', '-c', file], this.runDir);
          await new Promise((resolve, reject) => {
            let done = false;
            const finish = err => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              child.stdout.off('data', onData);
              child.stderr.off('data', onData);
              err ? reject(err) : resolve();
            };
            const timer = setTimeout(() => finish(new Error('OpenConnect tunnel handshake timed out (30s).')), 30000);
            const onAbort = () => finish(new Error('Connection cancelled.'));
            this.abort.signal.addEventListener('abort', onAbort, { once: true });
            const onData = chunk => {
              const text = chunk.toString();
              if (/tunnel established|connected to/i.test(text)) finish();
              else if (/authentication failed|login failed|invalid password|FATAL/i.test(text)) {
                finish(new Error('OpenConnect authentication or startup failed. Check logs.'));
              }
            };
            child.stdout.on('data', onData);
            child.stderr.on('data', onData);
            child.once('exit', () => finish(new Error('OpenConnect native VPN engine stopped before it became ready.')));
            child.once('error', err => finish(err));
          });
          if (this.cancelled || child.exitCode !== null || child.failed) {
            throw new Error('OpenConnect native VPN engine stopped before it became ready.');
          }
        }
        const started = Date.now();
        let probeError;
        for (let attempt = 0; attempt < 5; attempt++) {
          try {
            const response = await fetch(options.probeUrl || 'https://www.gstatic.com/generate_204', {
              signal: AbortSignal.any([AbortSignal.timeout(Math.max(1000, 20000 - (Date.now() - started))), this.abort.signal]),
              redirect: 'manual'
            });
            await response.arrayBuffer();
            if (response.status !== (options.probeStatus || 204)) throw new Error('The native VPN tunnel did not pass the connectivity check.');
            probeError = null; break;
          } catch (error) {
            probeError = error;
            if (this.cancelled || Date.now() - started >= 20000) break;
            await new Promise(resolve => setTimeout(resolve, 600 * (attempt + 1)));
          }
        }
        if (probeError) throw probeError;
        this.nativeVpn = profile.engine;
        this.update({ status: 'connected', latency: Date.now() - started, proxyPort: null });
        if (!options.probeUrl && !options.skipSystemProxy) this.exitIp().catch(() => {});
        return this.state;
      }
      const preferredPort = Number(settings.localPort) >= 1024 && Number(settings.localPort) <= 65535 ? Number(settings.localPort) : 10809;
      let proxy;
      try { proxy = await checkTcpPort(preferredPort); } catch { proxy = await freePort({ udp: true }); }
      const dns = await freePort({ udp: true, exclude: [proxy] });
      const api = await freePort({ exclude: [proxy, dns] });
      const upstreamPort = await freePort({ exclude: [proxy, dns, api] });
      const ports = { proxy, api, dns, upstream: upstreamPort, secret: crypto.randomBytes(24).toString('hex') };
      this.ports = ports;
      const adv = normalizeAdvancedSettings(settings);
      let upstream;
      if (adv.torMode === 'only') {
        try { await fs.access(this.executable('tor')); }
        catch { throw new Error('The Tor engine is not installed in this package.'); }
        const { binary, args } = await prepareTorConfig(this.runDir, this.engines, ports.upstream, { bridgeType: adv.torBridge, bridgesText: adv.torBridgesText, country: adv.torCountry });
        const child = this.launch(binary, args, this.runDir);
        await new Promise((resolve, reject) => {
          let done = false;
          const isTor = adv.torMode === 'only';
          const finish = err => { if (done) return; done = true; clearTimeout(timer); err ? reject(err) : resolve(); };
          const timer = setTimeout(() => finish(new Error(isTor ? 'Tor bootstrap timed out (90s). Try enabling a Tor Bridge in S settings.' : 'Psiphon tunnel timed out (90s).')), 90000);
          const onData = chunk => {
            const text = chunk.toString();
            if (isTor ? text.includes('Bootstrapped 100%') : (text.includes('"noticeType":"Tunnels"') && /"count"\s*:\s*[1-9]/.test(text))) finish();
          };
          child.stdout.on('data', onData);
          child.stderr.on('data', onData);
          child.once('exit', () => finish(new Error(`${isTor ? 'Tor' : 'Psiphon'} stopped before becoming ready.`)));
          child.once('error', err => finish(err));
        });
        upstream = profile.data?.sshUser
          ? { type: 'ssh', server: '127.0.0.1', port: ports.upstream, username: profile.data.sshUser, password: profile.data.sshPass || '' }
          : { type: 'socks5', server: '127.0.0.1', port: ports.upstream, udp: false };
      } else if (adv.psiphonMode === 'only') {
        try { await fs.access(this.executable('psiphon-tunnel-core')); }
        catch { throw new Error('The Psiphon engine is not installed in this package.'); }
        const { binary, args } = await preparePsiphonConfig(this.runDir, ports.upstream, { country: adv.psiphonCountry, dataDir: path.join(this.directory, 'psiphon-data') });
        const child = this.launch(binary, args, this.runDir);
        await new Promise((resolve, reject) => {
          let done = false;
          const isTor = adv.torMode === 'only';
          const finish = err => { if (done) return; done = true; clearTimeout(timer); err ? reject(err) : resolve(); };
          const timer = setTimeout(() => finish(new Error(isTor ? 'Tor bootstrap timed out (90s). Try enabling a Tor Bridge in S settings.' : 'Psiphon tunnel timed out (90s).')), 90000);
          const onData = chunk => {
            const text = chunk.toString();
            if (isTor ? text.includes('Bootstrapped 100%') : (text.includes('"noticeType":"Tunnels"') && /"count"\s*:\s*[1-9]/.test(text))) finish();
          };
          child.stdout.on('data', onData);
          child.stderr.on('data', onData);
          child.once('exit', () => finish(new Error(`${isTor ? 'Tor' : 'Psiphon'} stopped before becoming ready.`)));
          child.once('error', err => finish(err));
        });
        upstream = profile.data?.sshUser
          ? { type: 'ssh', server: '127.0.0.1', port: ports.upstream, username: profile.data.sshUser, password: profile.data.sshPass || '' }
          : { type: 'socks5', server: '127.0.0.1', port: ports.upstream, udp: false };
      } else {
      if (profile.engine === 'mihomo' && profile.data.type === 'ssh' && profile.transport) {
        this.relay = await createTlsRelay(profile);
        profile = { ...profile, data: { ...profile.data, server: '127.0.0.1', port: this.relay.port } };
      }
      if (profile.engine.startsWith('xray')) {
        const file = path.join(this.runDir, 'xray.json');
        await fs.writeFile(file, JSON.stringify(buildXray(profile, ports.upstream, settings)), { mode: 0o600 });
        const child = this.launch('xray', ['run', '-c', file], this.engines);
        await waitPort(ports.upstream, 12000, () => !this.cancelled && child.exitCode === null && !child.failed);
        upstream = { type: 'socks5', server: '127.0.0.1', port: ports.upstream, udp: true };
      } else if (profile.engine === 'firefox') {
        const { firefoxConfig, firefoxUpstream } = require('./firefox-config.cjs');
        const dir = path.join(this.directory, 'firefox');
        await fs.mkdir(dir, { recursive: true, mode: 0o700 });
        const file = path.join(dir, 'config.json');
        const previous = await fs.readFile(file, 'utf8').then(JSON.parse).catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return {};
        });
        const dashboardPort = await freePort({ exclude: [proxy, dns, api, upstreamPort] });
        const config = firefoxConfig({ proxyPort: upstreamPort, dashboardPort, previous,
          country: profile.data?.country || '', order: (previous.accounts?.order || []).map(ref => ref.id) });
        await fs.writeFile(file, JSON.stringify(config), { mode: 0o600 });
        const child = this.launch('arman-vpn-core', ['-data-dir', dir, '-plain'], dir);
        await waitPort(upstreamPort, 60000, () => !this.cancelled && child.exitCode === null && !child.failed);
        upstream = firefoxUpstream(config);
      } else if (['openconnect','ikev2'].includes(profile.engine) && options.handoverBackend) {
        const file = path.join(this.runDir, 'openconnect-proxy.json');
        const config=profile.engine==='ikev2'?buildIkev2Proxy(profile.data,ports.upstream):buildOpenConnect(profile.data,{}, {proxyPort:ports.upstream});
        await fs.writeFile(file,JSON.stringify(config),{mode:0o600});
        const child=this.launch('sing-box',['run','-c',file],this.runDir);
        await waitPort(ports.upstream,30000,()=>!this.cancelled&&child.exitCode===null&&!child.failed);
        upstream={type:'socks5',server:'127.0.0.1',port:ports.upstream,udp:true};
      } else if (profile.engine === 'aether') {
        const args = aetherArgs(profile.data, ports.upstream);
        const identity = this.aetherDirectory || path.join(this.directory, 'aether'); await fs.mkdir(identity, { recursive: true, mode: 0o700 });
        const child = this.launch('aether', args, identity);
        await waitPort(ports.upstream, 120000, () => !this.cancelled && child.exitCode === null && !child.failed);
        upstream = { type: 'socks5', server: '127.0.0.1', port: ports.upstream, udp: true };
      } else if (profile.engine === 'dnstt') {
        try { await fs.access(this.executable('dnstt-client')); }
        catch { throw new Error('The dnstt-client engine is not installed in this package.'); }
        const child = this.launch('dnstt-client', buildDnsttArgs(profile.data, ports.upstream), this.runDir);
        await waitPort(ports.upstream, 20000, () => !this.cancelled && child.exitCode === null && !child.failed);
        upstream = profile.data?.sshUser
          ? { type: 'ssh', server: '127.0.0.1', port: ports.upstream, username: profile.data.sshUser, password: profile.data.sshPass || '' }
          : { type: 'socks5', server: '127.0.0.1', port: ports.upstream, udp: false };
      } else if (profile.engine === 'masterdns' || profile.engine === 'stormdns') {
        const { binary, args } = await prepareNativeDnsFiles(profile.engine, profile.data, ports.upstream, this.runDir);
        try { await fs.access(this.executable(binary)); }
        catch { throw new Error(`The ${binary} engine is not installed in this package.`); }
        const child = this.launch(binary, args, this.runDir);
        await waitPort(ports.upstream, 20000, () => !this.cancelled && child.exitCode === null && !child.failed);
        upstream = profile.data?.sshUser
          ? { type: 'ssh', server: '127.0.0.1', port: ports.upstream, username: profile.data.sshUser, password: profile.data.sshPass || '' }
          : { type: 'socks5', server: '127.0.0.1', port: ports.upstream, udp: false };
      } else if (!['mihomo', 'dns'].includes(profile.engine)) throw new Error('This desktop engine is not integrated yet.');
      }
      if (adv.warpMode !== 'off' && profile.engine !== 'dns') {
        const warpPort = await freePort();
        const identity = path.join(this.directory, 'aether'); await fs.mkdir(identity, { recursive: true, mode: 0o700 });
        const child = this.launch('aether', buildWarpArgs(warpPort), identity);
        await waitPort(warpPort, 90000, () => !this.cancelled && child.exitCode === null && !child.failed);
        upstream = { type: 'socks5', server: '127.0.0.1', port: warpPort, udp: true };
      }
      if (process.platform === 'win32' && settings.mode === 'tun' && adv.psiphonMode === 'only') {
        settings = { ...settings, mode: 'proxy', systemProxy: true };
      }
      if (process.platform === 'win32' && settings.mode === 'tun' && !(await isWindowsAdmin())) {
        throw new Error('System Tunnel (TUN) requires Administrator privileges on Windows. Please close SpicyVPN and run it as Administrator.');
      }
      const config = buildConfig(profile, settings, ports, upstream);
      const file = path.join(this.runDir, 'mihomo.json');
      await fs.writeFile(file, JSON.stringify(config), { mode: 0o600 });
      const cache = path.join(this.directory, 'engine-data');
      await fs.mkdir(cache, { recursive: true, mode: 0o700 });
      if (process.platform === 'win32' && settings.mode === 'tun') {
        const srcWintun = path.join(this.engines, 'wintun.dll');
        const dstWintun = path.join(cache, 'wintun.dll');
        try { await fs.access(dstWintun); } catch { try { await fs.copyFile(srcWintun, dstWintun); } catch {} }
      }
      const child = this.launch('mihomo', ['-d', cache, '-f', file], this.engines);
      await waitPort(ports.api, 20000, () => !this.cancelled && child.exitCode === null && !child.failed);
      await waitPort(ports.proxy, 3000, () => child.exitCode === null && !child.failed);
      this.dispatcher = new ProxyAgent(`http://127.0.0.1:${ports.proxy}`);
      // Never claim Connected merely because a process or a local listener exists.
      const started = Date.now();
      let probeError;
      const probeBudget = ['aether','openconnect','ikev2'].includes(profile.engine) ? 90000 : 20000;
      for (let attempt = 0; attempt < 6; attempt++) {
        try {
          const requestStarted = performance.now();
          const response = await fetch(options.probeUrl || 'https://www.gstatic.com/generate_204', { dispatcher: this.dispatcher, signal: AbortSignal.any([AbortSignal.timeout(Math.max(1000, Math.min(15000,probeBudget - (Date.now() - started)))), this.abort.signal]), redirect: 'manual' });
          await response.arrayBuffer();
          if (response.status !== (options.probeStatus || 204)) throw new Error('The tunnel did not pass the connectivity check (HTTP ' + response.status + ').');
          this.probeLatency = Math.max(1, Math.round(performance.now() - requestStarted));
          probeError = null; break;
        } catch (error) {
          probeError = error;
          if (this.cancelled || Date.now() - started >= probeBudget) break;
          await new Promise(resolve => setTimeout(resolve, 800 * (attempt + 1)));
        }
      }
      if (probeError) throw probeError;
      if (settings.mode === 'proxy' && settings.systemProxy !== false && !options.skipSystemProxy) await this.system.enable(ports.proxy);
      this.update({ status: 'connected', latency: this.probeLatency, proxyPort: ports.proxy });
      if (!options.latencyTest) this.timer = setInterval(() => this.stats().catch(() => {}), 1000);
      if (!options.probeUrl && !options.skipSystemProxy) this.exitIp().catch(() => {});
      return this.state;
    } catch (error) {
      const reported = this.protectedProfile ? new Error('Could not connect using the locked profile.') : error;
      await this.stop(); this.update({ error: reported.message }); throw reported;
    }
  }); }
  async requestApi(endpoint) {
    const response = await fetch(`http://127.0.0.1:${this.ports.api}/${endpoint}`, { headers: { Authorization: `Bearer ${this.ports.secret}` }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('Engine API unavailable');
    return response.json();
  }
  async stats() {
    const value = await this.requestApi('connections');
    const previous = this.totals || { downloadTotal: 0, uploadTotal: 0 };
    this.totals = value;
    this.update({ download: Math.max(0, value.downloadTotal - previous.downloadTotal), upload: Math.max(0, value.uploadTotal - previous.uploadTotal) });
  }
  async exitIp() {
    const dispatcher = this.dispatcher;
    const nativeVpn = this.nativeVpn;
    const response = await fetch('https://api.ip.sb/geoip', { ...(dispatcher ? { dispatcher } : {}), signal: AbortSignal.timeout(10000) });
    const value = await response.json();
    if (this.dispatcher === dispatcher && this.nativeVpn === nativeVpn) this.update({ ip: value.ip, country: value.country, countryCode: value.country_code });
  }
  disconnect() { this.cancelled = true; this.abort?.abort(); return this.serial(() => this.stop()); }
  async stop() {
    await this.closeFirefoxManager();
    clearInterval(this.timer); this.timer = null;
    this.update({ status: 'disconnecting' });
    let recoveryError;
    try { await this.system.recover(); } catch (e) { recoveryError = e; }
    if (this.ikev2?.active || this.nativeVpn === 'ikev2') {
      try { await this.ikev2.disconnect(); } catch (e) { recoveryError = recoveryError || e; }
    }
    this.nativeVpn = null;
    for (const child of this.children.splice(0).reverse()) {
      if (child.exitCode !== null || child.signalCode || !child.pid) continue;
      const exited = new Promise(r => child.once('exit', r));
      child.kill();
      await Promise.race([exited, new Promise(r => setTimeout(r, 1500))]);
      if (child.exitCode === null && !child.signalCode) { child.kill('SIGKILL'); await Promise.race([exited,new Promise(r=>setTimeout(r,1500))]); }
      if (process.platform === 'win32' && !this.latencyTest) await new Promise(r => setTimeout(r, 400));
    }
    await this.dispatcher?.destroy().catch(() => {}); this.dispatcher = null;
    await this.relay?.close(); this.relay = null;
    if (this.runDir) await fs.rm(this.runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    this.runDir = null; this.totals = null; this.probeLatency = null; this.latencyTest = false;
    this.update({ status: 'disconnected', download: 0, upload: 0, ip: null, profileId: null });
    if (recoveryError) throw recoveryError;
  }
}
module.exports = { Engine, freePort, waitPort, aetherArgs };
