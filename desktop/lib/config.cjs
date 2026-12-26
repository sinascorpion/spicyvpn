const { wireChain } = require('./proxy-chain.cjs');

function tunStack() {
  return 'gvisor';
}

function tunStrictRoute() {
  return true;
}

function buildConfig(profile, settings, ports, upstream) {
  if (!['local', 'proxy', 'tun'].includes(settings.mode)) throw new Error('Invalid connection mode.');
  const dnsOnly = profile.engine === 'dns';
  const ipv6 = Boolean(profile.data?.ipv6);
  const endpointFamily = require('node:net').isIP(profile.data.server || '');
  const endpointExclusions = profile.data.type === 'wireguard' && endpointFamily
    ? [`${profile.data.server}/${endpointFamily === 6 ? 128 : 32}`] : [];
  const countries = (settings.countries || []).filter(code => /^[a-z]{2}$/.test(code));
  const processRules = settings.mode === 'tun' && !dnsOnly && settings.processEnabled !== false
    ? [...new Set((settings.processes || []).filter(p => typeof p === 'string' && p && !/[\r\n,]/.test(p)))]
    : [];
  const routes = [];
  if (settings.mode === 'tun' || dnsOnly) for (const name of ['xray', 'xray.exe', 'aether', 'aether.exe', 'mihomo', 'mihomo.exe', 'arman-vpn-core', 'arman-vpn-core.exe', 'dnstt-client', 'dnstt-client.exe', 'masterdns-client', 'masterdns-client.exe', 'stormdns-client', 'stormdns-client.exe', 'tor', 'tor.exe', 'lyrebird', 'lyrebird.exe', 'psiphon-tunnel-core', 'psiphon-tunnel-core.exe', 'sing-box', 'sing-box.exe']) routes.push(`PROCESS-NAME,${name},DIRECT`);
  for (const code of countries) routes.push(`GEOSITE,${code},DIRECT`, `GEOIP,${code.toUpperCase()},DIRECT`);
  for (const p of processRules) {
    const target = settings.processMode === 'include' ? 'SPICY' : 'DIRECT';
    routes.push(`PROCESS-NAME,${p},${target}`);
    if (process.platform === 'win32' && !p.toLowerCase().endsWith('.exe')) {
      routes.push(`PROCESS-NAME,${p}.exe,${target}`);
    }
  }
  if (settings.mode === 'tun' && !dnsOnly && ((upstream && upstream.udp === false) || settings.killSwitch)) {
    routes.push('AND,((NETWORK,UDP),(NOT,((DST-PORT,53)))),REJECT');
  }
  if (settings.mode === 'tun' && !dnsOnly && processRules.length && settings.processMode === 'include') {
    routes.push('IN-TYPE,HTTP,SPICY', 'IN-TYPE,SOCKS,SPICY');
  }
  routes.push(`MATCH,${dnsOnly || (processRules.length && settings.processMode === 'include') ? 'DIRECT' : 'SPICY'}`);
  const proxy = upstream || { ...profile.data, name: 'selected' };
  return {
    'mixed-port': ports.proxy,
    'bind-address': '127.0.0.1', 'allow-lan': false,
    'external-controller': `127.0.0.1:${ports.api}`, secret: ports.secret,
    mode: 'rule', 'log-level': 'warning', ipv6,
    'find-process-mode': processRules.length || settings.mode === 'tun' || dnsOnly ? 'always' : 'off',
    'geodata-mode': true,
    'geox-url': { geoip: 'https://raw.githubusercontent.com/Chocolate4U/Iran-v2ray-rules/release/geoip.dat', geosite: 'https://raw.githubusercontent.com/Chocolate4U/Iran-v2ray-rules/release/geosite.dat' },
    dns: { enable: true, listen: `127.0.0.1:${ports.dns}`, ipv6, 'enhanced-mode': dnsOnly ? 'redir-host' : 'fake-ip', 'fake-ip-range': '198.18.0.1/16', 'default-nameserver': ['1.1.1.1', '8.8.8.8'], nameserver: dnsOnly ? [profile.data.resolver] : settings.dns || ['https://dns.google/dns-query'], 'proxy-server-nameserver': ['https://dns.google/dns-query'] },
    tun: { enable: settings.mode === 'tun', device: process.platform === 'darwin' ? 'utun150' : 'SpicyVPN', stack: tunStack(), 'auto-route': true, 'auto-detect-interface': true, 'route-exclude-address': endpointExclusions, 'dns-hijack': ['any:53', 'tcp://any:53'], 'strict-route': tunStrictRoute() },
    proxies: dnsOnly ? [] : profile.chainHops && profile.engine === 'mihomo'
      ? wireChain(profile.chainHops.map(hop => hop.data), (p, name, next) => ({ ...p, name, 'dialer-proxy': next }))
      : [{ ...proxy, name: 'selected' }],
    'proxy-groups': dnsOnly ? [] : [{ name: 'SPICY', type: 'select', proxies: ['selected'] }],
    rules: routes
  };
}
function buildXray(profile, port, settings = {}) {
  const value = profile.chainHops ? {
    outbounds: wireChain(profile.chainHops.map(hop => hop.data), (p, tag, next) => ({
      ...p, tag, streamSettings: { ...p.streamSettings, sockopt: { ...p.streamSettings?.sockopt, dialerProxy: next } }
    }))
  } : profile.engine === 'xray-json' ? structuredClone(profile.data) : { outbounds: [{ ...profile.data, tag: 'proxy' }] };
  value.inbounds = [{ tag: 'desktop', listen: '127.0.0.1', port, protocol: 'socks', settings: { auth: 'noauth', udp: true }, sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'] } }];
  // Native TUN and API entries from imported configurations never own the host.
  delete value.api;
  value.log = { loglevel: 'warning' };
  if (!Array.isArray(value.outbounds) || !value.outbounds.length) throw new Error('Xray configuration has no outbound.');
  for (const outbound of value.outbounds) {
    const tls=outbound.streamSettings?.tlsSettings;
    if(tls?.allowInsecure===true) {
      if(!tls.pinnedPeerCertSha256&&!tls.verifyPeerCertByName)throw new Error('This Xray version requires a certificate pin or verified peer name. Fetch the certificate fingerprint in the editor.');
      delete tls.allowInsecure;
    }
  }
  // S-button opt-in features: only affect traffic when explicitly enabled.
  if (settings?.fragment?.enabled) {
    const primary = value.outbounds[0];
    primary.streamSettings = primary.streamSettings || {};
    primary.streamSettings.sockopt = { ...(primary.streamSettings.sockopt || {}), dialerProxy: 'fragment' };
    value.outbounds.push({
      tag: 'fragment',
      protocol: 'freedom',
      settings: {
        fragment: {
          packets: settings.fragment.packets || 'tlshello',
          length: settings.fragment.length || '10-20',
          interval: settings.fragment.interval || '10-20'
        }
      }
    });
  }
  if (settings?.mux?.enabled) {
    value.outbounds[0].mux = { enabled: true, concurrency: Number(settings.mux.concurrency || 8) };
  }
  if (settings?.fakeHost?.enabled && settings.fakeHost.domain) {
    const primary = value.outbounds[0];
    primary.streamSettings = primary.streamSettings || {};
    if (primary.streamSettings.wsSettings) {
      primary.streamSettings.wsSettings.headers = { ...(primary.streamSettings.wsSettings.headers || {}), Host: settings.fakeHost.domain };
    } else if (primary.streamSettings.httpupgradeSettings) {
      primary.streamSettings.httpupgradeSettings.host = settings.fakeHost.domain;
    } else if (primary.streamSettings.xhttpSettings) {
      primary.streamSettings.xhttpSettings.host = settings.fakeHost.domain;
    } else if (primary.streamSettings.tlsSettings) {
      primary.streamSettings.tlsSettings.serverName = settings.fakeHost.domain;
    }
  }
  return value;
}
module.exports = { buildConfig, buildXray, tunStack, tunStrictRoute };
