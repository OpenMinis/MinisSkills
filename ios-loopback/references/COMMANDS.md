# `ios-loopback` Command & MCP Reference

All commands print JSON (`{"ok": true, "data": ...}` or `{"ok": false, "error": "..."}`)
to stdout and exit `0` on success, `1` on failure.

## Global Options

Place global options **before** the subcommand, or set the corresponding
environment variables:

| Option | Env Var | Default | Purpose |
| --- | --- | --- | --- |
| `--host IP` | `IOS_LOOPBACK_HOST` | `10.7.0.1` | Loopback VPN endpoint |
| `--port PORT` | `IOS_LOOPBACK_PORT` | `49152` | `remotepairingdeviced` port |
| `--pair FILE` | `IOS_LOOPBACK_PAIRING_FILE` | auto-search | Explicit Remote Pairing plist |
| — | `IOS_LOOPBACK_SOCK` | `/tmp/ios-loopback.sock` | Shared daemon Unix socket path |
| — | `IOS_LOOPBACK_LOG` | `/tmp/ios-loopback.log` | Daemon stderr/stdout log |

## Connection & Health

| Command | Description |
| --- | --- |
| `ios-loopback doctor` | Audits pairing file & permissions, probes TCP + `attempt_pair_verify`, and checks daemon state. |
| `ios-loopback connect [--retry-secs N] [--force]` | Spawns background daemon if needed and opens (or reuses) the persistent TLS-PSK + RSD tunnel. Use `--retry-secs 20` for cellular offline-window connect. |
| `ios-loopback status` | Probes live tunnel without reconnecting. Returns `connected`, `services`, `product_version`, `udid`, `uptime_secs`. |
| `ios-loopback disconnect` | Closes tunnel and stops background daemon. |
| `ios-loopback services [--filter SUBSTR]` | Lists all RSD services exposed over the tunnel. |

## Smart Cellular Reconnect (`ios-loopback-reconnect`)

| Command | Description |
| --- | --- |
| `ios-loopback-reconnect` | Reuses live tunnel if connected; else tries Wi-Fi direct connect; on cellular `ConnectionRefused`, starts `connect --retry-secs 20` and triggers the configured iOS Shortcut via `apple-open`, then re-verifies tunnel after cellular returns. |
| `ios-loopback-reconnect --shortcut "My Shortcut" --input reconnect` | Uses a custom Shortcut with text input. |
| `ios-loopback-reconnect --force` | Forces a fresh tunnel even if currently connected. |

Env vars: `IOS_LOOPBACK_SHORTCUT` (default `Loopback Reconnect`), `IOS_LOOPBACK_SHORTCUT_INPUT` (default empty / no input), `IOS_LOOPBACK_CALLBACK_SCHEME` (default `minis`), `IOS_LOOPBACK_RETRY_SECS` (default `20`).

## Read-Only Diagnostics (No DDI Required)

| Command | Service Used | Description |
| --- | --- | --- |
| `ios-loopback info` | `Lockdown` | DeviceName, ProductType, ProductVersion, BuildVersion, UDID, WiFiAddress, Battery summary. |
| `ios-loopback battery` | `DiagnosticsRelay` | Hardware GasGauge + `IOPMPowerSource` (cycle count, design/max capacity, voltage, temp, amperage). |
| `ios-loopback apps [--type User\|System\|Any] [--filter SUBSTR]` | `InstallationProxy` | Installed apps (`bundle_id`, `name`, `version`, `build`, `type`). |
| `ios-loopback profiles` | `Misagent` | Provisioning profiles (`uuid`, `name`, `team`, `app_id`, `expires`). |
| `ios-loopback syslog [--lines N] [--timeout S]` | `SyslogRelay` | Streams up to `N` lines (default 50) within `S` seconds (default 5). |

## App & File Management (No DDI Required)

| Command | Gate | Description |
| --- | :---: | --- |
| `ios-loopback install <IPA> --yes` | `--yes` | Uploads signed IPA to `PublicStaging/` via AFC, installs via `InstallationProxy`, and removes staged copy. |
| `ios-loopback uninstall <BUNDLE_ID> --yes` | `--yes` | Uninstalls app (deletes app data). Always confirm with user first. |
| `ios-loopback afc ls [PATH]` | — | Lists directory in media partition (e.g. `/DCIM`, `/Downloads`). |
| `ios-loopback afc get <REMOTE> <LOCAL>` | — | Downloads a file from media partition. |
| `ios-loopback afc put <LOCAL> <REMOTE>` | — | Uploads a file to media partition. |
| `ios-loopback sandbox ls <BUNDLE_ID> [PATH] [--documents]` | — | Lists app sandbox via `HouseArrest` (`--documents` for file-sharing apps; omit for dev-signed full container). |
| `ios-loopback sandbox get <BUNDLE_ID> <REMOTE> <LOCAL> [--documents]` | — | Downloads a file from an app sandbox. |

## Developer Services (Requires Developer Mode + Mounted DDI)

| Command | Service Used | Description |
| --- | --- | --- |
| `ios-loopback screenshot <OUT.png>` | `DVT Screenshot` | Captures full-resolution PNG screenshot. |
| `ios-loopback location set <LAT> <LON>` | `DVT LocationSimulation` | Sets system-wide simulated GPS coordinates. Confirm with user first. |
| `ios-loopback location clear` | `DVT LocationSimulation` | Restores real GPS location. |
| `ios-loopback launch <BUNDLE_ID> [--kill-existing]` | `DVT ProcessControl` | Launches app and returns PID. Defaults to `kill_existing=false` so launching the host app is safe. |

## STDIO MCP Server Integration (OpenMinis `MCPStore`)

`ios-loopback mcp` shares the same persistent daemon tunnel (`/tmp/ios-loopback.sock`)
as the CLI and `ios-loopback-reconnect`.

Recommended registration via OpenMinis's built-in CLI:

```sh
minis-mcp-cli add \
  --name ios-loopback \
  --command /usr/local/bin/ios-loopback \
  --args 'mcp' \
  --env 'IOS_LOOPBACK_PAIRING_FILE=/root/.config/ios-loopback/pairing.plist' \
  --note 'On-device iOS Remote Pairing + RSD persistent tunnel'
```

Equivalent `/var/minis/mcp-servers/servers.json` entry:

```json
{
  "mcpServers": {
    "ios-loopback": {
      "command": "/usr/local/bin/ios-loopback",
      "args": ["mcp"],
      "env": {
        "IOS_LOOPBACK_PAIRING_FILE": "/root/.config/ios-loopback/pairing.plist"
      }
    }
  }
}
```

Exposed MCP tools:
`loopback_status`, `loopback_connect`, `loopback_disconnect`, `device_info`,
`device_battery`, `list_apps`, `list_services`, `list_profiles`, `read_syslog`,
`take_screenshot`, `set_location`, `clear_location`, `launch_app`.
