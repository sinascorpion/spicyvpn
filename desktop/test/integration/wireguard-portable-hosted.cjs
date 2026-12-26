const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const readline=require('node:readline');
const {fetch,ProxyAgent}=require('undici');
const {SwitchableEngine}=require('../../lib/switchable-engine.cjs');
const {freePort}=require('../../lib/engine.cjs');

for (const protocol of ['WireGuard','OpenConnect']) for (const mode of ['local','tun']) test(`real ${protocol} ${mode} handover`,{timeout:120000,skip:!(process.env.GITHUB_ACTIONS==='true'||(process.env.SPICY_LOCAL_OC_FIXTURE==='1'&&protocol==='OpenConnect'&&mode==='local'))||!(protocol==='WireGuard'?process.env.SPICY_WG_HOSTED_BIN:process.env.SPICY_OC_HOSTED_BIN)},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-wg-hosted-'));
  const engines=path.resolve(__dirname,'../../engines');
  const engine=new SwitchableEngine(dir,engines);
  if(process.env.SPICY_LOCAL_OC_FIXTURE==='1')engine.on('log',line=>process.stderr.write(line+'\n'));
  const child=spawn(path.resolve(protocol==='WireGuard'?process.env.SPICY_WG_HOSTED_BIN:process.env.SPICY_OC_HOSTED_BIN),[],{stdio:['ignore','pipe','inherit'],windowsHide:true});
  let stream,agent;
  t.after(async()=>{
    stream?.destroy();await agent?.destroy();await engine.disconnect();
    if(child.pid&&child.exitCode===null&&!child.signalCode){const done=once(child,'exit');child.kill();await done;}
    await fs.rm(dir,{recursive:true,force:true});
  });
  const lines=readline.createInterface({input:child.stdout});
  const fixture=JSON.parse(await Promise.race([once(lines,'line').then(v=>v[0]),once(child,'exit').then(()=>{throw Error('WireGuard fixture stopped');})]));
  const isWG=protocol==='WireGuard';
  const profile=i=>isWG?({id:'wg-'+i,engine:'mihomo',data:{type:'wireguard',server:fixture.endpoint,port:fixture.wgPort,ip:'10.77.0.'+(i+2),'private-key':fixture.private[i],'public-key':fixture.public,udp:true,mtu:1420}}):({id:'oc-'+i,engine:'openconnect',data:{server:fixture.endpoint,port:fixture.port,method:'anyconnect',username:i?'second':'first',password:fixture.password,ca:fixture.ca}});
  const url=isWG?'http://10.77.0.1:'+fixture.port:'http://10.66.87.1:'+fixture.origin;
  const settings={mode,systemProxy:false,localPort:await freePort(),processes:['Runner.Worker','Runner.Listener','Runner.Worker.exe','Runner.Listener.exe','wg-fixture','wg-fixture.exe','oc-fixture','oc-fixture.exe'],processMode:'bypass'};
  const options={probeUrl:url,probeStatus:200};
  const get=uri=>new Promise((resolve,reject)=>{const r=http.get(uri,{agent:false,timeout:12000},resolve);r.on('error',reject);r.on('timeout',()=>r.destroy(Error('TUN timeout')));});
  const first=await engine.connect(profile(0),settings,options);
  if(mode==='local')agent=new ProxyAgent('http://127.0.0.1:'+first.proxyPort);
  const body=async uri=>{if(agent)return (await (await fetch(uri,{dispatcher:agent,signal:AbortSignal.timeout(15000)})).text()).trim();let value='';for await(const chunk of await get(uri))value+=chunk;return value.trim();};
  const firstIp=await body(url);
  if(isWG)assert.equal(firstIp,'10.77.0.2');else assert.match(firstIp,/^10\.66\.87\.\d+$/);
  const oldIp=new RegExp(firstIp.replaceAll('.','\\.'));
  let reader;
  if(agent){const res=await fetch(url+'/stream',{dispatcher:agent,signal:AbortSignal.timeout(60000)});reader=res.body.getReader();assert.match(Buffer.from((await reader.read()).value).toString(),oldIp);}
  else{stream=await get(url+'/stream');reader=stream[Symbol.asyncIterator]();assert.match(String((await reader.next()).value),oldIp);}
  const second=await engine.connect(profile(1),settings,options);
  assert.equal(first.proxyPort,second.proxyPort);
  const next=agent?await reader.read():await reader.next();assert.match(Buffer.from(next.value).toString(),oldIp);
  // Use a new proxy connection so the test cannot reuse a pre-switch socket.
  if(agent){await reader.cancel();await agent.destroy();agent=new ProxyAgent('http://127.0.0.1:'+second.proxyPort);}
  const secondIp=await body(url);
  if(isWG)assert.equal(secondIp,'10.77.0.3');else{assert.match(secondIp,/^10\.66\.87\.\d+$/);assert.notEqual(firstIp,secondIp);}
});
