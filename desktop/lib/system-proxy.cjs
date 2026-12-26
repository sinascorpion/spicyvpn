const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs/promises');
const path = require('node:path');
const execute = promisify(execFile);

const WIN_INET_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
const WIN_PROXY_TYPES = {
  ProxyEnable: 'REG_DWORD',
  ProxyServer: 'REG_SZ',
  ProxyOverride: 'REG_SZ',
  AutoConfigURL: 'REG_SZ',
  AutoDetect: 'REG_DWORD',
};

function ps(script) {
  const full = `$ProgressPreference='SilentlyContinue'; ${script}`;
  return execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')], { windowsHide: true, timeout: 30000 });
}

async function regQueryValue(name) {
  try {
    const { stdout } = await execute('reg.exe', ['query', WIN_INET_KEY, '/v', name], { windowsHide: true, timeout: 10000 });
    const match = stdout.match(new RegExp(`^\\s*${name}\\s+(REG_\\w+)\\s+(.*)$`, 'im'));
    if (!match) return null;
    const [, type, raw] = match;
    if (type === 'REG_DWORD') return parseInt(raw.trim(), 16);
    return raw.trim();
  } catch {
    return null;
  }
}

async function regSetValue(name, type, value) {
  await execute('reg.exe', ['add', WIN_INET_KEY, '/v', name, '/t', type, '/d', String(value), '/f'], { windowsHide: true, timeout: 10000 });
}

