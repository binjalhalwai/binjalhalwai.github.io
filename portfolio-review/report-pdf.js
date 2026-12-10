/* report-pdf.js — builds the "Complete Portfolio Review" PDF.

   - Runs entirely in the browser with the pdf-lib copy already shipped with the site
     (../pdf-editor/vendor/pdf-lib/pdf-lib.min.js). Nothing is uploaded; no external service.
   - It only PRINTS the model produced by report-model.js, which is fed by the same calc.js /
     signals.js / market-data.js functions that draw the on-screen tabs. It never recalculates
     a number on its own and never invents a value: a missing value prints as "n/a" or "—",
     and a section with no data says why.
   - Charts are drawn as vectors (crisp at any zoom, small files, no screenshots).
   - Standard PDF fonts only, so text is sanitised to the WinAnsi set (unsupported characters
     become "?"). */

import { fmtIN, compact, money, pct } from './calc.js';
import { quadrantOf } from './signals.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/* ---------- palette ---------- */
const C = {
  ink: '#1b1f10', mute: '#5b6340', faint: '#8b9470', rule: '#d9dfc3', band: '#e7ebd2', zebra: '#f7f8ee',
  bg: '#14170b', olive: '#4d5b2a', olive2: '#65772f', lime: '#a3b565', white: '#ffffff',
  ok: '#15803d', bad: '#be123c', warn: '#92620a', info: '#0369a1',
  HOLD: '#0f9d8f', WATCH: '#d99a1e', SELL: '#c0392b', PAUSED: '#8a929c', NA: '#a0a6ae',
};
const PALETTE = ['#4d5b2a', '#2f6f73', '#a3b565', '#3b82a0', '#b45309', '#7c3a5a', '#65772f', '#5b6340', '#8a5a00', '#838b68', '#9aa38a'];

/* ---------- text safety (standard fonts = WinAnsi only) ---------- */
const REPLACE = {
  '−': '-', '–': '-', '—': '-', '▲': '+', '▼': '-', '▬': '=', '✓': 'OK', '✕': 'x', '≤': '<=', '≥': '>=',
  'Δ': 'Chg', '→': '->', '←': '<-', '≈': '~', '…': '...', '⏸': '', '？': '?', '\u00a0': ' ', '\u2009': ' ',
  '\u200b': '', '’': "'", '‘': "'", '“': '"', '”': '"', '•': '-', '·': '-', '×': 'x', '÷': '/',
};
function safe(v) {
  let s = v == null ? '' : String(v);
  s = s.replace(/[−–—▲▼▬✓✕≤≥Δ→←≈…⏸？\u00a0\u2009\u200b’‘“”•·×÷]/g, (c) => REPLACE[c] ?? '?');
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    out += (cp >= 32 && cp <= 126) || (cp >= 161 && cp <= 255) ? ch : (cp === 9 || cp === 10 ? ' ' : '?');
  }
  return out;
}

/* ---------- number text (same formatters the screen uses) ---------- */
const N = (v, d = 2) => (isNum(v) ? fmtIN(v, d) : '—');
const Rs = (v, d = 2) => (isNum(v) ? money(v, d) : '—');
const RsS = (v, d = 2) => (isNum(v) ? (v > 0 ? '+' : v < 0 ? '-' : '') + 'Rs ' + fmtIN(Math.abs(v), d) : '—');
const PS = (v, d = 2) => (isNum(v) ? pct(v, d) : '—');
const PU = (v, d = 1) => (isNum(v) ? pct(v, d, false) : '—');
const CRs = (v) => (isNum(v) ? 'Rs ' + compact(v) : '—');
const orNA = (v, d = 2, suf = '') => (isNum(v) ? fmtIN(v, d) + suf : 'n/a');
const tone = (v) => (isNum(v) ? (v >= 0 ? C.ok : C.bad) : C.mute);

