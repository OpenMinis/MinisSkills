#!/usr/bin/env node
'use strict';
// liteshell-toolbox: patch.js
// Self-contained single-file script (Minis LiteShell js/node has no require/import loader).
// Runs identically under Minis LiteShell (`node <script>`) and Node.js 18+.

// === Runtime Shim & Security Helpers (LiteShell js/node + Node.js 18+) ===
// Shared dual-runtime shim (Minis LiteShell js/node + Node.js 18+) and common security helpers.

const __IS_NODE = typeof process !== 'undefined' && Boolean(process.versions && process.versions.node);

const te = new TextEncoder();
const td = new TextDecoder('utf-8');
const YIELD_BYTES = 262144;

function createRuntime() {
  if (__IS_NODE) {
    const nfs = require('node:fs/promises');
    const npath = require('node:path');
    const ncrypto = require('node:crypto');
    const toStat = (st) => ({
      isDir: st.isDirectory(),
      isSymlink: st.isSymbolicLink(),
      size: st.size,
      mtimeMs: st.mtimeMs,
      mode: st.mode & 0o7777,
    });
    return {
      isNode: true,
      args: process.argv.slice(2),
      env: process.env,
      cwd: () => process.cwd(),
      resolve: (p) => npath.resolve(p),
      async stat(p) {
        try { return toStat(await nfs.lstat(p)); } catch (e) {
          if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
          throw e;
        }
      },
      async readdir(p) {
        const list = await nfs.readdir(p, { withFileTypes: true });
        const out = [];
        for (const d of list) {
          const full = npath.join(p, d.name);
          const st = await nfs.lstat(full);
          out.push({ name: d.name, ...toStat(st) });
        }
        return out;
      },
      async mkdir(p, opts = { recursive: true }) {
        await nfs.mkdir(p, { recursive: opts.recursive !== false });
      },
      async readFile(p) {
        const b = await nfs.readFile(p);
        return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      },
      async readText(p) {
        return td.decode(await this.readFile(p));
      },
      async readFileSlice(p, start, length) {
        const fh = await nfs.open(p, 'r');
        try {
          const st = await fh.stat();
          const s = Math.max(0, Math.min(start, st.size));
          const len = Math.max(0, Math.min(length, st.size - s));
          const buf = Buffer.allocUnsafe(len);
          let off = 0;
          while (off < len) {
            const r = await fh.read(buf, off, len - off, s + off);
            if (r.bytesRead <= 0) break;
            off += r.bytesRead;
          }
          return new Uint8Array(buf.buffer, buf.byteOffset, off);
        } finally {
          await fh.close();
        }
      },
      async writeFile(p, data, opts = {}) {
        await nfs.writeFile(p, typeof data === 'string' ? te.encode(data) : data);
        if (opts && opts.mode !== undefined) await nfs.chmod(p, opts.mode);
        else if (opts && opts.executable) await nfs.chmod(p, 0o755);
      },
      async rm(p) {
        await nfs.rm(p, { force: true });
      },
      async readStdinBytes(maxBytes = 16 * 1024 * 1024) {
        if (process.stdin.isTTY) return new Uint8Array(0);
        const chunks = [];
        let total = 0;
        for await (const chunk of process.stdin) {
          const u8 = chunk instanceof Uint8Array ? chunk : Buffer.from(chunk);
          total += u8.length;
          if (total > maxBytes) throw new Error(`stdin exceeds ${maxBytes} byte limit`);
          chunks.push(u8);
        }
        const out = new Uint8Array(total);
        let pos = 0;
        for (const c of chunks) { out.set(c, pos); pos += c.length; }
        return out;
      },
      async readStdinText(maxBytes = 16 * 1024 * 1024) {
        return td.decode(await this.readStdinBytes(maxBytes));
      },
      sleep: (ms) => new Promise((r) => setTimeout(r, Math.max(0, Number(ms) || 0))),
      fetch: (url, opts) => fetch(url, opts),
      getRandomBytes: (n) => new Uint8Array(ncrypto.randomBytes(n)),
      te,
      td,
    };
  }

  // LiteShell js/node runtime (globals injected by src/commands/js.js)
  return {
    isNode: false,
    args: Array.from(args),
    env,
    cwd: () => cwd,
    resolve: (p) => fs.resolve(p),
    stat: (p) => fs.stat(p),
    readdir: (p) => fs.readdir(p),
    mkdir: (p, opts = { recursive: true }) => fs.mkdir(p, { recursive: opts.recursive !== false }),
    readFile: (p) => fs.readFile(p, null),
    readText: (p) => fs.readFile(p, 'utf8'),
    async readFileSlice(p, start, length, maxWholeBytes = 32 * 1024 * 1024) {
      const st = await fs.stat(p);
      if (!st) throw new Error(`no such file: ${p}`);
      if (st.size > maxWholeBytes) {
        throw new Error(`file exceeds ${Math.round(maxWholeBytes / 1048576)} MB inspection limit in LiteShell (${st.size} bytes)`);
      }
      const all = await fs.readFile(p, null);
      const s = Math.max(0, Math.min(start, all.length));
      const e = Math.max(s, Math.min(all.length, s + Math.max(0, length)));
      return all.subarray(s, e);
    },
    // LiteShell MemFS/WebDAV has no POSIX chmod/mode API; executable/mode bits are preserved on Node.js only.
    writeFile: (p, data) => fs.writeFile(p, data),
    rm: (p) => fs.rm(p, { force: true }),
    async readStdinBytes(maxBytes = 16 * 1024 * 1024) {
      if (stdinBytes.length > maxBytes) throw new Error(`stdin exceeds ${maxBytes} byte limit`);
      return stdinBytes;
    },
    async readStdinText(maxBytes = 16 * 1024 * 1024) {
      if (stdinBytes.length > maxBytes) throw new Error(`stdin exceeds ${maxBytes} byte limit`);
      return stdin;
    },
    sleep: (ms) => sleep(ms),
    fetch: (url, opts) => fetch(url, opts),
    getRandomBytes(n) {
      if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
        const u = new Uint8Array(n);
        globalThis.crypto.getRandomValues(u);
        return u;
      }
      throw new Error('CSPRNG unavailable in this runtime (refusing insecure Math.random fallback)');
    },
    te,
    td,
  };
}

