#!/usr/bin/env node
'use strict';
// liteshell-toolbox: convert.js (self-contained dual-runtime: Minis LiteShell js/node + Node.js 18+)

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

// --- src/tools/convert.js ---
// LiteShell Toolbox: convert.js (CSV / TSV / YAML / TOML / INI / ENV <-> JSON / Markdown table)

const MAX_DEPTH = 64;
const DEFAULT_MAX_MB = 16;

const HELP = [
  'Usage:',
  '  node convert.js --from <csv|tsv|yaml|toml|ini|env|json> --to <json|csv|tsv|md|yaml|ini|env> [--no-header] [--max-mb N] [file|-]',
].join('\n');

function safeKey(k) {
  if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
    throw new Error(`unsafe property key rejected: '${k}'`);
  }
  return k;
}

function safeObj() { return Object.create(null); }

function sanitizeJson(val, depth = 0) {
  if (depth > MAX_DEPTH) throw new Error(`input exceeds max nesting depth (${MAX_DEPTH})`);
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((v) => sanitizeJson(v, depth + 1));
  const out = safeObj();
  for (const k of Object.keys(val)) out[safeKey(k)] = sanitizeJson(val[k], depth + 1);
  return out;
}

// ---- CSV / TSV (RFC 4180) ----
function parseDelimited(text, delim, noHeader) {
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field); field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else if (ch === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error('unterminated quoted field in CSV/TSV');
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  if (!rows.length) return [];
  if (noHeader) return rows;
  const headers = rows[0].map((h, idx) => safeKey(h.trim() || `col_${idx + 1}`));
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const obj = safeObj();
    for (let c = 0; c < headers.length; c++) obj[headers[c]] = rows[r][c] ?? '';
    out.push(obj);
  }
  return out;
}

function formatDelimited(data, delim) {
  const esc = (v) => {
    const s = v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    return (s.includes(delim) || /["\r\n]/.test(s)) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  if (!Array.isArray(data)) throw new Error('CSV/TSV output requires a JSON array of objects or arrays');
  if (!data.length) return '';
  if (Array.isArray(data[0])) return data.map((r) => r.map(esc).join(delim)).join('\n');
  const keys = [];
  const seen = new Set();
  for (const item of data) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      for (const k of Object.keys(item)) if (!seen.has(k)) { seen.add(k); keys.push(k); }
    }
  }
  const lines = [keys.map(esc).join(delim)];
  for (const item of data) {
    lines.push(keys.map((k) => esc(item ? item[k] : '')).join(delim));
  }
  return lines.join('\n');
}

// ---- Scalar helper ----
function stripComment(s) {
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '\\' && q === '"') { i++; continue; }
      if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") {
      q = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
      return s.slice(0, i).trimEnd();
    }
  }
  return s.trimEnd();
}

function parseQuoted(s) {
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try { return JSON.parse(s); } catch {
      return s.slice(1, -1).replace(/\\n/g, '\n').replace(/\\r/g, '\r').replace(/\\t/g, '\t').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
  }
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return null;
}

function parseScalar(raw) {
  const s = raw.trim();
  if (!s || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  const q = parseQuoted(s);
  if (q !== null) return q;
  if (/^[+-]?(?:0|[1-9][0-9_]*)(?:\.[0-9_]+)?(?:[eE][+-]?[0-9_]+)?$/.test(s)) {
    const n = Number(s.replace(/_/g, ''));
    if (Number.isFinite(n)) return n;
  }
  if (/^0x[0-9a-fA-F_]+$/.test(s)) return parseInt(s.replace(/_/g, '').slice(2), 16);
  return s;
}

function splitTopLevel(s, sep = ',') {
  const out = [];
  let cur = '', q = null, depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      cur += ch;
      if (ch === '\\' && q === '"') { if (i + 1 < s.length) cur += s[++i]; continue; }
      if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") {
      q = ch; cur += ch;
    } else if (ch === '[' || ch === '{') {
      depth++; cur += ch;
    } else if (ch === ']' || ch === '}') {
      depth--; cur += ch;
    } else if (ch === sep && depth === 0) {
      out.push(cur.trim()); cur = '';
    } else cur += ch;
  }
  if (q || depth !== 0) throw new Error(`unbalanced flow collection: ${s}`);
  if (cur.trim() !== '') out.push(cur.trim());
  return out;
}

