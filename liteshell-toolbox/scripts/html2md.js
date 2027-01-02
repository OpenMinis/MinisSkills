#!/usr/bin/env node
'use strict';
// liteshell-toolbox: html2md.js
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

// === CLI Implementation (html2md.js) ===
// LiteShell Toolbox: html2md.js (HTML -> clean Markdown, --meta, --links, --tables)

const DEFAULT_MAX_MB = 8;
const MAX_DEPTH = 128;

const HELP = [
  'Usage:',
  '  node html2md.js [--mode md|meta|links|tables] [--base URL] [--max-mb N] [file|-]',
].join('\n');

const HTML_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', copy: '©', reg: '®', trade: '™',
  bull: '•', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·',
};

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object']);

function decodeHtml(str) {
  if (!str || !str.includes('&')) return str || '';
  return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, body) => {
    if (body[0] === '#') {
      const cp = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return '';
      try { return String.fromCodePoint(cp); } catch { return ''; }
    }
    const low = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITIES, low) ? HTML_ENTITIES[low] : m;
  });
}

function safeUrl(raw, base) {
  const s = (raw || '').trim();
  if (!s) return '';
  if (/^(?:javascript|vbscript|data):/i.test(s.replace(/\s+/g, ''))) return '';
  if (base) {
    try {
      const u = new URL(s, base);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
      return '';
    } catch { return ''; }
  }
  return s;
}

async function parseHtml(src, sleepFn) {
  const root = { tag: '#root', attrs: Object.create(null), children: [] };
  const stack = [root];
  const jsonLd = [];
  let i = 0, ticks = 0;
  const n = src.length;

  while (i < n) {
    if (sleepFn && (++ticks & 4095) === 0) await sleepFn(0);
    const prevI = i;
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      stack[stack.length - 1].children.push({ text: decodeHtml(src.slice(i)) });
      break;
    }
    if (lt > i) {
      stack[stack.length - 1].children.push({ text: decodeHtml(src.slice(i, lt)) });
    }
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith('<!', lt) || src.startsWith('<?', lt)) {
      const gt = src.indexOf('>', lt + 2);
      i = gt < 0 ? n : gt + 1;
      continue;
    }

    let p = lt + 1;
    const isClose = src[p] === '/';
    if (isClose) p++;
    const nameStart = p;
    while (p < n && !/[\s/>]/.test(src[p])) p++;
    const tag = src.slice(nameStart, p).toLowerCase();

    if (isClose) {
      const gt = src.indexOf('>', p);
      i = gt < 0 ? n : gt + 1;
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === tag) { stack.length = s; break; }
      }
      continue;
    }

    const attrs = Object.create(null);
    let selfClose = false;
    while (p < n) {
      const prevP = p;
      while (p < n && /\s/.test(src[p])) p++;
      if (p >= n) break;
      if (src[p] === '>') { p++; break; }
      if (src[p] === '/' && src[p + 1] === '>') { selfClose = true; p += 2; break; }
      if (src[p] === '/') { p++; continue; }
      const kStart = p;
      while (p < n && !/[\s=/>]/.test(src[p])) p++;
      const k = src.slice(kStart, p).toLowerCase();
      while (p < n && /\s/.test(src[p])) p++;
      let v = '';
      if (src[p] === '=') {
        p++;
        while (p < n && /\s/.test(src[p])) p++;
        const q = src[p];
        if (q === '"' || q === "'") {
          p++;
          const vEnd = src.indexOf(q, p);
          if (vEnd < 0) { v = src.slice(p); p = n; }
          else { v = src.slice(p, vEnd); p = vEnd + 1; }
        } else {
          const vStart = p;
          while (p < n && !/[\s>]/.test(src[p])) p++;
          v = src.slice(vStart, p);
        }
      }
      if (k && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') attrs[k] = decodeHtml(v);
      if (p <= prevP) p++;
    }
    i = p > prevI ? p : prevI + 1;
    if (!tag) continue;

    // Fast-skip raw content tags (<script>, <style>, <svg>, etc.)
    if (SKIP_TAGS.has(tag) && !selfClose) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'i');
      const rest = src.slice(i);
      const m = closeRe.exec(rest);
      const rawBody = m ? rest.slice(0, m.index) : rest;
      if (tag === 'script' && (attrs.type || '').toLowerCase().includes('ld+json')) {
        try { jsonLd.push(JSON.parse(rawBody.trim())); } catch {}
      }
      i = m ? i + m.index + m[0].length : n;
      continue;
    }

    const node = { tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClose && !VOID_TAGS.has(tag) && stack.length < MAX_DEPTH) {
      stack.push(node);
    }
  }
  return { root, jsonLd };
}

