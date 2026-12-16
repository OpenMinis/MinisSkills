# Upstream Attribution

## Upstream project

This skill documents and wraps a third-party command line tool. It is not a fork of it,
and it does not bundle or redistribute its code.

- Project: `synology-nas-cli` — a zero-dependency Python CLI and MCP server for the
  Synology DSM 7 Web API
- Repository: <https://github.com/akari-sora/synology-nas-cli>
- Original author: Akari Sora
- License: MIT (SPDX `MIT`)
- Version documented here: 1.7.0

## What this skill does and does not contain

| | |
|---|---|
| Bundled from upstream | nothing — no upstream source, docs or assets are copied into this directory |
| Written for this skill | the trigger description, the install steps, the credential guidance, the safety model, the command selection table, the reporting format, and the three reference files |
| Derived from upstream material | the command surface, the DSM API error-code semantics, the exit-code meanings, the AutoBlock behaviour and the C3RB3R/`.L0CK3D` incident facts |

The prose is original. The factual content about what the CLI can do, what its error
codes mean, and what the upstream incident documentation reports was read from the
upstream repository and its `docs/` tree, then condensed and reorganised. Users who
need the full material are pointed at the upstream files
(`docs/HARDENING.md`, `docs/INCIDENT-C3RB3R.md`, `docs/DSM-API-NOTES.md`,
`docs/TROUBLESHOOTING.md`, `docs/EXIT-CODES.md`, `docs/AGENT-RUNBOOK.md`) rather than
having them inlined here.

## Installation model

`scripts/install.sh` clones the upstream repository and links `bin/nas` onto PATH. It
fetches the tool from its own source at install time; nothing is vendored into this
skill. Anyone using this skill gets the upstream MIT licence terms for the tool itself,
directly from upstream.

## Credentials

This skill deliberately keeps secrets out of the skill directory. It documents the
upstream credential chain (1Password CLI, `NAS_PASSWORD_COMMAND`, OS keychain,
`NAS_USER` + `NAS_PASSWORD`, prompt) and tells the agent to reference credentials by
name, never to echo them, and never to ask a user to paste a password into chat.

## Trademarks

"Synology", "DSM", "DiskStation" and "MailPlus" are trademarks of Synology Inc. This
project is independent and is not affiliated with or endorsed by Synology.
