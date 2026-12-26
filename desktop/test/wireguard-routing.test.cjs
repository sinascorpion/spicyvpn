const test = require('node:test');
const assert = require('node:assert/strict');
const { buildConfig, tunStack } = require('../lib/config.cjs');

test('All platforms including Windows ARM64 use gvisor TUN stack', () => {
  assert.equal(tunStack('win32', 'arm64'), 'gvisor');
  assert.equal(tunStack('win32', 'x64'), 'gvisor');
  assert.equal(tunStack('darwin', 'arm64'), 'gvisor');
  assert.equal(tunStack('linux', 'arm64'), 'gvisor');
});

test('WireGuard TUN keeps engine transport outside its own tunnel', () => {
  const profile = { engine: 'mihomo', data: { type: 'wireguard', server: '192.0.2.1', port: 51820, ip: '10.0.0.2' } };
  const config = buildConfig(profile, { mode: 'tun' }, { proxy: 1, api: 2, dns: 3, secret: 'test' });
  assert(config.rules.includes('PROCESS-NAME,mihomo.exe,DIRECT'));
  assert(config.rules.includes('PROCESS-NAME,mihomo,DIRECT'));
  assert.deepEqual(config.tun['route-exclude-address'], ['192.0.2.1/32']);
  assert.equal(config.ipv6, false);
  assert.equal(config.dns.ipv6, false);
});
