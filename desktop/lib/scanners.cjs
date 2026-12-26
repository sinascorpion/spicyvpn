const net = require('node:net');
const tls = require('node:tls');
const dgram = require('node:dgram');
const { fetch } = require('undici');

function expandTargets(rawText, maxCount = 512) {
  const lines = String(rawText || '').split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const item of lines) {
    if (out.length >= maxCount) break;
    const cidr = item.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/);
    if (cidr) {
      const parts = cidr[1].split('.').map(Number);
      const prefix = Number(cidr[2]);
      if (parts.some(n => n < 0 || n > 255) || prefix < 16 || prefix > 32) continue;
      const base = ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
      const hostBits = 32 - prefix;
      const count = Math.min(1 << hostBits, maxCount - out.length);
      const mask = hostBits === 32 ? 0 : (~((1 << hostBits) - 1)) >>> 0;
      const start = (base & mask) >>> 0;
      for (let i = 0; i < count; i++) {
        const ip = (start + i) >>> 0;
        out.push(`${(ip >>> 24) & 255}.${(ip >>> 16) & 255}.${(ip >>> 8) & 255}.${ip & 255}`);
      }
    } else {
      out.push(item);
    }
  }
  return [...new Set(out)].slice(0, maxCount);
}

// Minimal DNS A-query for google.com
const DNS_QUERY = Buffer.from('12340100000100000000000006676f6f676c6503636f6d0000010001', 'hex');

async function testDnsServer(server, timeoutMs = 2500) {
  const s = String(server || '').trim();
  if (!s) return { server: s, ms: -1 };
  const started = Date.now();
  try {
    if (/^https(\+local)?:\/\//i.test(s)) {
      const url = s.replace(/^https\+local:\/\//i, 'https://');
      const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}name=google.com&type=A`, {
        headers: { accept: 'application/dns-json' },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (res.status < 500) return { server: s, ms: Date.now() - started };
      return { server: s, ms: -1 };
    }
    if (/^tls:\/\//i.test(s)) {
      const hostPort = s.replace(/^tls:\/\//i, '').split('/')[0];
      const [host, p] = hostPort.split(':');
      const port = Number(p || 853);
      return await new Promise(resolve => {
        const sock = tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false, timeout: timeoutMs }, () => {
          const ms = Date.now() - started;
          sock.destroy();
          resolve({ server: s, ms });
        });
        sock.once('error', () => { sock.destroy(); resolve({ server: s, ms: -1 }); });
        sock.once('timeout', () => { sock.destroy(); resolve({ server: s, ms: -1 }); });
      });
    }
    if (/^tcp:\/\//i.test(s)) {
      const hostPort = s.replace(/^tcp:\/\//i, '').split('/')[0];
      const [host, p] = hostPort.split(':');
      const port = Number(p || 53);
      return await new Promise(resolve => {
        const sock = net.connect({ host, port, timeout: timeoutMs }, () => {
          const ms = Date.now() - started;
          sock.destroy();
          resolve({ server: s, ms });
        });
        sock.once('error', () => { sock.destroy(); resolve({ server: s, ms: -1 }); });
        sock.once('timeout', () => { sock.destroy(); resolve({ server: s, ms: -1 }); });
      });
    }
    // Plain IP or udp://host:port
    const clean = s.replace(/^udp:\/\//i, '').split(',')[0].trim();
    const [host, p] = clean.split(':');
    const port = Number(p || 53);
    return await new Promise(resolve => {
      const sock = dgram.createSocket(net.isIP(host) === 6 ? 'udp6' : 'udp4');
      let done = false;
      const finish = ms => { if (done) return; done = true; clearTimeout(timer); try { sock.close(); } catch {} resolve({ server: s, ms }); };
      const timer = setTimeout(() => finish(-1), timeoutMs);
      sock.once('message', () => finish(Date.now() - started));
      sock.once('error', () => finish(-1));
      sock.send(DNS_QUERY, port, host, err => { if (err) finish(-1); });
    });
  } catch {
    return { server: s, ms: -1 };
  }
}

async function scanDnsList(rawText, timeoutMs = 2500) {
  const targets = expandTargets(rawText, 256);
  const results = [];
  let idx = 0;
  const worker = async () => {
    while (idx < targets.length) {
      const t = targets[idx++];
      results.push(await testDnsServer(t, timeoutMs));
    }
  };
  await Promise.all(Array.from({ length: Math.min(12, targets.length || 1) }, worker));
  results.sort((a, b) => (a.ms < 0 ? 1e9 : a.ms) - (b.ms < 0 ? 1e9 : b.ms));
  return results;
}

async function scanIpList({ targets, sni = 'www.akamai.com', port = 443, threads = 16, timeout = 1500 }) {
  const ips = expandTargets(targets, 256);
  const p = Math.max(1, Math.min(65535, Number(port) || 443));
  const concurrency = Math.max(1, Math.min(32, Number(threads) || 16));
  const to = Math.max(500, Math.min(15000, Number(timeout) || 1500));
  const results = [];
  let idx = 0;
  const worker = async () => {
    while (idx < ips.length) {
      const ip = ips[idx++];
      const started = Date.now();
      const ms = await new Promise(resolve => {
        const sock = tls.connect({ host: ip, port: p, servername: sni || undefined, rejectUnauthorized: false, timeout: to }, () => {
          const elapsed = Date.now() - started;
          sock.destroy();
          resolve(elapsed);
        });
        sock.once('error', () => { sock.destroy(); resolve(-1); });
        sock.once('timeout', () => { sock.destroy(); resolve(-1); });
      });
      if (ms >= 0) results.push({ ip, ms });
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, ips.length || 1) }, worker));
  results.sort((a, b) => a.ms - b.ms);
  return { total: ips.length, results };
}

module.exports = { expandTargets, testDnsServer, scanDnsList, scanIpList };
