const crypto = require('node:crypto');
const yaml = require('js-yaml');
const { parseOpenVpn } = require('./openvpn.cjs');
const { parseDnstt, parseNativeDnsTunnel } = require('./dns-tunnels.cjs');

const id = () => crypto.randomUUID();
const decode64 = value => Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
const unescape = value => { try { return decodeURIComponent(value); } catch { return value; } };
function pluginParts(value) {
  const parts=[];let current='',escaped=false;
  for(const char of value) {
    if(escaped){current+=char;escaped=false;}
    else if(char==='\\')escaped=true;
    else if(char===';'){parts.push(current);current='';}
    else current+=char;
  }
  if(escaped)throw new Error('Invalid escaped plugin option');
  parts.push(current);
  return parts;
}
function profile(name, engine, data, original, protocol) {
  return { id: id(), name: name || protocol, engine, data, original, protocol, favorite: false, latency: null };
}
function xrayStream(url) {
  const q = url.searchParams;
  const network = ({splithttp:'xhttp', raw:'tcp'})[q.get('type')] || q.get('type') || 'tcp';
  const security = q.get('security') || 'none';
  const stream = { network, security };
  if (security === 'tls' || security === 'reality') {
    const tls = { serverName: q.get('sni') || url.hostname };
    if (q.get('fp')) tls.fingerprint = q.get('fp');
    if (q.get('alpn')) tls.alpn = q.get('alpn').split(',').map(s => s.trim()).filter(Boolean);
    if (security === 'tls') {
      if (['allowInsecure','allow_insecure','insecure'].some(key=>['1','true'].includes(q.get(key)))) tls.allowInsecure=true;
      if (q.get('cs')) tls.cipherSuites = q.get('cs').replaceAll(':', ',');
      for (const [key, field] of [['ech','echConfigList'], ['vcn','verifyPeerCertByName'], ['pcs','pinnedPeerCertSha256']])
        if (q.get(key)) tls[field] = q.get(key);
    }
    if (security === 'reality') {
      Object.assign(tls, { publicKey: q.get('pbk') || '', shortId: q.get('sid') || '', spiderX: q.get('spx') || '' });
      if (q.get('pqv')) tls.mldsa65Verify = q.get('pqv');
    }
    stream[security === 'tls' ? 'tlsSettings' : 'realitySettings'] = tls;
  }
  if (network === 'ws') stream.wsSettings = { path: q.get('path') || '/', headers: { Host: q.get('host') || url.hostname } };
  if (network === 'grpc') stream.grpcSettings = { serviceName: q.get('serviceName') || q.get('path') || '', authority: q.get('authority') || q.get('host') || '', multiMode: q.get('mode') === 'multi' };
  if (network === 'httpupgrade') stream.httpupgradeSettings = { host: q.get('host') || '', path: q.get('path') || '/' };
  if (network === 'kcp') {
    stream.kcpSettings = { header: { type: q.get('headerType') || 'none' }, seed: q.get('seed') || q.get('path') || '' };
    for (const key of ['mtu','tti']) if(q.get(key)) {
      const value=Number(q.get(key)); if(!Number.isInteger(value)||value<=0)throw new Error('Invalid KCP '+key);
      stream.kcpSettings[key]=value;
    }
  }
  if (network === 'tcp' && q.get('headerType') === 'http') stream.tcpSettings = { header: { type: 'http', request: { path: [q.get('path') || '/'], headers: { Host: (q.get('host') || url.hostname).split(',') } } } };
  if (network === 'xhttp' || network === 'splithttp') {
    stream.xhttpSettings = { host: q.get('host') || url.hostname, path: q.get('path') || '/', mode: q.get('mode') || 'auto' };
    if (q.get('extra')) stream.xhttpSettings.extra = JSON.parse(q.get('extra'));
  }
  if (q.get('fm') || q.get('finalMask')) stream.finalmask = JSON.parse(q.get('fm') || q.get('finalMask'));
  return stream;
}
function parseLink(text) {
  if (text.startsWith('dns-profile://')) {
    const u = new URL(text);
    const resolver = (u.searchParams.get('resolver') || '').replace(/^doh:/i, 'https:').replace(/^dot:/i, 'tls:');
    if (!require('node:net').isIP(resolver)) {
      const endpoint = new URL(resolver);
      if (!['https:', 'udp:', 'tcp:', 'tls:'].includes(endpoint.protocol) || !endpoint.hostname || endpoint.username || endpoint.password || endpoint.hash)
        throw new Error('Invalid DNS resolver');
    }
    return profile(unescape(u.hash.slice(1)) || 'DNS', 'dns', { resolver }, text, 'DNS');
  }
  if (/^firefox:\/\/local(?:\?country=[a-z]{2})?$/i.test(text)) {
    const country = new URL(text).searchParams.get('country')?.toUpperCase();
    return profile('Firefox', 'firefox', country ? { country } : {}, text, 'Firefox');
  }
  if (text.startsWith('vmess://')) {
    const c = JSON.parse(decode64(text.slice(8)));
    const addr = c.add.includes(':') && !c.add.startsWith('[') ? '['+c.add+']' : c.add;
    const u = new URL(`vless://${c.id}@${addr}:${c.port}`);
    for (const [key, value] of Object.entries({ type: c.net, security: c.tls || 'none', sni: c.sni, host: c.host, path: c.path, alpn: c.alpn, fp: c.fp, ech: c.ech, vcn: c.vcn, pcs: c.pcs, cs:c.cs, mode: c.mode || (c.net==='grpc'?c.type:''), headerType: c.type, extra:c.extra, fm:c.fm, mtu:c.mtu, tti:c.tti, insecure:c.insecure || c.allowInsecure, pbk:c.pbk,sid:c.sid,spx:c.spx,pqv:c.pqv })) if (value) u.searchParams.set(key, value);
    const result={ protocol: 'vmess', settings: { vnext: [{ address: c.add.replace(/^\[|\]$/g,''), port: Number(c.port), users: [{ id: c.id, alterId: Number(c.aid || 0), security: c.scy || 'auto' }] }] }, streamSettings: xrayStream(u) };
    if(['1','true'].includes(String(c.mux))) result.mux={enabled:true,concurrency:8};
    return profile(c.ps, 'xray', result, text, 'VMess');
  }
  if (/^(masterdns|stormdns):\/\//i.test(text)) {
    const parsed = parseNativeDnsTunnel(text);
    return profile(parsed.name, parsed.engine, parsed.data, text, parsed.protocol);
  }
  if (/^dnstt:\/\//i.test(text)) {
    const parsed = parseDnstt(text);
    return profile(parsed.name, 'dnstt', parsed.data, text, 'DNSTT');
  }
  if (text.startsWith('ss://')) {
    const raw = text.slice(5).split('#')[0];
    const expanded = raw.includes('@') ? raw : decode64(raw);
    const at = expanded.lastIndexOf('@');
    if (at < 1) throw new Error('Invalid Shadowsocks endpoint');
    const auth = expanded.slice(0, at), address = expanded.slice(at + 1);
    const credentials = auth.includes(':') ? unescape(auth) : decode64(unescape(auth));
    const colon = credentials.indexOf(':');
    const u = new URL('socks://' + address);
    if (colon < 1 || !u.port || !credentials.slice(colon + 1)) throw new Error('Invalid Shadowsocks credentials or port');
    const data = { type: 'ss', server: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port), cipher: credentials.slice(0, colon), password: credentials.slice(colon + 1), udp: true };
    const spec = u.searchParams.get('plugin');
    const transport = u.searchParams.get('type') || 'tcp';
    const explicitStream = !['tcp','raw'].includes(transport) || (u.searchParams.get('headerType') && u.searchParams.get('headerType')!=='none') ||
      (u.searchParams.get('security') && u.searchParams.get('security')!=='none') || u.searchParams.has('fm') || u.searchParams.has('finalMask');
    if (explicitStream) {
      if(spec)throw new Error('Choose a Shadowsocks plugin or Xray transport, not both.');
      if(u.searchParams.get('uot')==='1')throw new Error('UDP-over-TCP requires the Mihomo Shadowsocks engine.');
      const stream=xrayStream(u);
      if(stream.security==='reality')throw new Error('Shadowsocks supports TLS, not REALITY.');
      const outbound={protocol:'shadowsocks',settings:{servers:[{address:data.server,port:data.port,method:data.cipher,password:data.password}]},streamSettings:stream};
      if(u.searchParams.get('mux')==='1')outbound.mux={enabled:true,concurrency:8};
      return profile(unescape(text.split('#')[1]||'Shadowsocks'),'xray',outbound,text,'Shadowsocks');
    }
    if(u.searchParams.get('uot')==='1')data['udp-over-tcp']=true;
    if(u.searchParams.get('mux')==='1')data.smux={enabled:true};
    if (spec) {
      const [plugin, ...parts] = pluginParts(spec);
      const opts = Object.fromEntries(parts.filter(Boolean).map(part => {
        const i = part.indexOf('=');
        return i < 0 ? [part, true] : [part.slice(0,i), part.slice(i+1)];
      }));
      if (['simple-obfs','obfs-local'].includes(plugin) && ['http','tls'].includes(opts.obfs)) {
        if(Object.keys(opts).some(key=>!['obfs','obfs-host'].includes(key)))throw new Error('Unsupported simple-obfs option');
        data.plugin = 'obfs';
        data['plugin-opts'] = { mode: opts.obfs, ...(opts['obfs-host'] && { host: opts['obfs-host'] }) };
      } else if (plugin === 'v2ray-plugin' && (!opts.mode || opts.mode === 'websocket')) {
        if (Object.keys(opts).some(key => !['mode','host','path','tls','mux','fingerprint','name-cert-verify','skip-cert-verify','v2ray-http-upgrade','headers'].includes(key))) throw new Error('Unsupported v2ray-plugin option');
        data.plugin = plugin;
        const enabled=value=>value===true||['1','true'].includes(value);
        data['plugin-opts'] = { mode: 'websocket', host: opts.host, path: opts.path, tls: enabled(opts.tls), mux: enabled(opts.mux) };
        for(const key of ['fingerprint','name-cert-verify'])if(opts[key])data['plugin-opts'][key]=opts[key];
        for(const key of ['skip-cert-verify','v2ray-http-upgrade'])if(opts[key]!==undefined)data['plugin-opts'][key]=enabled(opts[key]);
        if(opts.headers) {
          const headers=JSON.parse(opts.headers);
          if(!headers||Array.isArray(headers)||typeof headers!=='object'||Object.values(headers).some(v=>typeof v!=='string'))throw new Error('Invalid plugin headers');
          data['plugin-opts'].headers=headers;
        }
      } else throw new Error('Unsupported Shadowsocks plugin');
    }
    return profile(unescape(text.split('#')[1] || 'Shadowsocks'), 'mihomo', data, text, 'Shadowsocks');
  }
  const u = new URL(text);
  const protocol = u.protocol.slice(0, -1).toLowerCase();
  const name = unescape(u.hash.slice(1)) || `${protocol.toUpperCase()} ${u.hostname}`;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port || 443);
  if (protocol === 'ikev2' || protocol === 'openconnect') {
    if (!host || (u.port && (Number(u.port) < 1 || Number(u.port) > 65535))) throw new Error('Invalid VPN endpoint.');
    const username = unescape(u.username), password = unescape(u.password), q = u.searchParams;
    if (protocol === 'ikev2') {
      if (u.port && u.port !== '500') throw new Error('IKEv2 uses UDP ports 500 and 4500.');
      if (!username || !password) throw new Error('IKEv2 username and password are required.');
      return profile(unescape(u.hash.slice(1)) || 'IKEv2', 'ikev2', { server: host, username, password, identity: q.get('identity') || username, remoteIdentity: q.get('remoteIdentity') || host, ca: q.get('ca') }, text, 'IKEv2');
    }
    const method = q.get('protocol') || 'anyconnect';
    if (!['anyconnect', 'nc', 'gp', 'pulse', 'f5', 'fortinet', 'array'].includes(method)) throw new Error('Unsupported OpenConnect protocol.');
    return profile(unescape(u.hash.slice(1)) || 'OpenConnect', 'openconnect', { server: host, port, username, password, method, path: u.pathname || '/', group: q.get('group'), sni: q.get('sni'), certificatePin: q.get('servercert'), ca: q.get('ca') }, text, 'OpenConnect');
  }
  if (['vless', 'trojan'].includes(protocol)) {
    const settings = protocol === 'vless'
      ? { vnext: [{ address: host, port, users: [{ id: unescape(u.username), encryption: u.searchParams.get('encryption') || 'none', flow: u.searchParams.get('flow') || '' }] }] }
      : { servers: [{ address: host, port, password: unescape(u.username), ...(u.searchParams.get('flow')&&{flow:u.searchParams.get('flow')}) }] };
    const outbound={protocol,settings,streamSettings:xrayStream(u)};
    if(u.searchParams.get('mux')==='1')outbound.mux={enabled:true,concurrency:8};
    return profile(name, 'xray', outbound, text, protocol.toUpperCase());
  }
  if (['hysteria2', 'hy2'].includes(protocol)) return profile(name, 'mihomo', { type: 'hysteria2', server: host, port, password: unescape(u.username), sni: u.searchParams.get('sni') || host, obfs: u.searchParams.get('obfs') || undefined, 'obfs-password': u.searchParams.get('obfs-password') || undefined }, text, 'Hysteria2');
  if (['ssh', 'ssh+tls'].includes(protocol)) {
    const value = profile(name, 'mihomo', { type: 'ssh', server: host, port: Number(u.port || 22), username: unescape(u.username), password: unescape(u.password) }, text, protocol === 'ssh+tls' ? 'SSH+TLS' : 'SSH');
    if (protocol === 'ssh+tls' || u.searchParams.get('tls') === '1') value.transport = { tls: true, servername: u.searchParams.get('sni') || host };
    return value;
  }
  if (['socks', 'socks5', 'http', 'https'].includes(protocol)) return profile(name, 'mihomo', { type: protocol.startsWith('socks') ? 'socks5' : 'http', server: host, port: Number(u.port || (protocol.startsWith('socks') ? 1080 : 8080)), username: unescape(u.username), password: unescape(u.password), tls: protocol === 'https', udp: protocol.startsWith('socks') }, text, protocol.toUpperCase());
  if (['dns', 'udp', 'tcp', 'tls', 'doh', 'dot'].includes(protocol)) return profile(name, 'dns', { resolver: text.split('#')[0].replace(/^doh:/, 'https:').replace(/^dot:/, 'tls:') }, text, 'DNS');
  if (protocol === 'aether') return profile(name, 'aether', Object.fromEntries(u.searchParams), text, 'Aether');
  throw new Error(`Unsupported configuration scheme: ${protocol}`);
}
function parseWireguard(text, name) {
  const groups = text.split(/^\[Peer\]\s*$/m);
  if (groups.length !== 2) throw new Error('WireGuard imports require exactly one peer.');
  const values = source => Object.fromEntries(source.split(/\r?\n/).map(line => line.match(/^\s*([A-Za-z][A-Za-z0-9]*)\s*=\s*(.*?)\s*$/)).filter(Boolean).map(m => [m[1].toLowerCase(), m[2]]));
  const local = values(groups[0]), peer = values(groups[1]);
  const endpoint = new URL('udp://' + peer.endpoint);
  const ips = (local.address || '').split(',').map(v => v.trim()).filter(Boolean);
  const data = { type: 'wireguard', server: endpoint.hostname.replace(/^\[|\]$/g, ''), port: Number(endpoint.port), ip: ips.find(v => !v.includes(':'))?.split('/')[0], ipv6: ips.find(v => v.includes(':'))?.split('/')[0], 'private-key': local.privatekey, 'public-key': peer.publickey, 'pre-shared-key': peer.presharedkey, udp: true, mtu: Number(local.mtu || 1420) };
  const awg = {};
  for (const [key, value] of Object.entries(local)) if (/^(jc|jmin|jmax|s[1-4]|h[1-4]|i[1-5])$/.test(key)) awg[key] = /^\d+$/.test(value) ? Number(value) : value;
  if (Object.keys(awg).length) data['amnezia-wg-option'] = awg;
  if (!data['private-key'] || !data['public-key'] || !data.port) throw new Error('Incomplete WireGuard configuration.');
  return profile(name || 'WireGuard', 'mihomo', data, text, Object.keys(awg).length ? 'AmneziaWG' : 'WireGuard');
}
function parseInput(input, name = '') {
  const text = input.trim();
  if (!text || text.length > 4 * 1024 * 1024) throw new Error('Configuration is empty or too large.');
  if (/^client\s*$/m.test(text) && /^remote\s+/m.test(text)) {
    const value = parseOpenVpn(text);
    return [{ ...profile(name || 'OpenVPN', 'mihomo', value.data, text, 'OpenVPN'), requiresCredentials: value.requiresCredentials }];
  }
  if (/^\[Interface\]/m.test(text)) return [parseWireguard(text, name)];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(text)) return [profile(name || text, 'dns', { resolver: text }, text, 'DNS')];
  if (text.startsWith('{') || text.startsWith('[') || /^proxies\s*:/m.test(text)) {
    const value = yaml.load(text, { schema: yaml.JSON_SCHEMA });
    if (value?.outbounds) return [profile(name || 'Xray JSON', 'xray-json', value, text, 'Xray')];
    if (Array.isArray(value?.proxies)) return value.proxies.map(p => profile(p.name, 'mihomo', p, yaml.dump({ proxies: [p] }), p.type || 'Mihomo'));
    if (value?.type && value?.server) return [profile(value.name || name, 'mihomo', value, text, value.type)];
    throw new Error('Expected an Xray configuration or Mihomo proxy list.');
  }
  if (/^https?:\/\//.test(text) && !text.includes('\n')) {
    const url = new URL(text);
    if (!url.username && (!url.port || url.pathname !== '/')) return [{ subscriptionUrl: text, name }];
  }
  if (!text.includes('://') && /^[A-Za-z0-9+/_=\s-]+$/.test(text)) return parseInput(decode64(text), name);
  return text.split(/\r?\n/).map(v => v.trim().replace(/\\$/, '').trim()).filter(Boolean).map(parseLink);
}
module.exports = { parseInput, parseLink, parseWireguard, profile };