function inlineText(node) {
  if (!node) return '';
  if (!node.tag) return node.text || '';
  return (node.children || []).map(inlineText).join('');
}

function collectByTag(node, tagName, out = []) {
  for (const ch of node.children || []) {
    if (!ch.tag) continue;
    if (ch.tag === tagName) out.push(ch);
    collectByTag(ch, tagName, out);
  }
  return out;
}

function extractTableRows(tblNode) {
  const rows = [];
  for (const tr of collectByTag(tblNode, 'tr')) {
    const cells = [];
    for (const ch of tr.children || []) {
      if (ch.tag === 'th' || ch.tag === 'td') {
        cells.push(inlineText(ch).replace(/\s+/g, ' ').trim());
      }
    }
    if (cells.length) rows.push(cells);
  }
  return rows;
}

function renderMdTable(rows) {
  if (!rows.length) return '';
  let cols = 1;
  for (let i = 0; i < rows.length; i++) if (rows[i].length > cols) cols = rows[i].length;
  const esc = (s) => String(s || '').replace(/\|/g, '\\|');
  const norm = rows.map((r) => Array.from({ length: cols }, (_, i) => esc(r[i] || '')));
  return [
    '| ' + norm[0].join(' | ') + ' |',
    '| ' + norm[0].map(() => '---').join(' | ') + ' |',
    ...norm.slice(1).map((r) => '| ' + r.join(' | ') + ' |'),
  ].join('\n');
}

function renderMd(node, base, ctx = { listDepth: 0, inPre: false }) {
  if (!node) return '';
  if (!node.tag) {
    return ctx.inPre ? (node.text || '') : (node.text || '').replace(/\s+/g, ' ');
  }
  const t = node.tag;
  if (t === 'head') return '';
  if (t === 'br') return '  \n';
  if (t === 'hr') return '\n\n---\n\n';
  if (t === 'pre') {
    const code = inlineText(node).replace(/^\n+|\n+$/g, '');
    return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`;
  }
  if (t === 'code') {
    const txt = inlineText(node).trim();
    return txt ? `\`${txt.replace(/`/g, '\\`')}\`` : '';
  }
  if (t === 'table') {
    const rows = extractTableRows(node);
    return rows.length ? `\n\n${renderMdTable(rows)}\n\n` : '';
  }
  if (t === 'img') {
    const src = safeUrl(node.attrs.src, base);
    const alt = (node.attrs.alt || '').trim();
    return src ? `![${alt}](${src})` : alt;
  }

  const childrenMd = () => (node.children || []).map((ch) => renderMd(ch, base, ctx)).join('');

  if (/^h[1-6]$/.test(t)) {
    const txt = childrenMd().trim();
    return txt ? `\n\n${'#'.repeat(Number(t[1]))} ${txt}\n\n` : '';
  }
  if (t === 'p' || t === 'article' || t === 'section' || t === 'div' || t === 'main') {
    const txt = childrenMd().trim();
    return txt ? `\n\n${txt}\n\n` : '';
  }
  if (t === 'strong' || t === 'b') {
    const txt = childrenMd().trim();
    return txt ? `**${txt}**` : '';
  }
  if (t === 'em' || t === 'i') {
    const txt = childrenMd().trim();
    return txt ? `*${txt}*` : '';
  }
  if (t === 'a') {
    const txt = childrenMd().trim();
    const href = safeUrl(node.attrs.href, base);
    if (!href) return txt;
    return txt ? `[${txt}](${href})` : href;
  }
  if (t === 'blockquote') {
    const txt = childrenMd().trim();
    return txt ? '\n\n' + txt.split('\n').map((l) => `> ${l}`).join('\n') + '\n\n' : '';
  }
  if (t === 'ul' || t === 'ol') {
    const nextCtx = { ...ctx, listDepth: ctx.listDepth + 1 };
    let idx = 1;
    const items = [];
    for (const ch of node.children || []) {
      if (ch.tag === 'li') {
        const body = (ch.children || []).map((c) => renderMd(c, base, nextCtx)).join('').trim();
        if (!body) continue;
        const pad = '  '.repeat(ctx.listDepth);
        const bullet = t === 'ol' ? `${idx++}.` : '-';
        items.push(`${pad}${bullet} ${body.replace(/\n{2,}/g, '\n' + pad + '  ')}`);
      }
    }
    return items.length ? `\n\n${items.join('\n')}\n\n` : '';
  }
  return childrenMd();
}

