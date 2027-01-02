#!/usr/bin/env node
'use strict';
// liteshell-toolbox: zip.js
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

// === ZIP Container Core ===
// Shared ZIP container parser and writer (Store + Deflate, strict safety checks).


function dosDateTime(ms) {
  const d = new Date(ms || Date.now());
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const dosTime = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31);
  const dosDate = (((year - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  return { dosTime, dosDate };
}

function parseZipCentralDirectory(buf, maxEntries = 10000) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const minEocd = Math.max(0, buf.length - 65557);
  let eocdOff = -1;
  for (let p = buf.length - 22; p >= minEocd; p--) {
    if (dv.getUint32(p, true) === 0x06054b50) {
      const commentLen = dv.getUint16(p + 20, true);
      if (p + 22 + commentLen === buf.length) { eocdOff = p; break; }
    }
  }
  if (eocdOff < 0) throw new Error('not a valid zip archive (EOCD not found)');

  const diskNo = dv.getUint16(eocdOff + 4, true);
  const cdDisk = dv.getUint16(eocdOff + 6, true);
  const totalEntries = dv.getUint16(eocdOff + 10, true);
  const cdSize = dv.getUint32(eocdOff + 12, true);
  const cdOff = dv.getUint32(eocdOff + 16, true);
  if (diskNo !== 0 || cdDisk !== 0) throw new Error('multi-disk zip archives are not supported');
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    throw new Error('ZIP64 archives are not supported');
  }
  if (totalEntries > maxEntries) throw new Error(`archive exceeds ${maxEntries} entry safety limit`);
  if (cdOff + cdSize > eocdOff) throw new Error('corrupt zip central directory bounds');

  const entries = [];
  let p = cdOff;
  for (let i = 0; i < totalEntries; i++) {
    if (p + 46 > cdOff + cdSize || dv.getUint32(p, true) !== 0x02014b50) {
      throw new Error('corrupt zip central directory entry');
    }
    const verMade = dv.getUint16(p + 4, true);
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const compSize = dv.getUint32(p + 20, true);
    const uncompSize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const extAttr = dv.getUint32(p + 38, true);
    const lfhOff = dv.getUint32(p + 42, true);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || lfhOff === 0xffffffff) {
      throw new Error('ZIP64 archives are not supported');
    }
    if (p + 46 + nameLen + extraLen + commentLen > cdOff + cdSize) {
      throw new Error('truncated zip central directory entry');
    }
    const name = td.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const unixMode = (verMade >>> 8) === 3 ? (extAttr >>> 16) : 0;
    const modeType = unixMode & 0o170000;
    const isSymlink = modeType === 0o120000;
    const isUnixDir = modeType === 0o040000;
    const isSpecial = modeType !== 0 && modeType !== 0o100000 && modeType !== 0o040000;
    const isExec = (verMade >>> 8) === 3 && !isSymlink && !isUnixDir && !isSpecial && Boolean(unixMode & 0o111);
    entries.push({ name, flags, method, crc, compSize, uncompSize, lfhOff, isSymlink, isUnixDir, isSpecial, isExec });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function getZipEntrySlice(buf, entry) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const off = entry.lfhOff;
  if (off + 30 > buf.length || dv.getUint32(off, true) !== 0x04034b50) {
    throw new Error(`corrupt local file header for '${entry.name}'`);
  }
  const nameLen = dv.getUint16(off + 26, true);
  const extraLen = dv.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compSize;
  if (dataEnd > buf.length) throw new Error(`truncated entry payload for '${entry.name}'`);
  return buf.subarray(dataStart, dataEnd);
}

async function extractZipEntryBytes(buf, entry, budget, sleepFn) {
  if (entry.flags & 0x0001) throw new Error(`encrypted entry not supported: ${entry.name}`);
  if (entry.method !== 0 && entry.method !== 8) {
    throw new Error(`unsupported compression method ${entry.method} for '${entry.name}'`);
  }
  if (budget < 0 || entry.uncompSize > budget) {
    throw new Error(`extraction limit exceeded (${budget} bytes remaining)`);
  }
  const comp = getZipEntrySlice(buf, entry);
  let raw;
  if (entry.method === 0) {
    if (comp.length > budget) throw new Error(`extraction limit exceeded (${budget} bytes remaining)`);
    raw = comp;
  } else {
    raw = await inflateRaw(comp, budget, sleepFn);
  }
  if (raw.length !== entry.uncompSize) {
    throw new Error(`size mismatch for '${entry.name}': got ${raw.length}, expected ${entry.uncompSize}`);
  }
  if (crc32(raw) !== entry.crc) {
    throw new Error(`CRC-32 mismatch for '${entry.name}' (corrupt archive)`);
  }
  return raw;
}

