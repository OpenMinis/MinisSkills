---
name: synology-nas
description: >
  Operate, monitor and harden a Synology NAS (DSM 7) from the command line with the
  `nas` CLI from synology-nas-cli: system health, disks/SMART, storage pools and
  volumes, UPS, packages, Container Manager (docker containers and compose projects),
  File Station files, shared folders, users, sign-in logs, AutoBlock/firewall,
  Tailscale, Task Scheduler, MailPlus Server (queue, quarantine, DKIM/SPF/DMARC),
  DSM upgrades, and a one-command audit-and-fix for the C3RB3R/.L0CK3D ransomware
  campaign. Trigger on Synology, DSM, DiskStation, DS9xx/RSxx, NAS, 群晖, nas,
  "is my NAS ok", "check the NAS", SMART, bad sectors, degraded/crashed storage
  pool, volume full, NAS beeping, Package Center, Container Manager, docker compose
  on the NAS, File Station, QuickConnect, AutoBlock blocked me, failed sign-ins,
  ransomware .L0CK3D / read-me3.txt, MailPlus mail stuck in the queue, quarantined
  mail, DKIM/SPF/DMARC records, DSM upgrade, synowebapi, or DSM API errors
  105/106/107/119/400/403/407/498/499.
compatibility: Python 3.8+ (stdlib only); the machine running the shell must reach the DSM (LAN, Tailscale or VPN)
---

# Synology NAS