async function main(rt) {
  let mode = 'md', base = '', maxMb = DEFAULT_MAX_MB;
  const pos = [];
  for (let i = 0; i < rt.args.length; i++) {
    const a = rt.args[i];
    if (a === '-h' || a === '--help') { console.log(HELP); return; }
    else if (a === '--mode' || a === '-m') mode = (rt.args[++i] || '').toLowerCase();
    else if (a === '--meta') mode = 'meta';
    else if (a === '--links') mode = 'links';
    else if (a === '--tables') mode = 'tables';
    else if (a === '--base') base = rt.args[++i] || '';
    else if (a === '--max-mb') maxMb = parseLimitMb(rt.args[++i], DEFAULT_MAX_MB, 32);
    else if (a.startsWith('-') && a !== '-') throw new Error(`unsupported option '${a}'`);
    else pos.push(a);
  }
  if (mode !== 'md' && mode !== 'meta' && mode !== 'links' && mode !== 'tables') {
    throw new Error(`unsupported mode '${mode}' (use md, meta, links, or tables)`);
  }

  const maxBytes = Math.floor(maxMb * 1024 * 1024);
  let html = '';
  if (!pos.length || pos[0] === '-') {
    html = await rt.readStdinText(maxBytes);
  } else {
    const b = await rt.readFile(pos[0]);
    if (b.length > maxBytes) throw new Error(`input exceeds ${maxMb} MB limit`);
    html = rt.td.decode(b);
  }

  const { root, jsonLd } = await parseHtml(html, rt.sleep);

  if (mode === 'meta') {
    const titleNode = collectByTag(root, 'title')[0];
    const meta = Object.create(null);
    for (const m of collectByTag(root, 'meta')) {
      const k = m.attrs.name || m.attrs.property || m.attrs['http-equiv'];
      if (k && m.attrs.content !== undefined && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        meta[k] = m.attrs.content;
      }
    }
    const canonical = collectByTag(root, 'link').find((l) => (l.attrs.rel || '').toLowerCase() === 'canonical');
    console.log(JSON.stringify({
      title: titleNode ? inlineText(titleNode).replace(/\s+/g, ' ').trim() : '',
      canonical: canonical ? safeUrl(canonical.attrs.href, base) : '',
      meta,
      jsonLd,
    }, null, 2));
    return;
  }

  if (mode === 'links') {
    const seen = new Set();
    const links = [];
    for (const a of collectByTag(root, 'a')) {
      const href = safeUrl(a.attrs.href, base);
      if (!href || seen.has(href)) continue;
      seen.add(href);
      links.push({ text: inlineText(a).replace(/\s+/g, ' ').trim(), href });
    }
    console.log(JSON.stringify(links, null, 2));
    return;
  }

  if (mode === 'tables') {
    const tables = collectByTag(root, 'table').map(extractTableRows).filter((r) => r.length);
    console.log(JSON.stringify(tables, null, 2));
    return;
  }

  const bodyNode = collectByTag(root, 'body')[0] || root;
  const md = renderMd(bodyNode, base)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  console.log(md);
}

return runCli(main, 'html2md');
