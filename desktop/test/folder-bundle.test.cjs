const test = require('node:test');
const assert = require('node:assert/strict');
const { createCipheriv, pbkdf2Sync } = require('node:crypto');
const { decodeFolderBundle, encodeDesktopFolder, collectShareProfiles, sharedProfileSource, verifyEditLock, publicProfile, prefix } = require('../lib/folder-bundle.cjs');
const { parseInput } = require('../lib/profiles.cjs');
const bundle = { version: 1, name: 'Test group', message: 'Welcome', profiles: [{
  sourceId: 'one', raw: 'socks5://127.0.0.1:1080',
  profile: { configVersion: 4, configType: 'SOCKS', remarks: 'Fixture', server: '127.0.0.1', serverPort: '1080' }
}] };
const plain = value => prefix + '1.' + Buffer.from(JSON.stringify(value)).toString('base64url');
test('imports plaintext and authenticated Android folder bundles without stripping protection', async () => {
  assert.deepEqual(await decodeFolderBundle(plain(bundle)), bundle);
  const salt = Buffer.alloc(16, 1), iv = Buffer.alloc(12, 2);
  const key = pbkdf2Sync('fixture', salt, 210000, 32, 'sha256');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('spicy-bundle-v1'));
  const link = prefix + 'e1.' + Buffer.concat([salt, iv, cipher.update(JSON.stringify(bundle)), cipher.final(), cipher.getAuthTag()]).toString('base64url');
  assert.deepEqual(await decodeFolderBundle(link, 'fixture'), bundle);
  await assert.rejects(decodeFolderBundle(link, 'wrong'), /Incorrect password/);
  await assert.rejects(decodeFolderBundle(plain({ ...bundle, editLock: 'test' })), /Invalid folder edit lock/);
});
test('Android edit lock permits connecting without exposing configuration to the renderer', async () => {
  const salt = Buffer.alloc(16, 2);
  const lock = Buffer.concat([salt, pbkdf2Sync('fixture', salt, 210000, 32, 'sha256')]).toString('base64url');
  const decoded = await decodeFolderBundle(plain({ ...bundle, editLock: lock }));
  assert.equal(await verifyEditLock(decoded.editLock, 'wrong'), false);
  assert.equal(await verifyEditLock(decoded.editLock, 'fixture'), true);
  const visible = publicProfile({ id: 'fixture', name: 'Test', editLock: lock, original: 'private', data: { password: 'private' } });
  assert.equal(visible.locked, true);
  assert.equal(visible.original, undefined);
  assert.equal(visible.data, undefined);
  assert.equal(visible.editLock, undefined);
});
test('uses Android fields when handwritten SSH+TLS has no raw configuration', async () => {
  const entry = { sourceId: 'ssh', raw: '', profile: { configType: 'SSH', server: 'vpn.example', security: 'tls', username: 'fixture', password: 'p@ss', sni: 'tls.example' } };
  const decoded = await decodeFolderBundle(plain({ ...bundle, profiles: [entry] }));
  const [profile] = parseInput(sharedProfileSource(decoded.profiles[0]));
  assert.equal(profile.transport.servername, 'tls.example');
  assert.equal(profile.data.port, 443);
  assert.equal(profile.data.password, 'p@ss');
  assert.throws(() => sharedProfileSource({ ...entry, profile: { ...entry.profile, sshUpstreamProxy: 'socks5://example.com:1080' } }), /original/);
});
test('desktop export round-trips profiles and message with a required password', async () => {
  const profile = { id: 'one', original: 'socks5://127.0.0.1:1080', name: 'Test' };
  const link = await encodeDesktopFolder('Group', [profile], 'fixture', 'Welcome');
  const received = await decodeFolderBundle(link, 'fixture');
  assert.equal(received.name, 'Group');
  assert.equal(received.message, 'Welcome');
  assert.equal(received.profiles[0].raw, profile.original);
  assert.equal(received.profiles[0].profile.remarks, profile.name);
  await assert.rejects(decodeFolderBundle(link), /password is required/);
});
test('encrypted chain export includes external hops in the original order and refuses locked hops', async () => {
  const [entry] = parseInput('socks5://127.0.0.1:1080#entry');
  const [exit] = parseInput('socks5://127.0.0.1:1081#exit');
  const chain = { id: 'chain', name: 'Chain', engine: 'mihomo', chainIds: [entry.id, exit.id] };
  assert.throws(() => collectShareProfiles([chain], [entry, { ...exit, editLock: 'locked' }]), /Unlock/);
  const profiles = collectShareProfiles([chain], [entry, exit]);
  const decoded = await decodeFolderBundle(await encodeDesktopFolder('Group', profiles, 'fixture'), 'fixture');
  assert.deepEqual(decoded.profiles.map(p => p.sourceId), ['chain', entry.id, exit.id]);
  assert.equal(decoded.profiles[0].profile.proxyChainProfiles, chain.chainIds.join(','));
});
