#!/usr/bin/env node
'use strict';
// liteshell-toolbox: tar.js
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

// === CRC-32, RFC 1951 Deflate/Inflate & RFC 1952 GZIP ===
// Pure-JS CRC-32 (IEEE 802.3), RFC 1951 Deflate/Inflate, and RFC 1952 GZIP.

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function reverseBits(v, n) {
  let r = 0;
  for (let i = 0; i < n; i++) { r = (r << 1) | (v & 1); v >>>= 1; }
  return r;
}

function buildHuffLut(lengths) {
  let maxBits = 0;
  const blCount = new Uint16Array(16);
  for (let i = 0; i < lengths.length; i++) {
    const l = lengths[i];
    if (l > 15) throw new Error('invalid deflate Huffman code length');
    if (l > 0) { blCount[l]++; if (l > maxBits) maxBits = l; }
  }
  if (maxBits === 0) return { lut: new Int32Array(1), maxBits: 1, mask: 0 };
  let left = 1;
  for (let b = 1; b <= maxBits; b++) {
    left = (left << 1) - blCount[b];
    if (left < 0) throw new Error('oversubscribed deflate Huffman tree');
  }
  const nextCode = new Uint16Array(16);
  let code = 0;
  for (let b = 1; b <= maxBits; b++) {
    code = (code + blCount[b - 1]) << 1;
    nextCode[b] = code;
  }
  const size = 1 << maxBits;
  const lut = new Int32Array(size);
  for (let sym = 0; sym < lengths.length; sym++) {
    const len = lengths[sym];
    if (len === 0) continue;
    const rev = reverseBits(nextCode[len]++, len);
    const val = (sym << 4) | len;
    const step = 1 << len;
    for (let idx = rev; idx < size; idx += step) lut[idx] = val;
  }
  return { lut, maxBits, mask: size - 1 };
}

const FIXED_LIT_LENS = new Uint8Array(288);
for (let i = 0; i <= 143; i++) FIXED_LIT_LENS[i] = 8;
for (let i = 144; i <= 255; i++) FIXED_LIT_LENS[i] = 9;
for (let i = 256; i <= 279; i++) FIXED_LIT_LENS[i] = 7;
for (let i = 280; i <= 287; i++) FIXED_LIT_LENS[i] = 8;
const FIXED_DIST_LENS = new Uint8Array(32).fill(5);
const FIXED_LIT_LUT = buildHuffLut(FIXED_LIT_LENS);
const FIXED_DIST_LUT = buildHuffLut(FIXED_DIST_LENS);

const FIXED_LIT_CODES = new Uint16Array(288);
{
  const nc = new Uint16Array(16), bc = new Uint16Array(16);
  for (let i = 0; i < 288; i++) bc[FIXED_LIT_LENS[i]]++;
  let c = 0;
  for (let b = 1; b <= 9; b++) { c = (c + bc[b - 1]) << 1; nc[b] = c; }
  for (let i = 0; i < 288; i++) FIXED_LIT_CODES[i] = reverseBits(nc[FIXED_LIT_LENS[i]]++, FIXED_LIT_LENS[i]);
}
const FIXED_DIST_CODES = new Uint16Array(32);
for (let i = 0; i < 32; i++) FIXED_DIST_CODES[i] = reverseBits(i, 5);