function parseFlow(s, depth) {
  if (depth > MAX_DEPTH) throw new Error(`nesting exceeds ${MAX_DEPTH}`);
  const t = s.trim();
  if (t.startsWith('[') && t.endsWith(']')) {
    const inner = t.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').map((el) => parseFlow(el, depth + 1));
  }
  if (t.startsWith('{') && t.endsWith('}')) {
    const inner = t.slice(1, -1).trim();
    const obj = safeObj();
    if (!inner) return obj;
    for (const pair of splitTopLevel(inner, ',')) {
      const idx = findKeyColon(pair);
      if (idx < 0) throw new Error(`invalid flow mapping entry: ${pair}`);
      const k = parseKey(pair.slice(0, idx));
      obj[safeKey(k)] = parseFlow(pair.slice(idx + 1), depth + 1);
    }
    return obj;
  }
  return parseScalar(t);
}

function findKeyColon(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '\\' && q === '"') { i++; continue; }
      if (ch === q) q = null;
    } else if (ch === '"' || ch === "'") q = ch;
    else if (ch === ':' && (i + 1 === line.length || /\s/.test(line[i + 1]))) return i;
  }
  return -1;
}

function parseKey(raw) {
  const t = raw.trim();
  const q = parseQuoted(t);
  return q !== null ? q : t;
}

