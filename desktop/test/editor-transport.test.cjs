const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLink } = require('../lib/profiles.cjs');

for (const protocol of ['vless', 'trojan']) {
  test(protocol + ' preserves TLS fields and HTTP upgrade transport', () => {
    const p = parseLink(protocol + '://credential@example.com:443?security=tls&type=httpupgrade&host=front.example&path=%2Fa&ech=config&vcn=example.com&pcs=pin&alpn=h2%2Chttp%2F1.1');
    const stream = p.data.streamSettings;
    assert.deepEqual(stream.httpupgradeSettings, {host: 'front.example', path: '/a'});
    assert.deepEqual(stream.tlsSettings.alpn, ['h2', 'http/1.1']);
    assert.equal(stream.tlsSettings.echConfigList, 'config');
    assert.equal(stream.tlsSettings.verifyPeerCertByName, 'example.com');
    assert.equal(stream.tlsSettings.pinnedPeerCertSha256, 'pin');
  });
}
test('VMess preserves gRPC authority, mode and TLS fields', () => {
  const raw = {add:'example.com',port:'443',id:'test',net:'grpc',tls:'tls',host:'authority',path:'service',mode:'multi',ech:'config',vcn:'example.com',pcs:'pin'};
  const stream = parseLink('vmess://' + Buffer.from(JSON.stringify(raw)).toString('base64')).data.streamSettings;
  assert.deepEqual(stream.grpcSettings, {serviceName:'service',authority:'authority',multiMode:true});
  assert.equal(stream.tlsSettings.echConfigList,'config');
});

test('VMess preserves XHTTP extra, final mask and unicode names',()=>{
  const raw={ps:'Test \u0641\u0627\u0631\u0633\u06cc',add:'2001:db8::1',port:443,id:'test',net:'xhttp',tls:'tls',mode:'stream-up',extra:'{"headers":{"User-Agent":"SpicyVPN"}}',fm:'{"tcp":[{"type":"fragment","settings":{"packets":"tlshello","lengths":["1","104"]}}]}' };
  const p=parseLink('vmess://'+Buffer.from(JSON.stringify(raw)).toString('base64'));
  assert.equal(p.name,raw.ps);assert.equal(p.data.settings.vnext[0].address,raw.add);
  assert.deepEqual(p.data.streamSettings.xhttpSettings.extra,JSON.parse(raw.extra));assert.deepEqual(p.data.streamSettings.finalmask,JSON.parse(raw.fm));
});

test('Shadowsocks preserves native Xray stream without confusing it with SIP002 plugins',()=>{
  const uri='ss://YWVzLTEyOC1nY206cGFzcw@example.com:443?security=tls&type=ws&host=front.example&path=%2Fws&pcs=pin&alpn=h2';
  const p=parseLink(uri);assert.equal(p.engine,'xray');assert.equal(p.data.streamSettings.wsSettings.path,'/ws');assert.equal(p.data.streamSettings.tlsSettings.pinnedPeerCertSha256,'pin');
  assert.throws(()=>parseLink(uri+'&plugin='+encodeURIComponent('simple-obfs;obfs=http')),/not both/);
  const plugin=parseLink('ss://YWVzLTEyOC1nY206cGFzcw@example.com:443?plugin='+encodeURIComponent('v2ray-plugin;mode=websocket;host=example.com;path=/ws;tls=0;mux=0'));
  assert.equal(plugin.engine,'mihomo');assert.equal(plugin.data['plugin-opts'].tls,false);assert.equal(plugin.data['plugin-opts'].mux,false);
});