async function inflateRawWithPos(src, startPos, maxOut, sleepFn) {
  let pos = startPos, bitBuf = 0, bitCnt = 0;
  const fill = (need) => {
    while (bitCnt < need && pos < src.length) {
      bitBuf |= src[pos++] << bitCnt;
      bitCnt += 8;
    }
  };
  const readBits = (n) => {
    if (n === 0) return 0;
    fill(n);
    if (bitCnt < n) throw new Error('truncated deflate stream');
    const v = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCnt -= n;
    return v;
  };
  const readSym = (tbl) => {
    fill(tbl.maxBits);
    const entry = tbl.lut[bitBuf & tbl.mask];
    if (entry === 0) throw new Error('invalid deflate Huffman code');
    const len = entry & 15;
    if (len > bitCnt) throw new Error('truncated deflate Huffman code');
    bitBuf >>>= len;
    bitCnt -= len;
    return entry >>> 4;
  };

  let out = new Uint8Array(Math.min(Math.max((src.length - startPos) * 2, 256), Math.max(256, maxOut)));
  let outPos = 0, lastYield = 0;
  const ensure = (add) => {
    const need = outPos + add;
    if (need > maxOut) throw new Error(`extraction limit exceeded (${maxOut} bytes; possible archive bomb)`);
    if (need <= out.length) return;
    let cap = out.length;
    while (cap < need) cap = Math.min(maxOut, cap * 2);
    const next = new Uint8Array(cap);
    next.set(out.subarray(0, outPos));
    out = next;
  };

  let bfinal = 0;
  while (!bfinal) {
    bfinal = readBits(1);
    const btype = readBits(2);
    if (btype === 0) {
      const skip = bitCnt & 7;
      if (skip) { bitBuf >>>= skip; bitCnt -= skip; }
      const len = readBits(16);
      const nlen = readBits(16);
      if ((len ^ 0xffff) !== nlen) throw new Error('corrupt stored deflate block');
      if (bitCnt !== 0) {
        pos -= bitCnt >> 3;
        bitBuf = 0;
        bitCnt = 0;
      }
      if (pos + len > src.length) throw new Error('truncated stored deflate block');
      ensure(len);
      out.set(src.subarray(pos, pos + len), outPos);
      pos += len;
      outPos += len;
    } else if (btype === 1 || btype === 2) {
      let litTbl = FIXED_LIT_LUT, distTbl = FIXED_DIST_LUT;
      if (btype === 2) {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        if (hlit > 286 || hdist > 32) throw new Error('invalid dynamic Huffman header');
        const clLens = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) clLens[CL_ORDER[i]] = readBits(3);
        const clTbl = buildHuffLut(clLens);
        const total = hlit + hdist;
        const lens = new Uint8Array(total);
        let idx = 0;
        while (idx < total) {
          const sym = readSym(clTbl);
          if (sym < 16) {
            lens[idx++] = sym;
          } else if (sym === 16) {
            if (idx === 0) throw new Error('invalid repeat code in Huffman table');
            const rep = readBits(2) + 3, prev = lens[idx - 1];
            if (idx + rep > total) throw new Error('Huffman table overflow');
            for (let k = 0; k < rep; k++) lens[idx++] = prev;
          } else if (sym === 17) {
            const rep = readBits(3) + 3;
            if (idx + rep > total) throw new Error('Huffman table overflow');
            idx += rep;
          } else if (sym === 18) {
            const rep = readBits(7) + 11;
            if (idx + rep > total) throw new Error('Huffman table overflow');
            idx += rep;
          } else {
            throw new Error('invalid code-length symbol');
          }
        }
        litTbl = buildHuffLut(lens.subarray(0, hlit));
        distTbl = buildHuffLut(lens.subarray(hlit, total));
      }

      while (true) {
        const sym = readSym(litTbl);
        if (sym < 256) {
          ensure(1);
          out[outPos++] = sym;
        } else if (sym === 256) {
          break;
        } else {
          const li = sym - 257;
          if (li >= LEN_BASE.length) throw new Error('invalid length symbol');
          const length = LEN_BASE[li] + readBits(LEN_EXTRA[li]);
          const di = readSym(distTbl);
          if (di >= DIST_BASE.length) throw new Error('invalid distance symbol');
          const dist = DIST_BASE[di] + readBits(DIST_EXTRA[di]);
          if (dist === 0 || dist > outPos) throw new Error('invalid deflate back-reference');
          ensure(length);
          for (let k = 0; k < length; k++) {
            out[outPos] = out[outPos - dist];
            outPos++;
          }
        }
        if (sleepFn && outPos - lastYield >= YIELD_BYTES) { lastYield = outPos; await sleepFn(0); }
      }
    } else {
      throw new Error('invalid deflate block type 3');
    }
  }
  // Rewind whole unread buffered bytes back into pos so callers (like GZIP) know exact stream end
  const wholeLeft = bitCnt >> 3;
  const endPos = pos - wholeLeft;
  return { data: out.subarray(0, outPos), endPos };
}

async function inflateRaw(src, maxOut, sleepFn) {
  const { data } = await inflateRawWithPos(src, 0, maxOut, sleepFn);
  return data;
}

function deflateStoredBlocks(src) {
  const n = src.length;
  const maxBlock = 65535;
  const blocks = Math.max(1, Math.ceil(n / maxBlock));
  const out = new Uint8Array(n + blocks * 5);
  let inPos = 0, outPos = 0;
  for (let b = 0; b < blocks; b++) {
    const len = Math.min(maxBlock, n - inPos);
    const isFinal = b === blocks - 1 ? 1 : 0;
    out[outPos++] = isFinal; // BFINAL | BTYPE=00 (stored)
    out[outPos++] = len & 0xff;
    out[outPos++] = (len >>> 8) & 0xff;
    out[outPos++] = (~len) & 0xff;
    out[outPos++] = ((~len) >>> 8) & 0xff;
    if (len > 0) {
      out.set(src.subarray(inPos, inPos + len), outPos);
      inPos += len;
      outPos += len;
    }
  }
  return out;
}

