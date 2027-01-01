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
   - Invoke scripts with `node <skill-dir>/scripts/<tool>.js ...` (where `<skill-dir>` is the directory containing this `SKILL.md`, e.g., `/var/minis/skills/liteshell-toolbox`).
   - **Check script help with `-h`** (works on all LiteShell versions; LiteShell `v1.3.5+` also forwards `node <script> --help` to the script, whereas earlier versions intercept bare `--help`).
   - **Treat `<skill-dir>` as read-only and never write output or temp files inside it** (Minis may mount skill directories read-only or writable depending on the environment). Write outputs to `/var/minis/workspace` (persistent) or `/tmp` (in-memory).
   - **If `node` exits with code `126`**:
     - `Allow JavaScript Execution` disabled → stop and inform the user that running these scripts requires enabling **Allow JavaScript Execution** in LiteShell settings, and clearly note that **enabled JS scripts run with full provider privileges (not sandboxed)**—so they should only enable it when they trust the scripts being executed.
     - `sshReadOnly` enabled → explain that Read-Only Remote Mode disables `js`/`node` execution.
   - **Performance & concurrency on LiteShell JSCore**: pure-JS compression and hashing on multi-MB local files take noticeable CPU time; run heavy scripts sequentially (avoid launching multiple CPU-heavy `node` commands concurrently) and prefer SSH pushdown (`ssh` with native remote `zip`/`tar`/`patch`) when operating on `/remote/*` files.
2. **When `uname -s` returns `Linux` or `Darwin` (non-LiteShell)**:
   - Prefer native `zip`, `unzip`, `tar`, `gzip`, `patch`, or `python3` when already installed.
   - Fall back to `node <skill-dir>/scripts/<tool>.js` whenever the required native tool is missing (for example, offline `.docx`/`.xlsx`/`.pptx`/`.epub` extraction without `pandoc`/`openpyxl`, or HTML-to-Markdown cleanup).

## Tool Routing Table

| Task | Script | Quick Command |
|---|---|---|
| Pack / list / unpack `.zip` | `scripts/zip.js` | `node <skill-dir>/scripts/zip.js pack out.zip dir/` / `unpack out.zip ./dest` |
| Pack / list / unpack `.tar`, `.tar.gz`, `.tgz`, `.gz` | `scripts/tar.js` | `node <skill-dir>/scripts/tar.js unpack pkg.tar.gz ./dest` |
| Extract text / tables from `.docx`, `.xlsx`, `.pptx`, `.epub` | `scripts/office.js` | `node <skill-dir>/scripts/office.js extract report.docx` |
| Convert CSV / TSV / YAML / TOML / INI / `.env` ↔ JSON / MD | `scripts/convert.js` | `node <skill-dir>/scripts/convert.js --from csv --to json data.csv` |
| Clean HTML to Markdown or extract meta / links / tables | `scripts/html2md.js` | `curl -sL URL \| node <skill-dir>/scripts/html2md.js --base URL` |
| Check, apply, or reverse Unified Diff patches | `scripts/patch.js` | `node <skill-dir>/scripts/patch.js --check fix.patch` |
| Hash (MD5/SHA-1/256/512), HMAC, offline JWT, URL/B64URL, hex | `scripts/crypto.js` | `node <skill-dir>/scripts/crypto.js jwt "$TOKEN"` |
| Read-only GitHub repo or subdirectory fetch (no `git` needed) | `scripts/gh-get.js` | `node <skill-dir>/scripts/gh-get.js --subdir docs owner/repo ./docs` |
| Inspect PNG, JPEG/EXIF, WebP, GIF, MP4/MOV, MP3/ID3, PDF headers | `scripts/media-meta.js` | `node <skill-dir>/scripts/media-meta.js photo.jpg` |

For full flag reference, formats, and edge-case limits, read [references/tools-reference.md](references/tools-reference.md) on demand.

## Core Workflows

### Combining Toolbox Scripts with LiteShell Built-ins

- **Analyze spreadsheets or CSVs with `jq`** (`.xlsx` numeric cells emit native JSON numbers and date cells emit ISO-8601 strings):
  ```sh
  node <skill-dir>/scripts/office.js extract --sheet 1 --format json sales.xlsx | jq '[.[] | select(.Region == "APAC") | .Revenue] | add'
  node <skill-dir>/scripts/convert.js --from csv --to json data.csv | jq 'length'
  ```
- **Fetch a webpage and read clean Markdown (saves LLM tokens)**:
  ```sh
  curl -sL https://example.com | node <skill-dir>/scripts/html2md.js --base https://example.com
  ```
- **Safely inspect before extracting untrusted archives**:
  ```sh
  node <skill-dir>/scripts/zip.js list incoming.zip
  node <skill-dir>/scripts/zip.js unpack --max-mb 16 incoming.zip ./sandbox_out
  ```
- **Dry-run a diff before modifying workspace files**:
  ```sh
  node <skill-dir>/scripts/patch.js --check changes.diff && node <skill-dir>/scripts/patch.js changes.diff
  ```

## Safety Boundaries & Operational Rules

- **Full-privilege execution warning**: Enabling `Allow JavaScript Execution` in LiteShell lets `js`/`node` scripts execute with **full provider privileges (not sandboxed)**. Only run trusted scripts and never execute untrusted code downloaded from the web.
- **Fail-closed archive & patch extraction**: `zip.js`, `tar.js`, `gh-get.js`, and `patch.js` pre-validate all entries and destination conflicts **before writing any file**—rejecting `..`, absolute paths, drive letters, NUL bytes, symlinks, hardlinks, special device entries, encrypted archives, ZIP64, existing-file conflicts (`!force`), and unsupported patch features (binary, copy, symlink, mode-only diffs).
- **Strict fail-loud parsing**: `convert.js` refuses multi-document YAML (`---`), multi-line plain YAML scalars, YAML anchors/tags, malformed INI/ENV lines, and duplicate keys in YAML/TOML/INI/ENV instead of silently truncating or overwriting values. `patch.js` enforces exact line numbers and context lines (no fuzz/offset matching).
- **Memory & bomb caps**: Archive extraction defaults to `--max-mb 32` (enforceable mid-stream even against lying headers) and `10,000` entries; `office.js` defaults to `16 MB` and disables XML DTD/entity expansion.
- **Secret handling**: Prefer environment-variable options (`crypto.js hmac --key-env`, `crypto.js jwt --verify-env`, `GITHUB_TOKEN` for `gh-get.js`). On LiteShell JSCore where CSPRNG is absent, `crypto.js uuid`/`rand` fails closed rather than falling back to insecure `Math.random()`.
