---
name: ios-loopback
description: >
  On-device iOS Remote Pairing + RSD persistent tunnel for Minis/iSH (本地回环、
  电池循环、已装应用、描述文件、虚拟定位、截屏、syslog、挂载隧道) — zero
  Python/Node deps, single static ARM64 binary with persistent daemon, CLI,
  STDIO MCP, and bundled 5G reconnect Shortcut. Works on Wi-Fi and pure
  cellular (5G) via a 2–3s offline window with Quantumult X, LocalDevVPN, or
  Surge. Trigger whenever the user asks to inspect or control this iPhone
  without a Mac: check real battery health/cycle count, list/install/uninstall
  apps or provisioning profiles, inspect app sandboxes or AFC files, read live
  syslog, simulate GPS location, take a system screenshot, launch an app by
  bundle ID, list RSD services, or troubleshoot the local loopback tunnel.
compatibility: "iOS 18.0+ (verified on iOS 27.3.1) · Minis/iSH (Alpine aarch64) · Zero Python/Node deps · Loopback VPN (Quantumult X, LocalDevVPN, or Surge >=5.23)"
---

# iOS Loopback (`ios-loopback`)

Connect an on-device agent (such as OpenMinis) directly to this iPhone's own
**Remote Pairing + RSD** developer services over a local loopback VPN
(`10.7.0.1:49152`) — no Mac, no USB cable, no jailbreak, and no Python/Node.js
runtime dependencies.

Unlike one-shot CLI wrappers that tear down the tunnel after every command,
`ios-loopback` runs a lightweight background daemon (`/tmp/ios-loopback.sock`)
that keeps the verified **TLS-PSK + `smoltcp`** tunnel alive across both CLI
and STDIO MCP calls. Subsequent calls take ~60 ms and **pure cellular (5G)**
usage becomes practical: establish the tunnel once during a 2–3 s offline
window, then keep reusing it after 5G returns.

## When to use it vs. `iCTRL`

- Use **`ios-loopback`** for system & developer services: device info, real
  battery cycle count/diagnostics, installed apps, IPA install/uninstall,
  provisioning profiles, AFC/HouseArrest file access, live syslog, GPS location
  simulation, DVT screenshots, launching apps, or listing RSD services.
- Use **`iCTRL`** when the task requires reading the accessibility view tree
  and tapping UI controls by label. Both tools can coexist.

## Prerequisites

1. **Developer Mode** enabled on the iPhone (`Settings → Privacy & Security → Developer Mode`).
2. A **loopback VPN** active (Quantumult X, LocalDevVPN, or Surge ≥ 5.23). See
   `references/LOOPBACK_SETUP.md`.
3. A **Remote Pairing** record (`identifier`, `public_key`, `private_key`,
   optional `alt_irk`) stored at `~/.config/ios-loopback/pairing.plist` with
   mode `0600` (or pointed to by `IOS_LOOPBACK_PAIRING_FILE`).
   - **Never read, print, copy into chat, or commit the pairing file.** It holds
     the device's Ed25519 private key. Verify its status strictly via
     `ios-loopback doctor`.
4. **Developer Disk Image (DDI)** mounted — required *only* for DVT commands
   (`screenshot`, `location`, `launch`). Read-only diagnostics, apps, profiles,
   syslog, AFC, and HouseArrest work without DDI.

## Install and verify

First time in a fresh sandbox, run the installer — it downloads the latest
CI-built release binary, verifies it against the release's `SHA256SUMS.txt`,
links `/usr/local/bin/ios-loopback` + `/usr/local/bin/ios-loopback-reconnect`,
and stages the bundled signed iOS Shortcut (`assets/Loopback Reconnect.shortcut`)
into `/var/minis/attachments/Loopback Reconnect.shortcut` (see
`references/PROVENANCE.md` for source repository, version pinning, and
attestation verification):

```sh
sh scripts/setup.sh
```

