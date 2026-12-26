const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {SwitchableEngine}=require('../../lib/switchable-engine.cjs');
const {freePort}=require('../../lib/engine.cjs');

test('real WireGuard peer handover in an isolated TUN preserves old TCP streams',{
  skip:!process.env.SPICY_WG_FIXTURE,timeout:120000
},async t=>{
  const fixture=JSON.parse(await fs.readFile(process.env.SPICY_WG_FIXTURE,'utf8'));
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-wg-client-'));
  const engine=new SwitchableEngine(dir,process.env.SPICY_TEST_ENGINES);
  let stream;
  t.after(async()=>{stream?.destroy();await engine.disconnect();await fs.rm(dir,{recursive:true,force:true});});
  const profile=i=>({id:'wg-'+i,engine:'mihomo',data:{type:'wireguard',server:'10.203.77.1',port:51820,
    ip:'10.77.0.'+(i+2),'private-key':fixture.private[i],'public-key':fixture.public,udp:true,mtu:1420}});
  const url='http://10.77.0.1:'+fixture.port;
  const settings={mode:'tun',systemProxy:false,localPort:await freePort()};
  const options={probeUrl:url,probeStatus:200};
  const get=uri=>new Promise((resolve,reject)=>{
    const r=http.get(uri,{agent:false,timeout:10000},resolve);
    r.on('error',reject);r.on('timeout',()=>r.destroy(new Error('WireGuard TUN timeout')));
  });
  const body=async uri=>{let text='';for await(const chunk of await get(uri))text+=chunk;return text.trim();};
  const first=await engine.connect(profile(0),settings,options);
  assert.equal(await body(url),'10.77.0.2');
  stream=await get(url+'/stream');
  const it=stream[Symbol.asyncIterator]();
  assert.match(String((await it.next()).value),/10\.77\.0\.2/);
  const second=await engine.connect(profile(1),settings,options);
  assert.equal(first.proxyPort,second.proxyPort);
  assert.match(String((await it.next()).value),/10\.77\.0\.2/);
  assert.equal(await body(url),'10.77.0.3');
});
