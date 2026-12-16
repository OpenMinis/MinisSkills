# Troubleshooting

## Exit codes

Branch on these instead of parsing stderr.

| Code | Meaning |
|---|---|
| 0 | success; for `alert`/`health`/`storage`/`incident` nothing needs attention |
| 1 | command failed, **or** the result needs attention (warning/critical finding, a FAIL item, a change waiting for an override flag) |
| 2 | usage error or invalid config file |
| 3 | needs a human decision and input is off (`--no-input`, `NAS_NO_INPUT=1`, non-tty stdin) — includes every write without `--yes`, `setup` with missing fields, `api` write without `--allow-write` |
| 4 | DSM rejected the sign-in (400 wrong password, 401 disabled, 403/404 2FA code, 406 2FA enforced but not enrolled, 408-410 password expired) |
| 5 | AutoBlock has blocked this source address (login error 407) |
| 6 | NAS unreachable (no origin accepted TCP) or not ready (498 upgrading, 499 post-upgrade tasks) |
| 7 | TLS certificate differs from the one trusted on first use |
| 130 | interrupted |

`nas doctor` exits 1 when any check fails; the JSON `checks[].next_step` says what to do.

## DSM API error codes

| Code | Meaning |
|---|---|
| 400 | wrong account or password on `SYNO.API.Auth` (**counts toward AutoBlock**), or invalid parameter on `SYNO.FileStation` |
| 401 | account disabled |
| 403 / 404 / 406 | 2FA code required / wrong / enforced but not enrolled. On `SYNO.FileStation`, 403 means file permission denied |
| 407 | this source address is blocked by AutoBlock |
| 498 / 499 | DSM is installing an update / not ready after an upgrade — `nas upgrade --wait-only` |
| 105 | insufficient privilege (non-admin, or a call that wants `SYNO.Core.User.PasswordConfirm` or root `synowebapi`) |
| 106 / 107 / 119 | session timed out / replaced / not found; 119 on a fresh session means the SynoToken was not in the URL |
| 102 / 103 / 104 | API / method / version not available — check `SYNO.API.Info` |
| 114 / 120 | missing / invalid parameter, often JSON encoding |

## AutoBlock: the one that bites

DSM's default blocks a source address after **10 failed sign-ins within 5 minutes**,
often permanently (`expire_day 0`). Consequences for an agent:

- Never retry a wrong password in a loop. The CLI reports a failed sign-in once and
  stops; each rerun with the same wrong credential adds another failure.
- Exit 5 means you are already blocked — stop, tell the user, do not retry.
- Recovery needs a different source address (Control Panel > Security > Protection >
  Allow/Block List) or the rear RESET button held ~4 s until one beep (Mode 1 reset).
- The Tailscale DSM package in userspace mode makes every tailnet device appear as
  `127.0.0.1`, so a block on `127.0.0.1` locks out the whole tailnet. Set
  `incident.autoblock_allow_loopback: true` to allow-list it.

## Common failures and why

| Symptom | Cause | Fix |
|---|---|---|
| `discover` finds the box but `setup` says Web Assistant | DSM is not installed, or the box is mid-migration/reset | reinstall or migrate DSM first |
| exit 7 after a certificate renewal | the pin from first use no longer matches | verify the new cert, then `nas trust --reset ORIGIN` |
| a package "installed" but is missing | Package Center dependencies were not installed first | use `nas pkg install` (it resolves `deppkgs`), not the raw API |
| `SYNO.Core.Package.Setting.Volume set` → 4502 | "space not ready"; also happens as root when the volume is `background_optimizing` | install with `nas pkg install ID --volume /volumeN` |
| docker bind mount fails | Container Manager refuses a host folder that does not exist | `nas docker project create` makes them first |
| container app rejects its data folder permissions | folders created in a shared folder inherit its ACL | `--no-acl`, or `synoacltool -del DIR; chmod 755 DIR` as root |
| `SYNO.Core.User set` answers 105 even after PasswordConfirm | disabling another account needs root | run through `nas root-exec` |
| scheduled snapshots silently stop | WORM lock was enabled through the API on a model without immutable snapshots | `nas incident` reports `snapshot_worm:<share>` FAIL |
| firewall change drops your own session | default-deny profile does not allow your source address | expect `--force-firewall`; reconnect from an allowed address |
| `nas mail log --since` returns nothing | DSM reads `time_from` only as a JSON string of unix seconds | the CLI handles it; do not hand-roll the call |
| API write "succeeds" but changes nothing | DSM 7 JSON-decodes every field; a bare string can be silently ignored | pass a JSON-encoded value, verify by reading back |

## DSM version advisories

`nas status` reports three advisories. Note the trap: **DSM 7.1 and earlier receive no
fix for SA-26:13 or SA-26:19**, and DSM's automatic updater does not cross
major/minor branch boundaries — so a box on 7.1.1 can display "Your DSM version is up
to date" while remaining vulnerable. `nas doctor` fails `dsm_version` in that case.

SA-26:19 is fixed in newer builds than SA-26:13, so a box can be past one and still be
exposed to the other. Always read the overall verdict, not a single line.

```bash
nas upgrade --dry-run    # newest .pat or Update pack for this exact model
```

`--install-update` needs `dsm_unique` in the config (e.g. `synology_braswell_716+`) to
find Update packs; it verifies the CDN MD5 and that the pack header names this exact
model, build and branch before installing.

## Deeper reference

The cloned repo carries the full material — read it when the summary above is not
enough:

- `docs/TROUBLESHOOTING.md` — symptom-by-symptom
- `docs/DSM-API-NOTES.md` — API quirks worth knowing before writing a raw call
- `docs/EXIT-CODES.md` — per-command exit code semantics
- `docs/AGENT-RUNBOOK.md` — the full agent sequence for setup and incident work
