const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {SwitchableEngine}=require('../../lib/switchable-engine.cjs');
const {freePort}=require('../../lib/engine.cjs');
const {parseInput}=require('../../lib/profiles.cjs');
const {fetch,ProxyAgent}=require('undici');

test('Aether H2 and WireGuard switch through one live local proxy',{
  skip:!process.env.SPICY_AETHER_HANDOVER_ENGINES,timeout:300000
},async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-aether-handover-'));
  const engine=new SwitchableEngine(dir,path.resolve(process.env.SPICY_AETHER_HANDOVER_ENGINES));
  const agents=[];
  t.after(async()=>{
    for(const a of agents)await a.destroy().catch(()=>{});
    await engine.disconnect();
    await fs.rm(dir,{recursive:true,force:true});
  });
  const settings={mode:'local',systemProxy:false,localPort:await freePort()};
  const url='https://example.com/';
  let port;
  for(const protocol of ['h2','wg']){
    const [profile]=parseInput('aether://?protocol='+protocol+'&scan=balanced&ip=v4');
    const state=await engine.connect(profile,settings,{probeUrl:url,probeStatus:200});
    if(port)assert.equal(state.proxyPort,port);else port=state.proxyPort;
    const agent=new ProxyAgent('http://127.0.0.1:'+port);agents.push(agent);
    const response=await fetch(url,{dispatcher:agent,signal:AbortSignal.timeout(20000)});
    assert.equal(response.status,200);assert.match(await response.text(),/Example Domain/);
  }
});