function assertSafeRelPath(rawName, label = 'entry') {
  if (typeof rawName !== 'string' || !rawName.length) {
    throw new Error(`unsafe ${label} (empty path)`);
  }
  if (rawName.includes('\0')) throw new Error(`unsafe ${label} (NUL byte): ${JSON.stringify(rawName)}`);
  if (rawName.includes('\\')) throw new Error(`unsafe ${label} (backslash): ${rawName}`);
  if (rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName)) {
    throw new Error(`unsafe ${label} (absolute path): ${rawName}`);
  }
  const isDir = rawName.endsWith('/');
  const segs = rawName.split('/').filter(Boolean);
  for (const seg of segs) {
    if (seg === '.' || seg === '..') throw new Error(`unsafe ${label} (path traversal): ${rawName}`);
  }
  if (!segs.length) return { rel: '', isDir: true };
  return { rel: segs.join('/'), isDir };
}

function resolveContained(rt, destRoot, rel) {
  const rootNorm = destRoot === '/' ? '/' : destRoot.replace(/\/+$/, '');
  const target = rt.resolve(rootNorm === '/' ? '/' + rel : rootNorm + '/' + rel);
  const prefix = rootNorm === '/' ? '/' : rootNorm + '/';
  if (target !== rootNorm && !target.startsWith(prefix)) {
    throw new Error(`path escapes destination directory: ${rel}`);
  }
  return target;
}

