const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { parseLink } = require('../lib/profiles.cjs');
const { buildDnsttArgs, prepareNativeDnsFiles } = require('../lib/dns-tunnels.cjs');
const { buildConfig, buildXray, tunStrictRoute } = require('../lib/config.cjs');
const { normalizeAdvancedSettings, preparePsiphonConfig, prepareTorConfig } = require('../lib/advanced-transports.cjs');

test('Tor uses official default bridges and validates exit country', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-tor-default-'));
  try {
    for (const bridgeType of ['snowflake', 'meek_lite', 'obfs4']) {
      await prepareTorConfig(dir, dir, 10811, { bridgeType, country: 'DE' });
      const text = await fs.readFile(path.join(dir, 'torrc'), 'utf8');
      assert.match(text, /ExitNodes \{de\}/);
      assert.match(text, new RegExp('Bridge ' + bridgeType + ' '));
    }
    await assert.rejects(prepareTorConfig(dir, dir, 10811, { country: 'DE\nSocksPort 0' }), /Invalid/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('DNSTT parses URI and builds TCP-only client arguments', () => {
  const pubkey = 'a'.repeat(64);
  const p = parseLink(`dnstt://${pubkey}@1.1.1.1:53?domain=t.example.com#MyDNSTT`);
  assert.equal(p.engine, 'dnstt');
  assert.equal(p.protocol, 'DNSTT');
  assert.equal(p.name, 'MyDNSTT');
  assert.equal(p.data.domain, 't.example.com');
  assert.deepEqual(buildDnsttArgs(p.data, 10801), ['-udp', '1.1.1.1:53', '-pubkey', pubkey, 't.example.com', '127.0.0.1:10801']);
  assert.throws(() => parseLink('dnstt://shortkey@1.1.1.1:53?domain=t.example.com'), /64-character hex/);
});

test('MasterDNS and StormDNS parse base64 JSON and write isolated runtime files', async () => {
  const payload = Buffer.from(JSON.stringify({
    config: { DOMAINS: ['dns.example.com'], ENCRYPTION_KEY: 'secret-key', DATA_ENCRYPTION_METHOD: 1 },
    resolvers: ['1.1.1.1:53', '8.8.8.8:53']
  })).toString('base64url');
  const m = parseLink(`masterdns://${payload}#MasterTest`);
  assert.equal(m.engine, 'masterdns');
  assert.equal(m.protocol, 'MasterDNS');
  assert.equal(m.name, 'MasterTest');

  const s = parseLink(`stormdns://${payload}#StormTest`);
  assert.equal(s.engine, 'stormdns');
  assert.equal(s.protocol, 'StormDNS');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-dns-'));
  try {
    const prepared = await prepareNativeDnsFiles('masterdns', m.data, 10802, dir);
    assert.equal(prepared.binary, 'masterdns-client');
    const cfg = JSON.parse(await fs.readFile(path.join(dir, 'masterdns.json'), 'utf8'));
    assert.equal(cfg.LISTEN_IP, '127.0.0.1');
    assert.equal(cfg.LISTEN_PORT, 10802);
    const resolvers = await fs.readFile(cfg.RESOLVERS_FILE, 'utf8');
    assert.match(resolvers, /1\.1\.1\.1:53/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Mihomo TUN config excludes DNS tunnel engine processes from routing loop', () => {
  const cfg = buildConfig(
    { engine: 'dnstt', data: {} },
    { mode: 'tun' },
    { proxy: 1080, api: 9090, dns: 1053, secret: 's' },
    { type: 'socks5', server: '127.0.0.1', port: 10801, udp: false }
  );
  assert.ok(cfg.rules.includes('PROCESS-NAME,dnstt-client.exe,DIRECT'));
  assert.ok(cfg.rules.includes('PROCESS-NAME,masterdns-client.exe,DIRECT'));
  assert.ok(cfg.rules.includes('PROCESS-NAME,stormdns-client.exe,DIRECT'));
});

test('All platforms including Windows ARM64 use strict-route TUN', () => {
  assert.equal(tunStrictRoute('win32', 'arm64'), true);
  assert.equal(tunStrictRoute('win32', 'x64'), true);
  assert.equal(tunStrictRoute('linux', 'arm64'), true);
  assert.equal(tunStrictRoute('darwin', 'arm64'), true);
});

test('S-button Fragment and Mux only modify Xray config when explicitly enabled', () => {
  const sample = { engine: 'xray', data: { protocol: 'vless', settings: { vnext: [{ address: '1.2.3.4', port: 443, users: [{ id: 'u' }] }] } } };
  const off = buildXray(sample, 10808, {});
  assert.equal(off.outbounds.length, 1);
  assert.equal(off.outbounds[0].mux, undefined);

  const on = buildXray(sample, 10808, { fragment: { enabled: true }, mux: { enabled: true, concurrency: 8 } });
  assert.equal(on.outbounds.length, 2);
  assert.equal(on.outbounds[0].streamSettings.sockopt.dialerProxy, 'fragment');
  assert.equal(on.outbounds[1].tag, 'fragment');
  assert.equal(on.outbounds[1].settings.fragment.packets, 'tlshello');
  assert.deepEqual(on.outbounds[0].mux, { enabled: true, concurrency: 8 });
});

test('S-button WARP, Psiphon, and Tor configs normalize and generate isolated files', async () => {
  const norm = normalizeAdvancedSettings({ warpMode: 'before', psiphonMode: 'after', psiphonCountry: 'de', torMode: 'only', torBridge: 'obfs4' });
  assert.equal(norm.warpMode, 'before');
  assert.equal(norm.psiphonMode, 'after');
  assert.equal(norm.psiphonCountry, 'DE');
  assert.equal(norm.torMode, 'only');
  assert.equal(norm.torBridge, 'obfs4');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-adv-'));
  try {
    const psi = await preparePsiphonConfig(dir, 10810, { country: 'DE', upstreamSocksPort: 10809 });
    assert.equal(psi.binary, 'psiphon-tunnel-core');
    const psiCfg = JSON.parse(await fs.readFile(path.join(dir, 'psiphon.json'), 'utf8'));
    assert.equal(psiCfg.LocalSocksProxyPort, 10810);
    assert.equal(psiCfg.EgressRegion, 'DE');
    assert.equal(psiCfg.UpstreamProxyUrl, 'socks5://127.0.0.1:10809');

    const tor = await prepareTorConfig(dir, dir, 10811, { bridgeType: 'obfs4', bridgesText: 'obfs4 1.2.3.4:443 ABC' });
    assert.equal(tor.binary, 'tor');
    const torrc = await fs.readFile(path.join(dir, 'torrc'), 'utf8');
    assert.match(torrc, /SocksPort 127\.0\.0\.1:10811/);
    assert.match(torrc, /UseBridges 1/);
    assert.match(torrc, /ClientTransportPlugin obfs4 exec/);
    assert.match(torrc, /Bridge obfs4 1\.2\.3\.4:443 ABC/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
