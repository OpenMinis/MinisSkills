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

## 1. Storage Layout in Minis (Why `/var/minis/shared/haro-memory/`)

In Minis, `/var/minis/workspace/` is **per-chat** (deleted with the chat), and `/root` (`$HOME`) is shared across chats **but wiped on Reset Rootfs and excluded from in-app backups**.

To ensure memories are **shared across every chat, survive Reset Rootfs, and are included in Minis Shared Files backups**, store the HaroMemory database and non-secret config in `/var/minis/shared/haro-memory/` (falling back to `~/.haro/` on non-Minis machines):

- **Database**: `/var/minis/shared/haro-memory/memory.db`
- **Config (no secrets)**: `/var/minis/shared/haro-memory/config.json` (symlinked from `~/.haro/config.json` by `scripts/install.sh`, or passed via `HARO_CONFIG`)
- **API Key (keep out of `/var/minis/shared/`)**: set `HARO_API_KEY` in Minis **Settings → Environment Variables** rather than writing a plaintext key into `/var/minis/shared/haro-memory/config.json`, because `shared/` is user-browsable and included in shared-file exports.

> Never store `memory.db` inside `/var/minis/memory/` (reserved for Minis `.md` files and CloudKit sync) or `/var/minis/workspace/` (per-chat ephemeral).

## 2. Install (once per sandbox, or after Reset Rootfs)

Run the bundled installer script, which detects the sandbox architecture (Alpine `aarch64` musl, `x86_64` musl/glibc, or macOS), downloads the matching release archive from GitHub Releases, verifies its SHA-256 checksum, installs `haro` and `haro-mcp`, and prepares `/var/minis/shared/haro-memory/` + `~/.haro/config.json` symlink when running inside Minis:

```sh
sh scripts/install.sh
```

Verify installation:

```sh
haro --version
```

If `/usr/local/bin` is not writable, the script installs into `$HOME/.local/bin` — add `export PATH="$HOME/.local/bin:$PATH"` if needed.

## 3. Configure (keep API keys out of chat and shared files)

1. Set **`HARO_API_KEY`** in Minis **Settings → Environment Variables** (or omit for local auth-free endpoints).
2. Write non-secret settings to `/var/minis/shared/haro-memory/config.json` (on non-Minis machines, `~/.haro/config.json`). Because `scripts/install.sh` symlinks `~/.haro/config.json` to `/var/minis/shared/haro-memory/config.json`, `haro` and `haro-mcp` pick it up automatically in every chat:

```json
{
  "db": "/var/minis/shared/haro-memory/memory.db",
  "base_url": "https://api.example.com/v1",
  "writer_model": "deepseek-flash",
  "compare_model": "deepseek-flash",
  "namespace": "default",
  "fallback_mode": "full",
  "disable_thinking": true,
  "enable_conflict_resolution": true,
  "enable_multihop_recall": false
}
```

### Optional: Register as a native Minis MCP server

Minis ships with `minis-mcp-cli` (`/var/minis/mcp-servers/servers.json`). To expose HaroMemory's 7 MCP tools directly:

```sh
minis-mcp-cli add --name haro-memory --command haro-mcp --env "HARO_API_KEY=$HARO_API_KEY"
```

### Optional: Multi-device sync (`sync_dir`)

To sync memories across iPhone, Mac, and Android without a server, mount a shared folder under `/var/minis/mounts/<remote>/` (e.g. iCloud Drive, Syncthing, or an rclone remote) and add `sync_dir` + a unique `device_id` per device in `config.json`:

```json
{
  "sync_dir": "/var/minis/mounts/my-drive/haro-oplog",
  "device_id": "minis-iphone"
}
```

Each device appends only to its own `<sync_dir>/<device_id>/ops-XXXXXX.jsonl`, avoiding SQLite lock conflicts.

## 4. Core Workflows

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

## 5. Privacy & Safety Rules

- **Never store secrets or sensitive PII**: do not write API keys, passwords, tokens, private keys, bank/card numbers, ID numbers, or home addresses into HaroMemory or into `/var/minis/shared/haro-memory/config.json`.
- **Avoid ephemeral noise**: save durable preferences, decisions, project conventions, caveats, and deadlines — not raw stack traces or transient small talk.
- **Confirm before destructive deletes**: when forgetting a memory by ID, verify the ID via `haro recall` first so the wrong entry is never tombstoned.