async function assertNoSymlinkAncestors(rt, destRoot, rel) {
  const rootNorm = destRoot === '/' ? '/' : destRoot.replace(/\/+$/, '');
  const segs = rel.split('/').filter(Boolean);
  let cur = rootNorm;
  for (let i = 0; i < segs.length; i++) {
    cur = cur === '/' ? '/' + segs[i] : cur + '/' + segs[i];
    const st = await rt.stat(cur);
    if (st && st.isSymlink) {
      throw new Error(`refusing to traverse or overwrite symlink: ${cur}`);
    }
    if (i < segs.length - 1 && st && !st.isDir) {
      throw new Error(`parent path exists and is not a directory: ${cur}`);
    }
  }
}

async function precheckExtractionPlan(rt, destRoot, plan, force) {
  const rootSt = await rt.stat(destRoot);
  if (rootSt) {
    if (rootSt.isSymlink) throw new Error(`refusing to extract into symlink destination: ${destRoot}`);
    if (!rootSt.isDir) throw new Error(`destination exists and is not a directory: ${destRoot}`);
  }
  const plannedFiles = new Set();
  const plannedDirs = new Set();
  for (const item of plan) {
    const segs = item.rel.split('/').filter(Boolean);
    let prefix = '';
    for (let i = 0; i < segs.length - 1; i++) {
      prefix = prefix ? `${prefix}/${segs[i]}` : segs[i];
      if (plannedFiles.has(prefix)) throw new Error(`archive file/directory path conflict: '${prefix}'`);
      plannedDirs.add(prefix);
    }
    if (item.isDir) {
      if (plannedFiles.has(item.rel)) throw new Error(`archive file/directory path conflict: '${item.rel}'`);
      plannedDirs.add(item.rel);
    } else {
      if (plannedFiles.has(item.rel)) throw new Error(`duplicate archive entry target: '${item.rel}'`);
      if (plannedDirs.has(item.rel)) throw new Error(`archive file/directory path conflict: '${item.rel}'`);
      plannedFiles.add(item.rel);
    }
  }
  for (const item of plan) {
    await assertNoSymlinkAncestors(rt, destRoot, item.rel);
    const existing = await rt.stat(item.target);
    if (item.isDir) {
      if (existing && !existing.isDir) throw new Error(`cannot overwrite file with directory: ${item.target}`);
    } else if (existing) {
      if (existing.isSymlink) throw new Error(`refusing to overwrite symlink: ${item.target}`);
      if (existing.isDir) throw new Error(`cannot overwrite directory with file: ${item.target}`);
      if (!force) throw new Error(`file exists (use -f to overwrite): ${item.target}`);
    }
  }
}

function parseLimitMb(raw, defaultMb, maxCapMb = 128) {
  if (raw === undefined) return defaultMb;
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n <= 0 || n > maxCapMb) {
    throw new Error(`--max-mb must be > 0 and <= ${maxCapMb}`);
  }
  return n;
}

function runCli(mainFn, toolName) {
  const p = Promise.resolve().then(() => mainFn(createRuntime()));
  if (__IS_NODE) {
    p.catch((err) => {
      console.error(`${toolName}: ${err && err.message ? err.message : String(err)}`);
      process.exit(1);
    });
    return undefined;
  }
  return p;
}

// === CLI Implementation (patch.js) ===
// LiteShell Toolbox: patch.js (Unified Diff checker, applier, and reverser)

const HELP = [
  'Usage:',
  '  node patch.js [--check] [-R|--reverse] [-p N] [--dir DIR] [patch_file|-]',
  '',
  'Notes:',
  '  - Strictly matches line numbers and context lines (no fuzz/offset matching).',
  '  - Supports multi-file diffs, file create/delete, and git renames (pure or with edits).',
  '  - Fails loudly on binary patches, symlink patches (120000), copy patches, or mode-only diffs.',
].join('\n');

