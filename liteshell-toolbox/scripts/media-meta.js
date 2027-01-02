#!/usr/bin/env node
'use strict';
// liteshell-toolbox: media-meta.js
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

// === CLI Implementation (media-meta.js) ===
// LiteShell Toolbox: media-meta.js (header-only metadata sniffer for PNG/JPEG/WebP/GIF/MP4/MP3/PDF)

const DEFAULT_MAX_MB = 32;
const SLICE_BYTES = 131072; // 128 KB bounded header/tail inspection window

const HELP = [
  'Usage:',
  '  node media-meta.js [--max-mb N] <file>',
].join('\n');

const ascii = (b, s, e) => {
  let out = '';
  for (let i = s; i < Math.min(e, b.length); i++) out += String.fromCharCode(b[i]);
  return out;
};

// ---- PNG ----
function parsePng(buf) {
  if (buf.length < 29 || ascii(buf, 12, 16) !== 'IHDR') return { format: 'png' };
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const colorTypes = { 0: 'grayscale', 2: 'rgb', 3: 'indexed', 4: 'grayscale+alpha', 6: 'rgba' };
  return {
    format: 'png',
    width: dv.getUint32(16, false),
    height: dv.getUint32(20, false),
    bitDepth: buf[24],
    colorType: colorTypes[buf[25]] || buf[25],
  };
}

// ---- GIF ----
function parseGif(buf) {
  if (buf.length < 10) return { format: 'gif' };
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    format: 'gif',
    version: ascii(buf, 0, 6),
    width: dv.getUint16(6, true),
    height: dv.getUint16(8, true),
  };
}

// ---- WebP ----
function parseWebp(buf) {
  if (buf.length < 30) return { format: 'webp' };
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const chunk = ascii(buf, 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { format: 'webp', variant: 'VP8X', width: w, height: h };
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    return {
      format: 'webp',
      variant: 'VP8',
      width: dv.getUint16(26, true) & 0x3fff,
      height: dv.getUint16(28, true) & 0x3fff,
    };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = dv.getUint32(21, true);
    return { format: 'webp', variant: 'VP8L', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  return { format: 'webp', variant: chunk };
}

// ---- JPEG + Basic EXIF IFD0 ----
function parseExif(app1) {
  if (app1.length < 14 || ascii(app1, 0, 6) !== 'Exif\0\0') return null;
  const tiff = app1.subarray(6);
  const le = tiff[0] === 0x49 && tiff[1] === 0x49;
  const be = tiff[0] === 0x4d && tiff[1] === 0x4d;
  if (!le && !be) return null;
  const dv = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const u16 = (o) => dv.getUint16(o, le);
  const u32 = (o) => dv.getUint32(o, le);
  if (u16(2) !== 42) return null;
  const ifdOff = u32(4);
  if (ifdOff + 2 > tiff.length) return null;
  const count = Math.min(u16(ifdOff), 128);
  const exif = {};
  const readAsciiTag = (valOff, cnt) => {
    if (cnt <= 4) return ascii(tiff, valOff, valOff + cnt).replace(/\0+$/, '').trim();
    const ptr = u32(valOff);
    if (ptr + cnt > tiff.length) return '';
    return ascii(tiff, ptr, ptr + cnt).replace(/\0+$/, '').trim();
  };
  for (let i = 0; i < count; i++) {
    const eOff = ifdOff + 2 + i * 12;
    if (eOff + 12 > tiff.length) break;
    const tag = u16(eOff);
    const type = u16(eOff + 2);
    const cnt = u32(eOff + 4);
    if (tag === 0x010f && type === 2) exif.make = readAsciiTag(eOff + 8, cnt);
    else if (tag === 0x0110 && type === 2) exif.model = readAsciiTag(eOff + 8, cnt);
    else if (tag === 0x0132 && type === 2) exif.dateTime = readAsciiTag(eOff + 8, cnt);
    else if (tag === 0x0112 && type === 3) exif.orientation = u16(eOff + 8);
  }
  return Object.keys(exif).length ? exif : null;
}

function parseJpeg(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const info = { format: 'jpeg' };
  let p = 2, steps = 0;
  while (p + 4 <= buf.length && steps++ < 512) {
    if (buf[p] !== 0xff) break;
    while (p < buf.length && buf[p] === 0xff) p++;
    if (p >= buf.length) break;
    const marker = buf[p++];
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker >= 0xd0 && marker <= 0xd8) continue;
    if (p + 2 > buf.length) break;
    const segLen = dv.getUint16(p, false);
    if (segLen < 2 || p + segLen > buf.length) break;
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb)) {
      if (segLen >= 7) {
        info.height = dv.getUint16(p + 3, false);
        info.width = dv.getUint16(p + 5, false);
      }
    } else if (marker === 0xe1 && !info.exif) {
      const exif = parseExif(buf.subarray(p + 2, p + segLen));
      if (exif) info.exif = exif;
    }
    p += segLen;
  }
  return info;
}

