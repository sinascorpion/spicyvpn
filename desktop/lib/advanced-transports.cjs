const fs = require('node:fs/promises');
const path = require('node:path');

const VALID_WARP_MODES = ['off', 'before', 'after'];
const VALID_CHAIN_MODES = ['off', 'only', 'after'];
const VALID_TOR_BRIDGES = ['none', 'obfs4', 'meek_lite', 'webtunnel', 'snowflake'];

function normalizeAdvancedSettings(settings = {}) {
  const warpMode = VALID_WARP_MODES.includes(settings.warpMode) ? settings.warpMode : 'off';
  const psiphonMode = VALID_CHAIN_MODES.includes(settings.psiphonMode) ? settings.psiphonMode : 'off';
  const torMode = VALID_CHAIN_MODES.includes(settings.torMode) ? settings.torMode : 'off';
  const torBridge = VALID_TOR_BRIDGES.includes(settings.torBridge) ? settings.torBridge : 'none';
  const psiphonCountry = typeof settings.psiphonCountry === 'string' && /^[A-Z]{2}$/.test(settings.psiphonCountry.trim().toUpperCase())
    ? settings.psiphonCountry.trim().toUpperCase()
    : '';
  return {
    warpMode,
    psiphonMode,
    psiphonCountry,
    torMode,
    torCountry: typeof settings.torCountry === 'string' && /^[A-Z]{2}$/.test(settings.torCountry.toUpperCase()) ? settings.torCountry.toUpperCase() : '',
    torBridge,
    torBridgesText: typeof settings.torBridgesText === 'string' ? settings.torBridgesText.trim() : ''
  };
}

function buildWarpArgs(port) {
  return ['--bind', `127.0.0.1:${port}`, '--protocol', 'wg', '--scan', 'balanced', '--ip', 'v4', '--tls-verify'];
}

async function preparePsiphonConfig(runDir, socksPort, options = {}) {
  const configFile = path.join(runDir, 'psiphon.json');
  const dataDir = options.dataDir || path.join(runDir, 'psiphon-data');
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const cfg = {
    PropagationChannelId: 'FFFFFFFFFFFFFFFF',
    SponsorId: 'FFFFFFFFFFFFFFFF',
    ClientVersion: '1',
    DataRootDirectory: dataDir,
    LocalSocksProxyPort: socksPort,
    EstablishTunnelTimeoutSeconds: 45,
    RemoteServerListURLs: [{ URL: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLy9wc2lwaG9uL3dlYi9tanI0LXAyM3ItcHV3bC9zZXJ2ZXJfbGlzdF9jb21wcmVzc2Vk' }],
    RemoteServerListSignaturePublicKey: 'MIICIDANBgkqhkiG9w0BAQEFAAOCAg0AMIICCAKCAgEAt7Ls+/39r+T6zNW7GiVpJfzq/xvL9SBH5rIFnk0RXYEYavax3WS6HOD35eTAqn8AniOwiH+DOkvgSKF2caqk/y1dfq47Pdymtwzp9ikpB1C5OfAysXzBiwVJlCdajBKvBZDerV1cMvRzCKvKwRmvDmHgphQQ7WfXIGbRbmmk6opMBh3roE42KcotLFtqp0RRwLtcBRNtCdsrVsjiI1Lqz/lH+T61sGjSjQ3CHMuZYSQJZo/KrvzgQXpkaCTdbObxHqb6/+i1qaVOfEsvjoiyzTxJADvSytVtcTjijhPEV6XskJVHE1Zgl+7rATr/pDQkw6DPCNBS1+Y6fy7GstZALQXwEDN/qhQI9kWkHijT8ns+i1vGg00Mk/6J75arLhqcodWsdeG/M/moWgqQAnlZAGVtJI1OgeF5fsPpXu4kctOfuZlGjVZXQNW34aOzm8r8S0eVZitPlbhcPiR4gT/aSMz/wd8lZlzZYsje/Jr8u/YtlwjjreZrGRmG8KMOzukV3lLmMppXFMvl4bxv6YFEmIuTsOhbLTwFgh7KYNjodLj/LsqRVfwz31PgWQFTEPICV7GCvgVlPRxnofqKSjgTWI4mxDhBpVcATvaoBl1L/6WLbFvBsoAUBItWwctO2xalKxF5szhGm8lccoc5MZr8kfE0uxMgsxz4er68iCID+rsCAQM='
  };
  if (options.country) cfg.EgressRegion = options.country;
  if (options.upstreamSocksPort) cfg.UpstreamProxyUrl = `socks5://127.0.0.1:${options.upstreamSocksPort}`;
  await fs.writeFile(configFile, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  return { binary: 'psiphon-tunnel-core', args: ['-config', configFile] };
}

async function prepareTorConfig(runDir, enginesDir, socksPort, options = {}) {
  const dataDir = path.join(runDir, 'tor-data');
  await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const lines = [
    `DataDirectory "${dataDir.replace(/\\/g, '/')}"`,
    `SocksPort 127.0.0.1:${socksPort}`,
    'AvoidDiskWrites 1',
    'ClientOnly 1',
    'Log notice stdout'
  ];
  if (options.country) {
    if (!/^[A-Z]{2}$/.test(options.country)) throw new Error('Invalid Tor exit country.');
    lines.push(`GeoIPFile "${path.join(enginesDir, 'geoip').replace(/\\/g, '/')}"`,
      `GeoIPv6File "${path.join(enginesDir, 'geoip6').replace(/\\/g, '/')}"`,
      `ExitNodes {${options.country.toLowerCase()}}`, 'StrictNodes 1');
  }
  if (options.upstreamSocksPort) {
    lines.push(`Socks5Proxy 127.0.0.1:${options.upstreamSocksPort}`);
  }
  const bridgeType = options.bridgeType || 'none';
  if (bridgeType !== 'none') {
    const ext = process.platform === 'win32' ? '.exe' : '';
    const lyrebird = path.join(enginesDir, `lyrebird${ext}`);
    lines.push('UseBridges 1');
    const executable = lyrebird.replace(/\\/g, '/');
    let command = executable;
    if (/\s/.test(command)) {
      const local = path.join(runDir, `lyrebird${ext}`);
      await fs.copyFile(lyrebird, local);
      if (process.platform !== 'win32') await fs.chmod(local, 0o700);
      command = `./lyrebird${ext}`;
    }
    lines.push(`ClientTransportPlugin ${bridgeType} exec ${command}`);
    let customLines = (options.bridgesText || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('#'));
    if (!customLines.length) {
      const defaults = JSON.parse(await fs.readFile(path.join(__dirname, '../assets/tor_pt_config.json'), 'utf8'));
      customLines = (defaults.bridges[bridgeType === 'meek_lite' ? 'meek' : bridgeType] || []).slice(0, 8);
    }
    if (!customLines.length || customLines.some(line => !line.replace(/^Bridge /, '').startsWith(bridgeType + ' '))) {
      throw new Error('No matching Tor bridges configured.');
    }
    for (const line of customLines) {
      lines.push(line.startsWith('Bridge ') ? line : `Bridge ${line}`);
    }
  }
  const torrc = path.join(runDir, 'torrc');
  await fs.writeFile(torrc, lines.join('\n') + '\n', { mode: 0o600 });
  return { binary: 'tor', args: ['-f', torrc] };
}

module.exports = {
  normalizeAdvancedSettings,
  buildWarpArgs,
  preparePsiphonConfig,
  prepareTorConfig
};
