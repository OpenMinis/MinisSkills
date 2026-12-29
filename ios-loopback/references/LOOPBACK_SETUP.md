# Loopback VPN & Cellular Reconnect Setup

`ios-loopback` connects from inside the iPhone sandbox (e.g. OpenMinis `ish-arm64`)
to `10.7.0.1:49152` (`remotepairingdeviced`). Because iOS does not allow sandboxed
apps to connect directly to `remotepairingdeviced` over `127.0.0.1`, a local
loopback VPN reflects `10.7.0.1` back to the device's own TUN interface.

## 1. Supported Loopback VPNs

### Quantumult X (verified on iOS 27.3.1)
- Keep Quantumult X VPN connected (creates `utun` with `198.19.0.1/24` and
  routes `10.7.0.1` back to the local host).
- Works out of the box with default `--host 10.7.0.1 --port 49152`.

### LocalDevVPN
- Install LocalDevVPN from the App Store and enable it.
- Reflects `10.7.0.1` directly to the device.

### Surge (≥ 5.23)
Add these three lines to your Surge profile:

```ini
[General]
tun-included-routes = 10.7.0.1/32
always-raw-tcp-keywords = "Content-Type: application/pairing+tlv8"

[IP Rewrite]
10.7.0.1 = reflect
```

## 2. Pairing Record Placement

`ios-loopback` expects a **Remote Pairing** plist containing `identifier`,
`public_key`, `private_key` (and optionally `alt_irk`). Combined Lockdown +
Remote Pairing files exported by tools such as `idevice_pair`, `StikPair`,
`SideStore`, or `iLoader` work directly.

Store it outside any synced workspace with strict permissions:

```sh
mkdir -p ~/.config/ios-loopback && chmod 700 ~/.config/ios-loopback
# Copy your pairing file to ~/.config/ios-loopback/pairing.plist
chmod 600 ~/.config/ios-loopback/pairing.plist
ios-loopback doctor
```

Search order when `--pair` is omitted:
1. `$IOS_LOOPBACK_PAIRING_FILE`
2. `~/.config/ios-loopback/pairing.plist`
3. First `*.plist` / `*.mobiledevicepairing` under `~/.config/ios-loopback/`
4. Fallback to `/root/.cdtk/pairing/` (interoperable with `coredevice-toolkit`)

## 3. Pure Cellular (5G) Reconnect

On iOS, `remotepairingdeviced` sets `prohibited types: cellular loopback` on its
port `49152` listener:
- **On Wi-Fi**: `ios-loopback connect` succeeds immediately (~200 ms).
- **On pure cellular (no Wi-Fi)**: TCP connect to `10.7.0.1:49152` receives an
  immediate `RST` (`ConnectionRefused`).

**How `ios-loopback` overcomes this:**
1. Create a 3-action iOS Shortcut named **`Loopback Reconnect`** (no input):
   - Set **Airplane Mode** → **On** (or **Set Cellular Data** → **Off**, which
     preserves Bluetooth)
   - **Wait** → **2 seconds**
   - Set **Airplane Mode** → **Off** (or **Set Cellular Data** → **On**)
2. Run:
   ```sh
   ios-loopback-reconnect
   ```
   The helper starts `ios-loopback connect --retry-secs 20` in the shared
   daemon, triggers `Loopback Reconnect` via OpenMinis's `apple-open`, returns
   to OpenMinis via `x-success=minis://`, and re-verifies the live tunnel once
   5G returns.

If you already use a multi-action Shortcut that expects a text input, configure
it via flags or env vars:

```sh
IOS_LOOPBACK_SHORTCUT="My Connector" IOS_LOOPBACK_SHORTCUT_INPUT="reconnect" ios-loopback-reconnect
```

Always confirm no active phone/VoIP call is in progress before toggling
Airplane Mode or Cellular Data.

## 4. Background Keep-Alive

When switching away from OpenMinis to operate another app, iOS suspends
background apps after ~30–40 seconds, which resets the software tunnel. Enable
**Settings → Background → Enhanced Background Execution** in OpenMinis to keep
the `ios-loopback` daemon alive across app switches.