// ---- MP4 / MOV (ISO BMFF) ----
function scanIsoBmffBoxes(buf, info) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const codecs = new Set(info.codecs || []);
  const KNOWN_CODECS = new Set(['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp09', 'mp4v', 'mp4a', 'Opus', 'ac-3', 'ec-3', 'fLaC']);
  const CONTAINER_BOXES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

  const walk = (start, end, depth) => {
    if (depth > 8) return;
    let p = start, steps = 0;
    while (p + 8 <= end && steps++ < 256) {
      let size = dv.getUint32(p, false);
      const type = ascii(buf, p + 4, p + 8);
      let hdrLen = 8;
      if (size === 1 && p + 16 <= end) {
        size = Number(dv.getBigUint64(p + 8, false));
        hdrLen = 16;
      } else if (size === 0) {
        size = end - p;
      }
      if (size < hdrLen || p + size > end) break;
      const bodyStart = p + hdrLen;
      const bodyEnd = p + size;

      if (type === 'ftyp' && bodyStart + 4 <= bodyEnd) {
        info.brand = ascii(buf, bodyStart, bodyStart + 4).trim();
      } else if (type === 'mvhd' && bodyStart + 20 <= bodyEnd) {
        const ver = buf[bodyStart];
        if (ver === 0 && bodyStart + 20 <= bodyEnd) {
          const scale = dv.getUint32(bodyStart + 12, false);
          const dur = dv.getUint32(bodyStart + 16, false);
          if (scale > 0) info.durationSec = Number((dur / scale).toFixed(3));
        } else if (ver === 1 && bodyStart + 32 <= bodyEnd) {
          const scale = dv.getUint32(bodyStart + 20, false);
          const dur = Number(dv.getBigUint64(bodyStart + 24, false));
          if (scale > 0) info.durationSec = Number((dur / scale).toFixed(3));
        }
      } else if (type === 'tkhd' && bodyStart + 84 <= bodyEnd) {
        const ver = buf[bodyStart];
        const wOff = ver === 1 ? bodyStart + 88 : bodyStart + 76;
        if (wOff + 8 <= bodyEnd) {
          const w = dv.getUint32(wOff, false) >>> 16;
          const h = dv.getUint32(wOff + 4, false) >>> 16;
          if (w > 0 && h > 0) { info.width = w; info.height = h; }
        }
      } else if (type === 'stsd' && bodyStart + 16 <= bodyEnd) {
        const entryType = ascii(buf, bodyStart + 12, bodyStart + 16);
        if (KNOWN_CODECS.has(entryType)) codecs.add(entryType);
      } else if (CONTAINER_BOXES.has(type)) {
        walk(bodyStart, bodyEnd, depth + 1);
      }
      p = bodyEnd;
    }
  };
  walk(0, buf.length, 0);
  if (codecs.size) info.codecs = Array.from(codecs);
}

