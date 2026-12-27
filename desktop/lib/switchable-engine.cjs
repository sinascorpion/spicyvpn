const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { EventEmitter } = require('node:events');
const { Engine, freePort } = require('./engine.cjs');
const { SystemProxy } = require('./system-proxy.cjs');
const { ikev2HandoverSupported } = require('./ikev2.cjs');

// Each accepted TCP stream owns its upstream for its entire lifetime.
class StableProxy {
  constructor() {
    this.streams = new Set();
    this.target = null;
    this.server = net.createServer(client => {
      const target = this.target;
      if (!target) { client.destroy(); return; }
      const upstream = net.connect(target.port, '127.0.0.1');
      const stream = { client, upstream, target };
      this.streams.add(stream);
      target.refs++;
      const close = () => {
        if (!this.streams.delete(stream)) return;
        client.destroy(); upstream.destroy();
        if (--target.refs === 0 && target.retired) target.release();
      };
      client.on('error', close); upstream.on('error', close);
      client.on('close', close); upstream.on('close', close);
      client.pipe(upstream); upstream.pipe(client);
    });
  }
  async listen(port) {
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, '127.0.0.1', () => {
        this.server.removeListener('error', reject); resolve();
      });
    });
    return this.server.address().port;
  }
  select(target) {
    const old = this.target;
    this.target = target;
    if (old) { old.retired = true; if (!old.refs) old.release(); }
  }
  async close() {
    this.target = null;
    for (const { client, upstream } of this.streams) { client.destroy(); upstream.destroy(); }
    if (this.server.listening) await new Promise(resolve => this.server.close(resolve));
  }
}

function supportsHandover(profile, settings, ikev2Available = false) {
  return ['local', 'proxy', 'tun'].includes(settings.mode) &&
      (['xray', 'xray-json', 'mihomo', 'dnstt', 'masterdns', 'stormdns', 'aether', 'openconnect'].includes(profile.engine) || (profile.engine==='ikev2'&&ikev2Available)) &&
    [settings.warpMode,settings.torMode,settings.psiphonMode].every(mode => !mode || mode === 'off');
}