async function regDeleteValue(name) {
  try {
    await execute('reg.exe', ['delete', WIN_INET_KEY, '/v', name, '/f'], { windowsHide: true, timeout: 10000 });
  } catch {
    // Ignore if value does not exist
  }
}
class SystemProxy {
  constructor(directory, enginesDir) { this.journal = path.join(directory, 'proxy-recovery.json'); this.enginesDir = enginesDir; }
  async recover() {
    try { await this.restore(JSON.parse(await fs.readFile(this.journal, 'utf8'))); await fs.unlink(this.journal); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  async enable(port) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid proxy port');
    await this.recover();
    const snapshot = await this.snapshot();
    await fs.mkdir(path.dirname(this.journal), { recursive: true });
    await fs.writeFile(this.journal, JSON.stringify(snapshot), { mode: 0o600 });
    try { await this.apply(port); } catch (error) { await this.recover(); throw error; }
  }
  async snapshot() {
    if (process.platform === 'win32') {
      const values = {};
      for (const key of Object.keys(WIN_PROXY_TYPES)) {
        values[key] = await regQueryValue(key);
      }
      return { platform: process.platform, values };
    }
    if (process.platform === 'linux') {
      const entries = [['org.gnome.system.proxy', 'mode'], ['org.gnome.system.proxy.http', 'host'], ['org.gnome.system.proxy.http', 'port'], ['org.gnome.system.proxy.https', 'host'], ['org.gnome.system.proxy.https', 'port'], ['org.gnome.system.proxy.socks', 'host'], ['org.gnome.system.proxy.socks', 'port']];
      const values = [];
      for (const [schema, key] of entries) values.push({ schema, key, value: (await execute('gsettings', ['get', schema, key])).stdout.trim() });
      return { platform: process.platform, values };
    }
    if (process.platform === 'darwin') {
      const services = (await execute('/usr/sbin/networksetup', ['-listallnetworkservices'])).stdout.split('\n').slice(1).map(s => s.trim()).filter(s => s && !s.startsWith('*'));
      const values = [];
      for (const service of services) {
        const proxies = {};
        for (const type of ['web', 'secureweb', 'socksfirewall']) {
          const output = (await execute('/usr/sbin/networksetup', [`-get${type}proxy`, service])).stdout;
          const fields = Object.fromEntries(output.split('\n').filter(line => line.includes(':')).map(line => { const index = line.indexOf(':'); return [line.slice(0, index), line.slice(index + 1).trim()]; }));
          if (fields.AuthenticatedProxyEnabled === '1') throw new Error('An authenticated system proxy is configured. Disable it before connecting.');
          proxies[type] = { enabled: fields.Enabled === 'Yes', server: fields.Server || '', port: Number(fields.Port || 0) };
        }
        const pac = (await execute('/usr/sbin/networksetup', ['-getautoproxyurl', service])).stdout;
        const discovery = (await execute('/usr/sbin/networksetup', ['-getproxyautodiscovery', service])).stdout;
        values.push({ service, proxies, pac: /Enabled: Yes/.test(pac), discovery: /On/i.test(discovery) });
      }
      return { platform: process.platform, values };
    }
    throw new Error('Unsupported operating system');
  }
  async apply(port) {
    if (process.platform === 'win32') {
      await regSetValue('ProxyEnable', 'REG_DWORD', 1);
      await regSetValue('ProxyServer', 'REG_SZ', `127.0.0.1:${port}`);
      await regSetValue('ProxyOverride', 'REG_SZ', 'localhost;127.*;10.*;172.16.*;192.168.*;<local>');
      await regDeleteValue('AutoConfigURL');
      await regSetValue('AutoDetect', 'REG_DWORD', 0);
      await this.notifyWindows(['on', `127.0.0.1:${port}`, 'localhost;127.*;10.*;172.16.*;192.168.*;<local>']);
    } else if (process.platform === 'darwin') {
      const snapshot = JSON.parse(await fs.readFile(this.journal, 'utf8'));
      for (const { service } of snapshot.values) {
        for (const type of ['web', 'secureweb', 'socksfirewall']) await execute('/usr/sbin/networksetup', [`-set${type}proxy`, service, '127.0.0.1', String(port)]);
        await execute('/usr/sbin/networksetup', ['-setautoproxystate', service, 'off']);
        await execute('/usr/sbin/networksetup', ['-setproxyautodiscovery', service, 'off']);
      }
    } else {
      for (const protocol of ['http', 'https', 'socks']) {
        await execute('gsettings', ['set', `org.gnome.system.proxy.${protocol}`, 'host', '127.0.0.1']);
        await execute('gsettings', ['set', `org.gnome.system.proxy.${protocol}`, 'port', String(port)]);
      }
      await execute('gsettings', ['set', 'org.gnome.system.proxy', 'mode', 'manual']);
    }
  }
  async restore(snapshot) {
    if (snapshot.platform !== process.platform) throw new Error('Proxy recovery belongs to another platform');
    if (process.platform === 'win32') {
      const values = snapshot.values || {};
      for (const [key, type] of Object.entries(WIN_PROXY_TYPES)) {
        if (values[key] === null || values[key] === undefined) {
          await regDeleteValue(key);
        } else {
          await regSetValue(key, type, values[key]);
        }
      }
      await this.notifyWindows(values.ProxyEnable ? ['on', String(values.ProxyServer || ''), String(values.ProxyOverride || '')] : ['off']);
    } else if (process.platform === 'darwin') {
      for (const { service, proxies, pac, discovery } of snapshot.values) {
        for (const [type, value] of Object.entries(proxies)) {
          await execute('/usr/sbin/networksetup', [`-set${type}proxy`, service, value.server, String(value.port)]);
          await execute('/usr/sbin/networksetup', [`-set${type}proxystate`, service, value.enabled ? 'on' : 'off']);
        }
        await execute('/usr/sbin/networksetup', ['-setautoproxystate', service, pac ? 'on' : 'off']);
        await execute('/usr/sbin/networksetup', ['-setproxyautodiscovery', service, discovery ? 'on' : 'off']);
      }
    } else {
      for (const { schema, key, value } of snapshot.values) await execute('gsettings', ['set', schema, key, value]);
    }
  }
  async notifyWindows(args = []) {
    const candidates = [
      this.enginesDir ? path.join(this.enginesDir, 'sysproxy-notify.exe') : null,
      process.resourcesPath ? path.join(process.resourcesPath, 'engines', 'sysproxy-notify.exe') : null,
      path.join(path.dirname(__dirname), 'engines', 'sysproxy-notify.exe')
    ].filter(Boolean);
    for (const bin of candidates) {
      try {
        await execute(bin, args, { windowsHide: true, timeout: 5000 });
        return;
      } catch {}
    }
    try {
      await ps('Add-Type -TypeDefinition \'using System; using System.Runtime.InteropServices; public static class SpicyWinInet { [DllImport("wininet.dll")] public static extern bool InternetSetOption(IntPtr h,int o,IntPtr b,int l); }\'; [SpicyWinInet]::InternetSetOption([IntPtr]::Zero,39,[IntPtr]::Zero,0)|Out-Null; [SpicyWinInet]::InternetSetOption([IntPtr]::Zero,37,[IntPtr]::Zero,0)|Out-Null');
    } catch {
      // Registry is already updated
    }
  }
}
module.exports = { SystemProxy };