export function reportFileName(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `Portfolio_Review_Report_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.pdf`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
const stamp = (d) => `${longDate(d)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/* =========================================================================================
   Layout engine
   ========================================================================================= */
class Doc {
  constructor(PDFLib, pdf, fonts, meta) {
    this.L = PDFLib; this.pdf = pdf; this.f = fonts; this.meta = meta;
    this.M = 40; this.topPad = 56; this.botPad = 40;
    this.pages = []; this.landscape = false;
  }

  rgb(hex) {
    const h = hex.replace('#', '');
    return this.L.rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255);
  }

  /* ----- pages ----- */
  newPage(landscape = this.landscape, kind = 'body') {
    this.landscape = landscape;
    this.W = landscape ? 841.89 : 595.28; this.H = landscape ? 595.28 : 841.89;
    this.page = this.pdf.addPage([this.W, this.H]);
    this.pages.push({ page: this.page, W: this.W, H: this.H, kind });
    this.y = this.topPad;
    return this.page;
  }
  get x0() { return this.M; }
  get x1() { return this.W - this.M; }
  get cw() { return this.W - 2 * this.M; }
  get limit() { return this.H - this.botPad; }
  ensure(h) { if (this.y + h > this.limit) this.newPage(); }
  orient(landscape) { if (landscape !== this.landscape || this.y > this.topPad + 4) this.newPage(landscape); }
  gap(n = 8) { this.y += n; }

  /* ----- primitives (y is measured from the TOP of the page) ----- */
  txt(s, x, y, { size = 9, font = 'r', color = C.ink, align = 'left', max } = {}) {
    let t = safe(s);
    const f = this.f[font];
    if (max) t = this.fit(t, max, size, font);
    let px = x;
    if (align !== 'left') {
      const w = f.widthOfTextAtSize(t, size);
      px = align === 'right' ? x - w : x - w / 2;
    }
    this.page.drawText(t, { x: px, y: this.H - y - size * 0.8, size, font: f, color: this.rgb(color) });
  }
  width(s, size, font = 'r') { return this.f[font].widthOfTextAtSize(safe(s), size); }
  fit(s, max, size, font = 'r') {
    const f = this.f[font];
    let t = safe(s);
    if (f.widthOfTextAtSize(t, size) <= max) return t;
    while (t.length > 1 && f.widthOfTextAtSize(t + '...', size) > max) t = t.slice(0, -1);
    return t + '...';
  }
  wrap(s, max, size, font = 'r') {
    const f = this.f[font];
    const lines = [];
    String(safe(s)).split(/\n/).forEach((para) => {
      let cur = '';
      para.split(/\s+/).filter(Boolean).forEach((w) => {
        while (f.widthOfTextAtSize(w, size) > max && w.length > 1) {       // break an over-long token
          let k = w.length;
          while (k > 1 && f.widthOfTextAtSize(w.slice(0, k), size) > max) k--;
          if (cur) { lines.push(cur); cur = ''; }
          lines.push(w.slice(0, k)); w = w.slice(k);
        }
        const trial = cur ? cur + ' ' + w : w;
        if (f.widthOfTextAtSize(trial, size) <= max) cur = trial; else { if (cur) lines.push(cur); cur = w; }
      });
      lines.push(cur);
    });
    return lines;
  }
  rect(x, y, w, h, { fill, stroke, sw = 0.6, op } = {}) {
    this.page.drawRectangle({
      x, y: this.H - y - h, width: Math.max(0, w), height: Math.max(0, h),
      color: fill ? this.rgb(fill) : undefined, borderColor: stroke ? this.rgb(stroke) : undefined,
      borderWidth: stroke ? sw : 0, opacity: op,
    });
  }
  line(x1, y1, x2, y2, color = C.rule, w = 0.6, dash) {
    this.page.drawLine({
      start: { x: x1, y: this.H - y1 }, end: { x: x2, y: this.H - y2 }, thickness: w, color: this.rgb(color),
      dashArray: dash,
    });
  }
  path(d, { fill, stroke, sw = 0.6, op } = {}) {      // d uses top-based page coordinates
    this.page.drawSvgPath(d, {
      x: 0, y: this.H, color: fill ? this.rgb(fill) : undefined, borderColor: stroke ? this.rgb(stroke) : undefined,
      borderWidth: stroke ? sw : 0, opacity: op,
    });
  }
  circle(cx, cy, r, { fill, stroke, sw = 0.6, op } = {}) {
    this.page.drawCircle({
      x: cx, y: this.H - cy, size: r, color: fill ? this.rgb(fill) : undefined,
      borderColor: stroke ? this.rgb(stroke) : undefined, borderWidth: stroke ? sw : 0, opacity: op,
    });
  }
  rrect(x, y, w, h, r, opts) {
    const d = `M ${x + r} ${y} L ${x + w - r} ${y} Q ${x + w} ${y} ${x + w} ${y + r} L ${x + w} ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} `
      + `L ${x + r} ${y + h} Q ${x} ${y + h} ${x} ${y + h - r} L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} Z`;
    this.path(d, opts);
  }

  /* ----- text blocks ----- */
  h1(title, sub) {
    this.ensure(70);
    this.rect(this.x0, this.y, 4, 22, { fill: C.olive2 });
    this.txt(title, this.x0 + 12, this.y + 2, { size: 17, font: 'b', color: C.ink });
    this.y += 26;
    if (sub) { this.txt(sub, this.x0 + 12, this.y, { size: 8.5, color: C.mute, max: this.cw - 12 }); this.y += 14; }
    this.line(this.x0, this.y, this.x1, this.y, C.rule, 0.8);
    this.y += 10;
  }
  h2(title, sub) {
    this.ensure(78);
    this.gap(6);
    this.txt(title, this.x0, this.y, { size: 11.5, font: 'b', color: C.olive });
    this.y += 16;
    if (sub) { this.txt(sub, this.x0, this.y - 2, { size: 8, color: C.mute, max: this.cw }); this.y += 12; }
  }
  para(s, { size = 9, color = C.ink, font = 'r', gapAfter = 6, width = this.cw, x = this.x0 } = {}) {
    const lines = this.wrap(s, width, size, font);
    lines.forEach((ln) => { this.ensure(size + 4); this.txt(ln, x, this.y, { size, color, font }); this.y += size + 3.2; });
    this.y += gapAfter;
  }
  bullets(list, { size = 9, color = C.ink } = {}) {
    list.forEach((s) => {
      const lines = this.wrap(s, this.cw - 14, size);
      this.ensure(lines.length * (size + 3.2) + 2);
      this.circle(this.x0 + 3, this.y + size * 0.45, 1.5, { fill: C.olive2 });
      lines.forEach((ln) => { this.txt(ln, this.x0 + 12, this.y, { size, color }); this.y += size + 3.2; });
      this.y += 1.5;
    });
    this.y += 4;
  }
  note(s, kind = 'info') {
    const col = { info: C.olive2, warn: C.warn, bad: C.bad, ok: C.ok }[kind] || C.olive2;
    const lines = this.wrap(s, this.cw - 20, 8.3);
    const h = lines.length * 11.2 + 12;
    this.ensure(h + 6);
    this.rect(this.x0, this.y, this.cw, h, { fill: C.zebra, stroke: C.rule });
    this.rect(this.x0, this.y, 3, h, { fill: col });
    lines.forEach((ln, i) => this.txt(ln, this.x0 + 12, this.y + 7 + i * 11.2, { size: 8.3, color: C.ink }));
    this.y += h + 8;
  }

  /* ----- KPI cards ----- */
  kpis(cards, perRow = 4) {
    const gapX = 8, w = (this.cw - gapX * (perRow - 1)) / perRow, h = 52;
    for (let i = 0; i < cards.length; i += perRow) {
      this.ensure(h + 8);
      cards.slice(i, i + perRow).forEach((c, k) => {
        const x = this.x0 + k * (w + gapX);
        this.rect(x, this.y, w, h, { fill: C.white, stroke: C.rule });
        this.rect(x, this.y, w, 2.5, { fill: c.accent || C.olive2 });
        this.txt(String(c.label).toUpperCase(), x + 8, this.y + 8, { size: 6.6, color: C.mute, font: 'b', max: w - 14 });
        this.txt(c.value, x + 8, this.y + 19, { size: w < 110 ? 11 : 13, font: 'b', color: c.color || C.ink, max: w - 14 });
        if (c.sub) this.txt(c.sub, x + 8, this.y + 38, { size: 7, color: C.mute, max: w - 14 });
      });
      this.y += h + 8;
    }
  }

  /* ----- tables ----- */
  /* cols: [{ label, w, align, get(row) -> string | { t, color, bold }, wrap }] */
  table({ cols, rows, size = 7.6, headSize = 7, maxLines = 3, empty = 'No rows.', totals }) {
    if (!rows.length) { this.note(empty); return; }
    const total = cols.reduce((s, c) => s + c.w, 0);
    const widths = cols.map((c) => (c.w / total) * this.cw);
    const lh = size + 2.4, pad = 3.6;
    const drawHead = () => {
      const hh = 17;
      this.ensure(hh + lh * 2);
      this.rect(this.x0, this.y, this.cw, hh, { fill: C.band });
      let x = this.x0;
      cols.forEach((c, i) => {
        const w = widths[i];
        const al = c.align || 'left';
        const tx = al === 'right' ? x + w - pad : al === 'center' ? x + w / 2 : x + pad;
        this.txt(c.label, tx, this.y + 5.2, { size: headSize, font: 'b', color: C.olive, align: al, max: w - pad * 2 });
        x += w;
      });
      this.y += hh;
    };
    drawHead();
    const draw = (row, idx, isTotal) => {
      const cells = cols.map((c, i) => {
        let v = c.get(row);
        if (v == null) v = '';
        if (typeof v !== 'object') v = { t: v };
        const lines = c.wrap ? this.wrap(v.t, widths[i] - pad * 2, size, v.bold ? 'b' : 'r').slice(0, maxLines) : [this.fit(v.t, widths[i] - pad * 2, size, v.bold || isTotal ? 'b' : 'r')];
        return { v, lines };
      });
      const rh = Math.max(...cells.map((c) => c.lines.length)) * lh + pad * 1.6;
      if (this.y + rh > this.limit) { this.newPage(); drawHead(); }
      if (isTotal) this.rect(this.x0, this.y, this.cw, rh, { fill: C.band });
      else if (idx % 2 === 1) this.rect(this.x0, this.y, this.cw, rh, { fill: C.zebra });
      let x = this.x0;
      cells.forEach((cell, i) => {
        const w = widths[i], al = cols[i].align || 'left';
        const tx = al === 'right' ? x + w - pad : al === 'center' ? x + w / 2 : x + pad;
        cell.lines.forEach((ln, k) => this.txt(ln, tx, this.y + pad * 0.9 + k * lh, {
          size, align: al, color: cell.v.color || C.ink, font: cell.v.bold || isTotal ? 'b' : 'r',
        }));
        x += w;
      });
      this.line(this.x0, this.y + rh, this.x1, this.y + rh, C.rule, 0.4);
      this.y += rh;
    };
    rows.forEach((r, i) => draw(r, i, false));
    if (totals) draw(totals, 0, true);
    this.y += 8;
  }

  /* ----- charts ----- */
  donut(items, { size = 150, legendW, title, note } = {}) {
    const total = items.reduce((s, i) => s + (isNum(i.value) && i.value > 0 ? i.value : 0), 0);
    if (!(total > 0)) { this.note((title ? title + ': ' : '') + 'nothing to chart.'); return; }
    const lh = 13, rows = items.length;
    const h = Math.max(size, rows * lh + 6) + 6;
    this.ensure(h + 14);
    if (title) { this.txt(title, this.x0, this.y, { size: 9, font: 'b', color: C.olive }); this.y += 14; }
    const cx = this.x0 + size / 2, cy = this.y + size / 2, r1 = size / 2 - 2, r0 = r1 * 0.58;
    let a = -Math.PI / 2;
    items.forEach((it, i) => {
      if (!(it.value > 0)) return;
      const da = (it.value / total) * Math.PI * 2;
      it.color = it.color || PALETTE[i % PALETTE.length];
      const steps = Math.max(2, Math.ceil(da / 0.06));
      const pts = [];
      for (let k = 0; k <= steps; k++) { const t = a + (da * k) / steps; pts.push([cx + r1 * Math.cos(t), cy + r1 * Math.sin(t)]); }
      for (let k = steps; k >= 0; k--) { const t = a + (da * k) / steps; pts.push([cx + r0 * Math.cos(t), cy + r0 * Math.sin(t)]); }
      this.path('M ' + pts.map((p) => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join(' L ') + ' Z', { fill: it.color, stroke: C.white, sw: 0.8 });
      a += da;
    });
    const lx = this.x0 + size + 24, lw = legendW || this.x1 - lx;
    items.forEach((it, i) => {
      const y = this.y + 4 + i * lh;
      this.rect(lx, y + 1, 7, 7, { fill: it.color || PALETTE[i % PALETTE.length] });
      this.txt(it.label, lx + 12, y, { size: 7.8, max: lw * 0.55 });
      this.txt(it.note != null ? it.note : PU((it.value / total) * 100, 1), lx + lw, y, { size: 7.8, align: 'right', color: C.mute });
    });
    this.y += h;
    if (note) this.para(note, { size: 7.6, color: C.mute });
  }

  /* horizontal bars: items [{label, value, text, color}] */
  hbars(items, { title, labelW = 70, barH = 11, note } = {}) {
    if (!items.length) { this.note((title ? title + ': ' : '') + 'no data.'); return; }
    const max = Math.max(1e-9, ...items.map((i) => Math.abs(i.value)));
    const rowH = barH + 5;
    this.ensure(rowH * Math.min(items.length, 4) + 20);
    if (title) { this.txt(title, this.x0, this.y, { size: 9, font: 'b', color: C.olive }); this.y += 14; }
    const bx = this.x0 + labelW, bw = this.cw - labelW - 70;
    items.forEach((it) => {
      this.ensure(rowH + 2);
      this.txt(it.label, this.x0, this.y + 1.5, { size: 7.8, max: labelW - 6 });
      this.rect(bx, this.y, bw, barH, { fill: C.zebra });
      this.rect(bx, this.y, Math.max(1.2, (Math.abs(it.value) / max) * bw), barH, { fill: it.color || C.olive2 });
      this.txt(it.text, bx + bw + 6, this.y + 1.5, { size: 7.6, color: C.mute });
      this.y += rowH;
    });
    this.y += 4;
    if (note) this.para(note, { size: 7.6, color: C.mute });
  }

  /* diverging bars around zero: items [{label, value, text}] */
  diverging(items, { title, labelW = 56, barH = 10, note } = {}) {
    if (!items.length) { this.note((title ? title + ': ' : '') + 'no data.'); return; }
    const max = Math.max(1e-9, ...items.map((i) => Math.abs(i.value)));
    const rowH = barH + 4.5, textW = 74;
    this.ensure(rowH * Math.min(items.length, 4) + 20);
    if (title) { this.txt(title, this.x0, this.y, { size: 9, font: 'b', color: C.olive }); this.y += 14; }
    const left = this.x0 + labelW, w = this.cw - labelW - textW, mid = left + w / 2, half = w / 2 - 4;
    let first = true;
    items.forEach((it) => {
      this.ensure(rowH + 2);
      const bwid = Math.max(1.2, (Math.abs(it.value) / max) * half);
      this.txt(it.label, this.x0, this.y + 1, { size: 7.8, max: labelW - 6 });
      this.rect(it.value >= 0 ? mid : mid - bwid, this.y, bwid, barH, { fill: it.value >= 0 ? C.ok : C.bad, op: 0.85 });
      this.txt(it.text, left + w + 6, this.y + 1, { size: 7.6, color: tone(it.value) });
      this.line(mid, this.y - 1, mid, this.y + barH + 1.5, C.faint, 0.5);
      first = false;
      this.y += rowH;
    });
    this.y += 4;
    if (note) this.para(note, { size: 7.6, color: C.mute });
  }

  /* one stacked bar: parts [{label, value, color}] */
  stacked(parts, { title } = {}) {
    const total = parts.reduce((s, p) => s + (p.value > 0 ? p.value : 0), 0);
    if (!(total > 0)) return;
    this.ensure(48);
    if (title) { this.txt(title, this.x0, this.y, { size: 9, font: 'b', color: C.olive }); this.y += 14; }
    let x = this.x0;
    parts.filter((p) => p.value > 0).forEach((p) => {
      const w = (p.value / total) * this.cw;
      this.rect(x, this.y, w, 18, { fill: p.color, stroke: C.white, sw: 0.8 });
      const t = `${p.label} ${PU((p.value / total) * 100, 0)}`;
      if (this.width(t, 7.2, 'b') < w - 4) this.txt(t, x + w / 2, this.y + 5.5, { size: 7.2, font: 'b', color: C.white, align: 'center' });
      x += w;
    });
    this.y += 26;
  }

  /* squarified treemap: items [{label, value, color, sub}] */
  treemap(items, { title, h = 170 } = {}) {
    const list = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
    if (!list.length) return;
    this.ensure(h + 24);
    if (title) { this.txt(title, this.x0, this.y, { size: 9, font: 'b', color: C.olive }); this.y += 14; }
    const total = list.reduce((s, i) => s + i.value, 0);
    const rects = [];
    const layout = (arr, x, y, w, hh) => {
      if (!arr.length) return;
      const area = w * hh;
      const sum = arr.reduce((s, i) => s + i.value, 0);
      const vs = arr.map((i) => (i.value / sum) * area);
      const worst = (row, side) => {
        const s = row.reduce((a, b) => a + b, 0);
        return Math.max(...row.map((r) => Math.max((side * side * r) / (s * s), (s * s) / (side * side * r))));
      };
      let row = [], k = 0;
      const side = Math.min(w, hh);
      while (k < vs.length) {
        const trial = row.concat(vs[k]);
        if (!row.length || worst(trial, side) <= worst(row, side)) { row = trial; k++; } else break;
      }
      const s = row.reduce((a, b) => a + b, 0);
      if (w >= hh) {
        const cw = s / hh; let yy = y;
        row.forEach((r, i) => { const rh = r / cw; rects.push({ it: arr[i], x, y: yy, w: cw, h: rh }); yy += rh; });
        layout(arr.slice(row.length), x + cw, y, w - cw, hh);
      } else {
        const rh = s / w; let xx = x;
        row.forEach((r, i) => { const rw = r / rh; rects.push({ it: arr[i], x: xx, y, w: rw, h: rh }); xx += rw; });
        layout(arr.slice(row.length), x, y + rh, w, hh - rh);
      }
    };
    layout(list, this.x0, this.y, this.cw, h);
    rects.forEach((r, i) => {
      const col = r.it.color || PALETTE[i % PALETTE.length];
      this.rect(r.x, r.y, r.w, r.h, { fill: col, stroke: C.white, sw: 1.2 });
      if (r.w > 38 && r.h > 20) {
        this.txt(r.it.label, r.x + 4, r.y + 4, { size: 8, font: 'b', color: C.white, max: r.w - 8 });
        if (r.h > 32) this.txt(PU((r.it.value / total) * 100, 1), r.x + 4, r.y + 15, { size: 7.4, color: C.white, max: r.w - 8 });
      }
    });
    this.y += h + 8;
  }

  /* bubble scatter: pts [{label, x, y, value, color}] */
  scatter(pts, { title, xLabel, yLabel, h = 200, quadrants, zeroX = true, zeroY = true, note, empty } = {}) {
    if (!pts.length) { this.note((title ? title + ': ' : '') + (empty || 'no data.')); return; }
    this.ensure(h + 36);
    if (title) { this.txt(title, this.x0, this.y, { size: 9, font: 'b', color: C.olive }); this.y += 14; }
    const L = this.x0 + 38, R = this.x1 - 8, T = this.y + 14, B = this.y + h - 22;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (zeroX) { x0 = Math.min(x0, 0); x1 = Math.max(x1, 0); }
    if (zeroY) { y0 = Math.min(y0, 0); y1 = Math.max(y1, 0); }
    const px = (x1 - x0 || 1) * 0.08, py = (y1 - y0 || 1) * 0.12;
    x0 -= px; x1 += px; y0 -= py; y1 += py;
    const X = (v) => L + ((v - x0) / (x1 - x0)) * (R - L), Y = (v) => B - ((v - y0) / (y1 - y0)) * (B - T);
    this.rect(L, T, R - L, B - T, { fill: C.white, stroke: C.rule });
    if (zeroX && x0 < 0 && x1 > 0) this.line(X(0), T, X(0), B, C.faint, 0.6, [3, 2]);
    if (zeroY && y0 < 0 && y1 > 0) this.line(L, Y(0), R, Y(0), C.faint, 0.6, [3, 2]);
    for (let k = 0; k <= 4; k++) {
      const vx = x0 + ((x1 - x0) * k) / 4, vy = y0 + ((y1 - y0) * k) / 4;
      this.txt(fmtIN(vx, Math.abs(x1 - x0) < 10 ? 1 : 0), X(vx), B + 3, { size: 6.6, color: C.mute, align: 'center' });
      this.txt(fmtIN(vy, Math.abs(y1 - y0) < 10 ? 1 : 0), L - 4, Y(vy) - 3, { size: 6.6, color: C.mute, align: 'right' });
    }
    const maxV = Math.max(1e-9, ...pts.map((p) => p.value || 0));
    if (quadrants && x0 < 0 && x1 > 0 && y0 < 0 && y1 > 0) {
      const q = { size: 6.8, color: C.faint };
      this.txt(quadrants[0], R - 4, T + 3, { ...q, align: 'right' });
      this.txt(quadrants[1], L + 4, T + 3, q);
      this.txt(quadrants[2], R - 4, B - 10, { ...q, align: 'right' });
      this.txt(quadrants[3], L + 4, B - 10, q);
    }
    pts.slice().sort((a, b) => (b.value || 0) - (a.value || 0)).forEach((p) => {
      const r = 3 + Math.sqrt((p.value || 0) / maxV) * 9;
      this.circle(X(p.x), Y(p.y), r, { fill: p.color || C.olive2, op: 0.55, stroke: p.color || C.olive2, sw: 0.5 });
    });
    if (pts.length <= 45) pts.forEach((p) => this.txt(p.label, X(p.x) + 4 + Math.sqrt((p.value || 0) / maxV) * 9, Y(p.y) - 3, { size: 6.4, color: C.ink }));
    this.txt(xLabel || '', (L + R) / 2, B + 12, { size: 7.4, color: C.mute, align: 'center' });
    this.txt(yLabel || '', this.x0, T - 12, { size: 7.4, color: C.mute });
    this.y += h + 4;
    if (note) this.para(note, { size: 7.6, color: C.mute });
  }

  /* price vs WACC / break-even / 52-week range */
  bullet(list, { title } = {}) {
    if (!list.length) { this.note((title ? title + ': ' : '') + 'no price data.'); return; }
    const rowH = 22, labelW = 62, rangeW = 82;
    this.ensure(rowH * 3 + 30);
    if (title) { this.txt(title, this.x0, this.y, { size: 9, font: 'b', color: C.olive }); this.y += 12; }
    const key = [['LTP', C.HOLD], ['WACC', C.WATCH], ['Break-even', C.SELL]];
    let kx = this.x0;
    key.forEach(([t, c]) => { this.rect(kx, this.y + 1, 7, 7, { fill: c }); this.txt(t, kx + 10, this.y, { size: 7, color: C.mute }); kx += 14 + this.width(t, 7) + 8; });
    this.rect(kx, this.y + 2, 14, 5, { fill: '#c9ceb8' }); this.txt('52-week low-high', kx + 18, this.y, { size: 7, color: C.mute });
    this.y += 14;
    const bx = this.x0 + labelW, bw = this.cw - labelW - rangeW;
    const maxAll = Math.max(1, ...list.map((i) => Math.max(i.market.high52 || 0, i.row.ltp || 0, i.row.breakEven || 0, i.row.adjustedWacc || 0)));
    const X = (v) => bx + (Math.max(0, v) / maxAll) * bw;
    list.forEach((i) => {
      this.ensure(rowH);
      const m = i.market;
      const lo = isNum(m.low52) ? m.low52 : 0, hi = isNum(m.high52) ? m.high52 : maxAll;
      this.txt(i.row.scrip, this.x0, this.y + 4, { size: 7.8, font: 'b', max: labelW - 4 });
      this.rect(bx, this.y + 6, bw, 6, { fill: C.zebra });
      this.rect(X(lo), this.y + 6, Math.max(1, X(hi) - X(lo)), 6, { fill: '#c9ceb8' });
      [[i.row.ltp, C.HOLD], [i.row.adjustedWacc, C.WATCH], [i.row.breakEven, C.SELL]].forEach(([v, c]) => {
        if (isNum(v)) this.rect(X(v) - 1, this.y + 2, 2.2, 14, { fill: c });
      });
      this.txt(`${fmtIN(lo, 0)}-${fmtIN(hi, 0)}`, this.x1, this.y + 5, { size: 6.8, color: C.mute, align: 'right' });
      this.y += rowH;
    });
    this.y += 6;
  }
}

/* =========================================================================================
   Report
   ========================================================================================= */
const SIG = (i) => (i.signal ? i.signal.signal : 'NA');

export async function generateReport(model, PDFLib) {
  const { PDFDocument, StandardFonts } = PDFLib;
  const pdf = await PDFDocument.create();
  const fonts = {
    r: await pdf.embedFont(StandardFonts.Helvetica),
    b: await pdf.embedFont(StandardFonts.HelveticaBold),
    i: await pdf.embedFont(StandardFonts.HelveticaOblique),
  };
  const when = model.meta.generatedAt;
  pdf.setTitle('Portfolio Review Report - Binjal Hub');
  pdf.setAuthor('Binjal Hub (binjalhalwai.com.np)');
  pdf.setSubject('Portfolio review generated in the browser from the files you uploaded');
  pdf.setCreator('Binjal Hub Portfolio Review');
  pdf.setProducer('pdf-lib');
  pdf.setCreationDate(when);
  const d = new Doc(PDFLib, pdf, fonts, model.meta);

  const { result: R, health: HS, items, summary: SUM } = model;
  const info = model.meta.screener;
  const hasMarket = !!info.loaded;

  /* ---------------------------- cover ---------------------------- */
  d.newPage(false, 'cover');
  d.rect(0, 0, d.W, 470, { fill: C.bg });
  d.rect(0, 470, d.W, 5, { fill: C.lime });
  d.rrect(48, 56, 46, 46, 9, { fill: C.olive2 });
  d.txt('BH', 71, 70, { size: 19, font: 'b', color: C.white, align: 'center' });
  d.txt('BINJAL', 106, 62, { size: 19, font: 'b', color: C.white });
  d.txt('HUB', 106 + d.width('BINJAL ', 19, 'b'), 62, { size: 19, font: 'b', color: C.lime });
  d.txt('binjalhalwai.com.np', 106, 86, { size: 9, color: '#b9c39a' });
  d.txt('PORTFOLIO REVIEW REPORT', 48, 190, { size: 10, font: 'b', color: C.lime });
  d.txt('Complete Portfolio', 48, 208, { size: 36, font: 'b', color: C.white });
  d.txt('Review', 48, 250, { size: 36, font: 'b', color: C.white });
  d.txt('MeroShare holdings, WACC, signals, risk and scenarios', 48, 304, { size: 11.5, color: '#cfd8b3' });
  d.line(48, 340, 190, 340, C.lime, 1.4);
  d.txt('Report date', 48, 356, { size: 8, color: '#9fa982' });
  d.txt(longDate(when), 48, 369, { size: 13, font: 'b', color: C.white });
  d.txt('Generated', 250, 356, { size: 8, color: '#9fa982' });
  d.txt(stamp(when), 250, 369, { size: 13, font: 'b', color: C.white });
  const fl = model.meta.files;
  d.txt('Prepared from', 48, 404, { size: 8, color: '#9fa982' });
  d.txt(`${fl.holdings || 'MeroShare CSV'}  +  ${fl.wacc || 'WACC CSV'}`, 48, 417, { size: 9.5, color: C.white, max: d.W - 96 });
  d.txt(hasMarket ? `Screener data as of ${info.date || 'n/a'} (${info.count} companies)` : 'Screener data: not available for this report', 48, 433, { size: 8.5, color: '#b9c39a' });

  d.y = 498;
  d.txt('SUMMARY', 48, d.y, { size: 8.5, font: 'b', color: C.olive2 });
  d.y += 16;
  d.kpis([
    { label: 'Portfolio value', value: CRs(R.totalCurrentValue), sub: `${R.scripCount} scrips`, accent: C.olive2 },
    { label: 'Total investment', value: CRs(R.totalCost), sub: `${R.rows.filter((r) => r.adjustedCost != null).length} scrips with cost`, accent: C.olive2 },
    { label: 'Unrealized P&L', value: (R.totalPL >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(R.totalPL)), sub: PS(R.plPct), color: tone(R.totalPL), accent: tone(R.totalPL) },
    { label: 'Health score', value: `${HS.score}/100`, sub: 'rule-based', accent: C.olive2 },
  ]);
  d.para('This report prints the same results as the Portfolio Review page on binjalhalwai.com.np, calculated in your browser from the files you uploaded. Nothing was sent to a server. It is informational and is not investment advice.', { size: 8.4, color: C.mute });

  /* ---------------------------- executive summary ---------------------------- */
  d.newPage(false);
  d.h1('Executive summary', 'Headline numbers for the uploaded portfolio');
  d.kpis([
    { label: 'Total investment', value: CRs(R.totalCost), sub: `${R.rows.filter((r) => r.adjustedCost != null).length} scrips with cost` },
    { label: 'Current value', value: CRs(R.totalCurrentValue), sub: `${R.scripCount} scrips` },
    { label: 'Unrealized P&L', value: (R.totalPL >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(R.totalPL)), sub: `Rs ${fmtIN(R.totalPL, 2)} (${PS(R.plPct)})`, color: tone(R.totalPL), accent: tone(R.totalPL) },
    { label: 'Day change', value: (R.totalDayChange >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(R.totalDayChange)), sub: `Rs ${fmtIN(R.totalDayChange, 2)} (${PS(R.dayChangePct)})`, color: tone(R.totalDayChange), accent: tone(R.totalDayChange) },
    { label: 'Scrips', value: String(R.scripCount), sub: `${R.profitCount} profit / ${R.lossCount} loss` },
    { label: 'Effective holdings', value: R.effectiveHoldings.toFixed(2), sub: `1 / HHI (${(R.hhi * 100).toFixed(1)})` },
    { label: 'Health score', value: `${HS.score}/100`, sub: 'rule-based, not a rating' },
    { label: 'Data completeness', value: PU(R.dataCompleteness, 1), sub: 'cost and LTP present' },
  ]);
  const sumValues = R.rows.reduce((s, r) => s + (isNum(r.currentValue) ? r.currentValue : 0), 0);
  d.note(R.reconciliation
    ? `Reconciliation passed: the sum of scrip values (${Rs(sumValues)}) equals the portfolio value (${Rs(R.totalCurrentValue)}).`
    : 'Reconciliation FAILED: the sum of scrip values does not equal the portfolio value. Check the column mapping before relying on this report.', R.reconciliation ? 'ok' : 'bad');
  if (R.dayChangeExcluded) d.note(`${R.dayChangeExcluded} previous-close value(s) look wrong and are excluded from the day-change total (see "Data quality").`, 'warn');

  if (hasMarket) {
    d.h2('10-second read');
    const att = items.filter((i) => SIG(i) === 'SELL' || (i.market && i.market.trend === 'Downtrend')).length;
    d.kpis([
      { label: 'How much', value: CRs(R.totalCurrentValue), sub: `${R.scripCount} scrips` },
      { label: 'How I am doing', value: (R.totalPL >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(R.totalPL)), sub: PS(R.plPct), color: tone(R.totalPL) },
      { label: 'Trending against me', value: String(att), sub: 'sell signals or downtrends' },
      { label: 'Value in downtrend', value: PU(SUM.downtrendPct, 1), sub: 'share of portfolio value' },
    ]);
  }

  d.h2('Portfolio health score', 'Weighted from five transparent sub-scores (weights are editable on the Overview tab)');
  Object.entries(HS.subs).forEach(([k, v]) => {
    d.ensure(18);
    d.txt(k, d.x0, d.y + 1, { size: 8.4 });
    d.rect(d.x0 + 110, d.y, 250, 9, { fill: C.zebra });
    d.rect(d.x0 + 110, d.y, Math.max(1, (Math.max(0, Math.min(100, v)) / 100) * 250), 9, { fill: v >= 70 ? C.ok : v >= 40 ? C.WATCH : C.bad });
    d.txt(String(Math.round(v)), d.x0 + 368, d.y + 1, { size: 8.4, font: 'b' });
    d.txt(`weight ${HS.weights[k]}`, d.x0 + 395, d.y + 1, { size: 7.4, color: C.mute });
    d.y += 15;
  });
  d.gap(2);
  Object.entries(HS.rules).forEach(([k, text]) => d.para(`${k}: ${text}`, { size: 7.6, color: C.mute, gapAfter: 1.5 }));
  d.gap(4);

  d.h2('Best and worst performers');
  d.table({
    cols: [
      { label: 'Scrip', w: 12, get: (r) => ({ t: r.scrip, bold: true }) },
      { label: 'Best / worst', w: 18, get: (r) => r.tag },
      { label: 'P&L', w: 22, align: 'right', get: (r) => ({ t: RsS(r.pl), color: tone(r.pl) }) },
      { label: 'P&L %', w: 14, align: 'right', get: (r) => ({ t: PS(r.plPct), color: tone(r.plPct) }) },
      { label: 'Value', w: 22, align: 'right', get: (r) => Rs(r.currentValue) },
      { label: 'Weight', w: 12, align: 'right', get: (r) => PU(r.weight, 1) },
    ],
    rows: [R.best && { ...R.best, tag: 'Best % return' }, R.worst && { ...R.worst, tag: 'Worst % return' },
      model.gainers[0] && { ...model.gainers[0], tag: 'Largest Rs gain' }, model.losers[0] && { ...model.losers[0], tag: 'Largest Rs loss' }].filter(Boolean),
    empty: 'No profit or loss figures yet. Upload a WACC file with a cost for each scrip.',
  });

  d.h2('Observations for review', 'Plain rule-based facts about the uploaded files. Not advice.');
  if (model.insights.length) {
    d.bullets(model.insights.map((l) => (l.scrip ? l.scrip : '') + l.text));
  } else d.note('No rule-based observations yet.');
  if (model.attention.length) {
    d.h2('Attention list', 'Items the rules flag for a second look');
    d.table({
      cols: [
        { label: 'Scrip', w: 10, get: (a) => ({ t: a.scrip, bold: true }) },
        { label: 'Why it is listed', w: 90, wrap: true, get: (a) => ({ t: a.text, color: a.tone === 'bad' ? C.bad : a.tone === 'wa' ? C.warn : C.ink }) },
      ],
      rows: model.attention.slice(0, 12), size: 7.8,
    });
  } else d.note('Nothing needs attention under the current rules.', 'ok');

  /* ---------------------------- allocation ---------------------------- */
  d.newPage(false);
  d.h1('Allocation and concentration', 'Where the money sits and how concentrated it is');
  d.treemap(model.byValue.slice(0, 18).map((r, i) => ({ label: r.scrip, value: r.currentValue, color: PALETTE[i % PALETTE.length] })), { title: 'By value (largest 18)', h: 190 });
  const top10 = model.byValue.slice(0, 10);
  const restV = model.byValue.slice(10).reduce((s, r) => s + (isNum(r.currentValue) ? r.currentValue : 0), 0);
  d.donut([
    ...top10.map((r) => ({ label: r.scrip, value: r.currentValue, note: fmtIN(r.weight, 1) + '%' })),
    ...(restV > 0 ? [{ label: `Other ${model.byValue.length - 10} scrips`, value: restV, color: '#c9ceb8', note: fmtIN((restV / R.totalCurrentValue) * 100, 1) + '%' }] : []),
  ], { title: 'Share of portfolio', size: 160 });
  d.h2('Concentration');
  d.kpis([
    { label: 'HHI', value: (R.hhi * 100).toFixed(1), sub: 'sum of squared weights x 100' },
    { label: 'Effective holdings', value: R.effectiveHoldings.toFixed(2), sub: '1 / HHI' },
    { label: 'Top 1', value: PU(R.top1, 1) }, { label: 'Top 3', value: PU(R.top3, 1) },
    { label: 'Top 5', value: PU(R.top5, 1) }, { label: 'Cost in loss', value: PU(R.pctCostInLoss, 1) },
    { label: 'Avg loss depth', value: PU(R.weightedLossDepth, 1) }, { label: 'Data completeness', value: PU(R.dataCompleteness, 1) },
  ]);
  d.h2('Stock-wise allocation', 'Every holding, largest first');
  d.table({
    cols: [
      { label: '#', w: 4, get: (r) => String(model.byValue.indexOf(r) + 1) },
      { label: 'Scrip', w: 12, get: (r) => ({ t: r.scrip, bold: true }) },
      { label: 'Adj. qty', w: 12, align: 'right', get: (r) => N(r.adjustedQty, 0) },
      { label: 'Cost', w: 20, align: 'right', get: (r) => (r.adjustedCost != null ? Rs(r.adjustedCost) : '—') },
      { label: 'Value', w: 20, align: 'right', get: (r) => Rs(r.currentValue) },
      { label: 'Weight', w: 12, align: 'right', get: (r) => PU(r.weight, 2) },
      { label: 'P&L %', w: 12, align: 'right', get: (r) => ({ t: PS(r.plPct), color: tone(r.plPct) }) },
    ],
    rows: model.byValue,
  });
  d.hbars(model.byValue.slice(0, 20).map((r) => ({ label: r.scrip, value: r.weight, text: fmtIN(r.weight, 2) + '%' })), { title: 'Weight of the 20 largest holdings' });

  /* ---------------------------- performance ---------------------------- */
  d.newPage(false);
  d.h1('Performance', 'Profit and loss against adjusted WACC');
  d.diverging(model.plTop.slice().sort((a, b) => b.pl - a.pl).map((r) => ({ label: r.scrip, value: r.pl, text: RsS(r.pl, 0) })),
    { title: 'P&L by scrip (20 largest contributors)' });
  d.h2('Top gainers');
  const plCols = [
    { label: 'Scrip', w: 16, get: (r) => ({ t: r.scrip, bold: true }) },
    { label: 'P&L', w: 30, align: 'right', get: (r) => ({ t: RsS(r.pl), color: tone(r.pl) }) },
    { label: 'P&L %', w: 18, align: 'right', get: (r) => ({ t: PS(r.plPct), color: tone(r.plPct) }) },
    { label: 'Value', w: 30, align: 'right', get: (r) => Rs(r.currentValue) },
  ];
  d.table({ cols: plCols, rows: model.gainers, empty: 'None.' });
  d.h2('Top losers');
  d.table({ cols: plCols, rows: model.losers, empty: 'None.' });

  /* ---------------------------- sector + valuation ---------------------------- */
  d.newPage(false);
  d.h1('Sector exposure and valuation', 'Weighted by your portfolio value');
  d.h2('Sector exposure');
  if (!hasMarket) {
    d.note('Market data is not available for this report, so sector exposure is locked. The screener data loads automatically when available, or add a market CSV on the upload page.', 'warn');
  } else {
    if (!model.sectorsTagged) d.note('No sector information is available: the screener export has no sector column and no sectors were tagged. Tag sectors in the Fundamentals/Insights area (session only) and download the report again to include a real sector split. Nothing is guessed.', 'warn');
    d.donut(model.sectors.map((s) => ({ ...s, color: s.label === 'Untagged' ? '#c9ceb8' : undefined })), { title: model.sectorsTagged ? 'Sector exposure' : 'Sector exposure (all holdings untagged)', size: 120 });
  }
  d.h2('Valuation and income', hasMarket ? `From the screener as of ${info.date || 'n/a'}` : undefined);
  if (model.valuation) {
    const V = model.valuation;
    const cost = R.totalCost || 0;
    d.kpis([
      { label: 'Weighted P/E', value: orNA(V.pe), sub: 'annualised, from the screener' },
      { label: 'Weighted P/B', value: orNA(V.pb), sub: 'price to book' },
      { label: 'Weighted ROE', value: orNA(V.roe, 2, '%'), sub: 'annualised' },
      { label: 'Est. annual dividend', value: Rs(V.divIncome), sub: cost > 0 ? 'yield on cost ' + PU((V.divIncome / cost) * 100, 2) : 'value x dividend yield' },
    ]);
    const cov = info.coverage;
    d.para(`${cov.matched.length} of ${cov.total} holdings matched the screener (${PU(cov.pct, 0)}). ${cov.unmatched.length ? 'Unmatched: ' + cov.unmatched.join(', ') + '.' : 'Coverage is complete.'}`, { size: 8.2, color: C.mute });
    const withPe = items.filter((i) => i.market && isNum(i.market.peAnnual) && i.market.peAnnual > 0 && isNum(i.market.roeAnnual));
    d.scatter(withPe.map((i) => ({ label: i.row.scrip, x: i.market.peAnnual, y: i.market.roeAnnual, value: i.row.currentValue || 0, color: C[SIG(i)] })),
      { title: 'Valuation map: P/E vs ROE (bubble = your position value)', xLabel: 'P/E (Annu.)', yLabel: 'ROE (Annu.) %', zeroX: false, zeroY: true, h: 175, empty: 'No holding has both P/E and ROE in the screener.' });
    d.hbars(items.filter((i) => i.market && i.market.dividendYield > 0)
      .sort((a, b) => (b.market.dividendYield * (b.row.currentValue || 0)) - (a.market.dividendYield * (a.row.currentValue || 0))).slice(0, 12)
      .map((i) => ({ label: i.row.scrip, value: (i.row.currentValue || 0) * i.market.dividendYield / 100, text: money((i.row.currentValue || 0) * i.market.dividendYield / 100, 0), color: '#6b7a8f' })),
    { title: 'Dividend income estimate: 12 largest (screener yield x your value)' });
  } else d.note('Valuation needs screener data. It was not available, so nothing is estimated.', 'warn');

  /* ---------------------------- signals ---------------------------- */
  d.newPage(false);
  d.h1('Signals', 'Rule-based scores from trend, technical, fundamental and position evidence');
  if (!hasMarket) d.note('Without screener data only the position block is available, so most holdings show "Insufficient data" instead of a guess.', 'warn');
  d.para(`Screener data: ${hasMarket ? `${info.date || 'n/a'} (${info.count} companies, ${info.ageTradingDays} trading days old)` : 'not available'}. Preset: ${model.meta.signalPreset}.`, { size: 8.2, color: C.mute });
  const sm = model.signalMeta;
  d.kpis([
    { label: 'Hold', value: String(SUM.counts.HOLD), sub: PU(SUM.value.HOLDPct, 1) + ' of value', accent: C.HOLD },
    { label: 'Watch', value: String(SUM.counts.WATCH), sub: PU(SUM.value.WATCHPct, 1) + ' of value', accent: C.WATCH },
    { label: 'Sell', value: String(SUM.counts.SELL), sub: PU(SUM.value.SELLPct, 1) + ' of value', accent: C.SELL },
    { label: 'Value in downtrend', value: PU(SUM.downtrendPct, 1), sub: 'share of portfolio value', accent: C.bad },
  ]);
  const order = ['HOLD', 'WATCH', 'SELL', 'PAUSED', 'NA'];
  d.stacked(order.map((k) => ({ label: sm[k].label, value: SUM.value[k], color: C[k] })), { title: 'Portfolio value by signal' });
  d.donut(order.filter((k) => SUM.counts[k]).map((k) => ({ label: sm[k].label, value: SUM.counts[k], color: C[k], note: String(SUM.counts[k]) })), { title: 'Count by signal', size: 120 });
  d.para(`Trend: ${model.trend.Uptrend} uptrend, ${model.trend.Mixed} mixed, ${model.trend.Downtrend} downtrend${model.trend.none ? ', ' + model.trend.none + ' n/a' : ''}.  Pending/paused: ${SUM.counts.PAUSED} paused, ${SUM.counts.NA} with insufficient data.`, { size: 8.4 });
  const qs = items.filter((i) => i.market && quadrantOf(i));
  const QN = ['Uptrend + in profit', 'Uptrend + below WACC', 'Downtrend + in profit', 'Downtrend + below WACC'];
  d.scatter(qs.map((i) => ({ label: i.row.scrip, x: i.row.plPct, y: i.signal.blocks[0].score ?? 0, value: i.row.currentValue || 0, color: C[SIG(i)] })), {
    title: 'Signal vs your position (bubble size = position value)', xLabel: 'P&L vs adjusted WACC (%)', yLabel: 'Trend score',
    quadrants: QN, empty: 'No matched holding has both a P&L and a trend score yet.',
    note: 'Quadrants: ' + QN.map((k) => `${k} ${qs.filter((i) => quadrantOf(i) === k).length}`).join('  |  '),
  });
  d.note(model.signalDisclaimer);

  /* scorecard + holdings tables use landscape pages */
  const ordIdx = { SELL: 0, WATCH: 1, PAUSED: 2, NA: 3, HOLD: 4 };   // same order as the Signals tab scorecard
  d.newPage(true);
  d.h1('Signal scorecard', 'Why each signal fired (score -100 to +100)');
  const bs = (i, k) => (i.signal.blocks[k] && isNum(i.signal.blocks[k].score) ? String(i.signal.blocks[k].score) : 'n/a');
  d.table({
    cols: [
      { label: 'Scrip', w: 7, get: (i) => ({ t: i.row.scrip, bold: true }) },
      { label: 'Signal', w: 9, get: (i) => ({ t: sm[SIG(i)].label, color: C[SIG(i)], bold: true }) },
      { label: 'Score', w: 5, align: 'right', get: (i) => String(i.signal.score) },
      { label: 'Confidence', w: 7, get: (i) => i.signal.confidence },
      { label: 'Trend', w: 5, align: 'right', get: (i) => bs(i, 0) },
      { label: 'Tech', w: 5, align: 'right', get: (i) => bs(i, 1) },
      { label: 'Fund.', w: 5, align: 'right', get: (i) => bs(i, 2) },
      { label: 'Pos.', w: 5, align: 'right', get: (i) => bs(i, 3) },
      { label: 'Agree (T/Te/F/P)', w: 9, get: (i) => i.signal.agreement.map((a) => (a == null ? '~' : a > 0 ? '+' : a < 0 ? '-' : '0')).join(' ') },
      { label: 'Top reasons', w: 43, wrap: true, get: (i) => (i.signal.reasons.length ? i.signal.reasons.slice(0, 3).map((r) => r.text).join('; ') : i.signal.detail) },
    ],
    rows: items.slice().sort((a, b) => (ordIdx[SIG(a)] - ordIdx[SIG(b)]) || (a.signal.score - b.signal.score)), size: 7.2, maxLines: 3,
  });

  /* ---------------------------- holdings ---------------------------- */
  d.newPage(true);
  d.h1('Holdings: position', 'Quantity, cost, value and P&L after pending bonus and right units');
  d.table({
    cols: [
      { label: 'Scrip', w: 7, get: (r) => ({ t: r.scrip, bold: true }) },
      { label: 'Qty', w: 6, align: 'right', get: (r) => N(r.baseQty, 0) },
      { label: 'WACC', w: 8, align: 'right', get: (r) => N(r.waccRate) },
      { label: 'Cost', w: 11, align: 'right', get: (r) => (r.adjustedCost != null ? N(r.adjustedCost) : '—') },
      { label: 'Bonus', w: 5, align: 'right', get: (r) => N(r.pendingBonus, 0) },
      { label: 'Right', w: 5, align: 'right', get: (r) => N(r.pendingRight, 0) },
      { label: 'Adj qty', w: 6, align: 'right', get: (r) => N(r.adjustedQty, 0) },
      { label: 'Adj WACC', w: 8, align: 'right', get: (r) => N(r.adjustedWacc) },
      { label: 'LTP', w: 7, align: 'right', get: (r) => N(r.ltp) },
      { label: 'Value', w: 11, align: 'right', get: (r) => N(r.currentValue) },
      { label: 'P&L', w: 10, align: 'right', get: (r) => ({ t: N(r.pl), color: tone(r.pl) }) },
      { label: 'P&L %', w: 7, align: 'right', get: (r) => ({ t: PS(r.plPct), color: tone(r.plPct) }) },
      { label: 'Day chg', w: 8, align: 'right', get: (r) => ({ t: N(r.dayChange), color: tone(r.dayChange) }) },
      { label: 'Weight', w: 6, align: 'right', get: (r) => PU(r.weight, 2) },
      { label: 'Break-even', w: 8, align: 'right', get: (r) => N(r.breakEven) },
      { label: 'Contrib.', w: 6, align: 'right', get: (r) => PS(r.contribution) },
    ],
    rows: R.rows.slice().sort((a, b) => (a.scrip > b.scrip ? 1 : -1)), size: 6.9, headSize: 6.4,
    totals: {
      scrip: 'Total', pendingBonus: R.rows.reduce((s, r) => s + r.pendingBonus, 0), pendingRight: R.rows.reduce((s, r) => s + r.pendingRight, 0),
      adjustedCost: R.totalCost, currentValue: R.totalCurrentValue, pl: R.totalPL, plPct: R.plPct,
      dayChange: R.totalDayChange, weight: R.rows.reduce((s, r) => s + (isNum(r.weight) ? r.weight : 0), 0), contribution: R.plPct,
    },
  });

  /* fundamentals + technicals */
  if (hasMarket) {
    d.newPage(true);
    d.h1('Fundamentals', `Screener data as of ${info.date || 'n/a'}. Sector is n/a unless you tagged it.`);
    d.table({
      cols: [
        { label: 'Scrip', w: 7, get: (i) => ({ t: i.row.scrip, bold: true }) },
        { label: 'Sector', w: 9, get: (i) => (i.market && i.market.sector) || 'n/a' },
        { label: 'P/E', w: 5, align: 'right', get: (i) => orNA(i.market && i.market.peAnnual) },
        { label: 'P/B', w: 5, align: 'right', get: (i) => orNA(i.market && i.market.pb) },
        { label: 'ROE %', w: 6, align: 'right', get: (i) => orNA(i.market && i.market.roeAnnual, 2, '%') },
        { label: 'EPS (TTM)', w: 7, align: 'right', get: (i) => orNA(i.market && i.market.epsTtm) },
        { label: 'Div. yield', w: 7, align: 'right', get: (i) => orNA(i.market && i.market.dividendYield, 2, '%') },
        { label: 'Quality', w: 6, align: 'right', get: (i) => orNA(i.market && i.market.qualityScore, 0) },
        { label: 'Valuation', w: 8, get: (i) => (i.market && i.market.valuation) || 'n/a' },
        { label: 'Mkt cap (Arba)', w: 8, align: 'right', get: (i) => (i.market && isNum(i.market.marketCap) ? fmtIN(i.market.marketCap / 1e6, 2) : 'n/a') },
        { label: 'Flags', w: 12, get: (i) => (i.market && i.market.flags && i.market.flags.length ? i.market.flags.join(', ') : '-') },
      ],
      rows: items.slice().sort((a, b) => (a.row.scrip > b.row.scrip ? 1 : -1)), size: 7.2,
    });
    d.para('P/E and P/B heat on the website is relative to the screener distribution. Flags are data checks, not advice: LOSS = latest net profit negative; OLD = latest report older than the newest period; PE>100, PB>15, ROE>60, YLD>12 = very high values often from a small or seasonal base.', { size: 7.6, color: C.mute });

    d.newPage(true);
    d.h1('Technicals', 'Trend and momentum from the screener. These describe past price behaviour.');
    d.para(`Trend: ${model.trend.Uptrend} uptrend, ${model.trend.Mixed} mixed, ${model.trend.Downtrend} downtrend. RSI: ${model.rsi.Oversold} oversold (<30), ${model.rsi.Neutral} neutral, ${model.rsi.Overbought} overbought (>70), ${model.rsi['n/a']} without RSI.`, { size: 8.4 });
    const sgn = (v, suf = '%') => (isNum(v) ? (v >= 0 ? '+' : '') + v.toFixed(1) + suf : 'n/a');
    d.table({
      cols: [
        { label: 'Scrip', w: 7, get: (i) => ({ t: i.row.scrip, bold: true }) },
        { label: 'Trend', w: 8, get: (i) => ({ t: (i.market && i.market.trend) || 'n/a', color: i.market && i.market.trend === 'Uptrend' ? C.ok : i.market && i.market.trend === 'Downtrend' ? C.bad : C.ink }) },
        { label: 'RSI', w: 5, align: 'right', get: (i) => orNA(i.market && i.market.rsi, 1) },
        { label: 'Zone', w: 7, get: (i) => (i.market && i.market.rsiZone) || 'n/a' },
        { label: 'MACD', w: 6, align: 'right', get: (i) => ({ t: orNA(i.market && i.market.macd), color: isNum(i.market && i.market.macd) ? tone(i.market.macd) : C.ink }) },
        { label: 'Stoch.', w: 5, align: 'right', get: (i) => orNA(i.market && i.market.stochastic, 1) },
        { label: 'ADX', w: 5, align: 'right', get: (i) => orNA(i.market && i.market.adx, 1) },
        { label: 'BETA', w: 5, align: 'right', get: (i) => orNA(i.market && i.market.beta) },
        { label: 'vs 20D', w: 6, align: 'right', get: (i) => sgn(i.market && i.market.distSma20) },
        { label: 'vs 50D', w: 6, align: 'right', get: (i) => sgn(i.market && i.market.distSma50) },
        { label: '52w range pos.', w: 7, align: 'right', get: (i) => (i.market && isNum(i.market.rangePos) ? Math.round(i.market.rangePos) + '%' : 'n/a') },
        { label: 'RS rank', w: 6, align: 'right', get: (i) => orNA(i.market && i.market.rsRank, 0) },
        { label: 'Checks', w: 5, align: 'right', get: (i) => (i.market && isNum(i.market.trendChecks) ? i.market.trendChecks + '/5' : 'n/a') },
      ],
      rows: items.slice().sort((a, b) => a.row.scrip.localeCompare(b.row.scrip)), size: 7.2,
    });
    d.newPage(false);
    d.h1('Price vs WACC and 52-week range', 'Largest 30 holdings by value');
    d.bullet(model.byValue.map((r) => items.find((i) => i.row === r)).filter((i) => i && i.market && isNum(i.row.ltp)).slice(0, 30));
  } else {
    d.newPage(false);
    d.h1('Fundamentals and technicals');
    d.note('Fundamentals and technicals need screener data, which was not available. They are left out rather than estimated.', 'warn');
  }

  /* ---------------------------- risk ---------------------------- */
  d.newPage(false);
  d.h1('Risk analysis', 'Concentration, loss depth and what-if stress');
  d.kpis([
    { label: 'HHI', value: (R.hhi * 100).toFixed(1) }, { label: 'Effective holdings', value: R.effectiveHoldings.toFixed(2) },
    { label: 'Top 1 / 3 / 5', value: `${PU(R.top1, 0)} / ${PU(R.top3, 0)} / ${PU(R.top5, 0)}` }, { label: 'Cost in loss', value: PU(R.pctCostInLoss, 1) },
  ]);
  d.h2('Loss-depth buckets');
  d.table({
    cols: [
      { label: 'Bucket', w: 22, get: (b) => ({ t: b.label, bold: true }) },
      { label: 'Scrips', w: 8, align: 'right', get: (b) => String(b.rows.length) },
      { label: 'Cost in bucket', w: 22, align: 'right', get: (b) => Rs(b.cost) },
      { label: 'Holdings', w: 48, wrap: true, get: (b) => (b.rows.length ? b.rows.map((r) => r.scrip).join(', ') : '-') },
    ],
    rows: model.lossBuckets,
  });
  d.h2('Rs at risk ladder (from the simulator)');
  d.table({
    cols: [
      { label: 'Shock', w: 12, get: (l) => `${l.shock}%` },
      { label: 'Value', w: 28, align: 'right', get: (l) => Rs(l.value) },
      { label: 'Loss vs now', w: 28, align: 'right', get: (l) => ({ t: Rs(l.loss), color: l.shock < 0 ? C.bad : C.ink }) },
      { label: 'P&L', w: 28, align: 'right', get: (l) => ({ t: RsS(l.pl), color: tone(l.pl) }) },
    ],
    rows: model.ladder,
  });
  d.h2('Rebalance helper', 'Pure arithmetic from the target weights entered on the Risk tab. Not a recommendation.');
  if (model.rebalanceUsed) {
    d.table({
      cols: [
        { label: 'Scrip', w: 10, get: (x) => ({ t: x.row.scrip, bold: true }) },
        { label: 'Now %', w: 9, align: 'right', get: (x) => PU(x.row.weight, 2) },
        { label: 'Target %', w: 9, align: 'right', get: (x) => (x.target ? fmtIN(x.target, 2) + '%' : '—') },
        { label: 'Action', w: 9, get: (x) => (x.plan.valid ? x.plan.side : '—') },
        { label: 'Units', w: 9, align: 'right', get: (x) => (x.plan.valid ? (x.plan.units > 0 ? '+' : '') + fmtIN(x.plan.units, 0) : '—') },
        { label: 'Cash needed', w: 16, align: 'right', get: (x) => (x.plan.valid && x.plan.cash ? Rs(x.plan.cash) : '—') },
        { label: 'Proceeds', w: 16, align: 'right', get: (x) => (x.plan.valid && x.plan.proceeds ? Rs(x.plan.proceeds) : '—') },
      ],
      rows: model.rebalance.filter((x) => x.target > 0),
    });
  } else d.note('No target weights were entered, so there is nothing to rebalance. Enter targets on the Risk tab and download again to include this table.');

  /* ---------------------------- corporate actions ---------------------------- */
  d.newPage(false);
  d.h1('Pending corporate actions', `Bonus units cost Rs 0. Right units are costed at Rs ${fmtIN(model.meta.rightPrice, 2)} per unit.`);
  d.kpis([
    { label: 'Scrips with pending units', value: String(model.actions.pendingRows.length) },
    { label: 'Cash needed for rights', value: Rs(model.actions.cash), sub: `at Rs ${fmtIN(model.meta.rightPrice, 2)}/unit` },
    { label: 'Bonus units added', value: N(model.actions.bonusUnits, 0) },
    { label: 'Right units added', value: N(model.actions.rightUnits, 0) },
  ]);
  d.table({
    cols: [
      { label: 'Scrip', w: 9, get: (r) => ({ t: r.scrip, bold: true }) },
      { label: 'Bonus', w: 7, align: 'right', get: (r) => N(r.pendingBonus, 0) },
      { label: 'Right', w: 7, align: 'right', get: (r) => N(r.pendingRight, 0) },
      { label: 'Qty now', w: 9, align: 'right', get: (r) => N(r.baseQty, 0) },
      { label: 'Qty after', w: 9, align: 'right', get: (r) => N(r.adjustedQty, 0) },
      { label: 'Cost after', w: 14, align: 'right', get: (r) => Rs(r.adjustedCost) },
      { label: 'WACC after', w: 10, align: 'right', get: (r) => N(r.adjustedWacc) },
      { label: 'Cash needed', w: 12, align: 'right', get: (r) => Rs(r.cashNeeded) },
      { label: 'Ex-bonus price (est.)', w: 12, align: 'right', get: (r) => N(r.exBonusPrice) },
    ],
    rows: R.rows.slice().sort((a, b) => ((b.pendingBonus + b.pendingRight > 0) - (a.pendingBonus + a.pendingRight > 0)) || (a.scrip > b.scrip ? 1 : -1)),
    size: 7.2, headSize: 6.6,
  });

  /* ---------------------------- scenarios ---------------------------- */
  d.newPage(false);
  d.h1('Scenarios, break-even and exit estimate');
  const S = model.scenario;
  d.h2('What-if simulator', `Market shock ${S.shock}%${S.overrideCount ? `, ${S.overrideCount} per-scrip price override(s)` : ''} (as set on the Scenarios tab)`);
  const dv = S.sim.totalCurrentValue - R.totalCurrentValue, dp = S.sim.totalPL - R.totalPL;
  d.kpis([
    { label: 'Simulated value', value: CRs(S.sim.totalCurrentValue), sub: 'change ' + (dv >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(dv)) },
    { label: 'Simulated P&L', value: (S.sim.totalPL >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(S.sim.totalPL)), sub: 'change ' + (dp >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(dp)), color: tone(S.sim.totalPL) },
    { label: 'P&L %', value: PS(S.sim.plPct, 2), color: tone(S.sim.plPct) },
    { label: 'Health score', value: `${S.simHealth.score}/100`, sub: (S.simHealth.score - HS.score >= 0 ? '+' : '') + (S.simHealth.score - HS.score) + ' vs now' },
  ]);
  if (S.overrideCount) {
    d.para('Price overrides: ' + Object.entries(S.overrides).map(([k, v]) => `${k} at Rs ${fmtIN(v, 2)}`).join(', ') + '.', { size: 8.2, color: C.mute });
  }
  d.h2('Break-even, recovery and averaging', 'Break-even is the adjusted WACC. "Gain needed" is the rise from LTP to that price.');
  const anyAvg = model.averagingRows.some((x) => x.plan.valid);
  d.table({
    cols: [
      { label: 'Scrip', w: 9, get: (x) => ({ t: x.row.scrip, bold: true }) },
      { label: 'LTP', w: 9, align: 'right', get: (x) => N(x.row.ltp) },
      { label: 'Break-even', w: 11, align: 'right', get: (x) => N(x.row.breakEven) },
      { label: 'Gain needed', w: 11, align: 'right', get: (x) => ({ t: PS(x.need), color: isNum(x.need) ? (x.need > 0 ? C.bad : C.ok) : C.ink }) },
      ...(anyAvg ? [
        { label: 'Add qty', w: 8, align: 'right', get: (x) => (x.plan.valid ? N(x.av.qty, 0) : '—') },
        { label: 'At price', w: 9, align: 'right', get: (x) => (x.plan.valid ? N(x.av.price) : '—') },
        { label: 'New WACC', w: 10, align: 'right', get: (x) => (x.plan.valid ? N(x.plan.newWacc) : '—') },
        { label: 'New break-even', w: 11, align: 'right', get: (x) => (x.plan.valid ? N(x.plan.breakEven) : '—') },
        { label: 'Cash', w: 12, align: 'right', get: (x) => (x.plan.valid ? Rs(x.plan.cash) : '—') },
      ] : []),
    ],
    rows: model.averagingRows, size: 7.4,
  });
  if (!anyAvg) d.para('No averaging quantities were entered on the Scenarios tab, so only break-even and gain needed are shown.', { size: 7.8, color: C.mute });

  d.h2('Net if sold today (estimate)', 'Includes broker commission, NEPSE fee, DP charge and capital gains tax using the fee settings below');
  const T = model.sellTotal;
  d.kpis([
    { label: 'Sale value', value: Rs(T.value) }, { label: 'Charges', value: Rs(T.charges) },
    { label: 'Capital gains tax', value: Rs(T.cgt) },
    { label: 'Net proceeds', value: Rs(T.net), sub: 'net P&L ' + (T.net - T.cost >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(T.net - T.cost)), color: tone(T.net - T.cost) },
  ]);
  d.table({
    cols: [
      { label: 'Scrip', w: 9, get: (x) => ({ t: x.row.scrip, bold: true }) },
      { label: 'Value', w: 15, align: 'right', get: (x) => Rs(x.est.value) },
      { label: 'Commission', w: 12, align: 'right', get: (x) => Rs(x.est.commission) },
      { label: 'NEPSE fee', w: 11, align: 'right', get: (x) => Rs(x.est.nepseFee) },
      { label: 'DP', w: 8, align: 'right', get: (x) => Rs(x.est.dp) },
      { label: 'Tax', w: 12, align: 'right', get: (x) => Rs(x.est.cgt) },
      { label: 'Net', w: 15, align: 'right', get: (x) => Rs(x.est.net) },
      { label: 'Held > 1y', w: 8, align: 'center', get: (x) => (x.est.heldLong ? 'Yes' : 'No') },
    ],
    rows: model.sellRows, size: 7.2,
  });
  const F = model.fees;
  d.para(`Fee settings used: NEPSE fee ${fmtIN(F.nepseFeeRate * 100, 4)}%; DP charge Rs ${fmtIN(F.dpCharge, 0)} per scrip; minimum commission Rs ${fmtIN(F.minCommission, 0)}; `
    + `capital gains tax ${fmtIN(F.cgtShort * 100, 2)}% (held 365 days or less) and ${fmtIN(F.cgtLong * 100, 2)}% (held over 365 days, resident individual). `
    + 'Commission tiers: ' + F.commissionTiers.map((t) => (isFinite(t.upTo) ? 'up to Rs ' + fmtIN(t.upTo, 0) : 'above') + ' ' + fmtIN(t.rate * 100, 2) + '%').join('; ') + '. '
    + `Rates as set on the Scenarios tab (commission schedule dated ${F.feeSourceDate || 'n/a'}, tax notice dated ${F.cgtSourceDate || 'n/a'}); confirm with your broker.`, { size: 7.4, color: C.mute });

  /* ---------------------------- compare ---------------------------- */
  d.newPage(false);
  d.h1('Snapshot comparison');
  if (!model.compare) {
    d.note('No earlier MeroShare snapshot was uploaded, so there is nothing to compare. Upload one on the Compare tab and download the report again to include it.');
  } else {
    const K = model.compare;
    d.kpis([
      { label: 'New scrips', value: String(K.newCount) }, { label: 'Exited scrips', value: String(K.exitCount) },
      { label: 'Quantity changed', value: String(K.qtyChanged) }, { label: 'Value change', value: Rs(K.valueChange) },
    ]);
    d.para('Values use the current file\'s LTP for both snapshots, so the change isolates quantity changes.', { size: 8, color: C.mute });
    d.table({
      cols: [
        { label: 'Scrip', w: 10, get: (r) => ({ t: r.sym, bold: true }) },
        { label: 'Qty then', w: 10, align: 'right', get: (r) => N(r.prevQty, 0) },
        { label: 'Qty now', w: 10, align: 'right', get: (r) => N(r.nowQty, 0) },
        { label: 'Chg qty', w: 10, align: 'right', get: (r) => (r.nowQty - r.prevQty > 0 ? '+' : '') + N(r.nowQty - r.prevQty, 0) },
        { label: 'Value then', w: 15, align: 'right', get: (r) => Rs(r.prevVal) },
        { label: 'Value now', w: 15, align: 'right', get: (r) => Rs(r.nowVal) },
        { label: 'Chg value', w: 15, align: 'right', get: (r) => ({ t: RsS(r.deltaVal), color: tone(r.deltaVal) }) },
      ],
      rows: K.rows,
    });
  }

  /* ---------------------------- data quality ---------------------------- */
  d.h2('Data quality');
  const dq = [];
  dq.push(`Scrips with cost and price: ${R.rows.length - R.missingWacc.length - R.ltpMissing.length} of ${R.rows.length} (${PU(R.dataCompleteness, 1)} complete).`);
  if (R.missingWacc.length) dq.push(`No WACC (cost and P&L excluded): ${R.missingWacc.map((r) => r.scrip).join(', ')}.`);
  if (R.ltpMissing.length) dq.push(`No usable price: ${R.ltpMissing.map((r) => r.scrip).join(', ')}.`);
  if (model.meta.waccOnly && model.meta.waccOnly.length) dq.push(`In the WACC file but not in current holdings: ${model.meta.waccOnly.join(', ')}.`);
  if (!R.prevCloseFlagged.length) dq.push('All previous-close values passed the 10% circuit check.');
  d.bullets(dq);
  if (R.prevCloseFlagged.length) {
    d.para('These rows have a previous-close value implying a move beyond the 10% circuit. They are excluded from the day-change total.', { size: 8, color: C.mute });
    d.table({
      cols: [
        { label: 'Scrip', w: 12, get: (r) => ({ t: r.scrip, bold: true }) },
        { label: 'LTP', w: 14, align: 'right', get: (r) => N(r.ltp) },
        { label: 'Previous close used', w: 20, align: 'right', get: (r) => N(r.prevClosePrice) },
        { label: 'Issue', w: 54, wrap: true, get: (r) => r.prevCloseIssue },
      ],
      rows: R.prevCloseFlagged,
    });
  }

  /* ---------------------------- method ---------------------------- */
  d.newPage(false);
  d.h1('Method and limitations', 'How every number in this report is produced');
  d.h2('How this was calculated');
  d.bullets(model.calcNotes, { size: 8.6 });
  d.h2('Limitations');
  d.bullets([
    'Signals are rule-based scores from four evidence blocks; every rule is listed below.',
    'The screener export has no sector column, no daily price series and no volatility/beta beyond BETA, so sector exposure appears only if you tag sectors yourself, and no sparklines are drawn.',
    'P/E and P/B comparisons use the screener distribution, not an analyst fair value.',
    'Portfolio data lives in your browser memory only and is cleared when you refresh. It appears in no URL and no network request; this PDF was assembled on your own device.',
    'Capital gains tax and charges are estimates from the fee settings shown on the Scenarios tab. Check actual rates with your broker.',
  ], { size: 8.6 });
  d.h2('Signal rules');
  d.table({
    cols: [
      { label: 'Block', w: 19, get: (r) => ({ t: r[0], bold: true }) },
      { label: 'Rule', w: 59, wrap: true, get: (r) => r[1] },
      { label: 'Source', w: 22, wrap: true, get: (r) => r[2] },
    ],
    rows: model.signalRules, size: 7.2, maxLines: 4,
  });
  d.h2('Trend and screener rules');
  d.table({
    cols: [
      { label: 'Group', w: 12, get: (r) => ({ t: r[0], bold: true }) },
      { label: 'Item', w: 16, get: (r) => r[1] },
      { label: 'Rule', w: 48, wrap: true, get: (r) => r[2] },
      { label: 'Source', w: 24, wrap: true, get: (r) => r[3] },
    ],
    rows: model.trendRules, size: 7.2, maxLines: 4,
  });

  /* ---------------------------- disclaimer ---------------------------- */
  d.newPage(false, 'disclaimer');
  d.h1('Important notice and disclaimer');
  d.para('This report was generated in your web browser by the Portfolio Review tool on binjalhalwai.com.np (Binjal Hub) from the files you uploaded. It is provided for information and general educational purposes only.', { size: 9.4 });
  d.bullets([
    'It is not investment, financial, tax or legal advice, a research report, or an offer or solicitation to buy or sell any security. Signals such as Hold, Watch and Sell are mechanical, rule-based scores, not recommendations.',
    'Figures depend entirely on the quality of the CSV files you supplied (quantities, WACC, prices) and on the screener snapshot dated ' + (info.date || 'n/a') + '. Errors or stale data in those inputs will carry into this report. Verify against your broker, DP and MeroShare statements before acting.',
    'Past performance and technical indicators do not predict future results. Share prices can fall as well as rise and you can lose some or all of your investment.',
    'Estimates such as ex-bonus prices, sale charges and capital gains tax use simplified assumptions and may differ from actual amounts.',
    'Binjal Hub and its author do not guarantee the accuracy, completeness or timeliness of the information and accept no liability for loss arising from use of this report.',
    'Privacy: your files are processed only on your device. This report contains your holdings, so store and share it carefully.',
    'Consult a licensed adviser, and refer to SEBON, NRB and NEPSE notices, for guidance specific to your circumstances.',
  ], { size: 9 });
  d.gap(10);
  d.line(d.x0, d.y, d.x1, d.y, C.rule, 0.8);
  d.gap(8);
  d.txt(`Binjal Hub  -  binjalhalwai.com.np  -  Report generated ${stamp(when)}`, d.x0, d.y, { size: 8.4, color: C.mute });

  /* ---------------------------- header / footer pass ---------------------------- */
  const total = d.pages.length;
  d.pages.forEach((pg, idx) => {
    if (pg.kind === 'cover') return;
    d.page = pg.page; d.W = pg.W; d.H = pg.H;
    d.rrect(d.M, 20, 17, 17, 4, { fill: C.olive2 });
    d.txt('BH', d.M + 8.5, 25.2, { size: 7.4, font: 'b', color: C.white, align: 'center' });
    d.txt('BINJAL HUB', d.M + 24, 22, { size: 8.4, font: 'b', color: C.ink });
    d.txt('Portfolio Review Report', d.M + 24, 31.5, { size: 6.8, color: C.mute });
    d.txt(longDate(when), pg.W - d.M, 25, { size: 7.6, color: C.mute, align: 'right' });
    d.line(d.M, 44, pg.W - d.M, 44, C.rule, 0.7);
    d.line(d.M, pg.H - 30, pg.W - d.M, pg.H - 30, C.rule, 0.7);
    d.txt('Informational only. Not investment advice. Generated in your browser; no data was uploaded.', d.M, pg.H - 24, { size: 6.8, color: C.mute });
    d.txt(`Page ${idx + 1} of ${total}`, pg.W - d.M, pg.H - 24, { size: 7.4, font: 'b', color: C.ink, align: 'right' });
  });

  return pdf.save();
}
