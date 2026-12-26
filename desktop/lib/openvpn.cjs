function parseOpenVpn(text) {
  const blocks = {};
  const source = text.replace(/<(ca|cert|key|tls-auth|tls-crypt|tls-crypt-v2)>\s*([\s\S]*?)<\/\1>/g, (_all, key, value) => { blocks[key] = value.trim() + '\n'; return ''; });
  const options = source.split(/\r?\n/).map(line => line.trim()).filter(line => line && !/^[#;]/.test(line)).map(line => line.split(/\s+/));
  const get = key => options.find(row => row[0] === key)?.slice(1);
  const remotes = options.filter(row => row[0] === 'remote');
  if (remotes.length !== 1) throw new Error('OpenVPN imports require exactly one remote.');
  const remote = remotes[0];
  const proto = remote[3] || get('proto')?.[0] || 'udp';
  if (!['udp', 'udp4', 'tcp', 'tcp-client', 'tcp4-client'].includes(proto)) throw new Error('Unsupported OpenVPN transport.');
  if (!blocks.ca) throw new Error('OpenVPN requires an inline CA certificate.');
  for (const key of ['up', 'down', 'plugin', 'script-security', 'config', 'management']) if (get(key)) throw new Error('Executable OpenVPN directives are not permitted.');
  const data = { type: 'openvpn', server: remote[1], port: Number(remote[2] || 1194), proto: proto.startsWith('tcp') ? 'tcp' : 'udp', udp: true, ...blocks };
  if (!data.server || !Number.isInteger(data.port) || data.port < 1 || data.port > 65535) throw new Error('Invalid OpenVPN remote.');
  for (const key of ['cipher', 'auth', 'key-direction', 'dev', 'comp-lzo']) if (get(key)) data[key] = get(key)[0];
  if (get('data-ciphers')) data['data-ciphers'] = get('data-ciphers')[0].split(':');
  if (get('tun-mtu')) data.mtu = Number(get('tun-mtu')[0]);
  return { data, requiresCredentials: Boolean(get('auth-user-pass')) };
}
module.exports = { parseOpenVpn };
