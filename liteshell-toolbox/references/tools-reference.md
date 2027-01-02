# LiteShell Toolbox — Detailed Tool Reference

All scripts are self-contained and run identically via `node <skill-dir>/scripts/<tool>.js` on Minis LiteShell (`allowJs` enabled; full provider privileges, not sandboxed) and Node.js 18+. Pass `-h` (or `--help` on LiteShell `v1.3.5+` / Node.js) on any script or subcommand to print usage.

---

## 1. `zip.js` — ZIP Archives (Store + RFC 1951 Deflate)

```sh
node scripts/zip.js pack [-0|--store] <archive.zip> <path...>
node scripts/zip.js list <archive.zip>
node scripts/zip.js unpack [-f|--force] [--max-mb N] <archive.zip> [dest_dir]
```

- Uses a fast 32 KB + 16 KB incompressibility probe on large files (`> 64 KB`) and automatically falls back to Store (`method 0`) when Deflate does not shrink a file (keeps multi-MB random/media archives fast).
- `pack` archives each input path under its basename (e.g., `pack out.zip dir/a.txt` stores `a.txt`; pass the directory `pack out.zip dir` to keep `dir/a.txt`), skips symlinks and the output archive itself, and rejects duplicate archive entry names.
- Pre-validates **all** Central Directory entries and **all** destination conflicts (existing files without `-f`, directory/file clashes, duplicate targets, symlink ancestors, non-directory parent files) **before writing any file**; rejects Zip-Slip, Unix symlinks (`0o120000`), special file types, encrypted entries, ZIP64, and CRC-32 / size mismatches.
- Preserves Unix executable bits (`0o755` vs `0o644`) on Node.js round-trips (never restores setuid/setgid/sticky). LiteShell's MemFS/WebDAV does not store POSIX mode bits; `unpack` prints a stderr notice when executable entries are present on LiteShell.
- Default extraction limit: `--max-mb 32` (max `128`), `10,000` entries.

---

## 2. `tar.js` — TAR, TAR.GZ, TGZ, and GZIP

```sh
node scripts/tar.js pack [-z|--gzip] <archive.tar[.gz]> <path...>
node scripts/tar.js list [--max-mb N] <archive.tar[.gz]>
node scripts/tar.js unpack [-f|--force] [--max-mb N] <archive.tar[.gz]> [dest_dir]
node scripts/tar.js gzip <in_file> <out.gz>
node scripts/tar.js gunzip [-f|--force] [--max-mb N] <in.gz> <out_file>
```

- `pack` archives each input path under its basename (pass a parent directory to preserve subdirectories), enables GZIP automatically when the output filename ends with `.tar.gz`, `.tgz`, or `.gz`, and emits PAX extended headers for paths longer than 99 bytes or containing non-ASCII UTF-8 characters.
- `list` and `unpack` auto-detect GZIP magic bytes (`1f 8b`) and parse USTAR, PAX (`x`/`g`), and GNU LongName (`L`) headers.
- Pre-validates all entries, non-directory parent paths, and destination conflicts before writing anything; rejects symlinks (`2`), hardlinks (`1`), device/FIFO entries, Tar-Slip paths (after PAX resolution), and GZIP CRC-32/ISIZE mismatches.
- Preserves executable bits (`0o755`/`0o644`) on Node.js round-trips; prints a stderr notice when executable entries are unpacked on LiteShell (no POSIX `chmod`).

---

## 3. `office.js` — Offline Office & EPUB Extractor

```sh
node scripts/office.js info [--max-mb N] <file.docx|xlsx|pptx|epub>
node scripts/office.js extract [--format md|json|csv] [--sheet NAME|INDEX] [--max-mb N] <file>
```