async function deflateRaw(src, sleepFn, _isProbe = false) {
  const n = src.length;
  if (n < 16) return deflateStoredBlocks(src);

  // Fast incompressibility probe for large buffers (> 64 KB):
  // If both head (32 KB) and mid (16 KB) slices fail to shrink by >= 2%,
  // emit valid RFC 1951 stored blocks in milliseconds instead of scanning millions of high-entropy bytes.
  if (!_isProbe && n > 65536) {
    const headSample = src.subarray(0, 32768);
    const headDef = await deflateRaw(headSample, sleepFn, true);
    if (headDef.length >= headSample.length * 0.98) {
      const midOff = Math.floor((n - 16384) / 2);
      const midSample = src.subarray(midOff, midOff + 16384);
      const midDef = await deflateRaw(midSample, sleepFn, true);
      if (midDef.length >= midSample.length * 0.98) {
        return deflateStoredBlocks(src);
      }
    }
  }

  let out = new Uint8Array(Math.max(256, n + (n >> 3) + 64));
  let outPos = 0, bitBuf = 0, bitCnt = 0;
  const grow = () => {
    const next = new Uint8Array(out.length * 2);
    next.set(out.subarray(0, outPos));
    out = next;
  };
  const putBits = (val, bits) => {
    bitBuf |= val << bitCnt;
    bitCnt += bits;
    while (bitCnt >= 8) {
      if (outPos >= out.length) grow();
      out[outPos++] = bitBuf & 0xff;
      bitBuf >>>= 8;
      bitCnt -= 8;
    }
  };
  const putLit = (s) => putBits(FIXED_LIT_CODES[s], FIXED_LIT_LENS[s]);
  const putMatch = (len, dist) => {
    let li = 0;
    while (li + 1 < LEN_BASE.length && LEN_BASE[li + 1] <= len) li++;
    putLit(257 + li);
    if (LEN_EXTRA[li]) putBits(len - LEN_BASE[li], LEN_EXTRA[li]);
    let di = 0;
    while (di + 1 < DIST_BASE.length && DIST_BASE[di + 1] <= dist) di++;
    putBits(FIXED_DIST_CODES[di], 5);
    if (DIST_EXTRA[di]) putBits(dist - DIST_BASE[di], DIST_EXTRA[di]);
  };

  putBits(1, 1);
  putBits(1, 2);

  const WSIZE = 32768, WMASK = WSIZE - 1, HSIZE = 32768, HMASK = HSIZE - 1;
  const head = new Int32Array(HSIZE).fill(-1);
  const prev = new Int32Array(WSIZE).fill(-1);
  const hashAt = (p) => (((src[p] << 10) ^ (src[p + 1] << 5) ^ src[p + 2]) & HMASK);
  const insertHash = (p) => {
    const h = hashAt(p);
    prev[p & WMASK] = head[h];
    head[h] = p;
  };

  let i = 0, lastYield = 0;
  while (i < n) {
    if (sleepFn && i - lastYield >= YIELD_BYTES) { lastYield = i; await sleepFn(0); }
    let bestLen = 0, bestDist = 0;
    if (i + 2 < n) {
      const h = hashAt(i);
      let cand = head[h];
      const limit = Math.max(0, i - WSIZE);
      const maxLen = Math.min(258, n - i);
      for (let probes = 0; cand >= limit && probes < 16; probes++) {
        if (src[cand + bestLen] === src[i + bestLen] && src[cand] === src[i] && src[cand + 1] === src[i + 1] && src[cand + 2] === src[i + 2]) {
          let l = 3;
          while (l < maxLen && src[cand + l] === src[i + l]) l++;
          if (l > bestLen) {
            bestLen = l;
            bestDist = i - cand;
            if (bestLen >= 64) break;
          }
        }
        const nextCand = prev[cand & WMASK];
        if (nextCand >= cand) break;
        cand = nextCand;
      }
      insertHash(i);
    }
    if (bestLen >= 3) {
      putMatch(bestLen, bestDist);
      const end = Math.min(i + bestLen, n - 2);
      for (let k = i + 1; k < end; k++) insertHash(k);
      i += bestLen;
    } else {
      putLit(src[i++]);
    }
  }
  putLit(256);
  if (bitCnt > 0) {
    if (outPos >= out.length) grow();
    out[outPos++] = bitBuf & 0xff;
  }
  return out.subarray(0, outPos);
}