// ---- YAML (practical config subset, fail-loud on anchors/tags) ----
function parseYaml(text) {
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  const lines = [];
  for (let idx = 0; idx < rawLines.length; idx++) {
    const raw = rawLines[idx];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue;
    const indent = raw.length - raw.trimStart().length;
    if (raw.slice(0, indent).includes('\t')) throw new Error(`YAML tabs in indentation not supported (line ${idx + 1})`);
    lines.push({ indent, text: raw.slice(indent), raw, lineNo: idx + 1 });
  }
  if (!lines.length) return null;

  let pos = 0;
  const checkUnsupported = (val, lineNo) => {
    const t = val.trim();
    if (/^[&*]\S/.test(t) || /^!\S*/.test(t)) {
      throw new Error(`unsupported YAML anchor/alias/tag on line ${lineNo}: '${t}'`);
    }
  };

  const parseBlockScalar = (style, baseIndent, startLineNo) => {
    const chomp = style[1] || '';
    const collected = [];
    let blockIndent = -1;
    for (let j = startLineNo; j < rawLines.length; j++) {
      const rl = rawLines[j];
      if (!rl.trim()) { collected.push(''); continue; }
      const ind = rl.length - rl.trimStart().length;
      if (ind <= baseIndent) break;
      if (blockIndent < 0) blockIndent = ind;
      collected.push(rl.slice(Math.min(blockIndent, ind)));
      // Advance `pos` past any pre-filtered lines consumed here
      while (pos < lines.length && lines[pos].lineNo <= j + 1) pos++;
    }
    let res = style[0] === '>'
      ? collected.join('\n').replace(/([^\n])\n([^\n])/g, '$1 $2')
      : collected.join('\n');
    if (chomp === '-') res = res.replace(/\n+$/, '');
    else if (chomp !== '+') res = res.replace(/\n+$/, '') + '\n';
    return res;
  };

  const parseNode = (minIndent, depth) => {
    if (depth > MAX_DEPTH) throw new Error(`YAML exceeds max nesting depth (${MAX_DEPTH})`);
    if (pos >= lines.length) return null;
    const cur = lines[pos];
    if (cur.indent < minIndent) return null;

    if (cur.text === '-' || cur.text.startsWith('- ')) {
      const arr = [];
      const seqIndent = cur.indent;
      while (pos < lines.length && lines[pos].indent === seqIndent && (lines[pos].text === '-' || lines[pos].text.startsWith('- '))) {
        const line = lines[pos++];
        const after = stripComment(line.text.slice(1)).trim();
        if (!after) {
          arr.push(pos < lines.length && lines[pos].indent > seqIndent ? parseNode(seqIndent + 1, depth + 1) : null);
        } else if (after === '|' || after === '|-' || after === '|+' || after === '>' || after === '>-' || after === '>+') {
          arr.push(parseBlockScalar(after, seqIndent, line.lineNo));
        } else if (after.startsWith('[') || after.startsWith('{')) {
          arr.push(parseFlow(after, depth + 1));
        } else {
          const ci = findKeyColon(after);
          if (ci >= 0) {
            // Inline mapping inside sequence item (`- key: val`)
            const itemObj = safeObj();
            const k = safeKey(parseKey(after.slice(0, ci)));
            if (k === '<<') throw new Error(`unsupported YAML merge key '<<' on line ${line.lineNo}`);
            const vStr = after.slice(ci + 1).trim();
            checkUnsupported(vStr, line.lineNo);
            if (!vStr) {
              itemObj[k] = pos < lines.length && lines[pos].indent > seqIndent ? parseNode(seqIndent + 1, depth + 1) : null;
            } else if (/^[|>][+-]?$/.test(vStr)) {
              itemObj[k] = parseBlockScalar(vStr, seqIndent, line.lineNo);
            } else if (vStr.startsWith('[') || vStr.startsWith('{')) {
              itemObj[k] = parseFlow(vStr, depth + 1);
            } else {
              itemObj[k] = parseScalar(vStr);
            }
            if (pos < lines.length && lines[pos].indent > seqIndent) {
              const extra = parseNode(lines[pos].indent, depth + 1);
              if (extra && typeof extra === 'object' && !Array.isArray(extra)) Object.assign(itemObj, extra);
            }
            arr.push(itemObj);
          } else {
            checkUnsupported(after, line.lineNo);
            arr.push(parseScalar(after));
          }
        }
      }
      return arr;
    }

    const mapIndent = cur.indent;
    const obj = safeObj();
    while (pos < lines.length && lines[pos].indent === mapIndent) {
      const line = lines[pos];
      if (line.text === '-' || line.text.startsWith('- ')) break;
      const clean = stripComment(line.text);
      const ci = findKeyColon(clean);
      if (ci < 0) throw new Error(`invalid YAML mapping on line ${line.lineNo}: ${line.text}`);
      pos++;
      const k = safeKey(parseKey(clean.slice(0, ci)));
      if (k === '<<') throw new Error(`unsupported YAML merge key '<<' on line ${line.lineNo}`);
      const vStr = clean.slice(ci + 1).trim();
      checkUnsupported(vStr, line.lineNo);
      if (!vStr) {
        if (pos < lines.length && lines[pos].indent > mapIndent) {
          obj[k] = parseNode(mapIndent + 1, depth + 1);
        } else if (pos < lines.length && lines[pos].indent === mapIndent && (lines[pos].text === '-' || lines[pos].text.startsWith('- '))) {
          obj[k] = parseNode(mapIndent, depth + 1);
        } else {
          obj[k] = null;
        }
      } else if (/^[|>][+-]?$/.test(vStr)) {
        obj[k] = parseBlockScalar(vStr, mapIndent, line.lineNo);
      } else if (vStr.startsWith('[') || vStr.startsWith('{')) {
        obj[k] = parseFlow(vStr, depth + 1);
      } else {
        obj[k] = parseScalar(vStr);
      }
    }
    return obj;
  };

  return parseNode(0, 0);
}

