const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { X509Certificate } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const execFileAsync = promisify(execFile);
const CONNECTION_NAME = 'SpicyVPN-IKEv2';

function validateIkev2(data) {
  if (!data || typeof data !== 'object') throw new Error('Invalid IKEv2 profile.');
  const server = String(data.server || '').trim();
  const username = String(data.username || '').trim();
  const password = String(data.password || '');
  if (!server) throw new Error('IKEv2 server address is required.');
  if (/[\r\n\0\s]/.test(server)) throw new Error('Invalid IKEv2 server address.');
  if (!username || !password) throw new Error('IKEv2 username and password are required.');
  if (/[\r\n\0]/.test(username) || /[\r\n\0]/.test(password)) throw new Error('Invalid IKEv2 credentials.');
  const remoteIdentity = data.remoteIdentity ? String(data.remoteIdentity).trim() : '';
  if (remoteIdentity && /[\r\n\0\s]/.test(remoteIdentity)) throw new Error('Invalid IKEv2 remote identity.');
  return {
    server,
    remoteIdentity: remoteIdentity || server,
    identity: data.identity ? String(data.identity).trim() : '',
    username,
    password,
    ca: data.ca ? String(data.ca).trim() : ''
  };
}

function parseCa(value) {
  if (!value) return null;
  try { return new X509Certificate(value.includes('-----BEGIN CERTIFICATE-----') ? value : Buffer.from(value,'base64')); }
  catch { throw new Error('Invalid IKEv2 CA certificate. Supply PEM or Base64 DER.'); }
}

function nmValue(value) { return String(value).replaceAll('\\','\\\\').replaceAll(',','\\,'); }

function ikev2HandoverSupported(versions) {
  const match=/^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(versions?.['sing-box']||''));
  return Boolean(match&&(Number(match[1])>1||(Number(match[1])===1&&Number(match[2])>=15)));
}

function buildIkev2Proxy(data,proxyPort) {
  const cfg=validateIkev2(data),ca=parseCa(cfg.ca);
  return {log:{level:'info'},inbounds:[{type:'mixed',tag:'local-proxy',listen:'127.0.0.1',listen_port:proxyPort}],
    outbounds:[{type:'direct',tag:'direct'}],endpoints:[{type:'ikev2-client',tag:'vpn',server:cfg.server,
      server_port:data.port||undefined,nat_traversal_port:data.natTraversalPort||undefined,
      username:cfg.username,password:cfg.password,local_id:cfg.identity||undefined,remote_id:cfg.remoteIdentity,
      certificate:ca?[ca.toString()]:undefined,system:false}],route:{final:'vpn',auto_detect_interface:true}};
}

function buildWindowsAddVpnScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$name = $env:SPICY_VPN_NAME",
    "$server = $env:SPICY_VPN_SERVER",
    "if (Get-VpnConnection -Name $name -ErrorAction SilentlyContinue) {",
    "  Remove-VpnConnection -Name $name -Force -PassThru | Out-Null",
    "}",
    "$eap = (New-EapConfiguration).EapConfigXmlStream",
    "Add-VpnConnection -Name $name -ServerAddress $server -TunnelType Ikev2 -AuthenticationMethod Eap -EapConfigXmlStream $eap -EncryptionLevel Required -RememberCredential:$false -Force | Out-Null",
    "Set-VpnConnection -Name $name -SplitTunneling $false -Force | Out-Null"
  ].join('; ');
}

function buildWindowsRemoveVpnScript() {
  return [
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$name = $env:SPICY_VPN_NAME",
    "if (Get-VpnConnection -Name $name -ErrorAction SilentlyContinue) {",
    "  Remove-VpnConnection -Name $name -Force -PassThru | Out-Null",
    "}"
  ].join('; ');
}

class Ikev2Controller {
  constructor(platform = process.platform, runner = execFileAsync) {
    this.platform = platform;
    this.runner = runner;
    this.active = false;
    this.caDirectory = null;
  }

  async connect(data, signal) {
    const cfg = validateIkev2(data);
    const ca = parseCa(cfg.ca);
    if (this.platform === 'win32') {
      const env = {
        ...process.env,
        SPICY_VPN_NAME: CONNECTION_NAME,
        // Windows RAS validates the server TLS certificate against ServerAddress.
        SPICY_VPN_SERVER: cfg.remoteIdentity || cfg.server
      };
      if (ca) {
        // Never install a CA silently in the system trust store.
        const fingerprint = ca.fingerprint.replaceAll(':','');
        const check = await this.runner('powershell.exe',['-NoProfile','-NonInteractive','-Command',
          "if (-not (Get-ChildItem Cert:\\CurrentUser\\Root,Cert:\\LocalMachine\\Root | Where-Object Thumbprint -eq $env:SPICY_VPN_CA_SHA1)) { throw 'IKEv2 CA is not in the Windows trusted root store' }"],
          {env:{...env,SPICY_VPN_CA_SHA1:fingerprint},windowsHide:true,timeout:10000,signal});
        void check;
      }
      await this.runner('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command', buildWindowsAddVpnScript()
      ], { env, windowsHide: true, timeout: 15000, signal });

      try {
        await this.runner('rasdial.exe', [CONNECTION_NAME, cfg.username, cfg.password], {
          windowsHide: true, timeout: 30000, signal
        });
      } catch (err) {
        await this.disconnect().catch(() => {});
        const detail = (err.stdout || err.stderr || err.message || '').toString().trim();
        throw new Error(`Windows IKEv2 connection failed: ${detail.slice(0, 300)}`);
      }
      this.active = true;
      return { engine: 'ikev2', interface: CONNECTION_NAME };
    }

