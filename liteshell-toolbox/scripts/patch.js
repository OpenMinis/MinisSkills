#!/usr/bin/env node
'use strict';
// liteshell-toolbox: patch.js (self-contained dual-runtime: Minis LiteShell js/node + Node.js 18+)

// --- src/lib/runtime.js ---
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
      async writeFile(p, data) {
        await nfs.writeFile(p, typeof data === 'string' ? te.encode(data) : data);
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

// --- src/tools/patch.js ---
// LiteShell Toolbox: patch.js (Unified Diff checker, applier, and reverser)

const HELP = [
  'Usage:',
  '  node patch.js [--check] [-R|--reverse] [-p N] [--dir DIR] [patch_file|-]',
].join('\n');

function stripPathPrefix(rawPath, stripCount) {
  let p = rawPath.split('\t')[0].trim();
  if (p === '/dev/null') return '/dev/null';
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
  const segs = p.split('/');
  if (stripCount !== null) {
    if (segs.length <= stripCount) throw new Error(`cannot strip ${stripCount} path components from '${rawPath}'`);
    return segs.slice(stripCount).join('/');
  }
  // Auto-strip standard git a/ or b/ prefix when -p is omitted
  if ((segs[0] === 'a' || segs[0] === 'b') && segs.length > 1) return segs.slice(1).join('/');
  return p;
}

function parseUnifiedDiff(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const patches = [];
  let i = 0;

  while (i < lines.length) {
    if (!lines[i].startsWith('--- ')) { i++; continue; }
    const oldPath = lines[i].slice(4);
    if (i + 1 >= lines.length || !lines[i + 1].startsWith('+++ ')) { i++; continue; }
    const newPath = lines[i + 1].slice(4);
    i += 2;

    const hunks = [];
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
          // Blank context line emitted without leading space by some tools
          hunkLines.push({ op: ' ', text: '' }); oSeen++; nSeen++; i++;
        } else {
          break;
        }
      }
      // Handle trailing "\ No newline at end of file" immediately after last hunk line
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
    if (!hunks.length) throw new Error(`no hunks found for file header '${oldPath}' -> '${newPath}'`);
    patches.push({ oldPath, newPath, hunks });
  }
  if (!patches.length) throw new Error('no valid unified diff patches found');
  return patches;
}

function reversePatch(p) {
  return {
    oldPath: p.newPath,
    newPath: p.oldPath,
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
      throw new Error(`unsupported option '${a}'`);
    } else pos.push(a);
  }

  const diffText = (!pos.length || pos[0] === '-')
    ? await rt.readStdinText(16 * 1024 * 1024)
    : await rt.readText(pos[0]);

  const baseDir = rt.resolve(dir);
  const rawPatches = parseUnifiedDiff(diffText);
  const patches = reverse ? rawPatches.map(reversePatch) : rawPatches;

  // Phase 1: Validate all paths and compute patched contents in memory (atomic fail-closed)
  const ops = [];
  for (const p of patches) {
    const oldRel = stripPathPrefix(p.oldPath, stripCount);
    const newRel = stripPathPrefix(p.newPath, stripCount);
    const isCreate = oldRel === '/dev/null';
    const isDelete = newRel === '/dev/null';
    if (isCreate && isDelete) throw new Error('invalid patch: both old and new paths are /dev/null');

    const relRaw = isDelete ? oldRel : newRel;
    const { rel } = assertSafeRelPath(relRaw, 'patch target');
    if (!rel) throw new Error(`unsafe empty patch target: ${relRaw}`);
    const absTarget = resolveContained(rt, baseDir, rel);
    await assertNoSymlinkAncestors(rt, baseDir, rel);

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

    const updated = applyHunksToContent(orig, p.hunks, rel);
    ops.push({ rel, absTarget, isCreate, isDelete, updated, hunkCount: p.hunks.length });
  }

  // Phase 2: Commit writes only when all hunks across all files succeeded
  if (!checkOnly) {
    for (const op of ops) {
      if (op.isDelete) {
        await rt.rm(op.absTarget);
      } else {
        const parent = op.absTarget.slice(0, op.absTarget.lastIndexOf('/')) || '/';
        await rt.mkdir(parent, { recursive: true });
        await rt.writeFile(op.absTarget, op.updated);
      }
    }
  }

  for (const op of ops) {
    const action = checkOnly ? 'Checked' : (op.isDelete ? 'Deleted' : op.isCreate ? 'Created' : 'Patched');
    console.log(`${action} ${op.rel} (${op.hunkCount} hunk${op.hunkCount === 1 ? '' : 's'})`);
  }
}

return runCli(main, 'patch');