function formatYaml(val, indent = 0) {
  const pad = ' '.repeat(indent);
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  if (typeof val === 'string') {
    if (!val || /[\n\r:#{}\[\],&*?|>!%@`"']|^\s|\s$|^(?:true|false|null|~|\d+)$/i.test(val)) {
      return JSON.stringify(val);
    }
    return val;
  }
  if (Array.isArray(val)) {
    if (!val.length) return '[]';
    return val.map((item) => {
      if (item && typeof item === 'object') {
        const inner = formatYaml(item, indent + 2);
        return `${pad}- ${inner.trimStart()}`;
      }
      return `${pad}- ${formatYaml(item, indent + 2)}`;
    }).join('\n');
  }
  const keys = Object.keys(val);
  if (!keys.length) return '{}';
  return keys.map((k) => {
    const v = val[k];
    const fk = /^[A-Za-z0-9_.-]+$/.test(k) ? k : JSON.stringify(k);
    if (v && typeof v === 'object' && ((Array.isArray(v) && v.length) || (!Array.isArray(v) && Object.keys(v).length))) {
      return `${pad}${fk}:\n${formatYaml(v, indent + 2)}`;
    }
    return `${pad}${fk}: ${formatYaml(v, indent + 2)}`;
  }).join('\n');
}

// ---- TOML (practical config subset) ----
function parseTomlKeyPath(raw) {
  const parts = [];
  let cur = '', q = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (q) {
      if (ch === '\\' && q === '"') { cur += ch + (raw[++i] || ''); continue; }
      if (ch === q) { cur += ch; q = null; }
      else cur += ch;
    } else if (ch === '"' || ch === "'") { q = ch; cur += ch; }
    else if (ch === '.') { parts.push(safeKey(parseKey(cur))); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) parts.push(safeKey(parseKey(cur)));
  return parts;
}

function parseTomlValue(s, depth = 0) {
  if (depth > MAX_DEPTH) throw new Error(`TOML exceeds max nesting depth (${MAX_DEPTH})`);
  const t = s.trim();
  if (t.startsWith('[') && t.endsWith(']')) {
    const inner = t.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').map((x) => parseTomlValue(x, depth + 1));
  }
  if (t.startsWith('{') && t.endsWith('}')) {
    const inner = t.slice(1, -1).trim();
    const obj = safeObj();
    if (!inner) return obj;
    for (const pair of splitTopLevel(inner, ',')) {
      const eq = pair.indexOf('=');
      if (eq < 0) throw new Error(`invalid TOML inline table entry: ${pair}`);
      const k = safeKey(parseKey(pair.slice(0, eq)));
      obj[k] = parseTomlValue(pair.slice(eq + 1), depth + 1);
    }
    return obj;
  }
  return parseScalar(t);
}

function parseToml(text) {
  const root = safeObj();
  let current = root;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    let line = stripComment(lines[i]).trim();
    if (!line) continue;
    // Handle multi-line arrays
    while ((line.match(/\[/g) || []).length > (line.match(/\]/g) || []).length && i + 1 < lines.length) {
      line += ' ' + stripComment(lines[++i]).trim();
    }
    if (line.startsWith('[[') && line.endsWith(']]')) {
      const path = parseTomlKeyPath(line.slice(2, -2).trim());
      let target = root;
      for (let k = 0; k < path.length - 1; k++) {
        if (!target[path[k]]) target[path[k]] = safeObj();
        target = Array.isArray(target[path[k]]) ? target[path[k]][target[path[k]].length - 1] : target[path[k]];
      }
      const last = path[path.length - 1];
      if (!Array.isArray(target[last])) target[last] = [];
      const item = safeObj();
      target[last].push(item);
      current = item;
      continue;
    }
    if (line.startsWith('[') && line.endsWith(']')) {
      const path = parseTomlKeyPath(line.slice(1, -1).trim());
      let target = root;
      for (const seg of path) {
        if (!target[seg]) target[seg] = safeObj();
        target = Array.isArray(target[seg]) ? target[seg][target[seg].length - 1] : target[seg];
      }
      current = target;
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) throw new Error(`invalid TOML line ${i + 1}: ${line}`);
    const keyPath = parseTomlKeyPath(line.slice(0, eq).trim());
    let target = current;
    for (let k = 0; k < keyPath.length - 1; k++) {
      if (!target[keyPath[k]]) target[keyPath[k]] = safeObj();
      target = target[keyPath[k]];
    }
    target[keyPath[keyPath.length - 1]] = parseTomlValue(line.slice(eq + 1));
  }
  return root;
}

// ---- INI / ENV ----
function parseIni(text) {
  const root = safeObj();
  let sec = root;
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      const name = safeKey(line.slice(1, -1).trim());
      if (!root[name]) root[name] = safeObj();
      sec = root[name];
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const k = safeKey(line.slice(0, eq).trim());
    const vRaw = stripComment(line.slice(eq + 1).trim());
    const q = parseQuoted(vRaw);
    sec[k] = q !== null ? q : vRaw;
  }
  return root;
}

function parseEnv(text) {
  const obj = safeObj();
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    let line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trim();
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const k = safeKey(line.slice(0, eq).trim());
    const vRaw = stripComment(line.slice(eq + 1).trim());
    const q = parseQuoted(vRaw);
    obj[k] = q !== null ? q : vRaw;
  }
  return obj;
}

