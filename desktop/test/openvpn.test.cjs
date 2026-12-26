const test = require('node:test');
const assert = require('node:assert/strict');
const { parseInput } = require('../lib/profiles.cjs');
const base = 'client\nremote example.com 1194\nauth-user-pass\n<ca>\nCERT\n</ca>\n';
test('OpenVPN TCP and UDP imports preserve authentication and TLS key blocks', () => {
  for (const proto of ['tcp-client', 'udp']) {
    const [p] = parseInput(base + `proto ${proto}\ncipher AES-256-CBC\nauth SHA512\nkey-direction 1\n<tls-auth>\nKEY\n</tls-auth>`);
    assert.equal(p.data.proto, proto.startsWith('tcp') ? 'tcp' : 'udp');
    assert.equal(p.requiresCredentials, true);
    assert.equal(p.data['tls-auth'], 'KEY\n');
    assert.equal(p.data.auth, 'SHA512');
  }
});
test('OpenVPN executable directives are rejected', () => {
  assert.throws(() => parseInput(base + 'up malicious-script'), /not permitted/);
});
