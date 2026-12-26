const { createCipheriv, createDecipheriv, pbkdf2, randomBytes, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const prefix = 'spicy://bundle/';
const derive = promisify(pbkdf2);
const maxBytes = 4 * 1024 * 1024;

async function decodeFolderBundle(link, password) {
  const parts = link.slice(prefix.length).split('.');
  if (!link.startsWith(prefix) || link.length > maxBytes * 2 || parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[1])) {
    throw new Error('Invalid SpicyVPN folder bundle.');
  }
  let bytes = Buffer.from(parts[1], 'base64url');
  if (['e1', 'e2'].includes(parts[0])) {
    if (typeof password !== 'string' || !password || password.length > 1024 || bytes.length < 44) throw new Error('A bundle password is required.');
    const key = await derive(password, bytes.subarray(0, 16), 210000, 32, 'sha256');
    try {
      const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(16, 28));
      cipher.setAAD(Buffer.from('spicy-bundle-v1'));
      cipher.setAuthTag(bytes.subarray(-16));
      bytes = Buffer.concat([cipher.update(bytes.subarray(28, -16)), cipher.final()]);
    } catch { throw new Error('Incorrect password or damaged folder bundle.'); }
    finally { key.fill(0); }
  } else if (parts[0] !== '1') throw new Error('Unsupported folder bundle version.');
  if (bytes.length > maxBytes) throw new Error('Folder bundle is too large.');
  const folder = JSON.parse(bytes.toString('utf8'));
  if ((parts[0] === 'e2') !== (folder?.portableRaw === true)) throw new Error('Unsupported folder bundle format.');
  if (folder?.version !== 1 || typeof folder.name !== 'string' || !folder.name.trim()
      || !Array.isArray(folder.profiles) || folder.profiles.length < 1 || folder.profiles.length > 500
      || typeof (folder.message ?? '') !== 'string' || [...(folder.message || '')].length > 500) {
    throw new Error('Invalid folder bundle content.');
  }
  if (folder.editLock != null && (typeof folder.editLock !== 'string' || !/^[A-Za-z0-9_-]{64}$/.test(folder.editLock))) {
    throw new Error('Invalid folder edit lock.');
  }
  const ids = new Set();
  for (const entry of folder.profiles) {
    if (!entry || typeof entry.sourceId !== 'string' || !entry.sourceId.trim() || ids.has(entry.sourceId)
        || typeof (entry.raw ?? '') !== 'string' || (!entry.raw?.trim() && !entry.profile?.configType)
        || typeof (entry.profile?.proxyChainProfiles ?? '') !== 'string') {
      throw new Error('This folder contains an invalid profile.');
    }
    ids.add(entry.sourceId);
  }
  return folder;
}
function sharedProfileSource(entry) {
  if (entry.raw?.trim()) return entry.raw.trim();
  const p = entry.profile;
  if (p.configType === 'OPENVPN' && typeof p.nativeConfig === 'string' && p.nativeConfig.trim()) return p.nativeConfig;
  if (typeof p.server !== 'string' || !p.server || /[\s/@?#%\\]/.test(p.server)) {
    throw new Error('An Android profile in this folder has no supported configuration text.');
  }
  const host = p.server.replace(/^\[|\]$/g, '');
  const address = host.includes(':') ? `[${host}]` : host;
  const scheme = { SSH: p.security === 'tls' ? 'ssh+tls' : 'ssh', SOCKS: 'socks5', IKEV2: 'ikev2', OPENCONNECT: 'openconnect' }[p.configType];
  if (!scheme || p.sshPrivateKey || p.sshUpstreamProxy || p.sshUdpGatewayHost || p.publicKey || p.pinSHA256) {
    throw new Error('This Android profile needs its original configuration for desktop import.');
  }
  const port = p.serverPort || ({ SSH: scheme === 'ssh+tls' ? 443 : 22, SOCKS: 1080, IKEV2: 500, OPENCONNECT: 443 })[p.configType];
  if (!/^\d{1,5}$/.test(String(port)) || Number(port) < 1 || Number(port) > 65535) throw new Error('Invalid shared profile port.');
  const auth = p.username || p.password ? `${encodeURIComponent(p.username || '')}:${encodeURIComponent(p.password || '')}@` : '';
  const url = new URL(`${scheme}://${auth}${address}:${port}`);
  if (p.sni) url.searchParams.set(p.configType === 'IKEV2' ? 'identity' : 'sni', p.sni);
  if (p.configType === 'OPENCONNECT') {
    url.pathname = p.path || '/';
    if (p.method) url.searchParams.set('protocol', p.method);
    if (p.serviceName) url.searchParams.set('group', p.serviceName);
    if (p.nativeConfig) url.searchParams.set('ca', p.nativeConfig);
  }
  return url.href;
}
async function encodeDesktopFolder(name, profiles, password, message = '') {
  if (typeof password !== 'string' || !password || password.length > 1024) throw new Error('A folder password is required.');
  if (typeof message !== 'string' || [...message].length > 500 || !profiles.length || profiles.length > 500) {
    throw new Error('Folder must have 1 to 500 profiles and at most 500 message characters.');
  }
  const bytes = Buffer.from(JSON.stringify({
    version: 1, name, message, portableRaw: true,
    profiles: profiles.map(p => ({
      sourceId: p.id, raw: p.original || '',
      profile: { configType: 'CUSTOM', remarks: p.name, proxyChainProfiles: p.chainIds?.join(',') }
    }))
  }));
  if (bytes.length > maxBytes) throw new Error('Folder bundle is too large.');
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = await derive(password, salt, 210000, 32, 'sha256');
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from('spicy-bundle-v1'));
    return prefix + 'e2.' + Buffer.concat([salt, iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]).toString('base64url');
  } finally { key.fill(0); }
}
function collectShareProfiles(selected, all) {
  const result = new Map();
  for (const profile of selected) {
    if (profile.editLock) throw new Error('Unlock all profiles before sharing.');
    result.set(profile.id, profile);
    if (!profile.chainIds) continue;
    const resolved = require('./proxy-chain.cjs').resolveChain(profile, all);
    for (const hop of resolved.chainHops) {
      if (hop.editLock) throw new Error('Unlock all chain hops before sharing.');
      result.set(hop.id, hop);
    }
  }
  return [...result.values()];
}
async function verifyEditLock(lock, password) {
  if (typeof lock !== 'string' || !/^[A-Za-z0-9_-]{64}$/.test(lock) || typeof password !== 'string' || !password || password.length > 1024) return false;
  const bytes = Buffer.from(lock, 'base64url');
  const key = await derive(password, bytes.subarray(0, 16), 210000, 32, 'sha256');
  try { return timingSafeEqual(key, bytes.subarray(16)); }
  finally { key.fill(0); }
}
function publicProfile(profile) {
  if (!profile.editLock) return profile;
  const { id, name, protocol, engine, folderId, subscriptionId, favorite, latency } = profile;
  return { id, name, protocol, engine, folderId, subscriptionId, favorite, latency, locked: true,
    requiresCredentials: Boolean(profile.requiresCredentials && !profile.data?.username) };
}
module.exports = { decodeFolderBundle, encodeDesktopFolder, collectShareProfiles, sharedProfileSource, verifyEditLock, publicProfile, prefix };
