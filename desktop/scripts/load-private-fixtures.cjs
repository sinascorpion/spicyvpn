const fs = require('node:fs');
const path = require('node:path');
const directory = path.join(process.env.RUNNER_TEMP, 'spicy-private-fixtures');
fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
const fixtures = JSON.parse(Buffer.from(process.env.SPICY_FIXTURES, 'base64').toString('utf8'));
for (const [name, data] of Object.entries(fixtures)) {
  if (!/^[a-zA-Z0-9_.-]+\.(conf|ovpn)$/.test(name)) throw new Error('Invalid fixture filename');
  fs.writeFileSync(path.join(directory, name), Buffer.from(data, 'base64'), { mode: 0o600 });
}
