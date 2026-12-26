const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const { once } = require('node:events');
const { fetch, ProxyAgent } = require('undici');
const { SwitchableEngine } = require('../../lib/switchable-engine.cjs');
const { parseInput } = require('../../lib/profiles.cjs');
const { freePort } = require('../../lib/engine.cjs');
const { Engine } = require('../../lib/engine.cjs');
const { testProfiles } = require('../../lib/latency-pool.cjs');
const { EngineHost } = require('../../lib/engine-host.cjs');
const dgram = require('node:dgram');
const { SocksClient } = require('socks');

for (const worker of [false,true]) test('real proxy handover retains existing traffic and rejects a failed replacement ('+(worker?'IPC':'engine')+')', {timeout: 90000}, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-handover-'));
  const engines = process.env.SPICY_TEST_ENGINES || path.resolve(__dirname, '../../engines');
  const engine = worker ? new EngineHost(dir,engines) : new SwitchableEngine(dir, engines);
  const servers = [], sockets = new Set(), agents = [];
  const track = socket => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.once('close', () => sockets.delete(socket));
  };
  const listen = async server => {
    servers.push(server);
    server.on('connection', track);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
  };
  t.after(async () => {
    for (const agent of agents) await agent.destroy().catch(() => {});
    for (const socket of sockets) socket.destroy();
    await engine.disconnect();
    if (worker) { const finished=once(engine.child,'exit');engine.close();await finished; }
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
    await fs.rm(dir, {recursive:true,force:true});
  });
  const origins = [];
  for (const label of ['first', 'second']) {
    const port = await listen(http.createServer((req,res) => {
      if (req.url === '/stream') {
        res.writeHead(200, {'Content-Type':'text/plain'});
        res.write(label + '\n');
        const timer = setInterval(() => res.write(label + '\n'), 80);
        res.on('close', () => clearInterval(timer));
      } else res.end(label);
    }));
    origins.push(port);
  }
  // Both upstream proxies accept the same target, but use distinct origins.
  const url = 'http://127.0.0.1:' + origins[0];
  const profiles = [];
  for (const port of origins) {
    const proxy = http.createServer();
    proxy.on('connect', (req, socket, head) => {
      if (req.url !== '127.0.0.1:' + origins[0]) return socket.destroy();
      const peer = net.connect(port, '127.0.0.1', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) peer.write(head);
        socket.pipe(peer); peer.pipe(socket);
      });
      track(peer);
      peer.on('close', () => socket.destroy());
      socket.on('close', () => peer.destroy());
    });
    const bound = await listen(proxy);
    profiles.push(parseInput('http://127.0.0.1:' + bound + '#Fixture')[0]);
  }
  const settings = { mode:'local', systemProxy:false, localPort:await freePort(), dns:['1.1.1.1'] };
  const options = { probeUrl:url+'/', probeStatus:200 };
  const first = await engine.connect(profiles[0], settings, options);
  const endpoint = 'http://127.0.0.1:' + first.proxyPort;
  const newAgent = () => { const agent = new ProxyAgent(endpoint); agents.push(agent); return agent; };
  const before = newAgent();
  const stream = await fetch(url+'/stream', {dispatcher:before});
  const reader = stream.body.getReader();
  assert.match(Buffer.from((await reader.read()).value).toString(), /first/);
  const second = await engine.connect(profiles[1], settings, options);
  assert.equal(first.proxyPort, second.proxyPort);
  assert.equal(second.profileId, profiles[1].id);
  assert.match(Buffer.from((await reader.read()).value).toString(), /first/);
  assert.equal(await (await fetch(url+'/', {dispatcher:newAgent()})).text(), 'second');
  const unavailable = {...profiles[0],id:'failed-replacement',data:{...profiles[0].data,type:'not-supported'}};
  await assert.rejects(engine.connect(unavailable,settings,options));
  assert.equal(engine.state.profileId, profiles[1].id);
  assert.equal(await (await fetch(url+'/', {dispatcher:newAgent()})).text(), 'second');
  await reader.cancel();
});

