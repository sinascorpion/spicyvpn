const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { Resolver } = require('node:dns/promises');
const { parseInput } = require('../../lib/profiles.cjs');
const { buildConfig } = require('../../lib/config.cjs');
const { freePort, waitPort } = require('../../lib/engine.cjs');

test('DNS-only resolves a public A record through the configured DoH endpoint', async () => {
  const [profile] = parseInput('dns-profile://local?resolver=https%3A%2F%2F1.1.1.1%2Fdns-query');
  assert.equal(profile.engine,'dns');
  const proxy = await freePort(), api = await freePort({exclude:[proxy]});
  const dns = await freePort({udp:true,exclude:[proxy,api]});
  const cfg = buildConfig(profile,{mode:'local'},{proxy,api,dns,secret:'local-test'});
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'spicy-dns-test-'));
  let proc;
  try {
    const file = path.join(dir,'config.json');
    await fs.writeFile(file, JSON.stringify(cfg));
    proc = spawn(path.join(process.env.SPICY_TEST_ENGINES || path.resolve(__dirname,'../../engines'),process.platform === 'win32' ? 'mihomo.exe' : 'mihomo'),['-d',dir,'-f',file],{windowsHide:true,stdio:'ignore'});
    proc.once('error',()=>{proc.failed=true;});
    await waitPort(api,10000,()=>!proc.failed && proc.exitCode===null);
    const resolver = new Resolver({timeout:8000,tries:2});
    resolver.setServers(['127.0.0.1:'+dns]);
    const addresses = await resolver.resolve4('example.com');
    assert.ok(addresses.length && addresses.every(ip=>!/^198\.(18|19)\./.test(ip)));
  } finally {
    if (proc?.pid && proc.exitCode===null) { const done=once(proc,'exit'); proc.kill(); await done; }
    await fs.rm(dir,{recursive:true,force:true});
  }
});
