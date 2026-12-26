const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Agent, ProxyAgent, fetch } = require('undici');
const { Engine } = require('../lib/engine.cjs');
const { parseInput } = require('../lib/profiles.cjs');

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true' &&
      !(process.platform === 'linux' && process.env.SPICY_ISOLATED_WSL_PROBE === '1'))
    throw new Error('Run on a disposable runner or explicitly selected WSL loopback fixture.');
  const [profile] = parseInput(await fs.readFile(process.argv[2], 'utf8'));
  assert.equal(profile.data.server, '127.0.0.1');
  assert.equal(profile.data.proto, process.argv[3] || 'tcp');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-ovpn-loopback-'));
  const engine = new Engine(directory, path.resolve(process.env.SPICY_TEST_ENGINES || path.resolve(__dirname, '../engines')));
  const token = require('node:crypto').randomUUID();
  let hits = 0, proxy;
  const direct = new Agent();
  const server = http.createServer((_request, response) => { hits++; response.end(token); });
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '10.88.87.1', resolve));
    const url = `http://10.88.87.1:${server.address().port}/`;
    await engine.connect(profile, { mode: 'proxy', systemProxy: false }, { skipSystemProxy: true, probeUrl: url, probeStatus: 200 });
    proxy = new ProxyAgent(`http://127.0.0.1:${engine.ports.proxy}`);
    assert.equal(await (await fetch(url, { dispatcher: proxy, signal: AbortSignal.timeout(10000) })).text(), token);
    assert(hits >= 2);
    await engine.disconnect();
    await assert.rejects(fetch(url, { dispatcher: proxy, signal: AbortSignal.timeout(3000) }));
    assert.equal(await (await fetch(url, { dispatcher: direct, signal: AbortSignal.timeout(3000) })).text(), token);
    console.log('OpenVPN ' + profile.data.proto.toUpperCase() + ' loopback proxy and disconnect passed.');
  } finally {
    await proxy?.destroy();
    await direct.destroy();
    await engine.disconnect();
    server.close();
    await fs.rm(directory, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