class SwitchableEngine extends EventEmitter {
  constructor(directory, engines, createEngine = (dir, bin) => new Engine(dir, bin)) {
    super();
    this.directory = directory; this.engines = engines; this.createEngine = createEngine;
    this.system = new SystemProxy(directory, engines);
    this.base = createEngine(directory, engines);
    try { this.ikev2Available=ikev2HandoverSupported(JSON.parse(require('node:fs').readFileSync(path.join(engines,'versions.json'),'utf8'))); }
    catch { this.ikev2Available=false; }
    this.backends = new Set();
    this.queue = Promise.resolve();
    this.state = this.base.state;
    this.base.on('log', line => this.emit('log', line));
    this.base.on('state', value => {
      if (!this.front) this.publish(value);
      else if (this.frontMode === 'tun' && this.routerReady && value.status === 'disconnected') {
        this.serial(() => this.stopFront()).catch(() => {});
      }
    });
  }
  publish(value) { this.state = value; this.emit('state', value); }
  serial(fn) { const result = this.queue.then(fn, fn); this.queue = result.catch(() => {}); return result; }
  connect(profile, settings, options = {}) {
    const epoch = this.epoch;
    return this.serial(async () => {
      if (epoch !== this.epoch) throw new Error('Connection cancelled.');
      if (!supportsHandover(profile, settings,this.ikev2Available) || options.skipSystemProxy) {
        await this.stopFront();
        return this.base.connect(profile, settings, options);
      }
      const fingerprint = settings.mode === 'tun'
        ? JSON.stringify([settings,Boolean(profile.data?.ipv6)])
        : JSON.stringify([settings.mode, settings.systemProxy, settings.localPort]);
      if (this.front && fingerprint !== this.frontSettings) await this.stopFront();
      if (!this.front) {
        await this.base.disconnect();
        this.front = new StableProxy();
        this.frontMode = settings.mode;
        const preferred = settings.mode === 'tun' ? 0 : Number(settings.localPort) || 10809;
        try { this.port = await this.front.listen(preferred); }
        catch { this.port = await this.front.listen(0); }
        this.frontSettings = fingerprint;
        this.publish({ ...this.state, status:'connecting', profileId:profile.id, error:null });
      }
      const dir = path.join(this.directory, 'handover', crypto.randomUUID());
      if (this.backends.size >= 4) throw new Error('Previous connections are still draining. Try again after they finish.');
      const engine = this.createEngine(dir, this.engines);
      const target = { engine, refs:0, retired:false };
      if (profile.engine === 'aether') {
        // Distinct live Aether instances must never rewrite the same identity.
        // Keep a small reusable pool outside the disposable runtime directories.
        target.aetherSlot = [0,1,2,3].find(slot => ![...this.backends].some(t => t.aetherSlot===slot));
        if (target.aetherSlot === undefined) throw new Error('All Aether connection slots are busy.');
        engine.aetherDirectory = target.aetherSlot === 0 ? path.join(this.directory,'aether')
          : path.join(this.directory,'aether-handover','slot-'+target.aetherSlot);
      }
      target.release = () => {
        if (target.stopping) return target.stopping;
        target.stopping = engine.disconnect().catch(() => {}).then(async () => {
          this.backends.delete(target);
          await fs.rm(dir, {recursive:true, force:true}).catch(() => {});
        });
        return target.stopping;
      };
      this.backends.add(target); this.candidate = target;
      engine.on('log', line => this.emit('log', line));
      engine.on('state', value => {
        if (this.front?.target === target && (this.frontMode !== 'tun' || this.base.state.status === 'connected')) {
          this.publish({ ...value, proxyPort:this.frontMode === 'tun' ? this.base.state.proxyPort : this.port });
          if (value.status === 'disconnected') {
            this.serial(async () => {
              if (this.front?.target === target && target.engine.state.status === 'disconnected') await this.stopFront();
            }).catch(() => {});
          }
        }
      });
      try {
        const port = await freePort({udp:true,exclude:[this.port]});
        const backendSettings = { ...settings, mode:'proxy', systemProxy:false, localPort:port };
        if (settings.mode === 'tun') { backendSettings.countries=[]; backendSettings.processes=[]; }
        const result = await engine.connect(profile, backendSettings, { ...options, skipSystemProxy:true, handoverBackend:true });
        if (epoch !== this.epoch) throw new Error('Connection cancelled.');
        if (!this.front.target && settings.mode === 'proxy' && settings.systemProxy !== false) await this.system.enable(this.port);
        if (epoch !== this.epoch) throw new Error('Connection cancelled.');
        target.port = result.proxyPort;
        const firstTun = settings.mode === 'tun' && !this.front.target;
        this.front.select(target);
        if (firstTun) {
          // The adapter and its routing rules belong to a separate, stable
          // router. Only its loopback SOCKS upstream changes on a handover.
          const router = {
            id:'stable-router', engine:'mihomo',
            data:{type:'socks5',server:'127.0.0.1',port:this.port,udp:true,ipv6:Boolean(profile.data?.ipv6)}
          };
          await this.base.connect(router, settings, {...options,skipSystemProxy:true});
          this.routerReady=true;
          if (epoch !== this.epoch) throw new Error('Connection cancelled.');
        }
        this.publish({ ...result, proxyPort:settings.mode === 'tun' ? this.base.state.proxyPort : this.port });
        if (!options.probeUrl) engine.exitIp?.().catch(() => {});
        return this.state;
      } catch (error) {
        await target.release();
        if (!this.front?.target || this.front.target === target) { await this.stopFront(); this.publish({...this.base.state,error:error.message}); }
        throw error;
      } finally { this.candidate = null; }
    });
  }
  async stopFront() {
    if (!this.front) return;
    const front = this.front, mode=this.frontMode; this.front = null;
    this.frontMode=null; this.routerReady=false;
    let stopError;
    if (mode === 'tun') { try { await this.base.disconnect(); } catch(error) { stopError=error; } }
    await front.close();
    try { await this.system.recover(); }
    finally { await Promise.all([...this.backends].map(t=>t.release())); }
    this.publish({ status:'disconnected',profileId:null,download:0,upload:0,ip:null });
    if (stopError) throw stopError;
  }
  disconnect() {
    this.epoch = (this.epoch || 0) + 1;
    this.candidate?.engine.disconnect().catch(() => {});
    this.base.cancelled = true; this.base.abort?.abort();
    return this.serial(async () => { await this.stopFront(); return this.base.disconnect(); });
  }
  firefoxApi(route, body) { return this.serial(async () => {
    if (this.front) throw new Error('Disconnect first.');
    return this.base.firefoxApi(route, body);
  }); }
  closeFirefoxManager() { return this.serial(() => this.base.closeFirefoxManager()); }
  manageFirefox() { return this.serial(async () => {
    if (this.front) throw new Error('Disconnect first.');
    return this.base.manageFirefox();
  }); }
}
module.exports = { StableProxy, SwitchableEngine, supportsHandover };