test('real HTTPS requests succeed over both verified backends on the same local port', {
  skip: process.env.SPICY_LIVE_HTTPS !== '1', timeout:90000
},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-https-handover-'));
  const engines=process.env.SPICY_TEST_ENGINES||path.resolve(__dirname,'../../engines');
  const engine=new SwitchableEngine(dir,engines),servers=[],agents=[],sockets=new Set(),hits=[0,0];
  const profiles=[];
  t.after(async()=>{
    for(const a of agents)await a.destroy().catch(()=>{});
    for(const s of sockets)s.destroy();
    await engine.disconnect();
    await Promise.all(servers.map(s=>new Promise(r=>s.close(r))));
    await fs.rm(dir,{recursive:true,force:true});
  });
  for(let i=0;i<2;i++){
    const server=http.createServer();servers.push(server);
    server.on('connection',s=>{sockets.add(s);s.on('error',()=>{});s.on('close',()=>sockets.delete(s));});
    server.on('connect',(req,socket,head)=>{
      if(!req.url.endsWith(':443'))return socket.destroy();
      // Some router versions send CONNECT with the already-resolved IP.
      // The fixture only dials the fixed public HTTPS origin.
      const peer=net.connect({port:443,host:'www.gstatic.com',family:4},()=>{
        hits[i]++;
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if(head.length)peer.write(head);
        socket.pipe(peer);peer.pipe(socket);
      });
      sockets.add(peer);peer.on('error',()=>socket.destroy());
      peer.on('close',()=>{sockets.delete(peer);socket.destroy();});
      socket.on('close',()=>peer.destroy());
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    profiles.push(parseInput('http://127.0.0.1:'+server.address().port+'#HTTPS')[0]);
  }
  const settings={mode:'local',systemProxy:false,localPort:await freePort()};
  let port;
  for(let i=0;i<2;i++){
    const state=await engine.connect(profiles[i],settings,{probeUrl:'https://www.gstatic.com/generate_204',probeStatus:204});
    if(port)assert.equal(state.proxyPort,port);else port=state.proxyPort;
    const before=hits[i],agent=new ProxyAgent('http://127.0.0.1:'+port);agents.push(agent);
    const response=await fetch('https://www.gstatic.com/generate_204',{dispatcher:agent,signal:AbortSignal.timeout(15000)});
    assert.equal(response.status,204);await response.arrayBuffer();
    assert(hits[i]>before,'HTTPS request reaches the selected backend');
  }
});

test('bounded parallel tests measure actual requests and report each result', {timeout: 90000}, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-latency-'));
  const engines = process.env.SPICY_TEST_ENGINES || path.resolve(__dirname, '../../engines');
  const origin = http.createServer((req,res) => setTimeout(()=>res.writeHead(204).end(), 200));
  origin.listen(0,'127.0.0.1'); await once(origin,'listening');
  const proxy = http.createServer();
  const sockets = new Set();
  proxy.on('connection', socket => { sockets.add(socket); socket.on('error',()=>{}); socket.on('close',()=>sockets.delete(socket)); });
  proxy.on('connect',(req,socket,head)=>{
    if(req.url!=='127.0.0.1:'+origin.address().port) return socket.destroy();
    const peer=net.connect(origin.address().port,'127.0.0.1',()=>{
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)peer.write(head);
      socket.pipe(peer);peer.pipe(socket);
    });
    peer.on('error',()=>socket.destroy());
    socket.on('close',()=>peer.destroy());
    peer.on('close',()=>socket.destroy());
  });
  proxy.listen(0,'127.0.0.1'); await once(proxy,'listening');
  t.after(async()=>{
    for(const s of sockets)s.destroy();
    origin.closeAllConnections();
    await Promise.all([origin,proxy].map(s=>new Promise(r=>s.close(r))));
    await fs.rm(dir,{recursive:true,force:true});
  });
  const profiles=Array.from({length:8},(_,i)=>parseInput('http://127.0.0.1:'+proxy.address().port+'#Fixture'+i)[0]);
  // Native VPN tests must never mutate host routes while other tests run.
  profiles.push({id:'native',engine:'ikev2'});
  const run = async concurrency => {
    let active=0, peak=0, count=0, index=0;
    const results=[];
    const start=performance.now();
    await testProfiles(profiles,{
      concurrency, settings:{mode:'tun',systemProxy:true,warpMode:'after'}, resolveProfile:p=>p,
      createTester:()=>{
        count++;
        const engine=new Engine(path.join(dir,concurrency+'-'+(++index)),engines);
        return {
          connect:async(p,s,opts)=>{
            assert.equal(s.mode,'proxy');assert.equal(s.systemProxy,false);assert.equal(s.warpMode,'off');
            active++;peak=Math.max(peak,active);
            try{return await engine.connect(p,{...s,localPort:await freePort({udp:true})},{...opts,probeUrl:'http://127.0.0.1:'+origin.address().port,probeStatus:204});}
            finally{active--;}
          },
          disconnect:()=>engine.disconnect(), close:()=>{}
        };
      },
      onResult:(p,latency)=>results.push([p.id,latency])
    });
    assert.equal(results.length,8);
    assert.equal(new Set(results.map(r=>r[0])).size,8);
    assert(results.every(([,ms])=>ms>=150));
    assert.equal(peak,count);
    return Math.round(performance.now()-start);
  };
  const two=await run(2),four=await run(4);
  t.diagnostic('8 actual requests: 2 workers '+two+' ms; bounded 4 workers '+four+' ms');
});