function unquoteGitPath(raw) {
  const s = raw.trim();
  if (!(s.startsWith('"') && s.endsWith('"') && s.length >= 2)) return s;
  const inner = s.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '\\' && i + 1 < inner.length) {
      const next = inner[i + 1];
      if (/[0-7]/.test(next) && i + 3 < inner.length && /^[0-7]{3}$/.test(inner.slice(i + 1, i + 4))) {
        bytes.push(parseInt(inner.slice(i + 1, i + 4), 8) & 0xff);
        i += 3;
        continue;
      }
      const escMap = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '\\': 92, '"': 34 };
      if (Object.prototype.hasOwnProperty.call(escMap, next)) {
        bytes.push(escMap[next]);
        i++;
        continue;
      }
      throw new Error(`unsupported escape sequence '\\${next}' in quoted diff path: ${raw}`);
    }
    for (const b of te.encode(ch)) bytes.push(b);
  }
  return td.decode(new Uint8Array(bytes));
}

function stripPathPrefix(rawPath, stripCount, alreadyStripped = false) {
  const noTab = rawPath.split('\t')[0].trim();
  if (noTab === '/dev/null') return '/dev/null';
  const p = unquoteGitPath(noTab);
  if (alreadyStripped) {
    if (stripCount !== null && stripCount > 1) {
      const segs = p.split('/');
      const extra = stripCount - 1;
      if (segs.length <= extra) throw new Error(`cannot strip ${stripCount} path components from '${rawPath}'`);
      return segs.slice(extra).join('/');
    }
    return p;
  }
  const segs = p.split('/');
  if (stripCount !== null) {
    if (segs.length <= stripCount) throw new Error(`cannot strip ${stripCount} path components from '${rawPath}'`);
    return segs.slice(stripCount).join('/');
  }
  if ((segs[0] === 'a' || segs[0] === 'b') && segs.length > 1) return segs.slice(1).join('/');
  return p;
}