async function gzipCompress(raw, sleepFn, mtimeSec = 0) {
  const def = await deflateRaw(raw, sleepFn);
  const out = new Uint8Array(10 + def.length + 8);
  const dv = new DataView(out.buffer);
  out[0] = 0x1f; out[1] = 0x8b; out[2] = 8; out[3] = 0;
  dv.setUint32(4, mtimeSec >>> 0, true);
  out[8] = 0; out[9] = 3; // Unix OS
  out.set(def, 10);
  dv.setUint32(10 + def.length, crc32(raw), true);
  dv.setUint32(14 + def.length, raw.length >>> 0, true);
  return out;
}

async function gzipDecompress(src, maxOut, sleepFn) {
  const parts = [];
  let total = 0;
  let pos = 0;
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);

  if (src.length < 18) throw new Error('truncated gzip stream');
  while (pos < src.length) {
    if (pos + 18 > src.length) throw new Error('truncated gzip member');
    if (src[pos] !== 0x1f || src[pos + 1] !== 0x8b) throw new Error('not a valid gzip stream (bad magic)');
    if (src[pos + 2] !== 8) throw new Error(`unsupported gzip compression method ${src[pos + 2]}`);
    const flg = src[pos + 3];
    if (flg & 0xe0) throw new Error('invalid reserved gzip header flags');
    let p = pos + 10;
    if (flg & 0x04) {
      if (p + 2 > src.length) throw new Error('truncated gzip FEXTRA');
      const xlen = dv.getUint16(p, true);
      p += 2 + xlen;
    }
    if (flg & 0x08) {
      while (p < src.length && src[p] !== 0) p++;
      p++;
    }
    if (flg & 0x10) {
      while (p < src.length && src[p] !== 0) p++;
      p++;
    }
    if (flg & 0x02) p += 2;
    if (p > src.length - 8) throw new Error('truncated gzip header');

    const budget = maxOut - total;
    if (budget < 0) throw new Error(`extraction limit exceeded (${maxOut} bytes; possible gzip bomb)`);
    const { data, endPos } = await inflateRawWithPos(src, p, budget, sleepFn);
    if (endPos + 8 > src.length) throw new Error('truncated gzip trailer');
    const expCrc = dv.getUint32(endPos, true);
    const expSize = dv.getUint32(endPos + 4, true);
    if (crc32(data) !== expCrc) throw new Error('gzip CRC-32 mismatch (corrupt archive)');
    if ((data.length >>> 0) !== expSize) throw new Error('gzip ISIZE mismatch (corrupt archive)');

    parts.push(data);
    total += data.length;
    pos = endPos + 8;
  }

  if (parts.length === 1) return parts[0];
  const merged = new Uint8Array(total);
  let off = 0;
  for (const part of parts) { merged.set(part, off); off += part.length; }
  return merged;
}

// === CLI Implementation (tar.js) ===
// LiteShell Toolbox: tar.js (.tar / .tar.gz / .tgz / .gz pack, list, unpack, gzip, gunzip)


const MAX_ENTRIES = 10000;
const DEFAULT_MAX_MB = 32;

const HELP = [
  'Usage:',
  '  node tar.js pack [-z|--gzip] <archive.tar[.gz]> <path...>',
  '  node tar.js list [--max-mb N] <archive.tar[.gz]>',
  '  node tar.js unpack [-f|--force] [--max-mb N] <archive.tar[.gz]> [dest_dir]',
  '  node tar.js gzip <in_file> <out.gz>',
  '  node tar.js gunzip [-f|--force] [--max-mb N] <in.gz> <out_file>',
].join('\n');