function formatMdTable(data) {
  if (!Array.isArray(data) || !data.length) throw new Error('Markdown table output requires a non-empty JSON array');
  const esc = (v) => String(v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : v)).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
  if (Array.isArray(data[0])) {
    const cols = Math.max(...data.map((r) => r.length), 1);
    const norm = data.map((r) => Array.from({ length: cols }, (_, i) => esc(r[i] ?? '')));
    return [
      '| ' + norm[0].join(' | ') + ' |',
      '| ' + norm[0].map(() => '---').join(' | ') + ' |',
      ...norm.slice(1).map((r) => '| ' + r.join(' | ') + ' |'),
    ].join('\n');
  }
  const keys = [];
  const seen = new Set();
  for (const row of data) {
    if (row && typeof row === 'object') for (const k of Object.keys(row)) if (!seen.has(k)) { seen.add(k); keys.push(k); }
  }
  return [
    '| ' + keys.map(esc).join(' | ') + ' |',
    '| ' + keys.map(() => '---').join(' | ') + ' |',
    ...data.map((row) => '| ' + keys.map((k) => esc(row ? row[k] : '')).join(' | ') + ' |'),
  ].join('\n');
}

function formatIni(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('INI output requires a JSON object');
  const top = [], secs = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      secs.push(`[${k}]\n` + Object.entries(v).map(([sk, sv]) => `${sk}=${sv == null ? '' : sv}`).join('\n'));
    } else top.push(`${k}=${v == null ? '' : v}`);
  }
  return [...top, ...secs].join('\n');
}

function formatEnv(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('ENV output requires a JSON object');
  return Object.entries(obj).map(([k, v]) => {
    const s = v == null ? '' : String(v);
    return /[\s#"']/.test(s) ? `${k}=${JSON.stringify(s)}` : `${k}=${s}`;
  }).join('\n');
}

async function main(rt) {
  let fromFmt = '', toFmt = 'json', noHeader = false, maxMb = DEFAULT_MAX_MB;
  const pos = [];
  for (let i = 0; i < rt.args.length; i++) {
    const a = rt.args[i];
    if (a === '-h' || a === '--help') { console.log(HELP); return; }
    else if (a === '--from' || a === '-f') fromFmt = (rt.args[++i] || '').toLowerCase();
    else if (a === '--to' || a === '-t') toFmt = (rt.args[++i] || '').toLowerCase();
    else if (a === '--no-header') noHeader = true;
    else if (a === '--max-mb') maxMb = parseLimitMb(rt.args[++i], DEFAULT_MAX_MB, 64);
    else if (a.startsWith('-') && a !== '-') throw new Error(`unsupported option '${a}'`);
    else pos.push(a);
  }
  if (!fromFmt) throw new Error('missing required --from format (csv|tsv|yaml|toml|ini|env|json)');

  const maxBytes = Math.floor(maxMb * 1024 * 1024);
  let input = '';
  if (!pos.length || pos[0] === '-') {
    input = await rt.readStdinText(maxBytes);
  } else {
    const bytes = await rt.readFile(pos[0]);
    if (bytes.length > maxBytes) throw new Error(`input exceeds ${maxMb} MB limit`);
    input = rt.td.decode(bytes);
  }

  let data;
  if (fromFmt === 'csv') data = parseDelimited(input, ',', noHeader);
  else if (fromFmt === 'tsv') data = parseDelimited(input, '\t', noHeader);
  else if (fromFmt === 'yaml' || fromFmt === 'yml') data = parseYaml(input);
  else if (fromFmt === 'toml') data = parseToml(input);
  else if (fromFmt === 'ini') data = parseIni(input);
  else if (fromFmt === 'env') data = parseEnv(input);
  else if (fromFmt === 'json') data = sanitizeJson(JSON.parse(input));
  else throw new Error(`unsupported --from format '${fromFmt}'`);

  let out;
  if (toFmt === 'json') out = JSON.stringify(data, null, 2);
  else if (toFmt === 'csv') out = formatDelimited(data, ',');
  else if (toFmt === 'tsv') out = formatDelimited(data, '\t');
  else if (toFmt === 'md') out = formatMdTable(data);
  else if (toFmt === 'yaml' || toFmt === 'yml') out = formatYaml(data);
  else if (toFmt === 'ini') out = formatIni(data);
  else if (toFmt === 'env') out = formatEnv(data);
  else throw new Error(`unsupported --to format '${toFmt}'`);

  console.log(out);
}

return runCli(main, 'convert');
