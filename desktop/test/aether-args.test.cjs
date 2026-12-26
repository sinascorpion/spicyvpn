const test = require('node:test');
const assert = require('node:assert/strict');
const { aetherArgs } = require('../lib/engine.cjs');

test('MASQUE uses the pinned gateway and preserves explicit SNI', () => {
  for (const protocol of ['masque', 'h2', 'h3', 'gool', 'mim']) {
    const args = aetherArgs({ protocol }, 12345);
    assert(args.includes('--tls-verify'));
    assert.equal(args[args.indexOf('--masque-sni') + 1], 'masque.cloudflareclient.com');
  }
  const custom = aetherArgs({protocol:'h2', masqueSni:'custom.example'}, 12345);
  assert.equal(custom[custom.indexOf('--masque-sni') + 1], 'custom.example');
  for (const protocol of ['wiw', 'wg']) assert(!aetherArgs({protocol},12345).includes('--masque-sni'));
});

test('classic Gool endpoints do not request incompatible HTTP/2 mode', () => {
  const args = aetherArgs({ protocol: 'gool', outer: '192.0.2.1:2408', inner: '192.0.2.2:2408' }, 12345);
  assert(args.includes('--gool-classic'));
  assert(args.includes('--wiw-outer'));
  assert(args.includes('--wiw-inner'));
  assert(!args.includes('--h2'));
});

test('new Gool and MIM use their own transport and endpoint flags', () => {
  const gool = aetherArgs({ protocol: 'gool', peer: '192.0.2.1:2408' }, 12345);
  assert(gool.includes('--h2'));
  assert(gool.includes('--gool-peer'));
  assert(!gool.includes('--gool-classic'));
  assert(aetherArgs({ protocol: 'mim', outer: '192.0.2.1:443' }, 12345).includes('--mim-outer'));
});

test('HTTP/3 combinations and explicit Gool inner endpoint are independent', () => {
  for (const protocol of ['gool', 'mim']) {
    const args = aetherArgs({ protocol, h2: '0' }, 12345);
    assert(args.includes('--h3'));
    assert(!args.includes('--h2'));
  }
  const args = aetherArgs({protocol:'gool', h2:'1', goolPeer:'192.0.2.1:2408'}, 12345);
  assert(args.includes('--gool-peer'));
  assert(!args.includes('--gool-classic'));
  assert.throws(() => aetherArgs({protocol:'mim',goolPeer:'192.0.2.1:2408'},12345));
});