function isGzipBytes(buf) {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

function readTarStr(buf, off, len) {
  let end = off;
  const max = off + len;
  while (end < max && buf[end] !== 0) end++;
  return td.decode(buf.subarray(off, end));
}

function readTarOctal(buf, off, len) {
  if ((buf[off] & 0x80) !== 0) {
    let val = buf[off] & 0x7f;
    for (let i = 1; i < len; i++) val = val * 256 + buf[off + i];
    return val;
  }
  const s = readTarStr(buf, off, len).trim();
  if (!s) return 0;
  if (!/^[0-7]+$/.test(s)) throw new Error(`invalid tar octal field: ${JSON.stringify(s)}`);
  return parseInt(s, 8);
}

function verifyTarChecksum(hdr) {
  const stored = readTarOctal(hdr, 148, 8);
  let unsignedSum = 0, signedSum = 0;
  for (let i = 0; i < 512; i++) {
    const b = (i >= 148 && i < 156) ? 32 : hdr[i];
    unsignedSum += b;
    signedSum += (b < 128 ? b : b - 256);
  }
  return stored === unsignedSum || stored === signedSum;
}

function parsePaxRecords(bytes) {
  const out = Object.create(null);
  let p = 0;
  while (p < bytes.length) {
    let sp = p;
    while (sp < bytes.length && bytes[sp] !== 0x20) sp++;
    if (sp >= bytes.length) break;
    const len = parseInt(td.decode(bytes.subarray(p, sp)), 10);
    if (!Number.isFinite(len) || len <= 0 || p + len > bytes.length) break;
    const rec = td.decode(bytes.subarray(sp + 1, p + len)).replace(/\n$/, '');
    const eq = rec.indexOf('=');
    if (eq > 0) {
      const k = rec.slice(0, eq);
      const v = rec.slice(eq + 1);
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') out[k] = v;
    }
    p += len;
  }
  return out;
}

function parseTarEntries(buf) {
  const entries = [];
  let off = 0;
  const globalPax = Object.create(null);
  let nextPax = null;
  let nextGnuLongName = null;

  while (off + 512 <= buf.length) {
    const hdr = buf.subarray(off, off + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) { if (hdr[i] !== 0) { allZero = false; break; } }
    if (allZero) break;

    if (!verifyTarChecksum(hdr)) throw new Error(`corrupt tar header checksum at offset ${off}`);

    const rawName = readTarStr(hdr, 0, 100);
    const mode = readTarOctal(hdr, 100, 8);
    const prefix = readTarStr(hdr, 345, 155);
    const typeFlag = hdr[156] === 0 ? '0' : String.fromCharCode(hdr[156]);
    let size = readTarOctal(hdr, 124, 12);
    const mtime = readTarOctal(hdr, 136, 12);
    const dataStart = off + 512;

    if (nextPax && nextPax.size !== undefined) {
      const ps = Number(nextPax.size);
      if (!Number.isFinite(ps) || ps < 0) throw new Error('invalid PAX size');
      size = ps;
    }

    const padded = Math.ceil(size / 512) * 512;
    if (dataStart + size > buf.length) throw new Error('truncated tar archive entry');

    if (typeFlag === 'x') {
      nextPax = parsePaxRecords(buf.subarray(dataStart, dataStart + size));
      off = dataStart + padded;
      continue;
    }
    if (typeFlag === 'g') {
      Object.assign(globalPax, parsePaxRecords(buf.subarray(dataStart, dataStart + size)));
      off = dataStart + padded;
      continue;
    }
    if (typeFlag === 'L') {
      nextGnuLongName = td.decode(buf.subarray(dataStart, dataStart + size)).replace(/\0+$/, '');
      off = dataStart + padded;
      continue;
    }
    if (typeFlag === 'K') {
      off = dataStart + padded;
      continue;
    }

    let name = prefix ? `${prefix}/${rawName}` : rawName;
    if (nextGnuLongName !== null) name = nextGnuLongName;
    if (globalPax.path) name = globalPax.path;
    if (nextPax && nextPax.path) name = nextPax.path;
    nextPax = null;
    nextGnuLongName = null;

    if (entries.length >= MAX_ENTRIES) throw new Error(`archive exceeds ${MAX_ENTRIES} entry safety limit`);
    entries.push({
      name,
      typeFlag,
      mode,
      isExec: typeFlag === '0' && Boolean(mode & 0o111),
      size,
      mtime,
      data: typeFlag === '0' ? buf.subarray(dataStart, dataStart + size) : new Uint8Array(0),
    });
    off = dataStart + padded;
  }
  return entries;
}

function writeTarStr(hdr, off, len, str) {
  const b = te.encode(str);
  hdr.set(b.subarray(0, len), off);
}

function writeTarOctal(hdr, off, len, val) {
  const digits = Math.max(0, Math.floor(val)).toString(8).padStart(len - 1, '0');
  if (digits.length > len - 1) throw new Error(`tar octal field overflow: ${val}`);
  writeTarStr(hdr, off, len - 1, digits);
  hdr[off + len - 1] = 0;
}

function buildTarHeader(name, size, mode, mtimeSec, typeFlag) {
  const hdr = new Uint8Array(512);
  writeTarStr(hdr, 0, 100, name);
  writeTarOctal(hdr, 100, 8, mode);
  writeTarOctal(hdr, 108, 8, 0);
  writeTarOctal(hdr, 116, 8, 0);
  writeTarOctal(hdr, 124, 12, size);
  writeTarOctal(hdr, 136, 12, mtimeSec);
  for (let i = 148; i < 156; i++) hdr[i] = 32;
  hdr[156] = typeFlag.charCodeAt(0);
  writeTarStr(hdr, 257, 6, 'ustar\0');
  writeTarStr(hdr, 263, 2, '00');
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += hdr[i];
  const chk = sum.toString(8).padStart(6, '0');
  writeTarStr(hdr, 148, 6, chk);
  hdr[154] = 0;
  hdr[155] = 32;
  return hdr;
}

function buildPaxHeaderBlocks(fullPath) {
  const body = `path=${fullPath}\n`;
  const bodyBytes = te.encode(body);
  let len = bodyBytes.length + 2;
  while (true) {
    const cand = te.encode(`${len} `).length + bodyBytes.length;
    if (cand === len) break;
    len = cand;
  }
  const rec = te.encode(`${len} ${body}`);
  const paxHdr = buildTarHeader('PaxHeader', rec.length, 0o644, 0, 'x');
  const padded = Math.ceil(rec.length / 512) * 512;
  const out = new Uint8Array(512 + padded);
  out.set(paxHdr, 0);
  out.set(rec, 512);
  return out;
}

async function collectPackRecords(rt, inputPaths, outPath) {
  const records = [];
  const seen = new Set();
  const addRec = (rec) => {
    if (seen.has(rec.tarName)) throw new Error(`duplicate archive entry name '${rec.tarName}'`);
    seen.add(rec.tarName);
    records.push(rec);
  };
  const walk = async (absPath, tarRel) => {
    if (records.length >= MAX_ENTRIES) throw new Error(`pack exceeds ${MAX_ENTRIES} entry safety limit`);
    const st = await rt.stat(absPath);
    if (!st) throw new Error(`no such file or directory: ${absPath}`);
    if (st.isSymlink) { console.error(`tar: skipping symlink '${absPath}'`); return; }
    if (st.isDir) {
      const dirName = tarRel.endsWith('/') ? tarRel : tarRel + '/';
      addRec({ absPath, tarName: dirName, isDir: true, isExec: false, mtimeSec: Math.floor((st.mtimeMs || Date.now()) / 1000), data: new Uint8Array(0) });
      const entries = await rt.readdir(absPath);
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.isSymlink) { console.error(`tar: skipping symlink '${absPath}/${e.name}'`); continue; }
        const childAbs = absPath === '/' ? '/' + e.name : absPath + '/' + e.name;
        const childRel = tarRel ? tarRel + '/' + e.name : e.name;
        await walk(childAbs, childRel);
      }
    } else {
      if (absPath === outPath) {
        console.error(`tar: skipping output archive itself '${outPath}'`);
        return;
      }
      addRec({
        absPath,
        tarName: tarRel,
        isDir: false,
        isExec: Boolean(st.mode && (st.mode & 0o111)),
        mtimeSec: Math.floor((st.mtimeMs || Date.now()) / 1000),
        data: null,
      });
    }
  };
  for (const raw of inputPaths) {
    const abs = rt.resolve(raw);
    const base = abs.replace(/\/+$/, '').split('/').pop() || 'root';
    await walk(abs, base);
  }
  for (const rec of records) {
    if (!rec.isDir) rec.data = await rt.readFile(rec.absPath);
  }
  return records;
}

