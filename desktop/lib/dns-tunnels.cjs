const fs = require('node:fs/promises');
const path = require('node:path');

const decode64 = value => Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
const unescape = value => { try { return decodeURIComponent(value); } catch { return value; } };

function parseDnstt(text) {
  const u = new URL(text);
  const q = u.searchParams;
  const server = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port || 53);
  const publicKey = (q.get('publickey') || q.get('pubkey') || unescape(u.username) || '').trim();
  const domain = (q.get('domain') || q.get('host') || '').trim();
  if (!server || !domain || !publicKey) throw new Error('DNSTT requires nameserver, domain, and public key.');
  if (!/^[0-9a-fA-F]{64}$/.test(publicKey)) throw new Error('DNSTT public key must be a 64-character hex string.');
  if (/[\r\n\0\s]/.test(domain) || /[\r\n\0\s]/.test(server)) throw new Error('Invalid DNSTT domain or server.');
  return {
    name: unescape(u.hash.slice(1)) || `DNSTT ${domain}`,
    data: {
      server,
      port,
      publicKey,
      domain,
      transport: (q.get('transport') || 'udp').toLowerCase(),
      sshUser: q.get('ssh_user') || q.get('user') || '',
      sshPass: q.get('ssh_pass') || q.get('pass') || '',
      sshPort: Number(q.get('ssh_port') || 22)
    }
  };
}

function parseNativeDnsTunnel(text) {
  const lower = text.toLowerCase();
  const isMaster = lower.startsWith('masterdns://');
  const isStorm = lower.startsWith('stormdns://');
  if (!isMaster && !isStorm) throw new Error('Unsupported DNS tunnel scheme.');
  const scheme = isMaster ? 'masterdns' : 'stormdns';
  const afterScheme = text.slice(scheme.length + 3);
  const hashIdx = afterScheme.indexOf('#');
  const encoded = hashIdx >= 0 ? afterScheme.slice(0, hashIdx) : afterScheme;
  const fragment = hashIdx >= 0 ? unescape(afterScheme.slice(hashIdx + 1)) : '';
  const payload = decode64(encoded);
  if (payload.length > 1_000_000) throw new Error('DNS tunnel payload is too large.');
  const original = JSON.parse(payload);
  let root = original;
  let defaultName = isMaster ? 'MasterDNS' : 'StormDNS';
  if (original && original.schema) {
    if (original.schema !== 'whitedns.profile' || original.version !== 1) {
      throw new Error('Unsupported WhiteDNS profile schema.');
    }
    const srv = original.profile?.server;
    if (!srv?.domain || !srv?.encryption_key) throw new Error('Incomplete WhiteDNS profile.');
    defaultName = original.profile?.name || defaultName;
    root = {
      config: {
        DOMAINS: String(srv.domain).split(',').map(s => s.trim()).filter(Boolean),
        ENCRYPTION_KEY: String(srv.encryption_key),
        DATA_ENCRYPTION_METHOD: Number(srv.encryption_method ?? 0)
      },
      resolvers: ['1.1.1.1:53', '8.8.8.8:53']
    };
  }
  const config = root?.config;
  const resolvers = root?.resolvers;
  if (!Array.isArray(config?.DOMAINS) || !config.DOMAINS.length) throw new Error(`${defaultName} requires at least one domain.`);
  if (!config?.ENCRYPTION_KEY || !String(config.ENCRYPTION_KEY).trim()) throw new Error(`${defaultName} requires an encryption key.`);
  if (!Array.isArray(resolvers) || resolvers.length < 1 || resolvers.length > 1000) throw new Error(`${defaultName} requires 1-1000 resolvers.`);
  for (const r of resolvers) {
    if (typeof r !== 'string' || !r.trim() || /[\r\n\0]/.test(r)) throw new Error('Invalid DNS tunnel resolver.');
  }
  return {
    engine: scheme,
    protocol: isMaster ? 'MasterDNS' : 'StormDNS',
    name: fragment || defaultName,
    data: { config, resolvers }
  };
}

function buildDnsttArgs(data, port) {
  const endpoint = data.server.includes(':') ? `[${data.server}]:${data.port}` : `${data.server}:${data.port}`;
  const modeFlag = data.transport === 'doh' ? '-doh' : data.transport === 'dot' ? '-dot' : '-udp';
  return [modeFlag, endpoint, '-pubkey', data.publicKey, data.domain, `127.0.0.1:${port}`];
}

async function prepareNativeDnsFiles(engine, data, port, runDir) {
  const resolversFile = path.join(runDir, 'resolvers.txt');
  const configFile = path.join(runDir, `${engine}.json`);
  const config = {
    ...data.config,
    LISTEN_IP: '127.0.0.1',
    LISTEN_PORT: port,
    RESOLVERS_FILE: resolversFile
  };
  await fs.writeFile(resolversFile, data.resolvers.join('\n') + '\n', { mode: 0o600 });
  await fs.writeFile(configFile, JSON.stringify(config, null, 2), { mode: 0o600 });
  return {
    binary: engine === 'masterdns' ? 'masterdns-client' : 'stormdns-client',
    args: ['-config', configFile]
  };
}

module.exports = {
  parseDnstt,
  parseNativeDnsTunnel,
  buildDnsttArgs,
  prepareNativeDnsFiles
};
