const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFile } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { aetherArgs } = require('../../lib/engine.cjs');

for (const protocol of ['h2', 'h3', 'wg', 'mim']) test('Aether ' + protocol + ' serves HTTPS over loopback SOCKS', {
  skip: !process.env.SPICY_AETHER_LIVE_BIN, timeout: 100000
}, async t => {
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const args = aetherArgs({ protocol }, port);
  if (protocol !== 'wg') assert(args.includes('--tls-verify'));
  const child = spawn(process.env.SPICY_AETHER_LIVE_BIN, args, {
    stdio: 'ignore', windowsHide: true
  });
  const done = once(child, 'exit');
  t.after(async () => { child.kill(); await done; });
  await once(child, 'spawn');
  for (let attempt = 0; attempt < 7; attempt++) {
    await delay(2000);
    assert.equal(child.exitCode, null, 'Aether stopped before the probe');
    const result = await promisify(execFile)('curl', [
      '-q', '--noproxy', '', '--socks5-hostname', '127.0.0.1:' + port,
      '--max-time', '10', '-fsS', 'https://example.com/'
    ], { windowsHide: true }).catch(() => null);
    if (result?.stdout.includes('Example Domain')) return;
  }
  assert.fail('No HTTPS response through Aether ' + protocol);
});