- `--format md` (default) and `--format json` work for **all 4 formats**. `--format csv` and `--sheet` apply to `.xlsx` only (rejected with a non-zero error on other formats or with `info`).
- **`.docx`**: extracts headings (`Heading1..6`), paragraphs, list items, and tables—including block-level and cell-level `<w:sdt>` content controls, `<w:moveTo>`, and inline rendering of nested `<w:tbl>` tables—while skipping deleted/moved-from tracked revisions (`<w:del>`, `<w:moveFrom>`). `--format json` emits `{ type: "docx", blocks, tables }`.
- **`.xlsx`**: lists sheets with `info`; extracts a single sheet (`--sheet Sales` or `--sheet 1`, 1-based) or all sheets as `md`, `csv`, or `json`.
  - In `json` mode, numeric cells emit native JSON `number` values (integers exceeding `Number.MAX_SAFE_INTEGER` are preserved as exact strings), booleans emit `boolean`, duplicate headers are deduplicated (`Amount`, `Amount_2`, ...), and Excel date/time/duration styles (`xl/styles.xml`, `date1904`) are distinguished cleanly: date cells emit timezone-less ISO-8601 (`YYYY-MM-DD` / `YYYY-MM-DDTHH:MM:SS`), pure clock-time cells emit `HH:MM:SS` for `0 <= serial < 1` (keeping raw numbers for `>= 1`), and elapsed duration cells (`[h]:mm`, format `46`, etc.) emit total `HH:MM:SS` (e.g., `1.5` → `"36:00:00"`).
  - Merged cells: only the top-left cell of a merged range stores a value in OOXML; secondary cells emit `""`.
- **`.pptx`**: extracts slides in numerical order plus speaker notes matched via `ppt/slides/_rels/<slide>.rels` (falling back to `notesSlideN.xml` only if `.rels` is absent). `--format json` emits `{ type: "pptx", slides: [{ slide, lines, notes }] }`.
- **`.epub`**: parses `META-INF/container.xml` → OPF manifest/spine in reading order. `--format json` emits `{ type: "epub", title, chapters: [{ index, path, text }] }`.
- Security: default `--max-mb 16` (max `64`), rejects ZIP traversal in internal rels/OPF paths, disables XML DTD/entity expansion (no XXE / Billion Laughs).

---

## 4. `convert.js` — Structured Data Converter

```sh
node scripts/convert.js --from <csv|tsv|yaml|toml|ini|env|json> --to <json|csv|tsv|md|yaml|ini|env> [--no-header] [--max-mb N] [file|-]
```

- Reads a file or `stdin` (default limit `16 MB`, max nesting depth `64`).
- Rejects prototype-polluting keys (`__proto__`, `constructor`, `prototype`).
- **CSV / TSV**: full RFC 4180 quoted field, embedded newline, and escaped quote (`""`) support; duplicate headers are deduplicated (`col`, `col_2`, ...).
- **YAML**: strict practical config subset (mappings, nested objects, sequences, flow `[...]`/`{...}`, block scalars `|`/`>`, quoted scalars, inline `--- <value>`, comments). Fails loudly on multi-document streams (`---` at column 0 outside block scalars), multi-line plain scalars, duplicate keys, anchors/aliases (`&`/`*`), merge keys (`<<`), custom tags (`!tag`), or trailing unparsed content.
- **TOML**: tables `[a.b]`, array of tables `[[items]]` (with per-element sub-tables `[items.sub]`), inline tables, multiline arrays, and `"""`/`'''` multiline strings (top-level and inside arrays/inline tables). Fails loudly on duplicate keys or duplicate table definitions.
- **INI / ENV**: fails loudly on malformed lines missing `=` and on duplicate keys within the same section or file.

---

## 5. `html2md.js` — HTML Cleaner & Extractor

```sh
node scripts/html2md.js [--mode md|meta|links|tables] [--base URL] [--max-mb N] [file|-]
```

- Shorthand flags: `--meta`, `--links`, `--tables`.
- Strips `<script>`, `<style>`, `<noscript>`, `<template>`, `<svg>`, `<iframe>`, and `<object>`.
- Drops unsafe `javascript:`, `vbscript:`, and `data:` URLs from links/images; resolves relative URLs safely when `--base` is supplied.
- `--meta` extracts `<title>`, `<meta name/property>`, canonical URL, and `<script type="application/ld+json">` JSON-LD objects.

---

## 6. `patch.js` — Unified Diff Patcher

```sh
node scripts/patch.js [--check] [-R|--reverse] [-p N] [--dir DIR] [patch_file|-]
```

