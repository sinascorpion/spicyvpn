"""Fetch official stable desktop engines and verify GitHub asset digests."""
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]


def get(url):
    headers = {'User-Agent': 'SpicyVPN-Desktop'}
    if url.startswith('https://api.github.com/') and os.getenv('GH_TOKEN'):
        headers['Authorization'] = 'Bearer ' + os.environ['GH_TOKEN']
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=180) as response:
        return response.read()


def release(repo):
    value = json.loads(get(f'https://api.github.com/repos/{repo}/releases/latest'))
    if value['draft'] or value['prerelease']:
        raise ValueError('Only stable engines are permitted')
    return value


def payload(value, name):
    asset = next(item for item in value['assets'] if item['name'] == name)
    data = get(asset['browser_download_url'])
    digest = asset.get('digest')
    if not digest or digest != 'sha256:' + hashlib.sha256(data).hexdigest():
        raise ValueError('Engine asset checksum missing or mismatched: ' + name)
    return data


def unpack(data, destination, accepted):
    if data[:2] == b'PK':
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            entries = [(p.filename, archive.read(p)) for p in archive.infolist() if not p.is_dir() and Path(p.filename).name in accepted]
    else:
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            entries = [(p.name, archive.extractfile(p).read()) for p in archive if p.isfile() and Path(p.name).name in accepted]
    for name, content in entries:
        path = destination / Path(name).name
        path.write_bytes(content)
        path.chmod(0o755)
    return [Path(name).name for name, _ in entries]


def fetch_openconnect(target, system, arm):
    value = release('SagerNet/sing-box')
    version = value['tag_name'].removeprefix('v')
    os_name = {'Windows': 'windows', 'Linux': 'linux', 'Darwin': 'darwin'}[system]
    arch = 'arm64' if arm else 'amd64'
    extension = 'zip' if system == 'Windows' else 'tar.gz'
    binary = 'sing-box.exe' if system == 'Windows' else 'sing-box'
    unpack(payload(value, f'sing-box-{version}-{os_name}-{arch}.{extension}'), target, {binary})
    tags = subprocess.check_output([str(target / binary), 'version'], text=True, timeout=15)
    if 'with_openconnect' not in tags:
        raise ValueError('The sing-box release does not include OpenConnect')
    (target / 'SingBox_LICENSE.txt').write_bytes(get(f'https://raw.githubusercontent.com/SagerNet/sing-box/{value["tag_name"]}/LICENSE'))
    return value['tag_name']


