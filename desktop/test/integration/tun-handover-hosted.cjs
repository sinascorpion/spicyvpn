const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { once } = require('node:events');
const { SwitchableEngine } = require('../../lib/switchable-engine.cjs');
const { parseInput } = require('../../lib/profiles.cjs');
const { freePort } = require('../../lib/engine.cjs');

// Never run a route-changing fixture on the user's workstation.
test('real system TUN keeps its adapter and live stream during handover', {
  skip: process.env.GITHUB_ACTIONS !== 'true' || process.env.SPICY_HOSTED_TUN !== '1',
  timeout: 95000
}, async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-tun-handover-'));
  const engines=path.resolve(__dirname,'../../engines');
  const engine=new SwitchableEngine(dir,engines);
  const servers=[],sockets=new Set();
  const target='198.51.100.10';
  const url='http://'+target+'/';
  const track=socket=>{sockets.add(socket);socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));};
  async function listen(server){
    servers.push(server);server.on('connection',track);
    server.listen(0,'127.0.0.1');await once(server,'listening');return server.address().port;
  }
  t.after(async()=>{
    for(const socket of sockets)socket.destroy();
    await engine.disconnect();
    await Promise.all(servers.map(server=>new Promise(r=>server.close(r))));
    await fs.rm(dir,{recursive:true,force:true});
  });
  const profiles=[];
  for(const label of ['old','new']){
    const origin=await listen(http.createServer((req,res)=>{
      if(req.url==='/stream'){
        res.writeHead(200);res.write(label+'\n');
        const timer=setInterval(()=>res.write(label+'\n'),100);
        res.on('close',()=>clearInterval(timer));
      }else res.end(label);
    }));
    const proxy=http.createServer((req,res)=>{
      if(new URL(req.url,'http://'+req.headers.host).hostname!==target)return res.writeHead(403).end();
      const peer=http.get({host:'127.0.0.1',port:origin,path:new URL(req.url,'http://'+req.headers.host).pathname},response=>{
        res.writeHead(response.statusCode,response.headers);response.pipe(res);
      });
      peer.on('error',()=>res.destroy());res.on('close',()=>peer.destroy());
    });
    proxy.on('connect',(req,socket,head)=>{
      if(req.url!==target+':80')return socket.destroy();
      const peer=net.connect(origin,'127.0.0.1',()=>{
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if(head.length)peer.write(head);
        socket.pipe(peer);peer.pipe(socket);
      });
      track(peer);peer.on('close',()=>socket.destroy());socket.on('close',()=>peer.destroy());
    });
    profiles.push(parseInput('http://127.0.0.1:'+await listen(proxy)+'#'+label)[0]);
  }
  const settings={mode:'tun',systemProxy:false,localPort:await freePort(),
    processes:['Runner.Worker','Runner.Listener','Runner.Worker.exe','Runner.Listener.exe'],
    processMode:'bypass',dns:['1.1.1.1']};
  const options={probeUrl:url,probeStatus:200};
  const get=uri=>new Promise((resolve,reject)=>{
    const req=http.get(uri,{agent:false,timeout:12000},resolve);
    req.on('error',reject);req.on('timeout',()=>req.destroy(new Error('TUN request timeout')));
  });
  const body=async uri=>{ const res=await get(uri);let out='';for await(const chunk of res)out+=chunk;return out; };
  const first=await engine.connect(profiles[0],settings,options);
  assert.equal(await body(url),'old');
  const stream=await get(url+'stream');
  const it=stream[Symbol.asyncIterator]();
  assert.match(String((await it.next()).value),/old/);
  const second=await engine.connect(profiles[1],settings,options);
  assert.equal(second.proxyPort,first.proxyPort);
  assert.match(String((await it.next()).value),/old/);
  assert.equal(await body(url),'new');
  stream.destroy();
});