For **pure cellular (5G)** automatic reconnect, present
`/var/minis/attachments/Loopback Reconnect.shortcut` to the user once so they
can tap to install **`Loopback Reconnect`** into the iOS Shortcuts app (no
manual editing or environment variables required).

To pin a specific release tag, set `IOS_LOOPBACK_VERSION=v0.1.0` (or pass
`--version v0.1.0`); to install a locally compiled binary instead, pass
`--local /path/to/ios-loopback`.

## Operational workflow

1. **Check tunnel state first**:
   ```sh
   ios-loopback status
   ```
   If `"connected": true`, skip straight to your target command.
2. **If not connected, run `doctor` when troubleshooting**, or connect:
   - **On Wi-Fi**:
     ```sh
     ios-loopback connect
     ```
   - **On pure cellular (5G)**:
     `remotepairingdeviced` rejects cellular loopback handshakes with
     `ConnectionRefused`. Run the smart reconnect helper — it reuses a live
     tunnel, tries Wi-Fi direct connect first, and on pure cellular starts a
     retry loop while triggering the bundled **`Loopback Reconnect`** Shortcut
     via `apple-open` (returning via `minis://`):
     ```sh
     ios-loopback-reconnect
     ```
     If the user has not installed **`Loopback Reconnect`** yet, offer
     `/var/minis/attachments/Loopback Reconnect.shortcut` (copied from
     `assets/Loopback Reconnect.shortcut` by `setup.sh`) for one-tap import, or
     run `ios-loopback-reconnect --no-shortcut` and ask them to toggle Cellular
     Data manually for 2–3 seconds. Enable OpenMinis **Enhanced Background
     Execution** if the workflow switches to other apps so iOS does not suspend
     the daemon.
3. **Run the requested command** (all commands emit JSON on stdout):
   ```sh
   ios-loopback info
   ios-loopback battery
   ios-loopback apps --type User --filter Minis
   ios-loopback profiles
   ios-loopback services --filter coredevice
   ios-loopback syslog --lines 40 --timeout 3
   ios-loopback screenshot /tmp/screen.png
   ```

See `references/COMMANDS.md` for all flags, JSON schemas, and STDIO MCP setup.

## Optional STDIO MCP mode

The same binary serves MCP over STDIO (`ios-loopback mcp`) and forwards every
tool call through the shared daemon (`/tmp/ios-loopback.sock`), so CLI and MCP
never evict each other. Register it with `minis-mcp-cli add` (see
`references/COMMANDS.md`).

## Safety rules

- **Never inspect or echo pairing credentials**: never run `cat`, `head`, or
  `strings` on `pairing.plist`.
- **Ask the user before mutating device state**:
  - `ios-loopback install <IPA> --yes`
  - `ios-loopback uninstall <BUNDLE_ID> --yes` (deletes app data)
  - `ios-loopback location set <LAT> <LON>` (changes GPS system-wide)
  - `ios-loopback launch <BUNDLE_ID> --kill-existing` (never pass
    `--kill-existing` on the host app `com.openminis.app`, which terminates the
    agent itself)
- **Clean up on request**: run `ios-loopback disconnect` to close the tunnel
  and stop the background daemon.

## Troubleshooting

- **`Connection refused (os error 111)` on `10.7.0.1:49152`**:
  Verify a loopback VPN (`utun`) is active. If `en0` has no Wi-Fi IPv4, the
  device is on cellular-only — run `ios-loopback-reconnect` (or
  `ios-loopback connect --retry-secs 20` with a 2–3 s cellular/airplane toggle).
- **DVT commands (`screenshot`, `location`, `launch`) fail while `info`/`apps` succeed**:
  Developer Mode is off or the Developer Disk Image (DDI) is unmounted after a
  reboot. Remount DDI (Xcode, StikDebug, or the iCTRL app) and retry.
- **Tunnel drops after backgrounding >30 s**:
  iOS suspended the host app. Enable OpenMinis Enhanced Background Execution
  and reconnect.
