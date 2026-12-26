# Desktop validation, 2026-11-24

No credentials or private configuration contents are stored in this report.

## Confirmed

- Eleven unit tests: imports, encryption, routing and packaging.
- Five real local data-plane fixtures: HTTP, worker cleanup, VMess, SSH, SSH+TLS.
- Electron UI: imports, theme, folders, responsive widths, official logo and
  OpenVPN credential dialog. Password saving is opt-in.
- Supplied WireGuard profile: real HTTP proxy and system TUN requests passed.
  Native engine transport must bypass recursive TUN interception. The successful
  verification run was 45328257350 in the private repository.
- Supplied OpenVPN TCP and UDP profiles: HTTP proxy and full-system TUN requests
  passed on a disposable Windows GitHub runner. Explicit-proxy and ordinary
  system requests reported the same exit IP.
- Aether H2 and WG: real local proxy connectivity probe passed on Windows.
- OpenConnect Germany and Canada: certificate-verified authentication passed.
  Authentication alone does not validate a SpicyVPN data-plane integration.

## Not confirmed

- Aether Gool: real local proxy connectivity probe failed.
- OpenConnect Netherlands: authentication timed out.
- IKEv2, DNSTT, MasterDNS, StormDNS and complete Tor/Psiphon desktop adapters.
- Cross-platform real-service testing of all the above protocols.

The existing public desktop release is a preview, not feature parity with Android.