    if (this.platform === 'linux') {
      try {
        await this.runner('nmcli', ['--version'], { timeout: 5000, signal });
      } catch {
        throw new Error('Linux IKEv2 requires NetworkManager (nmcli) with strongSwan plugin.');
      }
      await this.disconnect().catch(() => {});
      const fields = {address:cfg.server,method:'eap',user:cfg.username,virtual:'yes',encap:'yes',proposal:'no',
        'remote-identity':cfg.remoteIdentity};
      if(cfg.identity)fields['local-identity']=cfg.identity;
      if(ca) {
        this.caDirectory=await fs.mkdtemp(path.join(os.tmpdir(),'spicy-ikev2-ca-'));
        const file=path.join(this.caDirectory,'ca.pem');
        await fs.writeFile(file,ca.toString(),{mode:0o600});
        fields.certificate=file;
      }
      const args = [
        'connection', 'add', 'type', 'vpn', 'ifname', '*',
        'con-name', CONNECTION_NAME, 'vpn-type', 'strongswan',
        'vpn.data', Object.entries(fields).map(([key,value])=>`${key}=${nmValue(value)}`).join(','),
        'vpn.secrets', `password=${nmValue(cfg.password)}`
      ];
      try {
        await this.runner('nmcli', args, { timeout: 15000, signal });
        await this.runner('nmcli', ['connection', 'up', CONNECTION_NAME], { timeout: 30000, signal });
      } catch (err) {
        await this.disconnect().catch(() => {});
        throw new Error(`Linux IKEv2 connection failed: ${(err.stderr || err.message || '').toString().slice(0, 300)}`);
      }
      this.active = true;
      return { engine: 'ikev2', interface: CONNECTION_NAME };
    }

    if (this.platform === 'darwin') {
      try {
        await this.runner('scutil', ['--nc', 'start', CONNECTION_NAME, '--user', cfg.username, '--password', cfg.password], { timeout: 30000, signal });
        // scutil start returns before IKE authentication completes.
        const deadline=Date.now()+30000;
        let connected=false;
        while(Date.now()<deadline) {
          const result=await this.runner('scutil',['--nc','status',CONNECTION_NAME],{timeout:5000,signal});
          if(String(result.stdout).split(/\r?\n/)[0].trim()==='Connected'){connected=true;break;}
          await delay(500,undefined,{signal});
        }
        if(!connected)throw new Error('IKEv2 did not reach Connected state.');
      } catch (err) {
        await this.disconnect().catch(()=>{});
        const detail = (err.stderr || err.stdout || err.message || '').toString().trim();
        throw new Error(`macOS IKEv2 requires a system VPN profile named "${CONNECTION_NAME}" (or .mobileconfig). Details: ${detail.slice(0, 240)}`);
      }
      this.active = true;
      return { engine: 'ikev2', interface: CONNECTION_NAME };
    }

    throw new Error(`Native system-wide IKEv2 is not yet automated on ${this.platform}.`);
  }

  async disconnect() {
    if (this.platform === 'win32') {
      await this.runner('rasdial.exe', [CONNECTION_NAME, '/DISCONNECT'], { windowsHide: true, timeout: 10000 }).catch(() => {});
      await this.runner('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command', buildWindowsRemoveVpnScript()
      ], { env: { ...process.env, SPICY_VPN_NAME: CONNECTION_NAME }, windowsHide: true, timeout: 10000 }).catch(() => {});
    } else if (this.platform === 'linux') {
      await this.runner('nmcli', ['connection', 'down', CONNECTION_NAME], { timeout: 10000 }).catch(() => {});
      await this.runner('nmcli', ['connection', 'delete', CONNECTION_NAME], { timeout: 10000 }).catch(() => {});
      if(this.caDirectory){await fs.rm(this.caDirectory,{recursive:true,force:true});this.caDirectory=null;}
    } else if (this.platform === 'darwin') {
      await this.runner('scutil', ['--nc', 'stop', CONNECTION_NAME], { timeout: 10000 }).catch(() => {});
    }
    this.active = false;
  }
}

module.exports = {
  CONNECTION_NAME,
  validateIkev2,
  buildWindowsAddVpnScript,
  buildWindowsRemoveVpnScript,
  buildIkev2Proxy,
  ikev2HandoverSupported,
  Ikev2Controller
};