async function cmdPack(rt, rest) {
  let useGzip = false;
  const pos = [];
  for (const a of rest) {
    if (a === '-z' || a === '--gzip') useGzip = true;
    else if (a.startsWith('-')) throw new Error(`unsupported pack option '${a}'`);
    else pos.push(a);
  }
  if (pos.length < 2) throw new Error('usage: tar.js pack [-z|--gzip] <archive.tar[.gz]> <path...>');
  if (!useGzip && /\.(?:tar\.gz|tgz|gz)$/i.test(pos[0])) useGzip = true;

  const outPath = rt.resolve(pos[0]);
  const records = await collectPackRecords(rt, pos.slice(1), outPath);
  const blocks = [];
  let totalLen = 0;

  for (const rec of records) {
    await rt.sleep(0);
    const nameBytes = te.encode(rec.tarName);
    const needsPax = nameBytes.length > 99 || /[^\x20-\x7e]/.test(rec.tarName);
    if (needsPax) {
      const pax = buildPaxHeaderBlocks(rec.tarName);
      blocks.push(pax);
      totalLen += pax.length;
    }
    const shortName = needsPax ? rec.tarName.slice(0, 99) : rec.tarName;
    const mode = rec.isDir ? 0o755 : (rec.isExec ? 0o755 : 0o644);
    const hdr = buildTarHeader(shortName, rec.data.length, mode, rec.mtimeSec, rec.isDir ? '5' : '0');
    blocks.push(hdr);
    totalLen += 512;
    if (!rec.isDir && rec.data.length > 0) {
      const padded = Math.ceil(rec.data.length / 512) * 512;
      const chunk = new Uint8Array(padded);
      chunk.set(rec.data, 0);
      blocks.push(chunk);
      totalLen += padded;
    }
  }
  blocks.push(new Uint8Array(1024));
  totalLen += 1024;

  const tarBytes = new Uint8Array(totalLen);
  let w = 0;
  for (const b of blocks) { tarBytes.set(b, w); w += b.length; }

  const outBytes = useGzip ? await gzipCompress(tarBytes, rt.sleep, Math.floor(Date.now() / 1000)) : tarBytes;
  await rt.writeFile(outPath, outBytes);
  console.log(`Packed ${records.length} entries -> ${pos[0]} (${outBytes.length} bytes${useGzip ? ', gzip' : ''})`);
}