async function buildZipArchive(records, forceStore, sleepFn) {
  if (records.length > 65535) throw new Error('ZIP32 limit exceeded (max 65535 entries)');
  const lfhParts = [], cdParts = [];
  let offset = 0, totalRaw = 0, totalComp = 0;

  for (const rec of records) {
    if (sleepFn) await sleepFn(0);
    const nameBytes = te.encode(rec.zipName);
    const raw = rec.isDir ? new Uint8Array(0) : rec.data;
    const fileCrc = crc32(raw);
    let comp = raw, method = 0;
    if (!rec.isDir && !forceStore && raw.length >= 16) {
      const def = await deflateRaw(raw, sleepFn);
      if (def.length < raw.length) { comp = def; method = 8; }
    }
    const { dosTime, dosDate } = dosDateTime(rec.mtimeMs);
    const flags = 0x0800;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, fileCrc, true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 0x0314, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, fileCrc, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    const fileMode = rec.isExec ? 0o100755 : 0o100644;
    cv.setUint32(38, rec.isDir ? (((0o040755 << 16) | 0x10) >>> 0) : ((fileMode << 16) >>> 0), true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);

    lfhParts.push(lfh, comp);
    cdParts.push(cd);
    offset += lfh.length + comp.length;
    totalRaw += raw.length;
    totalComp += comp.length;
  }

  let cdSize = 0;
  for (const c of cdParts) cdSize += c.length;
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, cdParts.length, true);
  ev.setUint16(10, cdParts.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const archive = new Uint8Array(offset + cdSize + 22);
  let w = 0;
  for (const p of lfhParts) { archive.set(p, w); w += p.length; }
  for (const c of cdParts) { archive.set(c, w); w += c.length; }
  archive.set(eocd, w);
  return { archive, count: cdParts.length, totalRaw, totalComp };
}

// === CLI Implementation (zip.js) ===
// LiteShell Toolbox: zip.js (Store + RFC 1951 Deflate/Inflate)


const MAX_ENTRIES = 10000;
const DEFAULT_MAX_MB = 32;

const HELP = [
  'Usage:',
  '  node zip.js pack [-0|--store] <archive.zip> <path...>',
  '  node zip.js list <archive.zip>',
  '  node zip.js unpack [-f|--force] [--max-mb N] <archive.zip> [dest_dir]',
].join('\n');

