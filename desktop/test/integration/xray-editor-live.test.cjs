const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const {once}=require('node:events');
const {promisify}=require('node:util');
const {fetch,ProxyAgent}=require('undici');
const {Engine,freePort,waitPort}=require('../../lib/engine.cjs');
const {parseLink}=require('../../lib/profiles.cjs');
const {fetchCertificateInfo}=require('../../lib/cert-pin.cjs');

for(const protocol of ['vless','vmess','trojan'])for(const tls of [false,true])test(`real ${protocol} edited ${tls?'TLS with pin':'non-TLS'} profile`,{timeout:50000},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-xray-editor-'));
  const engines=path.resolve(process.env.SPICY_TEST_ENGINES||path.resolve(__dirname,'../../engines'));
  const engine=new Engine(path.join(dir,'client'),engines);
  let server,dispatcher;
  t.after(async()=>{await dispatcher?.destroy();await engine.disconnect();if(server?.pid&&server.exitCode===null&&!server.signalCode){const stop=once(server,'exit');server.kill();await stop;}await fs.rm(dir,{recursive:true,force:true});});
  if(process.env.SPICY_TEST_LOG)engine.on('log',line=>t.diagnostic(line));
  const port=await freePort(),id=crypto.randomUUID(),password=crypto.randomBytes(16).toString('hex');
  const settings=protocol==='trojan'?{clients:[{password}]}:{clients:[{id,alterId:0}],...(protocol==='vless'&&{decryption:'none'})};
  const stream={network:'tcp',security:tls?'tls':'none'};
  if(tls){
    const cert=path.join(dir,'cert.pem'),key=path.join(dir,'key.pem');
    await promisify(execFile)(process.env.SPICY_OPENSSL||'openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=spicyvpn.test','-addext','subjectAltName=DNS:spicyvpn.test','-keyout',key,'-out',cert],{windowsHide:true});
    stream.tlsSettings={certificates:[{certificateFile:cert,keyFile:key}]};
  }
  const file=path.join(dir,'server.json');await fs.writeFile(file,JSON.stringify({inbounds:[{listen:'127.0.0.1',port,protocol,settings,streamSettings:stream}],outbounds:[{protocol:'freedom'}]}),{mode:0o600});
  server=spawn(path.join(engines,process.platform==='win32'?'xray.exe':'xray'),['run','-c',file],{cwd:dir,stdio:process.env.SPICY_TEST_LOG?'inherit':'ignore',windowsHide:true});
  server.once('error',()=>{server.failed=true;});await waitPort(port,10000,()=>server.exitCode===null&&!server.failed);
  let pin='';if(tls){const info=await fetchCertificateInfo('127.0.0.1',port,'spicyvpn.test');assert.equal(info.verified,false);assert.equal(info.pin,new crypto.X509Certificate(await fs.readFile(path.join(dir,'cert.pem'))).fingerprint256.replaceAll(':','').toLowerCase());pin=info.pin;}
  const q=new URLSearchParams({type:'tcp',security:tls?'tls':'none'});if(tls){q.set('sni','spicyvpn.test');q.set('pcs',pin);q.set('alpn','http/1.1');}
  const uri=protocol==='vmess'?'vmess://'+Buffer.from(JSON.stringify({v:'2',ps:'Edited',add:'127.0.0.1',port,id,scy:'auto',net:'tcp',tls:tls?'tls':'none',sni:tls?'spicyvpn.test':'',pcs:pin})).toString('base64'):`${protocol}://${protocol==='trojan'?password:id}@127.0.0.1:${port}?${q}${protocol==='vless'?'&encryption=none':''}`;
  const profile=parseLink(uri),url='https://www.gstatic.com/generate_204';
  const state=await engine.connect(profile,{mode:'local',systemProxy:false,localPort:await freePort()},{probeUrl:url,probeStatus:204,skipSystemProxy:true});
  dispatcher=new ProxyAgent('http://127.0.0.1:'+state.proxyPort);assert.equal((await fetch(url,{dispatcher,signal:AbortSignal.timeout(15000)})).status,204);
});
