"""Build official stable Xray plus PattNG's legacy cipher-name mapping."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import zipfile
import urllib.error
from update_mihomo import fetch, ROOT
from patch_finalmask import patch as patch_finalmask


def run(args, cwd, env):
    subprocess.run(args, cwd=cwd, env=env, check=True)


def patch_revision():
    root = Path(__file__).parent
    files = [Path(__file__), root / "patch_finalmask.py", *sorted((root / "patches").glob("*.go"))]
    return hashlib.sha256(b"".join(path.read_bytes() for path in files)).hexdigest()


def patch_cipher_mapping(file):
    code = file.read_text()
    anchor = "\t\tfor _, s := range tls.CipherSuites() {\n\t\t\tid[s.Name] = s.ID\n\t\t}"
    legacy = "\t\tfor _, s := range tls.InsecureCipherSuites() {\n\t\t\tid[s.Name] = s.ID\n\t\t}"
    if code.count(anchor) != 1:
        raise RuntimeError("Upstream TLS mapping changed; review compatibility patch")
    if legacy in code:
        print("Using stable Xray's native legacy cipher-name mapping")
        return
    file.chmod(stat.S_IREAD | stat.S_IWRITE)
    file.write_text(code.replace(anchor, anchor + "\n" + legacy, 1))


def patch_legacy_outbound(core):
    file = core / "infra/conf/xray.go"
    code = file.read_text()
    if "LegacyMux" not in code:
        return
    anchor = "func (c *OutboundDetourConfig) Build() (*configpb.OutboundHandlerConfig, error) {"
    if code.count(anchor) != 1:
        raise RuntimeError("Review outbound compatibility for this Xray release")
    code = code.replace(anchor, anchor + "\n\tif err := spicyNormalizeOutbound(c); err != nil { return nil, err }", 1)
    # Keep upstream protection except for an explicitly selected plaintext VLESS
    # transport. Never silently turn a TLS or REALITY profile into plaintext.
    security = "if err := validateOutboundTransportSecurity(rawConfig, senderSettings); err != nil {\n\t\treturn nil, err\n\t}"
    if code.count(security) != 1:
        raise RuntimeError("Review outbound transport security compatibility")
    code = code.replace(security, """if err := validateOutboundTransportSecurity(rawConfig, senderSettings); err != nil {
		if !spicyExplicitPlaintext(c) { return nil, err }
		errors.LogWarning(context.Background(), "Explicit plaintext VLESS profile: traffic is not encrypted by VLESS or TLS")
	}""", 1)
    file.write_text(code)
    shutil.copy2(Path(__file__).parent / "patches/xray_legacy_outbound.go",
                 core / "infra/conf/spicy_legacy_outbound.go")
    shutil.copy2(Path(__file__).parent / "patches/xray_legacy_outbound_test.go",
                 core / "infra/conf/spicy_legacy_outbound_test.go")


def patch_binding_stats(binding, core):
    if (core / "features/stats").exists():
        return
    for file in binding.glob("*.go"):
        code = file.read_text()
        if "github.com/xtls/xray-core/features/stats" not in code:
            continue
        code = code.replace("github.com/xtls/xray-core/features/stats", "github.com/xtls/xray-core/app/stats")
        code = code.replace("corestats.Manager", "*corestats.Instance")
        code = code.replace("x.stats, _ = instance.GetFeature(*corestats.InstanceType()).(*corestats.Instance)", "x.stats = instance.Stats")
        file.write_text(code)


def patch_binding_logging(binding, core):
    creator = (core / "app/log/log_creator.go").read_text()
    if "func RegisterHandlerCreator(" in creator:
        return
    file = binding / "libv2ray_main.go"
    code = file.read_text()
    if "coreapplog.RegisterHandlerCreator(" not in code:
        return
    start = code.index("\tif err := coreapplog.RegisterHandlerCreator(")
    end = code.index("\n\t}\n", start) + len("\n\t}")
    replacement = """
