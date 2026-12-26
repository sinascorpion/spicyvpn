const net = require('node:net');
const crypto = require('node:crypto');

function firefoxConfig({ proxyPort, dashboardPort, country = '', order = [], previous = {} }) {
  for (const port of [proxyPort, dashboardPort]) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid Firefox loopback port.');
  }
  if (proxyPort === dashboardPort) throw new Error('Firefox proxy and dashboard ports must differ.');
  if (country && !/^[A-Z]{2}$/.test(country)) throw new Error('Invalid Firefox country.');
  if (!Array.isArray(order) || order.some(id => typeof id !== 'string' || !id.trim()) || new Set(order).size !== order.length) {
    throw new Error('Invalid Firefox account priority.');
  }
  return {
    version: 2,
    proxy: { listen: `127.0.0.1:${proxyPort}`, username: 'spicyvpn', password: crypto.randomBytes(24).toString('hex'), country, server: '' },
    dashboard: { enabled: true, listen: `127.0.0.1:${dashboardPort}` },
    accounts: { ...(previous.accounts || {}), order: order.map(id => ({ id, enabled: previous.accounts?.order?.find(ref => ref.id === id)?.enabled !== false })), switch_threshold_percent: 100 },
    routing: { enabled: false },
    system_proxy: { mode: 'clear' },
    logging: { verbose: false }
  };
}
function firefoxUpstream(config) {
  const [server, port] = config.proxy.listen.split(':');
  if (!net.isIP(server) || server !== '127.0.0.1' || !config.proxy.password) throw new Error('Firefox upstream must be authenticated and loopback-only.');
  return { type: 'socks5', server, port: Number(port), username: config.proxy.username, password: config.proxy.password, udp: false };
}
module.exports = { firefoxConfig, firefoxUpstream };
