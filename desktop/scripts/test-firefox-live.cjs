const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const assert = require('node:assert/strict');
const { freePort } = require('../lib/engine.cjs');
const { firefoxConfig } = require('../lib/firefox-config.cjs');

async function main() {
  const source = process.env.SPICY_FIREFOX_FIXTURE_DIR;
  if (!source) throw new Error('Provide a private Firefox fixture directory.');
  const temporary = await fs.mkdtemp(path.join(process.env.SPICY_FIREFOX_TEST_ROOT || os.tmpdir(), 'spicy-firefox-live-'));
  let engine;
  try {
    const env = Object.fromEntries((await fs.readFile(path.join(source, '.env'), 'utf8')).split(/\r?\n/)
      .filter(line => /^EMAIL_\d+=/.test(line)).map(line => {
        const index = line.indexOf('=');
        return [line.slice(0, index), line.slice(index + 1).trim().replace(/^["']|["']$/g, '').toLowerCase()];
      }));
    const emails = new Set([1, 2, 3, 4].map(index => env[`EMAIL_${index}`]).filter(Boolean));
    assert.equal(emails.size, 4, 'Expected exactly four authorized accounts');
    const accountRoot = path.join(source, 'data', 'accounts');
    const ids = [];
    const store = path.join(temporary, 'firefox');
    for (const item of await fs.readdir(accountRoot, { withFileTypes: true })) {
      if (!item.isDirectory()) continue;
      const id = item.name;
      const directory = path.join(accountRoot, id);
      const account = JSON.parse(await fs.readFile(path.join(directory, 'account.json'), 'utf8'));
      if (!emails.has(String(account.email).toLowerCase())) continue;
      const destination = path.join(store, 'accounts', id);
      await fs.mkdir(destination, { recursive: true, mode: 0o700 });
      for (const file of ['account.json', 'credentials.json']) await fs.copyFile(path.join(directory, file), path.join(destination, file));
      ids.push(id);
    }
    assert.equal(ids.length, 4, 'Missing authorized test account sessions');
    await fs.copyFile(path.join(accountRoot, 'secret.key'), path.join(store, 'accounts', 'secret.key'));
    const proxyPort = await freePort(), dashboardPort = await freePort({ exclude: [proxyPort] });
    const config = firefoxConfig({ proxyPort, dashboardPort, order: ids });
    await fs.writeFile(path.join(store, 'config.json'), JSON.stringify(config), { mode: 0o600 });
    const { Engine } = require('../lib/engine.cjs');
    engine = new Engine(temporary, process.env.SPICY_TEST_ENGINES || path.resolve(__dirname, '../engines'));
    const executable = engine.executable.bind(engine);
    engine.executable = name => name === 'arman-vpn-core' && process.env.SPICY_FIREFOX_CORE || executable(name);
    const login = new URL(await engine.manageFirefox());
    const unauthorized = await fetch(login.origin + '/api/accounts');
    assert.equal(unauthorized.status, 401, 'Dashboard account data must require authorization');
    const session = await fetch(login, {redirect:'manual'});
    assert.equal(session.status, 303);
    const cookie = session.headers.get('set-cookie')?.split(';')[0];
    assert(cookie);
    const manager = await fetch(login.origin + '/api/accounts', {headers:{Cookie:cookie}});
    assert.equal(manager.status,200);
    assert.equal((await manager.json()).accounts.length,4);
    console.log('Firefox private account manager authorized all four accounts.');
    const [profile] = require('../lib/profiles.cjs').parseInput('firefox://local');
    const state = await engine.connect(profile, { mode: 'proxy', systemProxy: false, localPort: proxyPort }, { skipSystemProxy: true });
    const liveConfig = JSON.parse(await fs.readFile(path.join(store, 'config.json'), 'utf8'));
    const token = (await fs.readFile(path.join(store, 'local-api.token'), 'utf8')).trim();
    assert(token, 'Firefox local API did not initialize');
    const api = async (route, body) => {
      const response = await fetch(`http://${liveConfig.dashboard.listen}/api${route}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'X-Local-Token': token, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw new Error(`Firefox API returned ${response.status}`);
      return response.json();
    };
    const accounts = await api('/accounts');
    assert.equal(accounts.accounts?.length, 4);
    const probe = async () => {
      const { stdout } = await promisify(execFile)(process.platform === 'win32' ? 'curl.exe' : 'curl', [
        '-q', '--noproxy', '', '--silent', '--show-error', '--max-time', '30', '--socks5-hostname', `127.0.0.1:${state.proxyPort}`,
        'https://www.gstatic.com/generate_204', '--output', process.platform === 'win32' ? 'NUL' : '/dev/null', '--write-out', '%{http_code}'
      ], { windowsHide: true, timeout: 35000 }).catch(() => { throw new Error('Firefox HTTPS probe failed'); });
      assert.equal(stdout, '204');
    };
    const seen = new Set();
    for (let index = 0; index < 4; index++) {
      let active;
      for (let attempt = 0; attempt < 12; attempt++) {
        try {
          await probe();
          active = (await api('/status')).active_account?.id;
          if (ids.includes(active) && !seen.has(active)) break;
        } catch { /* Wait for the next account to become ready. */ }
        active = undefined;
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      assert(active, `No distinct working account at step ${index + 1}`);
      seen.add(active);
      console.log(`Firefox: distinct account ${index + 1}/4 passed real HTTPS traffic.`);
      if (index < 3) await api('/accounts/' + encodeURIComponent(active) + '/enabled', { enabled: false });
    }
    assert.equal(seen.size, 4);
  } finally {
    await engine?.disconnect();
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