def fetch_tor(target, system, arm):
    fingerprint = 'EF6E286DDA85EA2A4BA7DE684E2C6E8793298290'
    version = json.loads(get('https://aus1.torproject.org/torbrowser/update_3/release/downloads.json'))['version']
    if not re.fullmatch(r'\d+\.\d+(?:\.\d+)?', version):
        raise ValueError('Invalid stable Tor version')
    suffix = {'Windows':'windows-x86_64','Linux':'linux-aarch64' if arm else 'linux-x86_64',
              'Darwin':'macos-aarch64' if arm else 'macos-x86_64'}[system]
    url = f'https://dist.torproject.org/torbrowser/{version}/tor-expert-bundle-{suffix}-{version}.tar.gz'
    data = get(url)
    signature = get(url+'.asc')
    gpg = shutil.which('gpg')
    if not gpg and system == 'Windows':
        candidate = Path(os.environ.get('ProgramFiles',r'C:\Program Files')) / 'Git/usr/bin/gpg.exe'
        if candidate.is_file(): gpg = str(candidate)
    if not gpg: raise RuntimeError('GnuPG is required to verify Tor')
    with tempfile.TemporaryDirectory(prefix='spicy-tor-verify-') as tmp:
        directory=Path(tmp)
        bundle=directory/'bundle.tar.gz'
        sig=directory/'bundle.asc'
        bundle.write_bytes(data); sig.write_bytes(signature)
        home=directory/'gnupg';home.mkdir(mode=0o700)
        def gpg_path(value):
            # Git for Windows bundles the MSYS build of gpg.
            if system=='Windows' and 'git\\usr\\bin' in gpg.lower():
                drive=value.drive.rstrip(':').lower()
                return '/'+drive+value.as_posix()[2:]
            return str(value)
        cmd=[gpg,'--batch','--homedir',gpg_path(home)]
        # Fetch via HTTPS; Windows' bundled GnuPG may not have a working WKD
        # resolver. The downloaded key is accepted only at the pinned primary fingerprint.
        key=directory/'release-key.asc'
        key.write_bytes(get('https://openpgpkey.torproject.org/.well-known/openpgpkey/torproject.org/hu/kounek7zrdx745qydx6p59t9mqjpuhdf'))
        imported=subprocess.run(cmd+['--import',gpg_path(key)],capture_output=True,timeout=60)
        if imported.returncode:raise RuntimeError('Tor key import failed: '+imported.stderr.decode(errors='replace')[-500:])
        result=subprocess.run(cmd+['--status-fd','1','--verify',gpg_path(sig),gpg_path(bundle)],check=True,capture_output=True,text=True,timeout=60)
        valid=[line.split() for line in result.stdout.splitlines() if line.startswith('[GNUPG:] VALIDSIG ')]
        if not any(fingerprint in (fields[2], fields[-1]) for fields in valid):
            raise RuntimeError('Tor bundle was not signed by its pinned release key')
    ext='.exe' if system=='Windows' else ''
    extracted=unpack(data,target,{'tor'+ext,'lyrebird'+ext,'geoip','geoip6'})
    if not {'tor'+ext,'lyrebird'+ext,'geoip','geoip6'}.issubset(extracted):
        raise RuntimeError('Incomplete signed Tor bundle')
    return version


def fetch_firefox(target, system, arm):
    revision = 'dd90ff99e4e2aa3006154ef12a37e58cc0629689'
    source = 'https://github.com/armanlife/arman-vpn-client'
    with tempfile.TemporaryDirectory(prefix='spicy-firefox-build-') as tmp:
        subprocess.run(['git', 'init', '-q'], cwd=tmp, check=True)
        subprocess.run(['git', 'fetch', '--depth=1', source, revision], cwd=tmp, check=True)
        subprocess.run(['git', 'checkout', '--detach', revision], cwd=tmp, check=True)
        core = Path(tmp) / 'core'
        entry = core / 'cmd/arman-vpn-core/main.go'
        original = entry.read_text()
        start = original.index('func runConsole(')
        head, body = original[:start], original[start:]
        marker = '\tsignals := make(chan os.Signal, 1)'
        if body.count(marker) != 1:
            raise RuntimeError('Firefox private dashboard patch needs review')
        entry.write_text(head + body.replace(marker, '\td.RequireLocalToken()\n\tif os.Getenv("SPICY_FIREFOX_MANAGE") == "1" { d.Off() }\n' + marker))
        if system == 'Windows':
            file = core / 'internal/securefile/securefile.go'
            original = file.read_text()
            old = 'return os.Chmod(dir, 0o700)'
            if original.count(old) != 1:
                raise RuntimeError('Firefox Windows ACL patch needs review')
            file.write_text(original.replace(old, 'if runtime.GOOS == "windows" { return nil }\n\t' + old))
        env = dict(os.environ, GOOS={'Windows':'windows','Linux':'linux','Darwin':'darwin'}[system],
                   GOARCH='arm64' if arm else 'amd64', CGO_ENABLED='0')
        binary = target / ('arman-vpn-core.exe' if system == 'Windows' else 'arman-vpn-core')
        subprocess.run(['go', 'build', '-trimpath', '-ldflags=-s -w', '-o', str(binary), './cmd/arman-vpn-core'],
                       cwd=core, env=env, check=True)
        license_file = next((p for p in (Path(tmp)/'LICENSE', core/'LICENSE') if p.is_file()), None)
        if license_file is None:
            raise RuntimeError('Firefox source license missing')
        shutil.copyfile(license_file, target/'Firefox_LICENSE.txt')
    return revision[:12]


