const test = require('node:test');
const assert = require('node:assert/strict');
const { firefoxConfig, firefoxUpstream } = require('../lib/firefox-config.cjs');

test('Firefox configuration isolates listeners, retains priority and uses full quota before rollover', () => {
  const cfg = firefoxConfig({ proxyPort: 18010, dashboardPort: 18020, order: ['one', 'two', 'three', 'four'] });
  assert.deepEqual(cfg.accounts.order, ['one', 'two', 'three', 'four'].map(id => ({ id, enabled: true })));
  assert.equal(cfg.accounts.switch_threshold_percent, 100);
  assert.equal(cfg.proxy.listen, '127.0.0.1:18010');
  assert.equal(cfg.dashboard.listen, '127.0.0.1:18020');
  assert.equal(cfg.routing.enabled, false);
  assert.equal(firefoxUpstream(cfg).udp, false);
  assert.equal(firefoxUpstream(cfg).password, cfg.proxy.password);
  assert.throws(() => firefoxConfig({ proxyPort: 18010, dashboardPort: 18010 }), /differ/);
  assert.throws(() => firefoxConfig({ proxyPort: 18010, dashboardPort: 18020, order: ['one', 'one'] }), /priority/);
});
