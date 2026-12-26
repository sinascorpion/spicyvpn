const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { once } = require('node:events');
const { freePort } = require('../../lib/engine.cjs');
const { prepareTorConfig } = require('../../lib/advanced-transports.cjs');

const bridgeType = process.env.SPICY_TEST_TOR_BRIDGE || 'none';
test('Tor stable core carries verified HTTPS with selected exit country (' + bridgeType + ')', {timeout: 180000, skip: !process.env.SPICY_TEST_ENGINES}, async () => {
  const engines = process.env.SPICY_TEST_ENGINES;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-tor-live-'));
  let child;
  try {
    const port = await freePort();
    const {args} = await prepareTorConfig(dir, engines, port, {country:'DE',bridgeType});
    child = spawn(path.join(engines, process.platform === 'win32' ? 'tor.exe' : 'tor'), args, {cwd:dir, windowsHide:true});
    await new Promise((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('Tor bootstrap timed out: '+output.slice(-1200))), 120000);
      const log = chunk => {output += chunk.toString(); if (output.includes('Bootstrapped 100%')) {clearTimeout(timer); resolve();}};
      child.stdout.on('data',log); child.stderr.on('data',log);
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',code=>{clearTimeout(timer);reject(new Error('Tor exited '+code+': '+output.slice(-1200)));});
    });
    const {stdout} = await promisify(execFile)('curl',['-q','--noproxy','','--socks5-hostname','127.0.0.1:'+port,'--max-time','35','-fsS','https://check.torproject.org/api/ip'],{windowsHide:true});
    const exit = JSON.parse(stdout);
    assert.equal(exit.IsTor,true);
    const ipv4 = exit.IP.split('.').map(Number);
    assert.equal(ipv4.length,4);
    const value = ipv4.reduce((n,octet)=>n*256+octet,0);
    const range = (await fs.readFile(path.join(engines,'geoip'),'utf8')).split(/\r?\n/).find(line=>{
      const [start,end] = line.split(','); return Number(start)<=value && value<=Number(end);
    });
    assert.equal(range?.split(',')[2], 'DE');
  } finally {
    if (child?.pid && child.exitCode===null && !child.signalCode) {const done=once(child,'exit');child.kill();await done;}
    await fs.rm(dir,{recursive:true,force:true});
  }
});
