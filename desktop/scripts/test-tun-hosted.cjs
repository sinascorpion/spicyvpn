const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const assert = require('node:assert/strict');
const { Engine } = require('../lib/engine.cjs');
const { parseInput } = require('../lib/profiles.cjs');

const exec = promisify(execFile);
const target = '198.51.100.10';
const probeUrl = 'http://' + target + '/tun-smoke';
const directUrl = 'https://raw.githubusercontent.com/github/gitignore/main/Global/VisualStudioCode.gitignore';
const responseText = 'spicyvpn-hosted-tun';
const listen = server => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const close = server => new Promise(resolve => server.close(resolve));

(async () => {
  if (process.env.GITHUB_ACTIONS !== 'true' || !['darwin', 'win32'].includes(process.platform)) {
    throw new Error('This fixture changes routes only on disposable GitHub-hosted runners.');
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'spicy-hosted-tun-'));
  const sockets = new Set();
  let hops = 0;
  const origin = http.createServer((request, response) => {
    if (request.url !== '/tun-smoke') {
      response.writeHead(404).end();
      return;
    }
    hops++;
    response.writeHead(200, { 'content-type': 'text/plain' }).end(responseText);
  });
  const proxy = http.createServer((request, response) => {
    if (new URL(request.url, 'http://' + request.headers.host).href !== probeUrl) {
      response.writeHead(403).end();
      return;
    }
    const outgoing = http.get({ host: '127.0.0.1', port: origin.address().port, path: '/tun-smoke' }, result => {
      response.writeHead(result.statusCode, result.headers);
      result.pipe(response);
    });
    outgoing.on('error', () => response.destroy());
  });
  proxy.on('connect', (request, socket, head) => {
    if (request.url !== target + ':80') {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const outgoing = net.connect({ port: origin.address().port, host: '127.0.0.1' }, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) outgoing.write(head);
      socket.pipe(outgoing);
      outgoing.pipe(socket);
    });
    outgoing.on('error', () => socket.destroy());
    socket.on('close', () => outgoing.destroy());
  });
  for (const server of [origin, proxy]) {
    server.on('connection', socket => {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => sockets.delete(socket));
    });
  }

  const engine = new Engine(directory, path.resolve(__dirname, '../engines'));
  engine.on('log', line => process.stderr.write(line));
  const curl = process.platform === 'win32' ? 'C:/Windows/System32/curl.exe' : '/usr/bin/curl';
  const request = async (url, args = []) => (await exec(curl, [
    '--ipv4', '--noproxy', '*', '--silent', '--show-error', '--max-time', '20', ...args, url,
  ], { timeout: 25000, windowsHide: true })).stdout.trim();
  const checkDirect = () => request(directUrl, [
    '--output', process.platform === 'win32' ? 'NUL' : '/dev/null', '--write-out', '%{http_code}',
  ]);
  try {
    await listen(origin);
    await listen(proxy);
    assert.equal(await checkDirect(), '200', 'Direct networking must work before enabling TUN');
    const [profile] = parseInput('http://fixture:fixture@127.0.0.1:' + proxy.address().port + '#TUN');
    const fixtureStats = { connects: 0, requests: 0 };
    proxy.on('connect', request => { if (request.url.startsWith(target)) { fixtureStats.connects++; console.log('Fixture CONNECT ' + request.url); } });
    origin.on('request', () => { fixtureStats.requests++; });
    await engine.connect(profile, {
      mode: 'tun', systemProxy: false,
      processes: ['Runner.Worker', 'Runner.Listener', 'Runner.Worker.exe', 'Runner.Listener.exe'],
      processMode: 'bypass',
    }, { skipSystemProxy: true, probeUrl, probeStatus: 200 }).catch(error => {
      console.error('Engine probe fixture activity:', fixtureStats);
      throw error;
    });
    assert(hops > 0, 'The engine probe must reach the fixture origin');
    const before = hops;
    assert.equal(await request(probeUrl), responseText);
    assert(hops > before, 'Ordinary curl traffic must pass through the tunnel to the fixture origin');
    await engine.disconnect();
    assert.equal(await checkDirect(), '200', 'Direct networking must work after TUN cleanup');
    console.log('Real ' + process.platform + ' TUN and route restoration passed.');
  } finally {
    try {
      await engine.disconnect();
    } finally {
      for (const socket of sockets) socket.destroy();
      await Promise.all([close(proxy), close(origin)]);
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
