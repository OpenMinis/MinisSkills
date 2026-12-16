# Command reference

Grouped by what the user is trying to do. Everything accepts `--json` and `--no-input`
(placement does not matter: `nas --json status` == `nas status --json`).

Writes follow **plan → `--yes` → read back**. Without `--yes` (or `NAS_YES=1`) they
print the exact API call and stop with exit 3.

## Identity and health

| Command | Gives you |
|---|---|
| `nas whoami` | backend, origin, credential source, session mode, account, admin flag, DSM build |
| `nas doctor` | config, credentials, origin reachability, TLS pin, login, DSM version advisories, beep, 2FA, capabilities, clock skew |
| `nas status` | model, CPU, RAM installed/usable, DSM build, SA-26:13 / SA-26:18 / SA-26:19 verdict |
| `nas health` | disks + SMART + temps, pools, volumes, UPS, CPU load, memory (available = free + cache), swap, beep |
| `nas storage` | pool RAID members present vs designed, missing slots, `sataN` ↔ `Drive N` mapping, volume, findings |
| `nas exposure` | TCP probe of LAN and public addresses from this machine |
| `nas alert` | one-pass monitoring; exit 1 when something needs attention |
| `nas alert-deploy` | installs a 10-minute root monitoring task + DSM webhook on the NAS |

## Inventory and logs

| Command | Gives you |
|---|---|
| `nas inventory` | shares, packages (flags SA-26:14), containers, users + 2FA state, scheduled tasks |
| `nas logs [--since "YYYY-MM-DD HH:MM"] [--limit N] [--top N]` | failed sign-ins, external successful sign-ins |
| `nas logs --user NAME [--since ...]` | every entry for one account: time, source IP, LAN or not, target, ok/failed |
| `nas services` | SSH / FTP / SMB / AFP / NFS / rsync / QuickConnect / AutoBlock |
| `nas net` | interfaces, PPPoE address, firewall profile |

## Packages and containers

| Command | Notes |
|---|---|
| `nas pkg list` | installed packages and versions |
| `nas pkg install ID [--volume /volumeN]` | installs Package Center dependencies first |
| `nas pkg start\|stop ID`, `nas pkg uninstall ID [--remove-data]` | |
| `nas pkg default-volume [/volumeN]` | default install target |
| `nas docker ps\|images\|projects` | Container Manager state |
| `nas docker logs CONTAINER [--lines N]` | |
| `nas docker project get\|build\|start\|stop ID\|NAME` | |
| `nas docker project create NAME --share-path /docker/NAME --compose FILE [--no-acl]` | creates missing bind-mount folders first; `--no-acl` for PostgreSQL-style permission checks |
| `nas docker project update ID\|NAME --compose FILE [--dry-run\|--yes]` | then `nas docker project build NAME` |
| `nas docker project delete ID\|NAME --yes` | |

## Files and shares

| Command | Notes |
|---|---|
| `nas fs ls [PATH]`, `nas fs mkdir PATH` | File Station paths |
| `nas fs get PATH [LOCAL \| -o FILE]` | |
| `nas fs get PATH LOCAL --secret` | mode 600, content never printed — use for `.env`, keys |
| `nas fs put LOCAL_FILE DEST_DIR` | |
| `nas fs put -r LOCAL_DIR DEST_DIR [--jobs 2] [--dry-run]` | resumable by size, MD5 checked while sending |
| `nas fs verify -r LOCAL_DIR DEST_DIR --manifest FILE` | exit 0 only when every MD5 matches — the gate before deleting the local copy |
| `nas fs get -r NAS_DIR LOCAL_DIR` | restore; never replaces without `--force` |
| `nas fs rm PATH --yes` | |
| `nas share` | volume, RW/RO, recycle bin, data checksum, encryption, free space |
| `nas share create NAME [--desc T] [--vol /volumeN] [--recycle-bin] [--no-checksum]` | |

## Network, security, certificates