function parseHunksAt(lines, startIdx) {
  const hunks = [];
  let i = startIdx;
  while (i < lines.length) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]);
    if (!m) break;
    const oldStart = Number(m[1]);
    const oldCount = m[2] === undefined ? 1 : Number(m[2]);
    const newStart = Number(m[3]);
    const newCount = m[4] === undefined ? 1 : Number(m[4]);
    i++;

    const hunkLines = [];
    let oSeen = 0, nSeen = 0;
    let oldNoNewline = false, newNoNewline = false;
    while (i < lines.length && (oSeen < oldCount || nSeen < newCount)) {
      const l = lines[i];
      if (l.startsWith(' ')) {
        hunkLines.push({ op: ' ', text: l.slice(1) }); oSeen++; nSeen++; i++;
      } else if (l.startsWith('-')) {
        hunkLines.push({ op: '-', text: l.slice(1) }); oSeen++; i++;
      } else if (l.startsWith('+')) {
        hunkLines.push({ op: '+', text: l.slice(1) }); nSeen++; i++;
      } else if (l.startsWith('\\ No newline')) {
        const prev = hunkLines[hunkLines.length - 1];
        if (prev && prev.op === '-') oldNoNewline = true;
        else if (prev && prev.op === '+') newNoNewline = true;
        else { oldNoNewline = true; newNoNewline = true; }
        i++;
      } else if (l === '') {
        hunkLines.push({ op: ' ', text: '' }); oSeen++; nSeen++; i++;
      } else {
        break;
      }
    }
    while (i < lines.length && lines[i].startsWith('\\ No newline')) {
      const prev = hunkLines[hunkLines.length - 1];
      if (prev && prev.op === '-') oldNoNewline = true;
      else if (prev && prev.op === '+') newNoNewline = true;
      else { oldNoNewline = true; newNoNewline = true; }
      i++;
    }
    if (oSeen !== oldCount || nSeen !== newCount) {
      throw new Error(`malformed hunk at @@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    }
    hunks.push({ oldStart, oldCount, newStart, newCount, lines: hunkLines, oldNoNewline, newNoNewline });
  }
  return { hunks, nextIdx: i };
}

function parseUnifiedDiff(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const patches = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Git diff section (`diff --git ...`) — inspect all extended headers so nothing is silently dropped
    if (line.startsWith('diff --git ')) {
      i++;
      let renameFrom = null, renameTo = null;
      let oldPath = null, newPath = null;
      let newFileMode = null, delFileMode = null, oldMode = null, newMode = null;

      while (i < lines.length && !lines[i].startsWith('diff --git ')) {
        const l = lines[i];
        if (l.startsWith('Binary files ') && l.endsWith(' differ')) {
          throw new Error(`binary patches are not supported: ${l}`);
        }
        if (l === 'GIT binary patch') {
          throw new Error('GIT binary patches are not supported');
        }
        if (/^(?:new file mode|deleted file mode|old mode|new mode)\s+120\d{3}\b/.test(l)) {
          throw new Error(`refusing to apply symlink patch: ${l}`);
        }
        if (l.startsWith('copy from ') || l.startsWith('copy to ')) {
          throw new Error(`unsupported git diff operation (copy): ${l}`);
        }
        if (l.startsWith('rename from ')) { renameFrom = l.slice(12); i++; continue; }
        if (l.startsWith('rename to ')) { renameTo = l.slice(10); i++; continue; }
        if (l.startsWith('new file mode ')) { newFileMode = l.slice(14).trim(); i++; continue; }
        if (l.startsWith('deleted file mode ')) { delFileMode = l.slice(18).trim(); i++; continue; }
        if (l.startsWith('old mode ')) { oldMode = l.slice(9).trim(); i++; continue; }
        if (l.startsWith('new mode ')) { newMode = l.slice(9).trim(); i++; continue; }
        if (l.startsWith('similarity index ') || l.startsWith('dissimilarity index ') || l.startsWith('index ')) {
          i++; continue;
        }
        if (l.startsWith('--- ')) {
          oldPath = l.slice(4);
          if (i + 1 >= lines.length || !lines[i + 1].startsWith('+++ ')) {
            throw new Error(`missing '+++' header after '${l}'`);
          }
          newPath = lines[i + 1].slice(4);
          i += 2;
          const { hunks, nextIdx } = parseHunksAt(lines, i);
          i = nextIdx;
          if (!hunks.length) throw new Error(`no hunks found for file header '${oldPath}' -> '${newPath}'`);
          patches.push({
            oldPath: renameFrom !== null ? renameFrom : oldPath,
            newPath: renameTo !== null ? renameTo : newPath,
            pathsStripped: renameFrom !== null && renameTo !== null,
            isRename: renameFrom !== null || renameTo !== null,
            oldMode,
            newMode,
            newFileMode,
            delFileMode,
            hunks,
          });
          renameFrom = null; renameTo = null; oldPath = null; newPath = null;
          newFileMode = null; delFileMode = null; oldMode = null; newMode = null;
          break;
        }
        if (l === '') { i++; continue; }
        break;
      }

      // Handle hunk-less git sections (pure rename, mode-only, empty create/delete) — never silently drop!
      if (renameFrom !== null || renameTo !== null) {
        if (renameFrom === null || renameTo === null) {
          throw new Error('malformed git rename patch (missing rename from/to pair)');
        }
        patches.push({
          oldPath: renameFrom,
          newPath: renameTo,
          pathsStripped: true,
          isRename: true,
          oldMode,
          newMode,
          newFileMode,
          delFileMode,
          hunks: [],
        });
      } else if (oldMode !== null || newMode !== null) {
        throw new Error('mode-only git diff changes without hunks are not supported');
      } else if (newFileMode !== null || delFileMode !== null) {
        throw new Error('empty-file git create/delete diffs without hunks are not supported');
      }
      continue;
    }

    if (line.startsWith('Binary files ') && line.endsWith(' differ')) {
      throw new Error(`binary patches are not supported: ${line}`);
    }

    if (!line.startsWith('--- ')) { i++; continue; }
    const oldPath = line.slice(4);
    if (i + 1 >= lines.length || !lines[i + 1].startsWith('+++ ')) { i++; continue; }
    const newPath = lines[i + 1].slice(4);
    i += 2;
    const { hunks, nextIdx } = parseHunksAt(lines, i);
    i = nextIdx;
    if (!hunks.length) throw new Error(`no hunks found for file header '${oldPath}' -> '${newPath}'`);
    patches.push({
      oldPath, newPath, pathsStripped: false, isRename: false,
      oldMode: null, newMode: null, newFileMode: null, delFileMode: null, hunks,
    });
  }

  if (!patches.length) throw new Error('no valid unified diff patches found');
  return patches;
}

function parseGitFileMode(raw) {
  if (raw === null || raw === undefined) return null;
  if (raw === '100755') return 0o755;
  if (raw === '100644') return 0o644;
  throw new Error(`unsupported git file mode '${raw}' (only 100644 and 100755 are supported)`);
}

function reversePatch(p) {
  return {
    oldPath: p.newPath,
    newPath: p.oldPath,
    pathsStripped: p.pathsStripped,
    isRename: p.isRename,
    oldMode: p.newMode,
    newMode: p.oldMode,
    newFileMode: p.delFileMode,
    delFileMode: p.newFileMode,
    hunks: p.hunks.map((h) => ({
      oldStart: h.newStart,
      oldCount: h.newCount,
      newStart: h.oldStart,
      newCount: h.oldCount,
      oldNoNewline: h.newNoNewline,
      newNoNewline: h.oldNoNewline,
      lines: h.lines.map((l) => ({
        op: l.op === '+' ? '-' : l.op === '-' ? '+' : ' ',
        text: l.text,
      })),
    })),
  };
}

function applyHunksToContent(origText, hunks, displayPath) {
  if (!hunks.length) return origText;
  const hasTrailingNl = origText.endsWith('\n');
  const srcLines = origText === '' ? [] : (hasTrailingNl ? origText.slice(0, -1).split('\n') : origText.split('\n'));
  const out = [];
  let cursor = 0;
  let resultTrailingNl = origText === '' ? true : hasTrailingNl;

  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const targetIdx = h.oldCount === 0 ? Math.min(h.oldStart, srcLines.length) : h.oldStart - 1;
    if (targetIdx < cursor || targetIdx > srcLines.length) {
      throw new Error(`hunk #${hi + 1} out of range for '${displayPath}' (line ${h.oldStart})`);
    }
    while (cursor < targetIdx) out.push(srcLines[cursor++]);

    for (const item of h.lines) {
      if (item.op === ' ' || item.op === '-') {
        if (cursor >= srcLines.length || srcLines[cursor] !== item.text) {
          throw new Error(
            `hunk #${hi + 1} FAILED for '${displayPath}' at line ${cursor + 1}: expected ${JSON.stringify(item.text)}, got ${JSON.stringify(srcLines[cursor])}`,
          );
        }
        if (item.op === ' ') out.push(srcLines[cursor]);
        cursor++;
      } else if (item.op === '+') {
        out.push(item.text);
      }
    }
    if (hi === hunks.length - 1 && cursor === srcLines.length) {
      if (h.newNoNewline) resultTrailingNl = false;
      else if (h.oldNoNewline && !h.newNoNewline) resultTrailingNl = true;
    }
  }
  while (cursor < srcLines.length) out.push(srcLines[cursor++]);
  if (!out.length) return '';
  return out.join('\n') + (resultTrailingNl ? '\n' : '');
}

