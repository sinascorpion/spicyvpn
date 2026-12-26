const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveChain } = require('../lib/proxy-chain.cjs');
const { buildConfig, buildXray } = require('../lib/config.cjs');

test('Android chain order is preserved for Mihomo and Xray', () => {
  const ports = { proxy: 1, api: 2, dns: 3 };
  for (const engine of ['mihomo', 'xray']) {
    const hops = ['entry', 'exit'].map(id => ({ id, engine, data: { server: id } }));
    const chain = resolveChain({ chainIds: ['entry', 'exit'], engine }, hops);
    if (engine === 'mihomo') {
      const config = buildConfig(chain, { mode: 'proxy' }, ports);
      assert.deepEqual(config.proxies.map(p => [p.server, p['dialer-proxy']]), [['exit', 'chain-1'], ['entry', undefined]]);
    } else {
      const config = buildXray(chain, 1);
      assert.deepEqual(config.outbounds.map(p => [p.server, p.streamSettings.sockopt.dialerProxy]), [['exit', 'chain-1'], ['entry', undefined]]);
    }
    assert.throws(() => resolveChain({ chainIds: ['entry', 'missing'], engine }, hops), /compatible/);
    assert.throws(() => resolveChain({ chainIds: ['entry', 'exit'], engine }, [hops[0], { ...hops[1], engine: 'dns' }]), /compatible/);
  }
});
