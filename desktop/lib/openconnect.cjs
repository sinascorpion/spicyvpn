function buildOpenConnect(data, settings = {}, options = {}) {
  if (data.certificatePin) throw new Error('OpenConnect certificate pins are not supported by this adapter yet.');
  const host = data.server.includes(':') ? `[${data.server}]` : data.server;
  const gateway = new URL(`https://${host}:${data.port}`);
  gateway.pathname = data.path || '/';
  const procs = settings.processEnabled !== false && Array.isArray(settings.processes)
    ? [...new Set(settings.processes.filter(p => typeof p === 'string' && p.trim()).flatMap(p => {
        const clean = p.trim();
        return process.platform === 'win32' && !clean.toLowerCase().endsWith('.exe') ? [clean, `${clean}.exe`] : [clean];
      }))]
    : [];
  const includeMode = procs.length > 0 && settings.processMode === 'include';
  const rules = procs.length > 0 ? [{ process_name: procs, outbound: includeMode ? 'vpn' : 'direct' }] : [];
  return {
    log: { level: 'info' },
    inbounds: options.proxyPort ? [{
      type: 'mixed',
      tag: 'local-proxy',
      listen: '127.0.0.1',
      listen_port: options.proxyPort
    }] : [{
      type: 'tun',
      tag: 'tun-in',
      address: ['172.19.0.1/30'],
      auto_route: true,
      strict_route: true
    }],
    outbounds: [{ type: 'direct', tag: 'direct' }],
    endpoints: [{
      type: 'openconnect',
      tag: 'vpn',
      system: false,
      server: gateway.href,
      flavor: data.method,
      username: data.username,
      password: data.password,
      auth_group: data.group || undefined,
      tls: {
        insecure: !data.ca,
        server_name: data.sni || undefined,
        certificate_authority: data.ca ? [data.ca] : undefined
      }
    }],
    route: {
      rules: options.proxyPort ? [] : rules,
      final: !options.proxyPort && includeMode ? 'direct' : 'vpn',
      auto_detect_interface: true
    }
  };
}
module.exports = { buildOpenConnect };
