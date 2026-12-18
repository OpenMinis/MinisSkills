---
name: haro-memory
description: >
  Use HaroMemory (`haro` CLI / `haro-mcp` server) as a vectorless, single-SQLite-file,
  Prefix-KV-Cache-native long-term memory engine inside Minis. Supports semantic cross-lingual
  recall (CN/EN), ~1ms zero-LLM structured writes, atomic multi-turn extraction with
  timestamp-safe conflict resolution, logical deletion (LSM tombstones), idle compaction,
  and optional single-writer Op-Log multi-device sync across iPhone, Mac, and Android.
  Trigger whenever the user asks to install or use HaroMemory (`haro`), wants semantic or
  multi-hop long-term memory recall beyond literal substring search, wants to remember
  preferences/decisions/project rules/deadlines persistently across sessions, wants to
  resolve conflicting or outdated memories, or asks to sync agent memories across devices
  (e.g., "用 HaroMemory 记住", "帮我回忆之前聊过的...", "装一下 haro memory",
  "recall what we decided", "save this to HaroMemory", "sync my memories").
compatibility: >
  POSIX sh + curl + tar (works out of the box in Minis Alpine aarch64 iSH sandbox, Android
  PRoot aarch64, Linux, and macOS via static musl/native prebuilt binaries — no Rust toolchain
  or vector database required). Requires an OpenAI-compatible LLM endpoint (local or cloud)
  for semantic recall and multi-turn extraction; `remember-structured` runs offline in ~1ms.
---

# HaroMemory (`haro`)

Store and recall long-term agent memories using [HaroMemory](https://github.com/harlliu/HaroMemory)
(Apache-2.0) — a vectorless, single-SQLite-file memory engine with append-only Prefix KV Caching,
size-aware adaptive granularity routing, and LSM conflict resolution.

Why use `haro` alongside or beyond Minis's built-in Markdown daily logs:
- **Semantic & cross-lingual recall**: finds synonyms, paraphrases, and CN/EN matches instead of literal substring scanning.
- **No cross-session prompt bleed**: recalls only query-relevant memories instead of injecting recent raw daily logs verbatim.
- **Automatic conflict resolution & deduplication**: supersedes outdated facts cleanly with LSM tombstones rather than letting contradictory notes pile up.
- **Single SQLite file + zero vector DB**: runs natively inside the Minis Linux sandbox using a static `aarch64-unknown-linux-musl` binary.

## 1. Install (once per sandbox)

Run the bundled installer script, which detects the sandbox architecture (Alpine `aarch64` musl, `x86_64` musl/glibc, or macOS), downloads the matching release archive from GitHub Releases, verifies its SHA-256 checksum, and installs `haro` and `haro-mcp`:

```sh
sh scripts/install.sh
```

Verify installation:

```sh
haro --version
```

If `/usr/local/bin` is not writable, the script automatically installs into `$HOME/.local/bin` — add `export PATH="$HOME/.local/bin:$PATH"` if needed.

## 2. Configure `~/.haro/config.json` (keep secrets out of chat)

Never paste API keys into conversation logs or commit them to files in shared folders. Guide the user to create `~/.haro/config.json` with `chmod 600` (or export `HARO_BASE_URL`, `HARO_API_KEY`, `HARO_WRITER_MODEL`, `HARO_COMPARE_MODEL` via Minis environment variables):

```json
{
  "db": "~/.haro/memory.db",
  "base_url": "https://api.example.com/v1",
  "api_key": "YOUR_API_KEY",
  "writer_model": "deepseek-flash",
  "compare_model": "deepseek-flash",
  "namespace": "default",
  "fallback_mode": "full",
  "disable_thinking": true,
  "enable_conflict_resolution": true,
  "enable_multihop_recall": false
}
```

> **Storage safety**: Keep `"db"` at `~/.haro/memory.db` (inside the sandbox home directory) rather than `/var/minis/memory/` so live SQLite WAL files are never corrupted by external Files-app edits.

### Optional multi-device sync

To sync memories across iPhone, Mac, and Android without a server, add a shared folder path (`sync_dir`, e.g., an rclone-mounted remote or synced folder) and a unique `device_id` per device:

```json
{
  "sync_dir": "/path/to/shared/haro-oplog",
  "device_id": "minis-iphone"
}
```

Each device appends only to its own `<sync_dir>/<device_id>/ops-XXXXXX.jsonl`, avoiding SQLite lock conflicts.

## 3. Core Workflows

### Recall relevant memories (`haro recall`)

Run at the start of a task or whenever the user refers to prior projects, preferences, decisions, deadlines, or past conversations:

```sh
haro recall "What database pooling setup did we choose for the order service?"
```

### Fast zero-LLM structured write (`haro remember-structured`)

Prefer this (~1 ms, zero LLM cost, works offline) whenever you have already distilled a single clear, durable, non-conflicting fact:

```sh
haro remember-structured \
  --detail "Order service uses PgBouncer in transaction pooling mode with default_pool_size=60." \
  --summary "Order service uses PgBouncer transaction pooling (pool_size=60)." \
  --keywords "PgBouncer,PostgreSQL,OrderService,connection-pool"
```

### Multi-fact or conflict-aware write (`haro remember`)

Use `haro remember` when capturing dense notes, multi-turn transcripts, or updates that may supersede earlier memories (pass `--session-time` whenever known so relative dates like "yesterday" or "next month" are anchored accurately):

```sh
haro remember --session-time "2026-12-18 20:00" --source-id "chat_42" \
  "Switched analytics from Redshift to ClickHouse Cloud in Tokyo with 90-day TTL."
```

For multi-turn transcripts, pipe a JSON array `[{"role":"user","content":"..."},{"role":"assistant","content":"..."}]` via stdin:

```sh
printf '%s\n' '[{"role":"user","content":"I switched my main editor from VS Code to Neovim."}]' \
  | haro remember --session-time "2026-12-18 20:00" --source-id "chat_43"
```

### Update, Forget, Sync, Stats & Compaction

```sh
haro update <memory_id> "Updated factual content replacing the old memory."
haro forget <memory_id>     # Logical delete (LSM tombstone), excluded immediately
haro stats                  # Inspect active memories, tombstones, keywords, blocks
haro compact                # Reclaim dead keywords and dirty summary blocks
haro sync                   # Pull/push single-writer Op-Logs when sync_dir is set
```

## 4. Privacy & Safety Rules

- **Never store secrets or sensitive PII**: do not write API keys, passwords, tokens, private keys, bank/card numbers, ID numbers, or home addresses into HaroMemory.
- **Avoid ephemeral noise**: save durable preferences, decisions, project conventions, caveats, and deadlines — not raw stack traces or transient small talk.
- **Confirm before destructive deletes**: when forgetting a memory by ID, verify the ID via `haro recall` first so the wrong entry is never tombstoned.
