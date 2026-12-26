const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {once}=require('node:events');
const {SwitchableEngine}=require('../../lib/switchable-engine.cjs');
const {freePort}=require('../../lib/engine.cjs');
const {fetch,ProxyAgent}=require('undici');

test('real OpenConnect sessions switch without interrupting an existing stream',{
  skip:!process.env.SPICY_OC_FIXTURE_CA,timeout:150000
},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-oc-client-'));
  const engine=new SwitchableEngine(dir,process.env.SPICY_TEST_ENGINES);
  const agents=[];
  // The host exists solely inside the isolated server namespace.
  const origin=http.createServer((req,res)=>{
    const ip=req.socket.remoteAddress;
    if(req.url==='/stream'){
      res.writeHead(200);res.write(ip+'\n');
      const timer=setInterval(()=>res.write(ip+'\n'),100);
      res.on('close',()=>clearInterval(timer));
    }else res.end(ip);
  });
  origin.listen(0,'0.0.0.0');await once(origin,'listening');
  t.after(async()=>{
    for(const a of agents)await a.destroy().catch(()=>{});
    await engine.disconnect();
    origin.closeAllConnections();await new Promise(r=>origin.close(r));
    await fs.rm(dir,{recursive:true,force:true});
  });
  const ca=await fs.readFile(process.env.SPICY_OC_FIXTURE_CA,'utf8');
  const profile=user=>({id:user,engine:'openconnect',data:{server:'127.0.0.1',port:4443,method:'anyconnect',username:user,password:'local-test-password',ca}});
  const url='http://10.66.87.1:'+origin.address().port;
  const settings={mode:'local',systemProxy:false,localPort:await freePort()};
  const options={probeUrl:url,probeStatus:200};
  const first=await engine.connect(profile('first'),settings,options);
  const agent=()=>{const a=new ProxyAgent('http://127.0.0.1:'+first.proxyPort);agents.push(a);return a;};
  const response=await fetch(url+'/stream',{dispatcher:agent(),signal:AbortSignal.timeout(12000)});
  const reader=response.body.getReader();
  const ip=Buffer.from((await reader.read()).value).toString().trim();
  assert(ip.startsWith('10.66.87.'));
  const second=await engine.connect(profile('second'),settings,options);
  assert.equal(first.proxyPort,second.proxyPort);
  assert.match(Buffer.from((await reader.read()).value).toString(),new RegExp(ip.replaceAll('.','\\.')));
  const next=await (await fetch(url,{dispatcher:agent()})).text();
  assert(next.startsWith('10.66.87.')&&next!==ip);
  await reader.cancel();
});