test('UDP SOCKS associations remain usable across proxy handover', {timeout:45000}, async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-udp-handover-'));
  const engines=process.env.SPICY_TEST_ENGINES||path.resolve(__dirname,'../../engines');
  const engine=new SwitchableEngine(dir,engines);
  const origin=http.createServer((_,res)=>res.writeHead(204).end());
  origin.listen(0,'127.0.0.1');await once(origin,'listening');
  const echo=dgram.createSocket('udp4');
  echo.on('message',(msg,peer)=>echo.send(msg,peer.port,peer.address));
  echo.bind(0,'127.0.0.1');await once(echo,'listening');
  const sockets=[],clients=[];
  t.after(async()=>{
    for(const s of sockets)s.destroy();
    for(const c of clients)c.close();
    await engine.disconnect();
    echo.close();origin.closeAllConnections();origin.close();
    await fs.rm(dir,{recursive:true,force:true});
  });
  const settings={mode:'local',systemProxy:false,localPort:await freePort()};
  const options={probeUrl:'http://127.0.0.1:'+origin.address().port,probeStatus:204};
  const profile=id=>({id,engine:'mihomo',data:{type:'direct',udp:true}});
  const first=await engine.connect(profile('udp-first'),settings,options);
  async function associate(){
    const udp=dgram.createSocket('udp4');clients.push(udp);
    udp.bind(0,'127.0.0.1');await once(udp,'listening');
    const socks=new SocksClient({command:'associate',proxy:{host:'127.0.0.1',port:first.proxyPort,type:5},destination:{host:'0.0.0.0',port:0},timeout:5000});
    const established=once(socks,'established');socks.connect();
    const [result]=await established;
    sockets.push(result.socket);result.socket.on('error',()=>{});
    const relay=result.remoteHost;
    return async (value)=>{
      const packet=SocksClient.createUDPFrame({remoteHost:{host:'127.0.0.1',port:echo.address().port},data:Buffer.from(value)});
      const response=new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('UDP relay timed out')),5000);
        udp.once('message',msg=>{clearTimeout(timer);resolve(SocksClient.parseUDPFrame(msg).data.toString());});
      });
      udp.send(packet,relay.port,relay.host==='0.0.0.0'?'127.0.0.1':relay.host);
      assert.equal(await response,value);
    };
  }
  const old=await associate();await old('before');
  const second=await engine.connect(profile('udp-second'),settings,options);
  assert.equal(first.proxyPort,second.proxyPort);
  await old('retained');
  const fresh=await associate();await fresh('new');
});
