const tls = require('node:tls');
const net = require('node:net');
const { createHash } = require('node:crypto');

async function fetchCertificateInfo(host, port, name) {
  if (!host || typeof host !== 'string' || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid TLS endpoint');
  const servername = name || host;
  return new Promise((resolve, reject) => {
    // This connection only retrieves public certificates, never account or
    // tunnel data. An untrusted result must be explicitly reviewed by the user.
    const socket = tls.connect({host, port, servername: net.isIP(servername) ? undefined : servername, rejectUnauthorized: false});
    const timer = setTimeout(() => socket.destroy(new Error('Certificate lookup timed out')), 8000);
    socket.once('close', () => clearTimeout(timer));
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      try {
        const peer=socket.getPeerCertificate(true);
        const chain=[],seen=new Set();
        let current=peer;
        while(current?.raw && chain.length<12) {
          const pin=createHash('sha256').update(current.raw).digest('hex');
          if(seen.has(pin))break;
          seen.add(pin);
          chain.push({pin,subject:current.subject?.CN||'',issuer:current.issuer?.CN||'',validTo:current.valid_to||''});
          current=current.issuerCertificate;
        }
        if(!chain.length)throw new Error('No peer certificate');
        const identityError=tls.checkServerIdentity(servername,peer);
        resolve({pin:chain[0].pin,verified:socket.authorized&&!identityError,
          reason:identityError?.message||socket.authorizationError||'',chain});
      }
      catch (error) { reject(error); }
      finally { socket.destroy(); }
    });
  });
}
async function fetchPin(host,port,name) {
  const info=await fetchCertificateInfo(host,port,name);
  if(!info.verified)throw new Error('Certificate verification failed: '+info.reason);
  return info.pin;
}
module.exports = { fetchPin, fetchCertificateInfo };