Drive a DSM 7 box through its Web API with `nas` — a zero-dependency Python CLI (and
stdio MCP server) from [akari-sora/synology-nas-cli](https://github.com/akari-sora/synology-nas-cli),
MIT licensed. This skill covers installing it, keeping credentials out of the
conversation, and picking commands that do not lock the user out of their own NAS.

Prefer this CLI over hand-rolled HTTP: DSM needs a session token, has JSON-vs-string
parameter quirks that fail silently, and returns error codes that are easy to misread.
`nas` handles all of it, prints a plan before applying writes, and exits with codes
you can branch on.

## When to use this skill

Use it whenever the real target is a Synology box — not generic Linux advice. Typical
asks: "NAS 还健康吗", "硬盘有没有坏道", "存储池为什么降级", "哪个套件在跑", "docker
容器状态", "共享文件夹空间", "有人试登录我的 NAS 吗", "邮件发不出去", "要不要升级 DSM",
"中了 .L0CK3D 怎么办".

If the user only wants files off the NAS and has SMB/WebDAV already mounted, plain
filesystem tools are simpler — say so instead of forcing the CLI.

## 1. Install (once per machine)

```bash
sh scripts/install.sh            # clone + link + verify, never asks for credentials
```

Or by hand:

```bash
git clone --depth 1 https://github.com/akari-sora/synology-nas-cli.git ~/synology-nas-cli
ln -sf ~/synology-nas-cli/bin/nas /usr/local/bin/nas
nas --version
```

No pip install: the CLI is stdlib-only Python 3.8+. If `/usr/local/bin` is not
writable, call `~/synology-nas-cli/bin/nas` directly. On a phone shell that runs on
another computer, remember the NAS must be reachable **from that computer**, not from
the phone.

Find the box when the address is unknown (sends no credentials):

```bash
nas discover --subnet 192.168.1.0/24
```

## 2. Credentials

Never ask the user to paste a password into chat. Put it in an environment variable or
a secret manager, and reference it by name only. The CLI tries sources in this order:

1. 1Password CLI (`credentials.op_password`, `op://VAULT/ITEM/field`)
2. `NAS_PASSWORD_COMMAND` / `credentials.password_command` — any command that prints
   the password (Keychain, `pass`, `bw`, ...)
3. OS keychain entry written by `nas login --save`
4. `NAS_USER` + `NAS_PASSWORD`
5. interactive prompt (only when stdin is a terminal)

Force one source with `NAS_CREDENTIAL_SOURCE=op|command|keychain|env|prompt`.

Origin URLs go in `NAS_ORIGINS` (comma-separated, LAN first then VPN/Tailscale) or in
the config file. Older aliases `NAS_LAN_ORIGIN` / `NAS_ORIGIN` still work.

```bash
# example: wire it up without a config file
export NAS_ORIGINS="https://192.168.1.10:5001,https://nas.example.ts.net:5001"
nas whoami
```

`nas setup` writes a config file and pins the TLS certificate on first use; it exits 3
with a JSON `missing` list when it needs a value from a person — relay that question,
then call it again with the answer.

## 3. Verify before doing anything else

```bash
nas whoami     # backend, origin, credential source, account, admin flag, DSM build
nas doctor     # config, credentials, origin, TLS, login, DSM version, 2FA, clock
```

`doctor` returns one FAIL per real problem with a `next_step`. Fix those first; every
other command depends on a working session.

## 4. Safety model — read before any write

DSM has no undo for several of these, and two of them can lock the user out:

- **AutoBlock**: DSM's default blocks a source address after 10 failed sign-ins in
  5 minutes, often permanently. A wrong password typed twice is enough to start. The
  CLI reports a failed sign-in once and stops — do not retry blindly. Recovery needs
  another address or the rear RESET button.
- **Firewall**: applying a default-deny profile drops sessions from addresses it does
  not allow, including the one you are connected through. `nas firewall` refuses
  without `--force-firewall` for exactly this reason.
- **Upgrade**: `nas upgrade --yes` installs and reboots the NAS. Services go down.
- **Root scripts** (`root-exec`, `task create-root`, `incident --deep`) are staged
  through Task Scheduler, where every DSM administrator can read the text while the
  task exists. Never put a secret in one.
- **Writes are plan-then-apply**: most write subcommands print the exact API call and
  need `--yes` to execute, then read the result back. Show the user the plan before
  passing `--yes`; `--dry-run` exists where it matters.

Read-only commands (`status`, `health`, `storage`, `logs`, `inventory`, `services`,
`net`, `exposure`, `alert`, `incident`) are safe to run unprompted.

## 5. What to run

| The user asks | Command |
|---|---|
| overall state, DSM version, patch verdict | `nas status` |
| disks, SMART, temps, pools, UPS, CPU/RAM | `nas health` |
| why a pool is degraded / which slot is missing | `nas storage` |
| shares, packages, containers, users, scheduled tasks | `nas inventory` |
| failed or external sign-ins, one account's history | `nas logs [--user NAME] [--since ...]` |
| is SSH/SMB/FTP/QuickConnect/AutoBlock on | `nas services` |
| which ports are reachable from outside | `nas exposure` |
| why the NAS is beeping / silence it | `nas beep`, `nas beep off` |
| docker containers, images, compose projects, logs | `nas docker ps\|images\|projects\|logs NAME` |
| files on the NAS, upload/download a tree, verify a copy | `nas fs ls\|get\|put\|verify\|rm` |
| shared folders, create one | `nas share`, `nas share create NAME --yes` |
| packages: list/install/start/stop/uninstall | `nas pkg list\|install ID\|start ID` |
| firewall rules, AutoBlock, account protection | `nas firewall`, `nas security` |
| certificates | `nas cert` |
| time zone, NTP | `nas time`, `nas time set` |
| MailPlus: one-pass status | `nas mail` |
| mail queue, log, quarantine, spam reports | `nas mail queue\|log\|quarantine\|reported` |
| DKIM record, DNS records check | `nas mail dkim DOMAIN`, `nas mail dns DOMAIN --public-ip IP` |
| scheduled 10-minute monitoring | `nas alert`, `nas alert-deploy` |
| ransomware audit / fix / freeze / recovery | `nas incident`, `nas incident fix`, `nas incident contain`, `nas incident rescue` |
| DSM update | `nas upgrade --dry-run` first, then `nas upgrade` |
| any API call the CLI does not wrap | `nas api SYNO.Core.System info --version 1` |

Full command reference: `references/commands.md`.
Error codes, AutoBlock recovery, common failures: `references/troubleshooting.md`.
Hardening checklist and the C3RB3R/.L0CK3D incident runbook: `references/security.md`.

## 6. Reporting

Answer the question first, then evidence. For health-type asks use:

```markdown
# <NAS name> · <model> · DSM <build>

## 结论
<one line: ok / attention / broken>

## 存储
<disks, pool, volume, free space>

## 需要注意
<findings with the command that produced them>
```

Quote the numbers the CLI gave (`nas health`, `nas storage`) rather than rounding them
away, and name the command behind each finding so the user can re-run it.

## 7. Agent usage notes

- Add `--json` for machine-readable output and `--no-input` so nothing waits on a
  prompt; both work before or after the subcommand.
- Exit codes carry meaning: 3 = needs a human decision, 4 = sign-in rejected,
  5 = AutoBlock blocked this address, 6 = NAS unreachable or mid-upgrade,
  7 = TLS certificate changed. Branch on them instead of parsing stderr.
- A session is per-command by default; `nas login` caches one for faster repeats.
- The CLI also runs as an MCP server (`nas mcp`) if the user prefers tool calls over
  shell commands.

## Credit

CLI and DSM knowledge from
[synology-nas-cli](https://github.com/akari-sora/synology-nas-cli) by Akari Sora, MIT —
see `UPSTREAM_ATTRIBUTION.md`. Synology, DSM, DiskStation and MailPlus are trademarks
of Synology Inc.; this skill is independent and not affiliated with Synology.

