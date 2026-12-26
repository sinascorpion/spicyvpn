const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLink } = require('../lib/profiles.cjs');
const { buildOpenConnect } = require('../lib/openconnect.cjs');
const { validateIkev2, buildWindowsAddVpnScript, Ikev2Controller, buildIkev2Proxy, ikev2HandoverSupported } = require('../lib/ikev2.cjs');

test('IKEv2 handover is gated to a stable endpoint-capable engine',()=>{
  assert.equal(ikev2HandoverSupported({'sing-box':'v1.14.10'}),false);
  assert.equal(ikev2HandoverSupported({'sing-box':'v1.15.0-beta.4'}),false);
  assert.equal(ikev2HandoverSupported({'sing-box':'v1.15.0'}),true);
  const c=buildIkev2Proxy({server:'vpn.example',username:'u',password:'p',identity:'u',remoteIdentity:'vpn.example'},12345);
  assert.equal(c.endpoints[0].type,'ikev2-client');assert.equal(c.endpoints[0].system,false);assert.equal(c.inbounds[0].listen_port,12345);
});

test('OpenConnect uses native system-wide VPN without a local SOCKS inbound', () => {
  const { data } = parseLink('openconnect://user:pass@[2001:db8::1]:1600/login?group=corp');
  const config = buildOpenConnect(data);
  assert.equal(config.inbounds[0].type, 'tun');
  assert.equal(config.inbounds[0].auto_route, true);
  assert.equal(config.endpoints[0].server, 'https://[2001:db8::1]:1600/login');
  assert.equal(config.endpoints[0].system, false);
  assert.equal(config.endpoints[0].tls.insecure, true);
  assert.equal(config.route.final, config.endpoints[0].tag);
  assert.equal(config.route.auto_detect_interface, true);
  assert.throws(() => buildOpenConnect({ ...data, certificatePin: 'pin' }), /pins/);
});

test('IKEv2 validates credentials and generates strict Windows RAS IKEv2 commands', async () => {
  const cfg = validateIkev2({ server: '192.0.2.1', remoteIdentity: 'vpn.example', username: 'u', password: 'p' });
  assert.equal(cfg.remoteIdentity, 'vpn.example');
  assert.throws(() => validateIkev2({ server: 'vpn.example', username: '', password: 'p' }), /required/);
  assert.throws(() => validateIkev2({ server: 'vpn.example\nfoo', username: 'u', password: 'p' }), /Invalid/);

  const ps = buildWindowsAddVpnScript();
  assert.match(ps, /-TunnelType Ikev2/);
  assert.match(ps, /-AuthenticationMethod Eap/);
  assert.match(ps, /-EncryptionLevel Required/);
  assert.match(ps, /-SplitTunneling \$false/);

  const calls = [];
  const controller = new Ikev2Controller('win32', async (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts?.env });
    return { stdout: '', stderr: '' };
  });
  await controller.connect(cfg);
  assert.equal(controller.active, true);
  assert.equal(calls[0].cmd, 'powershell.exe');
  assert.equal(calls[0].env.SPICY_VPN_SERVER, 'vpn.example');
  assert.equal(calls[1].cmd, 'rasdial.exe');
  assert.deepEqual(calls[1].args, ['SpicyVPN-IKEv2', 'u', 'p']);

  await controller.disconnect();
  assert.equal(controller.active, false);
  assert.equal(calls[2].cmd, 'rasdial.exe');
  assert.deepEqual(calls[2].args, ['SpicyVPN-IKEv2', '/DISCONNECT']);

  const macCalls = [];
  const mac = new Ikev2Controller('darwin', async (cmd, args) => {
    macCalls.push({ cmd, args });
    return { stdout: args.includes('status')?'Connected\n':'', stderr: '' };
  });
  await mac.connect(cfg);
  assert.equal(mac.active, true);
  assert.equal(macCalls[0].cmd, 'scutil');
  assert.deepEqual(macCalls[0].args, ['--nc', 'start', 'SpicyVPN-IKEv2', '--user', 'u', '--password', 'p']);
  await mac.disconnect();
  assert.equal(mac.active, false);
  assert.deepEqual(macCalls[1].args, ['--nc', 'status', 'SpicyVPN-IKEv2']);
  assert.deepEqual(macCalls[2].args, ['--nc', 'stop', 'SpicyVPN-IKEv2']);
});

test('IKEv2 preserves the server identity separately from the client identity', () => {
  const p = parseLink('ikev2://test:p%40ss@192.0.2.1?identity=client&remoteIdentity=vpn.example&ca=test-ca');
  assert.equal(p.engine, 'ikev2');
  assert.equal(p.data.identity, 'client');
  assert.equal(p.data.remoteIdentity, 'vpn.example');
  assert.equal(p.data.password, 'p@ss');
  assert.equal(p.data.ca, 'test-ca');
  assert.throws(() => parseLink('ikev2://test:pass@vpn.example:443'), /500 and 4500/);
});

test('OpenConnect preserves group, protocol, path and certificate settings', () => {
  const p = parseLink('openconnect://vpn.example:1600/login?group=corp&protocol=gp&sni=vpn.example&servercert=pin&ca=test-ca');
  assert.equal(p.engine, 'openconnect');
  assert.equal(p.data.port, 1600);
  assert.equal(p.data.method, 'gp');
  assert.equal(p.data.group, 'corp');
  assert.equal(p.data.path, '/login');
  assert.equal(p.data.sni, 'vpn.example');
  assert.equal(p.data.certificatePin, 'pin');
  assert.equal(p.data.ca, 'test-ca');
  assert.throws(() => parseLink('openconnect://vpn.example?protocol=unsupported'), /Unsupported/);
});
