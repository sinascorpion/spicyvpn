const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { ProxyAgent, fetch } = require('undici');
const { Engine, freePort, waitPort } = require('../../lib/engine.cjs');
const { parseLink } = require('../../lib/profiles.cjs');

for (const plugin of ['', 'simple-obfs;obfs=http;obfs-host=localhost', 'simple-obfs;obfs=tls;obfs-host=localhost', 'v2ray-plugin;mode=websocket;host=localhost;path=/spicy;mux=0']) {
test('real Shadowsocks HTTPS through ' + (plugin || 'plain transport'), async () => {
  const root = path.resolve(process.env.SPICY_TEST_ENGINES || path.resolve(__dirname, '../../engines'));
  const exe = name => path.join(root, name + (process.platform === 'win32' ? '.exe' : ''));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-ss-'));
  const children = [];
  let dispatcher;
  const engine = new Engine(path.join(dir, 'client'), root);
  let reversePort;
  try {
    const port = await freePort(), local = await freePort({exclude:[port]});
    const password = require('node:crypto').randomBytes(16).toString('hex');
    const link = 'ss://' + Buffer.from('aes-128-gcm:' + password).toString('base64url') + '@127.0.0.1:' + port + (plugin ? '?plugin=' + encodeURIComponent(plugin) : '');
    const profile = parseLink(link);
    async function launch(name, cfg, args, port) {
      const instance = path.join(dir,name+'-'+port);
      await fs.mkdir(instance);
      const file = path.join(instance,'config.json');
      await fs.writeFile(file,JSON.stringify(name==='mihomo' && process.env.SPICY_TEST_LOG ? {...cfg,'log-level':'debug'} : cfg),{mode:0o600});
      const child = spawn(exe(name), [...args.map(arg=>arg===dir?instance:arg),file], {cwd:instance,stdio:process.env.SPICY_TEST_LOG ? 'inherit' : 'ignore',windowsHide:true});
      children.push(child); child.once('error', () => { child.failed = true; });
      await waitPort(port,10000,()=>child.exitCode === null && !child.failed);
    }
    if (plugin.startsWith('simple-obfs')) {
      await launch('mihomo',{mode:'direct',listeners:[{name:'ss-server',type:'shadowsocks',listen:'127.0.0.1',port,cipher:'aes-128-gcm',password,udp:true,'simple-obfs':{enable:true,mode:profile.data['plugin-opts'].mode}}]},['-d',dir,'-f'],port);
    } else {
      await launch('xray',{inbounds:[{listen:'127.0.0.1',port,protocol:'shadowsocks',settings:{method:'aes-128-gcm',password}, ...(plugin && {streamSettings:{network:'ws',wsSettings:{path:'/spicy'}}})}],outbounds:[{protocol:'freedom'}]},['run','-c'],port);
    }
    const state = await engine.connect(profile, {mode:'local',systemProxy:false,localPort:local},
      {probeUrl:'https://www.gstatic.com/generate_204',probeStatus:204,skipSystemProxy:true});
    dispatcher = new ProxyAgent('http://127.0.0.1:'+state.proxyPort);
    const res = await fetch('https://www.gstatic.com/generate_204',{dispatcher,redirect:'manual',signal:AbortSignal.timeout(15000)});
    assert.equal(res.status,204);
    if (process.env.SPICY_ANDROID_ADB) {
      const adb = (...args) => execFileSync(process.env.SPICY_ANDROID_ADB,args,{encoding:'utf8',timeout:90000});
      reversePort = `tcp:${port}`;
      adb('reverse',reversePort,reversePort);
      const output=adb('shell','am','instrument','-w','-e','class','com.v2ray.ang.tunnel.ShadowsocksLiveAndroidTest','-e','ssLink',link,'com.vpn.spicy.test.test/androidx.test.runner.AndroidJUnitRunner');
      assert.match(output,/OK \(1 test\)/,output);
    }
  } finally {
    if(reversePort)execFileSync(process.env.SPICY_ANDROID_ADB,['reverse','--remove',reversePort],{timeout:10000});
    await dispatcher?.close();
    await engine.disconnect();
    for (const child of children.reverse()) if (child.pid && child.exitCode === null && !child.signalCode) {
      const done = once(child,'exit'); child.kill(); await done;
    }
    await fs.rm(dir,{recursive:true,force:true});
  }
});
}
