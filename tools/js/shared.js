/* shared.js — helpers used by the phase-2 tools.
   Everything here is pure browser code: no network, no dependencies. */

import { h } from './core.js';

/* ------------------------------------------------------------- escaping */

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ------------------------------------------------------------- clipboard */

/** Copy text; resolves true when the clipboard accepted it. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (e) { /* fall through to the legacy path */ }
  try {
    const ta = h('textarea', { style: { position: 'fixed', top: '-1000px', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) { return false; }
}

/* ------------------------------------------------------------- tabs */

/**
 * Accessible tab strip. Each tab body is built lazily the first time it is
 * shown and then kept, so switching back keeps the user's work.
 * tabs: [{ key, label, build(pane) }]
 * Returns { show, panes, bar }.
 */
export function tabbed(host, tabs, initialKey, opts = {}) {
  const bar = h('div', { class: 'subtabs', role: 'tablist', 'aria-label': opts.label || 'Sections' });
  const body = h('div', { class: 'tabbody' });
  const buttons = new Map();
  const panes = new Map();
  let current = null;

  const activate = key => {
    const tab = tabs.find(t => t.key === key) || tabs[0];
    if (!tab) return;
    if (current === tab.key) return;
    current = tab.key;
    buttons.forEach((b, k) => {
      const on = k === tab.key;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    panes.forEach((p, k) => { p.hidden = k !== tab.key; });
    if (!panes.has(tab.key)) {
      const pane = h('div', { role: 'tabpanel', class: 'pane', id: `pane-${opts.app || 'x'}-${tab.key}`, 'aria-label': tab.label });
      panes.set(tab.key, pane);
      body.append(pane);
      try { tab.build(pane); } catch (e) {
        console.error(e);
        pane.append(h('p', { class: 'msg err' }, 'This section could not start: ' + (e && e.message ? e.message : e)));
      }
    }
    if (opts.onShow) opts.onShow(tab.key);
    document.dispatchEvent(new CustomEvent('worktools:tab', { detail: { app: opts.app, tab: tab.key } }));
    if (opts.deepLink !== false && location.hash !== `#/${opts.app}/${tab.key}`) {
      try { history.replaceState(null, '', `#/${opts.app}/${tab.key}`); } catch (e) { /* file:// */ }
    }
  };

  tabs.forEach((tab, i) => {
    const btn = h('button', {
      type: 'button', role: 'tab', class: 'subtab', id: `tab-${opts.app || 'x'}-${tab.key}`,
      'aria-controls': `pane-${opts.app || 'x'}-${tab.key}`, 'aria-selected': 'false', tabIndex: -1,
      onclick: () => activate(tab.key),
      onkeydown: e => {
        const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
        if (!keys.includes(e.key)) return;
        e.preventDefault();
        const idx = tabs.findIndex(t => t.key === current);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
          : (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        activate(tabs[next].key);
        buttons.get(tabs[next].key).focus();
      },
    }, tab.label);
    buttons.set(tab.key, btn);
    bar.append(btn);
    if (i === 0) btn.tabIndex = 0;
  });

  host.append(bar, body);
  activate(initialKey || (tabs[0] && tabs[0].key));
  return { show: activate, panes, bar };
}

/* ------------------------------------------------------------- form bits */

/** Labelled field wrapper: fld('Width', input, 'px'). */
export function fld(label, control, hint) {
  const id = control.id || `f${Math.random().toString(36).slice(2, 8)}`;
  control.id = id;
  return h('div', { class: 'field' },
    h('label', { for: id }, label),
    control,
    hint ? h('small', { class: 'hint' }, hint) : null,
  );
}

export function select(options, value, attrs = {}) {
  const sel = h('select', attrs);
  for (const [val, text] of options) {
    sel.append(h('option', { value: val, selected: String(val) === String(value) }, text));
  }
  return sel;
}

/* ------------------------------------------------------------- delimited text */

/** Split delimited text into rows, honouring quoted fields and embedded newlines. */
export function parseDelimited(text, delimiter = ',') {
  const s = String(text ?? '').replace(/\r\n?/g, '\n');
  const rows = [];
  let row = [], field = '', inQuotes = false, i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"' && field.trim() === '') { field = ''; inQuotes = true; i++; continue; }
    if (ch === delimiter) { row.push(field); field = ''; i++; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += ch; i++;
  }
  row.push(field);
  rows.push(row);
  if (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
  return rows;
}

export function detectDelimiter(text) {
  const sample = String(text ?? '').split('\n').slice(0, 5).join('\n');
  const counts = [',', '\t', ';', '|'].map(d => [d, (sample.match(new RegExp(`\\${d}`, 'g')) || []).length]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

export function toCsv(rows, delimiter = ',') {
  return rows.map(r => r.map(cell => {
    const v = String(cell ?? '');
    return (v.includes(delimiter) || v.includes('"') || /[\n\r]/.test(v))
      ? '"' + v.replace(/"/g, '""') + '"' : v;
  }).join(delimiter)).join('\n');
}

/* ------------------------------------------------------------- Markdown */

function safeUrl(u, { image = false } = {}) {
  const url = String(u || '').trim();
  if (/^(https?:\/\/|mailto:|#|\/|\.\/)/i.test(url)) return url;
  if (image && /^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(url)) return url;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;   // relative path, no scheme
  return '';
}

/** Small, safe Markdown → HTML renderer (escapes all raw HTML). */
export function markdownToHtml(src) {
  let s = String(src ?? '').replace(/\r\n?/g, '\n');
  const stash = [];
  const keep = html => { stash.push(html); return `\u0001${stash.length - 1}\u0001`; };

  s = s.replace(/```([\w+-]*)\n([\s\S]*?)```/g, (m, lang, code) =>
    keep(`<pre><code${lang ? ` class="lang-${escapeHtml(lang)}"` : ''}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`));

  const inline = text => {
    let t = escapeHtml(text);
    t = t.replace(/`([^`]+)`/g, (m, c) => keep(`<code>${escapeHtml(c)}</code>`));
    t = t.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (m, alt, url, title) => {
      const u = safeUrl(url, { image: true });
      return u ? keep(`<img src="${escapeHtml(u)}" alt="${escapeHtml(alt)}"${title ? ` title="${escapeHtml(title)}"` : ''}>`) : m;
    });
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (m, label, url, title) => {
      const u = safeUrl(url);
      return u ? keep(`<a href="${escapeHtml(u)}"${title ? ` title="${escapeHtml(title)}"` : ''} rel="noopener noreferrer">${label}</a>`) : m;
    });
    t = t.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>');
    t = t.replace(/(^|[\s(])([*_])(?=\S)([^*_]+?)\2(?=[\s).,!?:;]|$)/g, '$1<em>$3</em>');
    t = t.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
    t = t.replace(/ {2,}\n/g, '<br>');
    return t;
  };

  const lines = s.split('\n');
  const out = [];
  let para = [];
  let list = null;         // 'ul' | 'ol'
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join('\n'))}</p>`); para = []; } };
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();

    if (/^\u0001\d+\u0001$/.test(t)) { flushPara(); closeList(); out.push(t); continue; }
    if (!t) { flushPara(); closeList(); continue; }

    const heading = /^(#{1,6})\s+(.*)$/.exec(t);
    if (heading) {
      flushPara(); closeList();
      const lvl = heading[1].length;
      out.push(`<h${lvl}>${inline(heading[2].replace(/\s+#+\s*$/, ''))}</h${lvl}>`);
      continue;
    }
    if (/^([-*_])\s*\1\s*\1[\s\1]*$/.test(t)) { flushPara(); closeList(); out.push('<hr>'); continue; }

    // table: header row + |---|---| separator
    if (t.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1])) {
      flushPara(); closeList();
      const split = row => row.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());
      const head = split(t);
      const aligns = split(lines[i + 1]).map(a => a.startsWith(':') && a.endsWith(':') ? 'center' : a.endsWith(':') ? 'right' : '');
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(split(lines[i])); i++; }
      i--;
      out.push('<table><thead><tr>' + head.map((c, k) => `<th${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map(r => '<tr>' + head.map((_, k) => `<td${aligns[k] ? ` style="text-align:${aligns[k]}"` : ''}>${inline(r[k] ?? '')}</td>`).join('') + '</tr>').join('') +
        '</tbody></table>');
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(t);
    if (quote) { flushPara(); closeList(); out.push(`<blockquote>${inline(quote[1])}</blockquote>`); continue; }

    const ul = /^[-*+]\s+(.*)$/.exec(t);
    const ol = /^\d+[.)]\s+(.*)$/.exec(t);
    if (ul || ol) {
      flushPara();
      const kind = ul ? 'ul' : 'ol';
      if (list !== kind) { closeList(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline((ul || ol)[1])}</li>`);
      continue;
    }

    if (list && /^\s{2,}\S/.test(line)) { out.push(`<li style="list-style:none">${inline(t)}</li>`); continue; }
    closeList();
    para.push(line);
  }
  flushPara(); closeList();

  let html = out.join('\n');
  html = html.replace(/\u0001(\d+)\u0001/g, (m, n) => stash[+n] ?? '');
  return html;
}

/* ------------------------------------------------------------- PDF writer */

const PDF_FONTS = {
  helvetica: { regular: 'Helvetica', bold: 'Helvetica-Bold', css: 'Helvetica, Arial, sans-serif' },
  times: { regular: 'Times-Roman', bold: 'Times-Bold', css: '"Times New Roman", Times, serif' },
  courier: { regular: 'Courier', bold: 'Courier-Bold', css: '"Courier New", Courier, monospace' },
};

const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] };

let _measureCtx = null;
function measure(text, cssFont, size) {
  if (!_measureCtx) _measureCtx = document.createElement('canvas').getContext('2d');
  _measureCtx.font = `${size}px ${cssFont}`;
  return _measureCtx.measureText(text).width;
}

function toLatin1(str) {
  let s = '';
  for (const ch of str) {
    const c = ch.codePointAt(0);
    if (c === 10 || c === 13) s += '\n';      // keep PDF line structure (xref records are 20 bytes)
    else if (c === 9) s += '    ';
    else if (c < 32) s += ' ';
    else if (c < 127) s += ch;
    else if (c >= 160 && c <= 255) s += ch;
    else s += '?';
  }
  return s;
}

function pdfEscape(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapText(text, maxWidth, cssFont, size) {
  const out = [];
  for (const raw of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) { out.push(''); continue; }
    const words = raw.split(/(\s+)/).filter(w => w !== '');
    let line = '';
    for (const word of words) {
      const test = line + word;
      if (measure(test, cssFont, size) <= maxWidth || !line.trim()) {
        if (measure(word, cssFont, size) > maxWidth) {
          // hard-break a word that cannot fit on its own line
          if (line) { out.push(line.trimEnd()); line = ''; }
          let chunk = '';
          for (const ch of word) {
            if (measure(chunk + ch, cssFont, size) > maxWidth && chunk) { out.push(chunk); chunk = ''; }
            chunk += ch;
          }
          line = chunk;
        } else { line = test; }
      } else {
        out.push(line.trimEnd());
        line = word.replace(/^\s+/, '');
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/**
 * Build a text PDF with the browser's own fonts measured on a canvas.
 * Returns { bytes: Uint8Array, pages: number, replaced: number }.
 * Base-14 fonts are Latin-1 only, so non-Latin characters are replaced with
 * "?" and counted in `replaced` (the UI warns about this).
 */
export function textToPdf(opts = {}) {
  const {
    text = '', pageSize = 'a4', margin = 56, fontSize = 11, lineHeight = 1.45,
    font = 'helvetica', title = '', pageNumbers = true, author = '',
  } = opts;

  const [pageW, pageH] = PAGE_SIZES[pageSize] || PAGE_SIZES.a4;
  const family = PDF_FONTS[font] || PDF_FONTS.helvetica;
  const size = Math.max(7, Math.min(28, Number(fontSize) || 11));
  const lead = size * (Number(lineHeight) || 1.45);
  const left = Math.max(24, Math.min(120, Number(margin) || 56));
  const top = left, bottom = left * 0.9;
  const maxWidth = pageW - left * 2;
  const usable = pageH - top - bottom;

  const pages = [];
  let lines = [];
  let y = 0;

  const pushPage = () => { pages.push({ lines, }); lines = []; y = 0; };

  if (title) {
    const titleSize = Math.min(26, size + 7);
    const titleLines = wrapText(title, maxWidth, family.css, titleSize);
    y += titleSize * 1.2;
    for (const tl of titleLines) {
      lines.push({ x: left, y: pageH - y, size: titleSize, bold: true, text: tl });
      y += titleSize * 1.25;
    }
    y += lead * 0.6;
  }

  const bodyLines = wrapText(text, maxWidth, family.css, size);
  for (const line of bodyLines) {
    if (y + lead > usable) {
      pushPage();
    }
    y += lead;
    if (line) lines.push({ x: left, y: pageH - top - (y - lead), size, bold: false, text: line });
  }
  pushPage();

  if (!pages.length) pages.push({ lines: [] });

  let replaced = 0;
  const replacedCount = s => { for (const ch of s) { const c = ch.codePointAt(0); if (c > 255 || (c > 126 && c < 160)) replaced++; } };

  // assemble objects
  const pageCount = pages.length;
  const objects = [];
  const pageObjNums = [];
  const fontRegular = 3, fontBold = 4;
  let next = 5;

  pages.forEach(page => {
    const pageNum = next++;
    const contentNum = next++;
    pageObjNums.push(pageNum);
    let content = '';
    for (const ln of page.lines) {
      const safe = toLatin1(ln.text);
      replacedCount(ln.text);
      content += `BT /${ln.bold ? 'F2' : 'F1'} ${ln.size.toFixed(2)} Tf 1 0 0 1 ${ln.x.toFixed(2)} ${ln.y.toFixed(2)} Tm (${pdfEscape(safe)}) Tj ET\n`;
    }
    if (pageNumbers) {
      const label = `${pages.indexOf(page) + 1} / ${pageCount}`;
      const w = measure(label, family.css, 9);
      content += `BT /F1 9 Tf 0.45 0.45 0.45 rg 1 0 0 1 ${((pageW - w) / 2).toFixed(2)} ${(bottom / 2).toFixed(2)} Tm (${pdfEscape(label)}) Tj ET\n0 0 0 rg\n`;
    }
    objects[pageNum] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentNum} 0 R >>`;
    const contentBytes = toLatin1(content);
    objects[contentNum] = `<< /Length ${contentBytes.length} >>\nstream\n${contentBytes}\nendstream`;
  });

  const now = new Date();
  const pdfDate = `D:${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}00`;
  const infoNum = next++;

  objects[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  objects[2] = `<< /Type /Pages /Kids [${pageObjNums.map(n => n + ' 0 R').join(' ')}] /Count ${pageCount} >>`;
  objects[fontRegular] = `<< /Type /Font /Subtype /Type1 /BaseFont /${family.regular} /Encoding /WinAnsiEncoding >>`;
  objects[fontBold] = `<< /Type /Font /Subtype /Type1 /BaseFont /${family.bold} /Encoding /WinAnsiEncoding >>`;
  objects[infoNum] = `<< /Producer (Binjal Hub Work Tools) /Creator (Binjal Hub Work Tools)${title ? ` /Title (${pdfEscape(toLatin1(title))})` : ''}${author ? ` /Author (${pdfEscape(toLatin1(author))})` : ''} /CreationDate (${pdfDate}) >>`;

  // serialise with exact byte offsets
  const parts = [];
  let length = 0;
  const push = str => { parts.push(str); length += toLatin1(str).length; };
  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  const offsets = [];
  for (let n = 1; n < next; n++) {
    offsets[n] = length;
    push(`${n} 0 obj\n${objects[n] ?? '<< >>'}\nendobj\n`);
  }
  const xrefAt = length;
  const total = next;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) {
    push(String(offsets[n] ?? 0).padStart(10, '0') + ' 00000 n \n');
  }
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info ${infoNum} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);

  const bytes = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    const encoded = toLatin1(part);
    for (let i = 0; i < encoded.length; i++) bytes[at++] = encoded.charCodeAt(i) & 0xff;
  }
  return { bytes, pages: pageCount, replaced };
}

/* ------------------------------------------------------------- colour */

export function parseColor(input) {
  const s = String(input ?? '').trim().toLowerCase();
  let m;
  if ((m = /^#?([0-9a-f]{3,8})$/i.exec(s))) {
    let hex = m[1];
    if (hex.length === 3 || hex.length === 4) hex = hex.split('').map(c => c + c).join('');
    if (hex.length !== 6 && hex.length !== 8) return null;
    return {
      r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16),
      a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
    };
  }
  if ((m = /^rgba?\(([^)]+)\)$/.exec(s))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length < 3 || p.slice(0, 3).some(isNaN)) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 && !isNaN(p[3]) ? p[3] : 1 };
  }
  if ((m = /^hsla?\(([^)]+)\)$/.exec(s))) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean);
    const hh = parseFloat(p[0]);
    const ss = parseFloat(p[1]) / 100;
    const ll = parseFloat(p[2]) / 100;
    if ([hh, ss, ll].some(isNaN)) return null;
    const { r, g, b } = hslToRgb(hh, ss, ll);
    return { r, g, b, a: p.length > 3 && !isNaN(parseFloat(p[3])) ? parseFloat(p[3]) : 1 };
  }
  return null;
}

export const clamp01 = n => Math.min(1, Math.max(0, n));

export function rgbToHex(r, g, b, a = 1) {
  const to = n => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
  return '#' + to(r) + to(g) + to(b) + (a < 1 ? to(a * 255) : '');
}

export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let hh = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) hh = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) hh = (b - r) / d + 2;
    else hh = (r - g) / d + 4;
    hh /= 6;
  }
  return { h: Math.round(hh * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToRgb(hDeg, s, l) {
  const hh = ((hDeg % 360) + 360) % 360 / 360;
  if (s === 0) { const v = Math.round(l * 255); return { r: v, g: v, b: v }; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const conv = t => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return { r: Math.round(conv(hh + 1 / 3) * 255), g: Math.round(conv(hh) * 255), b: Math.round(conv(hh - 1 / 3) * 255) };
}

export function relativeLuminance({ r, g, b }) {
  const f = v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrastRatio(c1, c2) {
  const a = relativeLuminance(c1), b = relativeLuminance(c2);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function mixColors(c1, c2, amount) {
  const t = clamp01(amount);
  return { r: c1.r + (c2.r - c1.r) * t, g: c1.g + (c2.g - c1.g) * t, b: c1.b + (c2.b - c1.b) * t, a: 1 };
}

/* ------------------------------------------------------------- base64 */

export function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const clean = String(b64).replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const textToBase64 = text => bytesToBase64(new TextEncoder().encode(text));
export const base64ToText = b64 => new TextDecoder().decode(base64ToBytes(b64));

/* ------------------------------------------------------------- random */

export function randInt(maxExclusive) {
  if (maxExclusive <= 0) return 0;
  const limit = Math.floor(0xffffffff / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  let v;
  do { crypto.getRandomValues(buf); v = buf[0]; } while (v >= limit);
  return v % maxExclusive;
}

export const pick = arr => arr[randInt(arr.length)];

export function uuid4() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export function randomToken(length = 32, alphabet = ALNUM) {
  const values = new Uint32Array(length);
  crypto.getRandomValues(values);
  return Array.from(values, v => alphabet[v % alphabet.length]).join('');
}

/* ------------------------------------------------------------- misc */

/** Approximate entropy in bits for a password drawn from `alphabetSize`. */
export const entropyBits = (length, alphabetSize) => length * Math.log2(Math.max(1, alphabetSize));

/** "3 days ago" style label for a date, without a library. */
export function relativeTime(date) {
  const diff = Date.now() - date.getTime();
  const abs = Math.abs(diff);
  const units = [['year', 31536e6], ['month', 2592e6], ['day', 864e5], ['hour', 36e5], ['minute', 6e4], ['second', 1000]];
  for (const [name, ms] of units) {
    if (abs >= ms || name === 'second') {
      const n = Math.round(abs / ms);
      return `${n} ${name}${n === 1 ? '' : 's'} ${diff >= 0 ? 'ago' : 'from now'}`;
    }
  }
  return 'now';
}
