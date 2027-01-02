---
name: liteshell-toolbox
description: >
  Zero-dependency pure-JavaScript CLI toolkit for Minis LiteShell (and minimal
  environments lacking Python or native archiving/document utilities). Provides
  zip, tar/gzip, Office and EPUB text extraction (docx, xlsx, pptx, epub),
  CSV/TSV/YAML/TOML/INI/ENV conversion, HTML-to-Markdown cleanup, unified diff
  patching, offline hash/HMAC/JWT/hex inspection, lightweight GitHub archive
  fetching, and media/PDF header metadata sniffing via `node`. Use this skill
  whenever the active computer is LiteShell (`uname -s` is `LiteShell`) and the
  user asks to zip/unzip, tar/untar/gzip, read Word/Excel/PowerPoint/EPUB files,
  convert CSV/YAML/TOML/INI, clean fetched web pages, apply `.patch`/`.diff`
  files, inspect JWTs/HMACs/hashes/hex, fetch a GitHub repo without git, or check
  image/video/MP3/PDF metadata — or on any computer when native tools like `zip`,
  `unzip`, `tar`, `patch`, `pandoc`, or `python3` are missing.
compatibility: Minis LiteShell (with Allow JavaScript Execution enabled) or Node.js 18+
---

# LiteShell Toolbox

A collection of 9 self-contained, zero-dependency JavaScript CLI scripts in `scripts/`. Each script is intentionally bundled as a single file because LiteShell's `node`/`js` runner has no `require()`/`import` loader. Every script runs identically under **LiteShell's built-in `node` / `js` runner** and **standard Node.js 18+**.

## Step 0: Environment Check & Routing

Run `uname -s` first to decide whether to use these scripts or native system binaries:

1. **When `uname -s` returns `LiteShell`**:
   - Run `node <skill-dir>/scripts/<tool>.js ...` (where `<skill-dir>` holds this `SKILL.md`, e.g. `/var/minis/skills/liteshell-toolbox`).
   - Pass `-h` for usage on any tool or subcommand (`--help` is also forwarded on LiteShell `v1.3.5+`).
   - Treat `<skill-dir>` as read-only and never write output or temp files inside it; write to `/var/minis/workspace` (persistent) or `/tmp` (in-memory).
   - **If `node` exits `126`**:
     - `Allow JavaScript Execution` disabled → tell the user to enable **Allow JavaScript Execution** in LiteShell settings, and state clearly that **enabled JS scripts run with full provider privileges (not sandboxed)**.
     - `sshReadOnly` enabled → Read-Only Remote Mode disables `js`/`node`.
   - **Performance**: run multi-MB archive/hash scripts sequentially on JSCore, and prefer `ssh` with native remote tools for `/remote/*` files.
2. **When `uname -s` returns `Linux` or `Darwin` (non-LiteShell)**:
   - Prefer native `zip`, `unzip`, `tar`, `gzip`, `patch`, or `python3` when installed; fall back to `node <skill-dir>/scripts/<tool>.js` when missing (e.g., offline `.docx`/`.xlsx`/`.pptx`/`.epub` extraction or HTML-to-Markdown cleanup).

## Tool Routing Table

| Task | Script | Quick Command |
|---|---|---|
| Pack / list / unpack `.zip` | `scripts/zip.js` | `node <skill-dir>/scripts/zip.js pack out.zip dir/` / `unpack out.zip ./dest` |
| Pack / list / unpack `.tar`, `.tar.gz`, `.tgz`, `.gz` | `scripts/tar.js` | `node <skill-dir>/scripts/tar.js unpack pkg.tar.gz ./dest` |
| Extract text / tables / JSON from `.docx`, `.xlsx`, `.pptx`, `.epub` | `scripts/office.js` | `node <skill-dir>/scripts/office.js extract [--format json] report.docx` |
| Convert CSV / TSV / YAML / TOML / INI / `.env` ↔ JSON / MD | `scripts/convert.js` | `node <skill-dir>/scripts/convert.js --from csv --to json data.csv` |
| Clean HTML to Markdown or extract meta / links / tables | `scripts/html2md.js` | `curl -sL URL \| node <skill-dir>/scripts/html2md.js --base URL` |
| Check, apply, or reverse Unified Diff patches | `scripts/patch.js` | `node <skill-dir>/scripts/patch.js --check fix.patch` |
| Hash (MD5/SHA-1/256/512), HMAC, offline JWT, URL/B64URL, hex | `scripts/crypto.js` | `node <skill-dir>/scripts/crypto.js jwt "$TOKEN"` |
| Read-only GitHub repo or subdirectory fetch (no `git` needed) | `scripts/gh-get.js` | `node <skill-dir>/scripts/gh-get.js --subdir docs owner/repo ./docs` |
| Inspect PNG, JPEG/EXIF, WebP, GIF, MP4/MOV, MP3/ID3, PDF headers | `scripts/media-meta.js` | `node <skill-dir>/scripts/media-meta.js photo.jpg` |

For exact flags, JSON schemas, and limits, read [references/tools-reference.md](references/tools-reference.md) on demand.

## Core Workflows

- **Analyze documents or spreadsheets with `jq`** (`--format json` works on `.docx`, `.xlsx`, `.pptx`, and `.epub`):
  ```sh
  node <skill-dir>/scripts/office.js extract --sheet 1 --format json sales.xlsx | jq '[.[] | select(.Region == "APAC") | .Revenue] | add'
  node <skill-dir>/scripts/office.js extract --format json report.docx | jq '.tables[0]'
  ```
- **Fetch a webpage as clean Markdown**:
  ```sh
  curl -sL https://example.com | node <skill-dir>/scripts/html2md.js --base https://example.com
  ```
- **Inspect before extracting untrusted archives**:
  ```sh
  node <skill-dir>/scripts/zip.js list incoming.zip
  node <skill-dir>/scripts/zip.js unpack --max-mb 16 incoming.zip ./sandbox_out
  ```
- **Dry-run a diff before modifying files**:
  ```sh
  node <skill-dir>/scripts/patch.js --check changes.diff && node <skill-dir>/scripts/patch.js changes.diff
  ```

## Safety Boundaries & Operational Rules

- **Full-privilege execution**: `Allow JavaScript Execution` runs `js`/`node` with **full provider privileges (not sandboxed)**. Only run trusted scripts.
- **Fail-closed archives & patches**: `zip.js`, `tar.js`, `gh-get.js`, and `patch.js` pre-validate entries, parent paths, and destination conflicts **before writing any file**—rejecting `..`, absolute paths, drive letters, NUL bytes, symlinks, hardlinks, non-directory parent files, special files, encrypted entries, ZIP64, existing-file conflicts (`!force`), partial `+++ /dev/null` deletions, and unsupported patch types (binary, copy, symlink, mode-only).
- **Fail-loud parsing & flags**: `convert.js` rejects multi-document YAML (`---`), multi-line plain YAML scalars, YAML anchors/tags, malformed INI/ENV lines, and duplicate keys in YAML/TOML/INI/ENV. `office.js` rejects `--format csv` and `--sheet` on non-`.xlsx` files or with `info`. `patch.js` enforces exact line numbers and context lines (no fuzz/offset matching).
- **Memory & bomb caps**: Archive extraction defaults to `--max-mb 32` (mid-stream enforced) and `10,000` entries; `office.js` defaults to `16 MB` with XML DTD/entity expansion disabled.
- **Secrets & randomness**: Prefer env-var flags (`--key-env`, `--verify-env`, `GITHUB_TOKEN`). `crypto.js uuid`/`rand` fails closed on LiteShell JSCore where no CSPRNG is exposed.