func init() {
\tcoreapplog.HandlerCreators[coreapplog.LogType_Console] =
\t\tfunc(lt coreapplog.LogType, options coreapplog.HandlerCreatorOptions) (corecommlog.Handler, error) {
\t\t\treturn corecommlog.NewLogger(createStdoutLogWriter()), nil
\t\t}
}
"""
    file.write_text(code[:start] + code[end:] + replacement)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--tag")
    desktop = parser.add_mutually_exclusive_group()
    desktop.add_argument("--desktop-output", type=Path)
    desktop.add_argument("--desktop-matrix", type=Path)
    args = parser.parse_args()
    release = json.loads(fetch("https://api.github.com/repos/XTLS/Xray-core/releases/latest"))
    tag = args.tag or release["tag_name"]
    if release["draft"] or release["prerelease"]:
        raise RuntimeError("Stable Xray release required")
    if tag != release["tag_name"]:
        release = json.loads(fetch("https://api.github.com/repos/XTLS/Xray-core/releases/tags/" + tag))
        if release["draft"] or release["prerelease"]: raise RuntimeError("Stable Xray release required")
    with tempfile.TemporaryDirectory(prefix="spicyvpn-xray-") as temporary:
        temp = Path(temporary)
        binding_tag = tag
        binding = temp
        if not (args.desktop_output or args.desktop_matrix):
            archive = temp / "binding.zip"
            try:
                binding_data = fetch("https://api.github.com/repos/2dust/AndroidLibXrayLite/zipball/" + binding_tag)
            except urllib.error.HTTPError as error:
                if error.code != 404: raise
                binding_release = json.loads(fetch("https://api.github.com/repos/2dust/AndroidLibXrayLite/releases/latest"))
                if binding_release["draft"] or binding_release["prerelease"]: raise RuntimeError("Stable Android binding required")
                binding_tag = binding_release["tag_name"]
                binding_data = fetch("https://api.github.com/repos/2dust/AndroidLibXrayLite/zipball/" + binding_tag)
                print(f"Binding tag {tag} not published; building {binding_tag} against exact Xray {tag}", flush=True)
            archive.write_bytes(binding_data)
            with zipfile.ZipFile(archive) as source:
                source.extractall(temp / "binding")
            binding = next((temp / "binding").iterdir())
        # Xray tags use a calendar version not accepted as a Go module major;
        # resolve the immutable tagged commit, never the default branch.
        ref = json.loads(fetch("https://api.github.com/repos/XTLS/Xray-core/git/ref/tags/" + tag))["object"]
        while ref["type"] == "tag":
            ref = json.loads(fetch("https://api.github.com/repos/XTLS/Xray-core/git/tags/" + ref["sha"]))["object"]
        if ref["type"] != "commit": raise RuntimeError("Xray release tag must resolve to a commit")
        metadata = json.loads(subprocess.check_output(
            ["go", "mod", "download", "-json", "github.com/xtls/xray-core@" + ref["sha"]], cwd=binding, text=True))
        core = temp / "xray-core"
        shutil.copytree(metadata["Dir"], core)
        # Go's module cache is read-only; only the temporary copy is patched.
        for path in [core, *core.rglob("*")]:
            path.chmod(path.stat().st_mode | stat.S_IWUSR)
        file = core / "transport/internet/tls/config.go"
        patch_cipher_mapping(file)
        patch_finalmask(core)
        patch_legacy_outbound(core)
        shutil.copy2(Path(__file__).parent / "patches/cipher_mapping_test.go",
                     core / "transport/internet/tls/spicy_cipher_mapping_test.go")
        test_env = {key: value for key, value in os.environ.items()
                    if key not in ("GOOS", "GOARCH", "GOARM")}
        run(["go", "test", "./transport/internet/tls", "-run", "TestSpicyCipher"], core, test_env)
        run(["go", "test", "./transport/internet/finalmask/fragment"], core, test_env)
        run(["go", "test", "./infra/conf", "-run", "TestSpicy(FinalMask|Legacy)"], core, test_env)
        if args.desktop_output:
            output = args.desktop_output.resolve()
            env = dict(os.environ, CGO_ENABLED="0")
            run(["go", "build", "-trimpath", "-ldflags=-s -w", "-o", str(output), "./main"], core, env)
            return
        if args.desktop_matrix:
            output = args.desktop_matrix.resolve()
            output.mkdir(parents=True, exist_ok=True)
            for goos in ("windows", "linux", "darwin"):
                for goarch in ("amd64", "arm64"):
                    env = dict(os.environ, CGO_ENABLED="0", GOOS=goos, GOARCH=goarch)
                    name = f"xray-{goos}-{goarch}" + (".exe" if goos == "windows" else "")
                    run(["go", "build", "-trimpath", "-ldflags=-s -w", "-o", str(output / name), "./main"], core, env)
                    print(f"Built {name}", flush=True)
            return
        patch_binding_stats(binding, core)
        patch_binding_logging(binding, core)
        run(["go", "mod", "edit", "-replace=github.com/xtls/xray-core=" + core.as_posix()], binding, os.environ)
        env = dict(os.environ, GOBIN=str(temp / "bin"))
        env["PATH"] = env["GOBIN"] + os.pathsep + env["PATH"]
        # The upstream binding can omit sums for transitive mobile-tool modules.
        # Resolve its pinned graph before installing gobind or invoking gomobile.
        run(["go", "mod", "tidy"], binding, env)
        run(["go", "mod", "download", "all"], binding, env)
        run(["go", "install", "golang.org/x/mobile/cmd/gobind"], binding, env)
        output = temp / "libv2ray.aar"
        run(["go", "run", "golang.org/x/mobile/cmd/gomobile", "bind", "-target=android",
             "-androidapi=26", "-ldflags=-s -w -checklinkname=0 -linkmode=external -extldflags=-Wl,-z,max-page-size=16384", "-o", str(output), "."], binding, env)
        with zipfile.ZipFile(output) as aar:
            for abi in ("arm64-v8a", "armeabi-v7a", "x86", "x86_64"):
                if not any(name.startswith("jni/" + abi + "/") for name in aar.namelist()):
                    raise RuntimeError("Missing Xray ABI " + abi)
        shutil.copy2(output, ROOT / "android/app/libs/libv2ray.aar")
    manifest = ROOT / "android/app/src/main/assets/core_versions.json"
    versions = json.loads(manifest.read_text())
    versions["Xray"] = {"version": tag + " + compatibility patches", "source": release["html_url"], "revision": ref["sha"], "bindingTag": binding_tag,
                        "patchRevision": patch_revision(),
                        "compatibilityPatch": "Legacy outbound settings, mobile stats API, TLS cipher mapping and sequence finalMask fragmentation"}
    manifest.write_text(json.dumps(versions, indent=2) + "\n")


if __name__ == "__main__":
    main()