async function collectPackRecords(rt, inputPaths, outPath) {
  const records = [];
  const seen = new Set();
  const addRec = (rec) => {
    if (seen.has(rec.zipName)) throw new Error(`duplicate archive entry name '${rec.zipName}'`);
    seen.add(rec.zipName);
    records.push(rec);
  };

  const walk = async (absPath, zipRel) => {
    if (records.length >= MAX_ENTRIES) throw new Error(`pack exceeds ${MAX_ENTRIES} entry safety limit`);
    const st = await rt.stat(absPath);
    if (!st) throw new Error(`no such file or directory: ${absPath}`);
    if (st.isSymlink) { console.error(`zip: skipping symlink '${absPath}'`); return; }
    if (st.isDir) {
      const dirName = zipRel.endsWith('/') ? zipRel : zipRel + '/';
      addRec({ absPath, zipName: dirName, isDir: true, isExec: false, mtimeMs: st.mtimeMs || Date.now(), data: new Uint8Array(0) });
      const entries = await rt.readdir(absPath);
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const e of entries) {
        if (e.isSymlink) { console.error(`zip: skipping symlink '${absPath}/${e.name}'`); continue; }
        const childAbs = absPath === '/' ? '/' + e.name : absPath + '/' + e.name;
        const childRel = zipRel ? zipRel + '/' + e.name : e.name;
        await walk(childAbs, childRel);
      }
    } else {
      if (absPath === outPath) {
        console.error(`zip: skipping output archive itself '${outPath}'`);
        return;
      }
      addRec({
        absPath,
        zipName: zipRel,
        isDir: false,
        isExec: Boolean(st.mode && (st.mode & 0o111)),
        mtimeMs: st.mtimeMs || Date.now(),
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
  let forceStore = false;
  const pos = [];
  for (const a of rest) {
    if (a === '-0' || a === '--store') forceStore = true;
    else if (a.startsWith('-')) throw new Error(`unsupported pack option '${a}'`);
    else pos.push(a);
  }
  if (pos.length < 2) throw new Error('usage: zip.js pack [-0|--store] <archive.zip> <path...>');
  const outPath = rt.resolve(pos[0]);
  const records = await collectPackRecords(rt, pos.slice(1), outPath);
  const { archive, count, totalRaw, totalComp } = await buildZipArchive(records, forceStore, rt.sleep);
  await rt.writeFile(outPath, archive);
  const ratio = totalRaw ? ((1 - totalComp / totalRaw) * 100).toFixed(1) : '0.0';
  console.log(`Packed ${count} entries -> ${pos[0]} (${archive.length} bytes, saved ${ratio}%)`);
}

async function cmdList(rt, rest) {
  if (rest.length !== 1) throw new Error('usage: zip.js list <archive.zip>');
  const buf = await rt.readFile(rest[0]);
  const entries = parseZipCentralDirectory(buf, MAX_ENTRIES);
  for (const e of entries) {
    const m = e.method === 0 ? 'store  ' : e.method === 8 ? 'deflate' : `m=${e.method}   `;
    const tag = e.isSymlink ? ' [SYMLINK]' : e.isSpecial ? ' [SPECIAL]' : '';
    console.log(`${String(e.uncompSize).padStart(10, ' ')}  ${String(e.compSize).padStart(10, ' ')}  ${m}  ${e.name}${tag}`);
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
  if (pos.length < 1 || pos.length > 2) throw new Error('usage: zip.js unpack [-f|--force] [--max-mb N] <archive.zip> [dest_dir]');

  const buf = await rt.readFile(pos[0]);
  const entries = parseZipCentralDirectory(buf, MAX_ENTRIES);
  const destRoot = rt.resolve(pos[1] || '.');
  const maxBytes = Math.floor(maxMb * 1024 * 1024);

  // Phase 1: Fail-closed pre-validation of all entries AND all destination conflicts before touching disk
  const plan = [];
  for (const e of entries) {
    if (e.flags & 0x0001) throw new Error(`encrypted entry not supported: ${e.name}`);
    if (e.isSymlink) throw new Error(`refusing to extract symlink entry: ${e.name}`);
    if (e.isSpecial) throw new Error(`refusing to extract non-regular entry: ${e.name}`);
    if (e.method !== 0 && e.method !== 8) throw new Error(`unsupported compression method ${e.method} for '${e.name}'`);
    const { rel, isDir } = assertSafeRelPath(e.name, 'zip entry');
    if (!rel) continue;
    const target = resolveContained(rt, destRoot, rel);
    plan.push({ entry: e, rel, isDir: isDir || e.isUnixDir, target });
  }

  await precheckExtractionPlan(rt, destRoot, plan, force);
  await rt.mkdir(destRoot, { recursive: true });

  // Phase 2: Extract validated plan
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
    const budget = maxBytes - extractedBytes;
    const raw = await extractZipEntryBytes(buf, entry, budget, rt.sleep);
    extractedBytes += raw.length;
    if (entry.isExec && !rt.isNode) execSkipped++;
    await rt.writeFile(target, raw, { executable: entry.isExec });
    fileCount++;
  }
  console.log(`Unpacked ${fileCount} files (${extractedBytes} bytes) -> ${pos[1] || '.'}`);
  if (execSkipped > 0) {
    console.error(`zip: note: ${execSkipped} executable bit(s) not preserved on LiteShell (no POSIX chmod)`);
  }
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
  } else if (cmd === 'pack' || cmd === 'list' || cmd === 'unpack') {
    if (hasHelpFlag(rest)) { console.log(HELP); return; }
    if (cmd === 'pack') await cmdPack(rt, rest);
    else if (cmd === 'list') await cmdList(rt, rest);
    else await cmdUnpack(rt, rest);
  } else {
    throw new Error(`unknown subcommand '${cmd}' (run with -h)`);
  }
}

return runCli(main, 'zip');