- Supports multi-file diffs, file creation (`--- /dev/null`), file deletion (`+++ /dev/null`, requiring hunks to empty the entire file), git renames (`rename from`/`rename to`, pure 100% renames and renames with edits, including `-R` reversal), git C-style octal-escaped UTF-8 paths (`"a/\344\270\255.txt"`), and `\ No newline at end of file`.
- **File modes**: applies `100644`/`100755` `old mode`/`new mode` and `new file mode` with hunks on Node.js (and reverses them with `-R`); on LiteShell (no POSIX `chmod`), allows `new file mode 100644` and fails loudly on `old mode`/`new mode` changes or `new file mode 100755`. Mode-only diffs without hunks and unsupported modes fail loudly everywhere.
- **Strict matching**: hunks match exact line numbers and context lines (no fuzz/offset matching).
- **Fail-loud unsupported diffs**: refuses binary patches, git symlink patches (`mode 120000`), `copy from`/`copy to`, partial deletions (`+++ /dev/null` leaving remaining lines), and mode-only diffs without hunks.
- **Two-phase pre-validated apply**: validates all target paths (contained inside `--dir`, no `..`, no symlinks, no non-directory parent files or intra-patch path conflicts) and computes all patched outputs in memory before writing.

---

## 7. `crypto.js` — Hashes, HMAC, Offline JWT, Encodings, Hex

```sh
node scripts/crypto.js hash <md5|sha1|sha256|sha512> [file|-]
node scripts/crypto.js hmac <sha256|sha512> (--key-env VAR | <key>) [file|-]
node scripts/crypto.js jwt [--verify-env VAR | --verify SECRET] <token|->
node scripts/crypto.js url-encode [text|-]
node scripts/crypto.js url-decode [text|-]
node scripts/crypto.js b64url-encode [file|-]
node scripts/crypto.js b64url-decode [text|-]
node scripts/crypto.js hex [--limit N] [file|-]
node scripts/crypto.js uuid
node scripts/crypto.js rand <1..1024>
```

- `hash` and `hmac` yield cooperatively every 256 KB so multi-MB files do not trip JSCore's watchdog.
- `jwt` decodes header/payload offline, formats `iat`/`nbf`/`exp` as ISO-8601 UTC, reports `expired: true|false`, and when verifying supports `HS256`/`HS512` with constant-time comparison (explicitly rejects `alg: none` and asymmetric algs).
- `uuid` and `rand` require a real CSPRNG (`node:crypto` or `crypto.getRandomValues`) and fail closed on LiteShell JSCore where no CSPRNG is exposed.

---

## 8. `gh-get.js` — Lightweight GitHub Archive Fetcher

```sh
node scripts/gh-get.js [--ref BRANCH|TAG|SHA] [--subdir PATH] [--max-mb N] [-f|--force] <owner/repo> [dest_dir]
```

- Requires network access enabled in LiteShell.
- Strictly validates `owner/repo` and `ref`; only connects to `https://api.github.com` and `https://codeload.github.com`.
- Uses `GITHUB_TOKEN` from environment if set (never printed or logged).
- Strips GitHub's wrapper directory and pre-validates all destination conflicts before extracting with full Zip-Slip, Zip-Bomb (`--max-mb`, default `32`), CRC-32, and no-clobber protection (repo symlinks are safely skipped; preserves executable bits on Node.js and prints a stderr notice on LiteShell when executable entries are unpacked).

---

## 9. `media-meta.js` — Media & PDF Header Inspector

```sh
node scripts/media-meta.js [--max-mb N] <file>
```

- Outputs JSON with `file`, `sizeBytes`, `format`, and format-specific fields:
  - **PNG**: `width`, `height`, `bitDepth`, `colorType`
  - **JPEG**: `width`, `height`, `exif` (`make`, `model`, `dateTime`, `orientation`)
  - **WebP**: `variant` (`VP8`/`VP8L`/`VP8X`), `width`, `height`
  - **GIF**: `version`, `width`, `height`
  - **MP4 / MOV**: `brand`, `durationSec`, `width`, `height`, `codecs` (scans both head and tail `moov` box)
  - **MP3**: `id3Version`, `title`, `artist`, `album`
  - **PDF**: `version`, `pages`, `title`, `author`, `creator`
- Reads only 128 KB head/tail slices on Node.js; enforces `--max-mb` (default `32 MB`) pre-check on LiteShell before reading.
