const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {once}=require('node:events');
const {fetch,ProxyAgent}=require('undici');
const {freePort}=require('../../lib/engine.cjs');
const {SwitchableEngine}=require('../../lib/switchable-engine.cjs');

for(const mode of ['local','tun'])test(`experimental IKEv2 certificate/EAP ${mode} handover`,{skip:!process.env.SPICY_IKEV2_PREVIEW_DIR||(mode==='tun'&&process.env.GITHUB_ACTIONS!=='true'),timeout:180000},async t=>{
  const bin=path.resolve(process.env.SPICY_IKEV2_PREVIEW_DIR),dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-ikev2-test-'));
  const engine=new SwitchableEngine(dir,bin);assert.equal(engine.ikev2Available,false);engine.ikev2Available=true; // test only; production rejects beta
  if(process.env.SPICY_TEST_LOG)engine.on('log',line=>process.stderr.write(line+'\n'));
  const children=[],origins=[],agents=[];let reader,stream;
  t.after(async()=>{stream?.destroy();for(const a of agents)await a.destroy().catch(()=>{});await engine.disconnect();for(const child of children){if(child.pid&&child.exitCode===null&&!child.signalCode){const done=once(child,'exit');child.kill();await done;}}for(const o of origins){o.closeAllConnections();await new Promise(r=>o.close(r));}await fs.rm(dir,{recursive:true,force:true});});
  const openssl=process.env.SPICY_OPENSSL||'openssl';
  const cert=path.join(dir,'cert.pem'),key=path.join(dir,'key.pem');
  await promisify(execFile)(openssl,['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=SpicyVPN IKEv2 fixture','-addext','subjectAltName=IP:127.0.0.1','-keyout',key,'-out',cert],{windowsHide:true});
  const ca=await fs.readFile(cert,'utf8'),profiles=[],ports=[];
  const exe=path.join(bin,process.platform==='win32'?'sing-box.exe':'sing-box');
  for(const name of ['old','new']){
    const origin=http.createServer((req,res)=>{res.writeHead(200);res.write(name+'\n');if(req.url==='/stream'){const timer=setInterval(()=>res.write(name+'\n'),100);res.on('close',()=>clearInterval(timer));}else res.end();});
    origins.push(origin);origin.listen(0,'127.0.0.1');await once(origin,'listening');
    const port=await freePort({udp:true,exclude:ports});ports.push(port);const natt=await freePort({udp:true,exclude:ports});ports.push(natt);
    const password=crypto.randomBytes(16).toString('hex');
    const cfg={log:{level:'debug'},endpoints:[{type:'ikev2-server',tag:'server',listen:'127.0.0.1',listen_port:port,nat_traversal_port:natt,certificate_path:cert,key_path:key,local_id:'127.0.0.1',users:[{username:name,password}],address:['10.99.0.1/24'],system:false}],outbounds:[{type:'direct',tag:'direct'}],route:{rules:[{inbound:['server'],action:'route',outbound:'direct',override_address:'127.0.0.1',override_port:origin.address().port}],final:'direct'}};
    const file=path.join(dir,name+'.json');await fs.writeFile(file,JSON.stringify(cfg),{mode:0o600});
    await promisify(execFile)(exe,['check','-c',file],{windowsHide:true});
    const child=spawn(exe,['run','-c',file],{cwd:dir,stdio:process.env.SPICY_TEST_LOG?'inherit':'ignore',windowsHide:true});children.push(child);await once(child,'spawn');
    profiles.push({id:name,engine:'ikev2',data:{server:'127.0.0.1',port,natTraversalPort:natt,username:name,password,ca,remoteIdentity:'127.0.0.1'}});
  }
  const url='http://198.51.100.10:8080',settings={mode,systemProxy:false,localPort:await freePort(),processes:['Runner.Worker','Runner.Listener','Runner.Worker.exe','Runner.Listener.exe'],processMode:'bypass'},options={probeUrl:url,probeStatus:200};
  const first=await engine.connect(profiles[0],settings,options);
  const agent=()=>{const a=new ProxyAgent('http://127.0.0.1:'+first.proxyPort);agents.push(a);return a;};
  const get=uri=>new Promise((resolve,reject)=>{const r=http.get(uri,{agent:false,timeout:12000},resolve);r.on('error',reject);r.on('timeout',()=>r.destroy(Error('TUN timeout')));});
  const body=async uri=>{if(mode==='local')return (await (await fetch(uri,{dispatcher:agent()})).text()).trim();let value='';for await(const chunk of await get(uri))value+=chunk;return value.trim();};
  assert.equal(await body(url),'old');
  if(mode==='local'){reader=(await fetch(url+'/stream',{dispatcher:agent()})).body.getReader();assert.match(Buffer.from((await reader.read()).value).toString(),/old/);}
  else{stream=await get(url+'/stream');reader=stream[Symbol.asyncIterator]();assert.match(String((await reader.next()).value),/old/);}
  const second=await engine.connect(profiles[1],settings,options);assert.equal(second.proxyPort,first.proxyPort);
  const next=mode==='local'?await reader.read():await reader.next();assert.match(Buffer.from(next.value).toString(),/old/);assert.equal(await body(url),'new');if(mode==='local')await reader.cancel();
});
