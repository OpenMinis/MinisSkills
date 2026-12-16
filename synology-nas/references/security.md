# Security and incident response

Two jobs live here: hardening a healthy box before it is attacked, and responding when
one already is. Both are driven by the same CLI.

## Hardening checklist

Run the check column first — most of these are read-only and safe to run unprompted.
Apply only what the user agrees to; each apply command prints a plan before `--yes`.

| # | Area | Check | Apply |
|---|---|---|---|
| 1 | DSM version and patches (SA-26:13, SA-26:18, SA-26:19, SA-24:20) | `nas status`, `nas doctor`, `nas incident` | `nas upgrade --yes`, `nas upgrade --install-update --yes`, or `nas incident fix --upgrade --yes` |
| 2 | Vulnerable or unused packages (SA-26:14 PHP2Shell, SA-26:17 Plex2Shell) | `nas inventory`, `nas pkg list`, `nas incident` | `nas incident fix --only packages --yes`, `nas pkg stop ID`, `nas pkg uninstall ID` |
| 3 | Default-deny DSM firewall on every interface | `nas net`, `nas exposure`, `nas incident --probe` | `nas incident fix --only firewall --yes` |
| 4 | QuickConnect and router UPnP port forwarding off | `nas services`, `nas incident` | `nas incident fix --only quickconnect,router_port_forwarding --yes` |
| 5 | VPN / Tailscale instead of public port forwards | `nas tailscale status` | `nas tailscale login-url` |
| 6 | Container port binding hygiene | `nas inventory`, `nas exposure` | bind container ports to `127.0.0.1` or a LAN IP |
| 7 | Deactivate the built-in `*****` account | `nas inventory`, `nas incident` | `nas incident fix --only *****_account --yes` |
| 8 | Strong unique administrator passwords | `nas doctor`, `nas whoami` | `nas incident fix --rotate-password --yes` |
| 9 | 2-step verification and trusted devices | `nas doctor`, `nas inventory` | `nas setup --otp-code CODE --trust-device`, `nas login --trust-device` |
| 10 | AutoBlock and account protection | `nas services`, `nas incident` | `nas incident fix --only autoblock --yes` |
| 11 | SMB minimum protocol (SMB2+), FTP/NFS/SSH services | `nas services`, `nas incident` | `nas incident fix --only smb_min_protocol --yes` |
| 12 | Scheduled Btrfs snapshots, GFS retention, immutable snapshots (WORM) | `nas incident`, `nas alert --no-update` | `nas incident fix --only snapshot_worm,snapshots --ransom-scan --yes` |
| 13 | 3-2-1 off-site and offline versioned backups | `nas inventory` | configure in Hyper Backup (no CLI wrap) |
| 14 | Log Center, Security Advisor, continuous webhook alerts | `nas logs`, `nas alert --no-update` | `nas alert-deploy --test` |

Upstream keeps the reasoning, sources and DSM UI path (English + 繁體中文) for every
item: `docs/HARDENING.md` in the cloned repo. Read it before applying anything the
user has not explicitly approved.

## C3RB3R / `.L0CK3D` ransomware

October 2026 campaign against internet-exposed Synology NAS devices. Indicators: files
get a `.L0CK3D` extension (zero, not the letter O) and every directory gains a
`read-me3.txt` ransom note containing `C3RB3R INSTRUCTIONS` plus a locally generated
6-digit device ID.

What is known:

- Synology attributes it to exploitation of a flaw patched back in December 2024
  (Synology-SA-24:20) on devices running outdated DSM.
- Qihoo 360 attributes the initial access to CVE-2026-13684 and CVE-2026-13639, both
  fixed in Synology-SA-26:13, used as 1-days.
- The encryptor uses a per-file ChaCha8 key with a 64-bit nonce, wrapped with RSA-2048
  and appended to the file; it fully encrypts 187 high-value extensions, partially
  encrypts others, and skips 27 system directories.
- Community reports say encrypted files grow by 588 bytes and that known decryptors
  (Kaspersky RakhniDecryptor, Emsisoft, Dr.Web) do not work on them. Treat recovery
  as backup-dependent, not decryptor-dependent.

### Response order

1. **Do not pay, do not reboot into place, do not delete anything yet.**
2. `nas incident` — read-only audit; exit 1 when any FAIL item exists.
3. `nas ransom-scan` — confirm the scope across every visible share.
4. `nas incident contain --yes` — freeze candidate processes and stop sync packages so
   the encryption stops spreading.
5. `nas incident fix --dry-run` then `nas incident fix --yes` — apply hardening.
6. `nas incident rescue --yes --capture-dir /SHARE/rescue` — recovery; on failure it
   names `failed_step` and the same command continues from there.
7. Verify from a backup, not from the NAS itself.

`nas incident contain` and `rescue` are destructive-adjacent and require `--yes` typed
on the command line. Show the user the plan and get explicit confirmation first.

Full IoC list, sources and step-by-step verification: `docs/INCIDENT-C3RB3R.md`
(also `.zh-CN.md` and `.zh-TW.md`) in the cloned repo.

## Rules for an agent working on a NAS

- Read-only commands are free. Anything with `--yes`, `--force-firewall`,
  `incident contain/rescue`, `upgrade`, or a password change needs the user's explicit
  go-ahead in that conversation.
- Never write a secret into a root script (`root-exec`, `task create-root`,
  `incident --deep`): the text is readable by every DSM administrator while the task
  exists.
- Never print a credential. Reference `$NAS_PASSWORD` or a secret manager path; use
  `nas fs get PATH LOCAL --secret` for files whose content must not enter the
  conversation.
- Prefer Tailscale or a VPN over opening ports. If the user insists on exposure, run
  `nas exposure` afterwards and report exactly what is reachable.
- After any firewall or network change, confirm the session survived before doing
  anything else.