def main():
    target = Path(os.environ.get('SPICY_ENGINE_OUTPUT', str(ROOT/'engines'))).resolve()
    target.mkdir(parents=True,exist_ok=True)
    system = platform.system()
    arm = platform.machine().lower() in ('aarch64', 'arm64') and not (
        system == 'Darwin' and os.environ.get('SPICY_MAC_X64') == '1')
    if sys.argv[1:] == ['--openconnect-only']:
        print(fetch_openconnect(target, system, arm))
        return
    versions = {}
    versions['Firefox'] = fetch_firefox(target, system, arm)
    mihomo = release('MetaCubeX/mihomo')
    suffix = {'Windows': 'windows-arm64' if arm else 'windows-amd64-compatible', 'Linux': 'linux-arm64' if arm else 'linux-amd64-compatible', 'Darwin': 'darwin-arm64' if arm else 'darwin-amd64-compatible'}[system]
    name = f'mihomo-{suffix}-{mihomo["tag_name"]}.' + ('zip' if system == 'Windows' else 'gz')
    data = payload(mihomo, name)
    if system == 'Windows':
        extracted = unpack(data, target, {f'mihomo-{suffix}.exe', f'mihomo-{suffix}-{mihomo["tag_name"]}.exe', 'mihomo.exe'})
        if len(extracted) != 1:
            raise ValueError('Unexpected Mihomo archive layout')
        if extracted[0] != 'mihomo.exe':
            (target / extracted[0]).replace(target / 'mihomo.exe')
    else:
        (target / 'mihomo').write_bytes(gzip.decompress(data))
        (target / 'mihomo').chmod(0o755)
    versions['Mihomo'] = mihomo['tag_name']
    (target / 'Mihomo_LICENSE.txt').write_bytes(get(f'https://raw.githubusercontent.com/MetaCubeX/mihomo/{mihomo["tag_name"]}/LICENSE'))
    xray = release('XTLS/Xray-core')
    suffix = {'Windows': 'windows-arm64-v8a' if arm else 'windows-64', 'Linux': 'linux-arm64-v8a' if arm else 'linux-64', 'Darwin': 'macos-arm64-v8a' if arm else 'macos-64'}[system]
    unpack(payload(xray, f'Xray-{suffix}.zip'), target, {'xray', 'xray.exe', 'wintun.dll', 'geoip.dat', 'geosite.dat', 'LICENSE'})
    if (target / 'LICENSE').exists():
        (target / 'Xray_LICENSE.txt').write_bytes((target / 'LICENSE').read_bytes())
    versions['Xray'] = xray['tag_name']
    if not shutil.which('go'):
        raise RuntimeError('Go is required to build the shared Xray compatibility core')
    subprocess.run([sys.executable, str(Path(__file__).resolve().parents[2] / 'scripts/build_xray_compat.py'),
                    '--tag', xray['tag_name'], '--desktop-output',
                    str((target / ('xray.exe' if system == 'Windows' else 'xray')).resolve())], check=True)
    aether = release('CluvexStudio/Aether')
    suffix = {'Windows': 'windows-x86_64.zip', 'Linux': 'linux-aarch64-musl.tar.gz' if arm else 'linux-x86_64-musl.tar.gz', 'Darwin': 'macos-arm64.tar.gz' if arm else 'macos-x86_64.tar.gz'}[system]
    unpack(payload(aether, 'aether-' + suffix), target, {'aether', 'aether.exe', 'LICENSE'})
    (target / 'Aether_LICENSE.txt').write_bytes(get(f'https://raw.githubusercontent.com/CluvexStudio/Aether/{aether["tag_name"]}/LICENSE'))
    versions['Aether'] = aether['tag_name']
    versions['sing-box'] = fetch_openconnect(target, system, arm)
    if shutil.which('go'):
        ext = '.exe' if system == 'Windows' else ''
        goos = {'Windows': 'windows', 'Linux': 'linux', 'Darwin': 'darwin'}[system]
        goarch = 'arm64' if arm else 'amd64'
        env = dict(os.environ, GOOS=goos, GOARCH=goarch, CGO_ENABLED='0')
        dnstt_module = 'www.bamsoftware.com/git/dnstt.git@v1.20260501.0'
        downloaded = subprocess.check_output(['go', 'mod', 'download', '-json', dnstt_module], text=True)
        dnstt_src = Path(json.loads(downloaded)['Dir'])
        subprocess.run(['go', 'build', '-mod=readonly', '-trimpath', '-ldflags=-s -w',
                        '-o', str(target / ('dnstt-client' + ext)), './dnstt-client'],
                       cwd=dnstt_src, env=env, check=True)
        shutil.copyfile(dnstt_src / 'COPYING', target / 'DNSTT_LICENSE.txt')
        versions['DNSTT'] = dnstt_module.split('@', 1)[1]
        for name, repo in (('masterdns-client', 'masterking32/MasterDnsVPN'), ('stormdns-client', 'nullroute1970/StormDNS')):
            try:
                with tempfile.TemporaryDirectory(prefix=name + '-') as tmp:
                    stable=release(repo)
                    subprocess.run(['git', 'clone', '--depth', '1', '--branch',stable['tag_name'], f'https://github.com/{repo}.git', tmp], check=True)
                    subprocess.run(['go', 'build', '-trimpath', '-ldflags=-s -w', '-o', str(target / (name + ext)), './cmd/client'], cwd=tmp, env=env, check=True)
                    versions[name] = stable['tag_name']
            except Exception as err:
                print(f'Skipping optional {name} build: {err}', file=sys.stderr)
    # Optional Tor Expert Bundle (tor + lyrebird) and Psiphon client
    if shutil.which('go'):
        ext = '.exe' if system == 'Windows' else ''
        goos = {'Windows': 'windows', 'Linux': 'linux', 'Darwin': 'darwin'}[system]
        goarch = 'arm64' if arm else 'amd64'
        env = dict(os.environ, GOOS=goos, GOARCH=goarch, CGO_ENABLED='0')
        try:
            with tempfile.TemporaryDirectory(prefix='psiphon-') as tmp:
                subprocess.run(['git', 'clone', '--depth', '1', 'https://github.com/CluvexStudio/psiphon-tunnel-core.git', tmp], check=True)
                subprocess.run(['go', 'build', '-trimpath', '-ldflags=-s -w', '-o', str(target / ('psiphon-tunnel-core' + ext)), './ConsoleClient'], cwd=tmp, env=env, check=True)
                versions['Psiphon'] = subprocess.check_output(['git','rev-parse','HEAD'],cwd=tmp,text=True).strip()[:12]
        except Exception as err:
            print(f'Skipping optional psiphon-tunnel-core build: {err}', file=sys.stderr)
    versions['Tor'] = fetch_tor(target,system,arm)
    if system == 'Windows' and arm:
        versions['Aether architecture'] = 'x64 (Windows emulation)'
        versions['Tor architecture'] = 'x64 (Windows emulation)'
    for name in ('mihomo', 'xray', 'aether', 'sing-box', 'arman-vpn-core', 'dnstt-client',
                 'masterdns-client','stormdns-client','psiphon-tunnel-core','tor','lyrebird'):
        if not (target / (name + ('.exe' if system == 'Windows' else ''))).is_file():
            raise ValueError('Required engine missing: ' + name)
    (target / 'versions.json').write_text(json.dumps(versions, indent=2) + '\n')
    print(json.dumps(versions))


if __name__ == '__main__':
    main()
