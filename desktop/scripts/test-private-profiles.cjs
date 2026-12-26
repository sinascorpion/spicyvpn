const fs = require('node:fs/promises');
const path = require('node:path');
const { Engine } = require('../lib/engine.cjs');
const { parseInput } = require('../lib/profiles.cjs');
const { fetch, Agent, ProxyAgent } = require('undici');

async function exitInfo(dispatcher) {
  const owned = dispatcher ? null : new Agent();
  try {
    const response = await fetch('https://api.ip.sb/geoip', { dispatcher: dispatcher || owned, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Exit IP service returned an error');
    const value = await response.json();
    if (!require('node:net').isIP(value.ip)) throw new Error('Exit IP missing or invalid');
    return value;
  } finally { await owned?.destroy(); }
}

async function main() {
  const tun = process.argv.includes('--tun');
  if (tun && process.env.GITHUB_ACTIONS !== 'true') throw new Error('Private TUN tests require a disposable GitHub runner.');
  const directory = process.env.SPICY_PRIVATE_TEST_DIRECTORY;
  if (!directory) throw new Error('Set SPICY_PRIVATE_TEST_DIRECTORY to a private fixture directory.');
  const runtime = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'spicy-private-'));
  try {
    const fixtures = (await fs.readdir(directory)).filter(file => /\.(ovpn|conf)$/.test(file));
    if (!fixtures.length) throw new Error('No private profile fixtures found');
    for (const file of fixtures) {
      const engine = new Engine(runtime, process.env.SPICY_PRIVATE_TEST_ENGINES
        ? path.resolve(process.env.SPICY_PRIVATE_TEST_ENGINES)
        : path.resolve(__dirname, '../engines'));
      let dispatcher;
      let stage = 'direct baseline';
      try {
        const direct = await exitInfo();
        stage = 'import';
        const [profile] = parseInput(await fs.readFile(path.join(directory, file), 'utf8'), file);
        if (profile.requiresCredentials) {
          if (!process.env.SPICY_TEST_USERNAME || !process.env.SPICY_TEST_PASSWORD) throw new Error('Missing test credentials');
          profile.data.username = process.env.SPICY_TEST_USERNAME;
          profile.data.password = process.env.SPICY_TEST_PASSWORD;
        }
        stage = 'connect';
        await engine.connect(profile, { mode: tun ? 'tun' : 'proxy', systemProxy: false, countries: [] }, { skipSystemProxy: true });
        stage = 'proxy exit IP';
        dispatcher = new ProxyAgent(`http://127.0.0.1:${engine.ports.proxy}`);
        const value = await exitInfo(dispatcher);
        if (value.ip === direct.ip) throw new Error('Proxy exit matches the direct route');
        if (tun) {
          stage = 'system exit IP';
          if ((await exitInfo()).ip !== value.ip) throw new Error('System traffic did not use the same tunnel exit');
        }
        stage = 'route restoration';
        await engine.disconnect();
        if ((await exitInfo()).ip !== direct.ip) throw new Error('Direct route was not restored');
        console.log(JSON.stringify({ file, result: 'PASS', country: value.country_code, mode: tun ? 'tun' : 'proxy' }));
      } catch (error) {
        console.log(JSON.stringify({ file, result: 'FAIL', stage, error: error.message, cause: error.cause?.code }));
        process.exitCode = 1;
      } finally {
        await dispatcher?.destroy();
        await engine.disconnect();
      }
    }
  } finally { await fs.rm(runtime, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