| Command | Notes |
|---|---|
| `nas firewall` | profile, policies, rules |
| `nas firewall allow 8080,8443 --name web [--from 192.168.1.0/24]` | plan; `--yes` adds to `global` and applies |
| `nas firewall remove NAME` | a change that could cut this session needs `--force-firewall` |
| `nas security` | AutoBlock, account protection, trusted proxies |
| `nas security autoblock on --attempts 5 --within 10` | |
| `nas security protection on`, `nas security trusted-proxy add 172.16.0.0/16` | |
| `nas net static IFACE IP/PREFIX --gateway GW --dns DNS [--yes]` | applies with a check on the NAS that reverts to DHCP |
| `nas net dhcp IFACE [--yes]` | |
| `nas cert` | certificates, common name, SANs, issuer, validity, services |
| `nas cert import --key F --cert F [--chain F] [--assign SUBSCRIBER]` | |
| `nas cert assign ID --subscriber NAME`, `nas cert delete ID` | |
| `nas tailscale status`, `nas tailscale login-url [--force]` | |

## Scheduling, root, time

| Command | Notes |
|---|---|
| `nas task list` | |
| `nas task create-root NAME --script FILE (--daily HH:MM\|--every-min N)` | script text is readable by every DSM admin while the task exists — no secrets |
| `nas task run\|enable\|disable NAME\|ID`, `nas task delete NAME\|ID --yes` | |
| `nas root-exec --script FILE [--timeout S]` | one-off root run; output + exit code come back |
| `nas time`, `nas time set [--timezone Z] [--ntp SERVER]` | |

## MailPlus Server

`nas mail` (= `nas mail status`) does one sign-in and reports package, setup, cluster,
SMTP/IMAP/POP3, domains, licenses, queue size, anti-spam/anti-virus, diagnosis. Exit 1
with `problems` or `errors` when something is wrong.

| Area | Commands |
|---|---|
| read | `nas mail queue [--limit N]`, `nas mail log [--since 24h]`, `nas mail quarantine [virus\|content\|moderation]`, `nas mail reported [spam\|ham]`, `nas mail domains`, `nas mail users [--domain D]`, `nas mail aliases`, `nas mail license`, `nas mail diagnose`, `nas mail security`, `nas mail blacklist-check` |
| DNS | `nas mail dkim DOMAIN` (the TXT record to publish), `nas mail dns DOMAIN --public-ip IP` (A, MX, SPF, DKIM, DMARC, PTR against public DNS; exit 1 unless all present) |
| writes | `nas mail queue flush\|delete ID...\|--all`, `nas mail quarantine KIND release\|delete UID...`, `nas mail antispam-update`, `nas mail setup --domain example.com`, `nas mail domain add\|primary\|delete`, `nas mail hostname H`, `nas mail dkim DOMAIN --generate --enable`, `nas mail antispam\|antivirus\|postscreen on\|off`, `nas mail verify spf\|dkim\|dmarc on\|off`, `nas mail license activate\|deactivate USER...`, `nas mail send-test TO [--from ADDR]` |

`--all` on a queue flush/delete only counts with `--yes` typed on the command line;
`NAS_YES=1` does not satisfy it.

## Incident, upgrade, raw API

| Command | Notes |
|---|---|
| `nas ransom-scan [--pattern P] [--timeout SEC]` | searches every visible share for `*.L0CK3D`, `*.LOCK3D`, `read-me3.txt` |
| `nas incident [--probe] [--scan] [--deep]` | read-only C3RB3R/.L0CK3D audit |
| `nas incident fix [--dry-run] [--only AREA] [--upgrade]` | applies the hardening |
| `nas incident contain [--yes]` | freeze candidate processes, stop sync packages |
| `nas incident rescue --yes --capture-dir /SHARE/rescue` | recovery; continues from `failed_step` on re-run |
| `nas upgrade --dry-run` | finds a newer `.pat` or Update pack for this exact model |
| `nas upgrade` / `nas upgrade --yes` | PreCheck only / install and reboot |
| `nas upgrade --install-update --yes` | Update pack for the installed build, header-verified |
| `nas upgrade --wait-only` | waits for `dsm_upgrade_all_done` after an upgrade |
| `nas login [--save] [--trust-device]`, `nas logout [--forget]` | session cache, DSM trusted-device token |
| `nas trust [--reset ORIGIN]` | re-pin the TLS certificate after a deliberate change |
| `nas config init [--force]`, `nas config show` | config file management |
| `nas api SYNO.Core.System info --version 1` | any API; `--allow-write` (or `--yes` / `NAS_YES=1`) for writes |
| `nas api --batch calls.json` | several calls in one session: `[{api, method, version, params}]` |
| `nas mcp [--auto-confirm]` | run as a stdio MCP server |

Find API names and versions:

```bash
nas api SYNO.API.Info query --version 1 query=all
```

Parameters are `k=v`; values that are not valid JSON are sent as JSON strings
automatically.