// ---- MP3 (ID3v2) ----
function parseMp3(buf) {
  const info = { format: 'mp3' };
  if (buf.length < 10 || ascii(buf, 0, 3) !== 'ID3') return info;
  info.id3Version = `2.${buf[3]}.${buf[4]}`;
  const tagSize = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
  const end = Math.min(buf.length, 10 + tagSize);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let p = 10, steps = 0;
  const decodeId3Text = (slice) => {
    if (!slice.length) return '';
    const enc = slice[0];
    const body = slice.subarray(1);
    if (enc === 0 || enc === 3) return td.decode(body).replace(/\0+$/, '').trim();
    if (enc === 1 || enc === 2) {
      let off = 0, le = false;
      if (body.length >= 2 && body[0] === 0xff && body[1] === 0xfe) { le = true; off = 2; }
      else if (body.length >= 2 && body[0] === 0xfe && body[1] === 0xff) { le = false; off = 2; }
      let s = '';
      for (let i = off; i + 1 < body.length; i += 2) {
        const code = le ? (body[i] | (body[i + 1] << 8)) : ((body[i] << 8) | body[i + 1]);
        if (code === 0) break;
        s += String.fromCharCode(code);
      }
      return s.trim();
    }
    return '';
  };
  while (p + 10 <= end && steps++ < 128) {
    const id = ascii(buf, p, p + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const fSize = buf[3] === 4
      ? (((buf[p + 4] & 0x7f) << 21) | ((buf[p + 5] & 0x7f) << 14) | ((buf[p + 6] & 0x7f) << 7) | (buf[p + 7] & 0x7f))
      : dv.getUint32(p + 4, false);
    if (fSize <= 0 || p + 10 + fSize > end) break;
    const val = decodeId3Text(buf.subarray(p + 10, p + 10 + fSize));
    if (id === 'TIT2' && val) info.title = val;
    else if (id === 'TPE1' && val) info.artist = val;
    else if (id === 'TALB' && val) info.album = val;
    p += 10 + fSize;
  }
  return info;
}

// ---- PDF ----
function parsePdf(headBuf, tailBuf) {
  const headTxt = ascii(headBuf, 0, headBuf.length);
  const tailTxt = tailBuf ? ascii(tailBuf, 0, tailBuf.length) : '';
  const combined = tailTxt ? `${headTxt}\n${tailTxt}` : headTxt;
  const verMatch = /^%PDF-(\d+\.\d+)/.exec(headTxt);
  const info = { format: 'pdf', version: verMatch ? verMatch[1] : 'unknown' };
  const pageMatches = combined.match(/\/Type\s*\/Page\b(?!s)/g);
  if (pageMatches) info.pages = pageMatches.length;
  const readInfoField = (name) => {
    const m = new RegExp(`\\/${name}\\s*\\(([^()]{1,256})\\)`).exec(combined);
    return m ? m[1].replace(/\\([()\\])/g, '$1').trim() : '';
  };
  const title = readInfoField('Title');
  const author = readInfoField('Author');
  const creator = readInfoField('Creator');
  if (title) info.title = title;
  if (author) info.author = author;
  if (creator) info.creator = creator;
  return info;
}

async function main(rt) {
  let maxMb = DEFAULT_MAX_MB;
  const pos = [];
  for (let i = 0; i < rt.args.length; i++) {
    const a = rt.args[i];
    if (a === '-h' || a === '--help') { console.log(HELP); return; }
    else if (a === '--max-mb') maxMb = parseLimitMb(rt.args[++i], DEFAULT_MAX_MB, 128);
    else if (a.startsWith('-')) throw new Error(`unsupported option '${a}'`);
    else pos.push(a);
  }
  if (pos.length !== 1) throw new Error(HELP);

  const filePath = pos[0];
  const st = await rt.stat(filePath);
  if (!st) throw new Error(`no such file: ${filePath}`);
  if (st.isDir) throw new Error(`cannot inspect directory: ${filePath}`);
  const maxBytes = Math.floor(maxMb * 1024 * 1024);

  const head = await rt.readFileSlice(filePath, 0, SLICE_BYTES, maxBytes);
  let meta;

  if (head.length >= 8 && head[0] === 0x89 && ascii(head, 1, 4) === 'PNG') {
    meta = parsePng(head);
  } else if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    meta = parseJpeg(head);
  } else if (head.length >= 6 && (ascii(head, 0, 6) === 'GIF87a' || ascii(head, 0, 6) === 'GIF89a')) {
    meta = parseGif(head);
  } else if (head.length >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') {
    meta = parseWebp(head);
  } else if (head.length >= 12 && ascii(head, 4, 8) === 'ftyp') {
    meta = { format: 'mp4' };
    scanIsoBmffBoxes(head, meta);
    if (meta.durationSec === undefined && st.size > SLICE_BYTES) {
      const tail = await rt.readFileSlice(filePath, Math.max(0, st.size - SLICE_BYTES), SLICE_BYTES, maxBytes);
      // Locate 'moov' box in tail if movie header sits at end of file
      const moovIdx = ascii(tail, 0, tail.length).indexOf('moov');
      if (moovIdx >= 4) scanIsoBmffBoxes(tail.subarray(moovIdx - 4), meta);
    }
  } else if (head.length >= 3 && (ascii(head, 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0))) {
    meta = parseMp3(head);
  } else if (head.length >= 5 && ascii(head, 0, 5) === '%PDF-') {
    const tail = st.size > SLICE_BYTES
      ? await rt.readFileSlice(filePath, Math.max(0, st.size - SLICE_BYTES), SLICE_BYTES, maxBytes)
      : null;
    meta = parsePdf(head, tail);
  } else {
    meta = { format: 'unknown' };
  }

  console.log(JSON.stringify({ file: filePath, sizeBytes: st.size, ...meta }, null, 2));
}

return runCli(main, 'media-meta');