async function loadTarBuffer(rt, filePath, maxBytes) {
  const raw = await rt.readFile(filePath);
  if (isGzipBytes(raw)) {
    return await gzipDecompress(raw, maxBytes, rt.sleep);
  }
  if (raw.length > maxBytes) throw new Error(`archive exceeds ${maxBytes} byte safety limit`);
  return raw;
}

async function cmdList(rt, rest) {
  let maxMb = DEFAULT_MAX_MB;
  const pos = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--max-mb') maxMb = parseLimitMb(rest[++i], DEFAULT_MAX_MB, 128);
    else if (a.startsWith('-')) throw new Error(`unsupported list option '${a}'`);
    else pos.push(a);
  }
  if (pos.length !== 1) throw new Error('usage: tar.js list [--max-mb N] <archive.tar[.gz]>');
  const tarBuf = await loadTarBuffer(rt, pos[0], Math.floor(maxMb * 1024 * 1024));
  const entries = parseTarEntries(tarBuf);
  for (const e of entries) {
    const kind = e.typeFlag === '5' ? 'dir ' : e.typeFlag === '0' ? 'file' : e.typeFlag === '2' ? 'LINK' : `t=${e.typeFlag} `;
    console.log(`${String(e.size).padStart(10, ' ')}  ${kind}  ${e.name}`);
  }
}

async function cmdUnpack(rt, rest) {
  let force = false, maxMb = DEFAULT_MAX_MB;
  const pos = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '-f' || a === '--force') force = true;
    else if (a === '--max-mb') maxMb = parseLimitMb(rest[++i], DEFAULT_MAX_MB, 128);
    else if (a.startsWith('-')) throw new Error(`unsupported unpack option '${a}'`);
    else pos.push(a);
  }
  if (pos.length < 1 || pos.length > 2) throw new Error('usage: tar.js unpack [-f|--force] [--max-mb N] <archive.tar[.gz]> [dest_dir]');

  const maxBytes = Math.floor(maxMb * 1024 * 1024);
  const tarBuf = await loadTarBuffer(rt, pos[0], maxBytes + Math.min(maxBytes, 16 * 1024 * 1024));
  const entries = parseTarEntries(tarBuf);
  const destRoot = rt.resolve(pos[1] || '.');

  // Phase 1: Pre-validate all entries AND destination conflicts before touching disk
  const plan = [];
  let plannedBytes = 0;
  for (const e of entries) {
    if (e.typeFlag === '2' || e.typeFlag === '1') {
      throw new Error(`refusing to extract link entry: ${e.name}`);
    }
    if (e.typeFlag !== '0' && e.typeFlag !== '5') {
      throw new Error(`refusing to extract non-regular tar entry (type '${e.typeFlag}'): ${e.name}`);
    }
    const cleaned = e.name.replace(/^(?:\.\/)+/, '');
    if (!cleaned || cleaned === '.') continue;
    const { rel, isDir } = assertSafeRelPath(cleaned, 'tar entry');
    if (!rel) continue;
    const target = resolveContained(rt, destRoot, rel);
    const isDirEntry = isDir || e.typeFlag === '5';
    if (!isDirEntry) {
      plannedBytes += e.data.length;
      if (plannedBytes > maxBytes) throw new Error(`extraction limit exceeded (${maxMb} MB)`);
    }
    plan.push({ entry: e, rel, isDir: isDirEntry, target });
  }

  await precheckExtractionPlan(rt, destRoot, plan, force);
  await rt.mkdir(destRoot, { recursive: true });

  // Phase 2: Write validated files
  let extractedBytes = 0, fileCount = 0, execSkipped = 0;
  for (const item of plan) {
    await rt.sleep(0);
    const { entry, isDir, target } = item;
    if (isDir) {
      await rt.mkdir(target, { recursive: true });
      continue;
    }
    const parent = target.slice(0, target.lastIndexOf('/')) || '/';
    await rt.mkdir(parent, { recursive: true });
    if (entry.isExec && !rt.isNode) execSkipped++;
    await rt.writeFile(target, entry.data, { executable: entry.isExec });
    extractedBytes += entry.data.length;
    fileCount++;
  }
  console.log(`Unpacked ${fileCount} files (${extractedBytes} bytes) -> ${pos[1] || '.'}`);
  if (execSkipped > 0) {
    console.error(`tar: note: ${execSkipped} executable bit(s) not preserved on LiteShell (no POSIX chmod)`);
  }
}