async function main(rt) {
  let checkOnly = false, reverse = false, stripCount = null, dir = '.';
  const pos = [];
  for (let i = 0; i < rt.args.length; i++) {
    const a = rt.args[i];
    if (a === '-h' || a === '--help') { console.log(HELP); return; }
    else if (a === '--check' || a === '--dry-run') checkOnly = true;
    else if (a === '-R' || a === '--reverse') reverse = true;
    else if (a === '-p') {
      const n = parseInt(rt.args[++i], 10);
      if (!Number.isInteger(n) || n < 0 || n > 32) throw new Error('-p must be an integer between 0 and 32');
      stripCount = n;
    } else if (/^-p\d+$/.test(a)) {
      stripCount = parseInt(a.slice(2), 10);
    } else if (a === '--dir' || a === '-d') {
      dir = rt.args[++i] || '.';
    } else if (a.startsWith('-') && a !== '-') {
      throw new Error(`unsupported option '${a}' (run with -h)`);
    } else pos.push(a);
  }

  const diffText = (!pos.length || pos[0] === '-')
    ? await rt.readStdinText(16 * 1024 * 1024)
    : await rt.readText(pos[0]);

  const baseDir = rt.resolve(dir);
  const rawPatches = parseUnifiedDiff(diffText);
  const patches = reverse ? rawPatches.map(reversePatch) : rawPatches;

  // Phase 1: Validate all paths, modes, and compute patched contents in memory before touching disk
  const ops = [];
  const touchedTargets = new Set();
  const plannedFiles = new Set();
  const plannedDirs = new Set();

  const registerPlannedTarget = (rel) => {
    const segs = rel.split('/').filter(Boolean);
    let prefix = '';
    for (let i = 0; i < segs.length - 1; i++) {
      prefix = prefix ? `${prefix}/${segs[i]}` : segs[i];
      if (plannedFiles.has(prefix)) throw new Error(`patch file/directory path conflict: '${prefix}'`);
      plannedDirs.add(prefix);
    }
    if (plannedDirs.has(rel)) throw new Error(`patch file/directory path conflict: '${rel}'`);
    plannedFiles.add(rel);
  };

  const resolvePatchMode = (p, existingSt, isCreate) => {
    const hasExplicitChange = p.oldMode !== null || p.newMode !== null;
    if (hasExplicitChange) {
      const oldM = parseGitFileMode(p.oldMode);
      const newM = parseGitFileMode(p.newMode);
      if (oldM !== null && newM !== null && oldM !== newM) {
        if (!rt.isNode) {
          throw new Error(`git mode change (${p.oldMode} -> ${p.newMode}) is not supported on LiteShell (no POSIX chmod)`);
        }
        return { mode: newM, executable: newM === 0o755 };
      }
      if (newM !== null) {
        return { mode: rt.isNode ? newM : undefined, executable: newM === 0o755 };
      }
    }
    if (isCreate && p.newFileMode !== null) {
      const createM = parseGitFileMode(p.newFileMode);
      if (createM === 0o755 && !rt.isNode) {
        throw new Error(`git executable new file mode (${p.newFileMode}) is not supported on LiteShell (no POSIX chmod)`);
      }
      return { mode: rt.isNode ? createM : undefined, executable: createM === 0o755 };
    }
    return { mode: undefined, executable: Boolean(existingSt && existingSt.mode && (existingSt.mode & 0o111)) };
  };

  for (const p of patches) {
    const oldRelRaw = stripPathPrefix(p.oldPath, stripCount, p.pathsStripped);
    const newRelRaw = stripPathPrefix(p.newPath, stripCount, p.pathsStripped);
    const isCreate = oldRelRaw === '/dev/null';
    const isDelete = newRelRaw === '/dev/null';
    if (isCreate && isDelete) throw new Error('invalid patch: both old and new paths are /dev/null');

    const isRename = !isCreate && !isDelete && (p.isRename || oldRelRaw !== newRelRaw);

    if (isRename) {
      const { rel: oldRel } = assertSafeRelPath(oldRelRaw, 'patch source');
      const { rel: newRel } = assertSafeRelPath(newRelRaw, 'patch target');
      if (!oldRel || !newRel) throw new Error('unsafe empty rename path');
      const absOld = resolveContained(rt, baseDir, oldRel);
      const absNew = resolveContained(rt, baseDir, newRel);
      await assertNoSymlinkAncestors(rt, baseDir, oldRel);
      await assertNoSymlinkAncestors(rt, baseDir, newRel);
      registerPlannedTarget(newRel);

      if (touchedTargets.has(absOld) || touchedTargets.has(absNew)) {
        throw new Error(`conflicting multiple patch operations on '${oldRel}' -> '${newRel}'`);
      }
      touchedTargets.add(absOld);
      touchedTargets.add(absNew);

      const oldSt = await rt.stat(absOld);
      if (!oldSt) throw new Error(`rename source not found: ${oldRel}`);
      if (oldSt.isSymlink) throw new Error(`refusing to rename symlink: ${absOld}`);
      if (oldSt.isDir) throw new Error(`cannot rename directory via patch: ${absOld}`);

      const newSt = await rt.stat(absNew);
      if (newSt) throw new Error(`refusing to overwrite existing rename target: ${newRel}`);

      const modeOpts = resolvePatchMode(p, oldSt, false);
      const orig = p.hunks.length ? await rt.readText(absOld) : null;
      const updated = p.hunks.length ? applyHunksToContent(orig, p.hunks, oldRel) : await rt.readFile(absOld);
      ops.push({
        kind: 'rename',
        oldRel,
        rel: newRel,
        absOld,
        absTarget: absNew,
        updated,
        modeOpts,
        hunkCount: p.hunks.length,
      });
      continue;
    }

    const relRaw = isDelete ? oldRelRaw : newRelRaw;
    const { rel } = assertSafeRelPath(relRaw, 'patch target');
    if (!rel) throw new Error(`unsafe empty patch target: ${relRaw}`);
    const absTarget = resolveContained(rt, baseDir, rel);
    await assertNoSymlinkAncestors(rt, baseDir, rel);
    if (!isDelete) registerPlannedTarget(rel);

    if (touchedTargets.has(absTarget)) {
      throw new Error(`conflicting multiple patch operations on '${rel}'`);
    }
    touchedTargets.add(absTarget);

    const st = await rt.stat(absTarget);
    if (st && st.isSymlink) throw new Error(`refusing to patch symlink: ${absTarget}`);
    if (st && st.isDir) throw new Error(`cannot patch directory: ${absTarget}`);

    let orig = '';
    if (isCreate) {
      if (st) throw new Error(`refusing to create existing file: ${rel}`);
    } else {
      if (!st) throw new Error(`target file not found: ${rel}`);
      orig = await rt.readText(absTarget);
    }

    const modeOpts = isDelete ? null : resolvePatchMode(p, st, isCreate);
    const updated = applyHunksToContent(orig, p.hunks, rel);
    if (isDelete && updated !== '') {
      throw new Error(`refusing to delete '${rel}': patch hunks do not remove all file contents`);
    }
    ops.push({
      kind: isDelete ? 'delete' : isCreate ? 'create' : 'modify',
      rel,
      absTarget,
      updated,
      modeOpts,
      hunkCount: p.hunks.length,
    });
  }

  // Phase 2: Commit validated writes
  if (!checkOnly) {
    for (const op of ops) {
      if (op.kind === 'delete') {
        await rt.rm(op.absTarget);
      } else if (op.kind === 'rename') {
        const parent = op.absTarget.slice(0, op.absTarget.lastIndexOf('/')) || '/';
        await rt.mkdir(parent, { recursive: true });
        await rt.writeFile(op.absTarget, op.updated, op.modeOpts);
        await rt.rm(op.absOld);
      } else {
        const parent = op.absTarget.slice(0, op.absTarget.lastIndexOf('/')) || '/';
        await rt.mkdir(parent, { recursive: true });
        await rt.writeFile(op.absTarget, op.updated, op.modeOpts);
      }
    }
  }

  for (const op of ops) {
    if (op.kind === 'rename') {
      const verb = checkOnly ? 'Checked rename' : 'Renamed';
      console.log(`${verb} ${op.oldRel} -> ${op.rel}${op.hunkCount ? ` (${op.hunkCount} hunk${op.hunkCount === 1 ? '' : 's'})` : ''}`);
    } else {
      const action = checkOnly ? 'Checked' : (op.kind === 'delete' ? 'Deleted' : op.kind === 'create' ? 'Created' : 'Patched');
      console.log(`${action} ${op.rel} (${op.hunkCount} hunk${op.hunkCount === 1 ? '' : 's'})`);
    }
  }
}

return runCli(main, 'patch');