async function cmdGzip(rt, rest) {
  if (rest.length !== 2) throw new Error('usage: tar.js gzip <in_file> <out.gz>');
  const raw = await rt.readFile(rest[0]);
  const gz = await gzipCompress(raw, rt.sleep, Math.floor(Date.now() / 1000));
  await rt.writeFile(rest[1], gz);
  const delta = !raw.length
    ? 'saved 0.0%'
    : gz.length <= raw.length
      ? `saved ${((1 - gz.length / raw.length) * 100).toFixed(1)}%`
      : `grew +${(((gz.length / raw.length) - 1) * 100).toFixed(1)}%`;
  console.log(`Compressed ${rest[0]} -> ${rest[1]} (${gz.length} bytes, ${delta})`);
}

async function cmdGunzip(rt, rest) {
  let force = false, maxMb = DEFAULT_MAX_MB;
  const pos = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '-f' || a === '--force') force = true;
    else if (a === '--max-mb') maxMb = parseLimitMb(rest[++i], DEFAULT_MAX_MB, 128);
    else if (a.startsWith('-')) throw new Error(`unsupported gunzip option '${a}'`);
    else pos.push(a);
  }
  if (pos.length !== 2) throw new Error('usage: tar.js gunzip [-f|--force] [--max-mb N] <in.gz> <out_file>');
  const outPath = rt.resolve(pos[1]);
  const existing = await rt.stat(outPath);
  if (existing) {
    if (existing.isSymlink) throw new Error(`refusing to overwrite symlink: ${outPath}`);
    if (existing.isDir) throw new Error(`cannot overwrite directory with file: ${outPath}`);
    if (!force) throw new Error(`file exists (use -f to overwrite): ${outPath}`);
  }
  const gz = await rt.readFile(pos[0]);
  const raw = await gzipDecompress(gz, Math.floor(maxMb * 1024 * 1024), rt.sleep);
  await rt.writeFile(outPath, raw);
  console.log(`Decompressed ${pos[0]} -> ${pos[1]} (${raw.length} bytes)`);
}

function hasHelpFlag(args) {
  for (const a of args) {
    if (a === '--') return false;
    if (a === '-h' || a === '--help') return true;
  }
  return false;
}

async function main(rt) {
  const cmd = rt.args[0];
  const rest = rt.args.slice(1);
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(HELP);
  } else if (cmd === 'pack' || cmd === 'list' || cmd === 'unpack' || cmd === 'gzip' || cmd === 'gunzip') {
    if (hasHelpFlag(rest)) { console.log(HELP); return; }
    if (cmd === 'pack') await cmdPack(rt, rest);
    else if (cmd === 'list') await cmdList(rt, rest);
    else if (cmd === 'unpack') await cmdUnpack(rt, rest);
    else if (cmd === 'gzip') await cmdGzip(rt, rest);
    else await cmdGunzip(rt, rest);
  } else {
    throw new Error(`unknown subcommand '${cmd}' (run with -h)`);
  }
}

return runCli(main, 'tar');
