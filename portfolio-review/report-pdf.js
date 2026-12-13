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
    this.M = 36; this.topPad = 54; this.botPad = 38; this.ox = null; this.ow = null; this.overflow = false; this.flow = false;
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
  get x0() { return this.ox != null ? this.ox : this.M; }
  get cw() { return this.ow != null ? this.ow : this.W - 2 * this.M; }
  get x1() { return this.x0 + this.cw; }
  get limit() { return this.H - this.botPad; }
  /* strict layout: the 5-page report never adds a page on its own; blocks are sized to fit. */
  ensure(h) { if (this.y + h > this.limit) this.overflow = true; return this.y + h <= this.limit; }
  room(h) { return this.y + h <= this.limit; }
  orient(landscape) { if (landscape !== this.landscape || this.y > this.topPad + 4) this.newPage(landscape); }
  gap(n = 8) { this.y += n; }
  /* small section heading with a hairline */
  sec(title, sub, need = 64) {
    if (this.flow && this.y + need > this.limit) this.newPage();
    this.txt(String(title).toUpperCase(), this.x0, this.y, { size: 7.8, font: 'b', color: C.olive });
    this.y += 11;
    this.line(this.x0, this.y, this.x1, this.y, C.rule, 0.6);
    this.y += 6;
    if (sub) { this.txt(sub, this.x0, this.y, { size: 6.9, color: C.mute, max: this.cw }); this.y += 10; }
  }
  /* two columns side by side; the page continues below the taller one */
  cols(left, right, gap = 18) {
    const y0 = this.y, x0 = this.x0, full = this.cw, w = (full - gap) / 2;
    this.ow = w; this.ox = x0; left();
    const yl = this.y; this.y = y0;
    this.ox = x0 + w + gap; right();
    const yr = this.y;
    this.ox = null; this.ow = null; this.y = Math.max(yl, yr);
  }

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
  kpis(cards, perRow = 4, h = 52) {
    const gapX = 8, w = (this.cw - gapX * (perRow - 1)) / perRow;
    for (let i = 0; i < cards.length; i += perRow) {
      this.ensure(h + 8);
      cards.slice(i, i + perRow).forEach((c, k) => {
        const x = this.x0 + k * (w + gapX);
        this.rect(x, this.y, w, h, { fill: C.white, stroke: C.rule });
        this.rect(x, this.y, w, 2.5, { fill: c.accent || C.olive2 });
        this.txt(String(c.label).toUpperCase(), x + 8, this.y + 8, { size: 6.6, color: C.mute, font: 'b', max: w - 14 });
        this.txt(c.value, x + 8, this.y + 18, { size: w < 100 ? 10.5 : 12.5, font: 'b', color: c.color || C.ink, max: w - 14 });
        if (c.sub) this.txt(c.sub, x + 8, this.y + h - 13, { size: 6.8, color: C.mute, max: w - 14 });
      });
      this.y += h + 8;
    }
  }

  /* ----- tables ----- */
  /* cols: [{ label, w, align, get(row) -> string | { t, color, bold }, wrap }] */
  table({ cols, rows, size = 7.6, headSize = 7, maxLines = 3, empty = 'No rows.', totals, pad = 3.6, fit }) {
    if (!rows.length) { this.note(empty); return; }
    const total = cols.reduce((s, c) => s + c.w, 0);
    const widths = cols.map((c) => (c.w / total) * this.cw);
    const lh = size + 2.4;
    if (fit) {                                   // cap the rows so the table always fits the page
      const rhFix = lh + pad * 1.6;
      const avail = this.limit - this.y - 17 - (totals ? rhFix : 0) - (fit.reserve || 0) - 10;
      const maxRows = Math.max(3, Math.floor(avail / rhFix));
      if (rows.length > maxRows) rows = [...rows.slice(0, maxRows - 1), fit.more(rows.slice(maxRows - 1))];
    }
    const drawHead = () => {
      const hh = 17;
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
        let lines;
        if (c.wrap) {
          const all = this.wrap(v.t, widths[i] - pad * 2, size, v.bold ? 'b' : 'r');
          lines = all.slice(0, maxLines);
          if (all.length > maxLines) lines[maxLines - 1] = this.fit(lines[maxLines - 1] + ' ...', widths[i] - pad * 2, size);
        } else lines = [this.fit(v.t, widths[i] - pad * 2, size, v.bold || isTotal ? 'b' : 'r')];
        return { v, lines };
      });
      const rh = Math.max(...cells.map((c) => c.lines.length)) * lh + pad * 1.6;
      if (this.y + rh > this.limit) { if (this.flow) { this.newPage(); drawHead(); } else this.overflow = true; }
      if (isTotal) this.rect(this.x0, this.y, this.cw, rh, { fill: C.band });
      else if (idx % 2 === 1) this.rect(this.x0, this.y, this.cw, rh, { fill: C.zebra });
      let x = this.x0;
      cells.forEach((cell, i) => {
        const w = widths[i], al = cols[i].align || 'left';
        const tx = al === 'right' ? x + w - pad : al === 'center' ? x + w / 2 : x + pad;
        cell.lines.forEach((ln, k) => this.txt(ln, tx, this.y + pad * 0.85 + k * lh, {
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
  treemap(items, { title, h = 170, pctBase } = {}) {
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
        if (r.h > 32) this.txt(PU((r.it.value / (pctBase || total)) * 100, 1), r.x + 4, r.y + 15, { size: 7.4, color: C.white, max: r.w - 8 });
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
    const labelled = pts.length <= 25 ? pts : pts.slice().sort((a, b) => (b.value || 0) - (a.value || 0)).slice(0, 14);
    labelled.forEach((p) => this.txt(p.label, X(p.x) + 4 + Math.sqrt((p.value || 0) / maxV) * 9, Y(p.y) - 3, { size: 6.4, color: C.ink }));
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
   Report layout. Every holding is analysed: the per-holding tables continue onto extra pages
   when a portfolio is large, so nothing is cut off. A small portfolio gives 6 pages.
     1  Summary            headline numbers, health, signals, best/worst, attention list
     2  Allocation         treemap, share donut, P&L by scrip, concentration, gainers/losers
     3  Holdings           signal chart + one merged table of EVERY holding (position, signal, trend, P/E, ROE)
     4  Signal details     scorecard, fundamentals and technicals, price ranges, exit estimate (all holdings)
     5  Risk & scenarios   loss buckets, stress ladder, valuation, net-if-sold, break-even (all below-WACC holdings)
     6  Observations       insights, data quality, method, rules and the disclaimer
   Sections start on a fresh page unless the previous one spilled onto extra pages and a useful
   amount of room is left; then the next section continues on the same page. The total is made
   even (a "Notes" page is added if needed) so a double-sided print never has a blank back.
   ========================================================================================= */
const SIG = (i) => (i.signal ? i.signal.signal : 'NA');
const S0 = (v) => (isNum(v) ? (v > 0 ? '+' : '') + fmtIN(v, 0) : '—');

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
  const sm = model.signalMeta;
  const itemOf = new Map(items.map((i) => [i.row, i]));
  const fl = model.meta.files;
  let secStart = 0;
  /* start a section: new page, unless the previous section spilled over and enough room is left */
  const beginSection = (minRoom = 260) => {
    const spilled = d.pages.length - 1 > secStart;
    if (spilled && d.limit - d.y >= minRoom) d.gap(16); else d.newPage(false);
    secStart = d.pages.length - 1;
  };

  /* ============================== PAGE 1: summary ============================== */
  d.newPage(false, 'first');
  d.rect(0, 0, d.W, 112, { fill: C.bg });
  d.rect(0, 112, d.W, 3, { fill: C.lime });
  d.rrect(36, 22, 36, 36, 8, { fill: C.olive2 });
  d.txt('BH', 54, 32, { size: 15, font: 'b', color: C.white, align: 'center' });
  d.txt('BINJAL', 80, 26, { size: 15, font: 'b', color: C.white });
  d.txt('HUB', 80 + d.width('BINJAL ', 15, 'b'), 26, { size: 15, font: 'b', color: C.lime });
  d.txt('binjalhalwai.com.np', 80, 45, { size: 8, color: '#b9c39a' });
  d.txt('REPORT DATE', d.W - 36, 24, { size: 7, font: 'b', color: C.lime, align: 'right' });
  d.txt(longDate(when), d.W - 36, 35, { size: 12.5, font: 'b', color: C.white, align: 'right' });
  d.txt('Generated ' + stamp(when), d.W - 36, 52, { size: 7.4, color: '#9fa982', align: 'right' });
  d.txt('Complete Portfolio Review', 36, 68, { size: 23, font: 'b', color: C.white });
  d.txt(`Prepared from ${fl.holdings || 'MeroShare CSV'} + ${fl.wacc || 'WACC CSV'}   |   ` + (hasMarket ? `Screener data as of ${info.date || 'n/a'} (${info.count} companies)` : 'Screener data not available'),
    36, 98, { size: 7.6, color: '#b9c39a', max: d.W - 72 });
  d.y = 128;

  const withCost = R.rows.filter((r) => r.adjustedCost != null).length;
  const BK = model.bank;
  d.kpis([
    { label: 'Total portfolio value', value: CRs(BK.total), sub: 'holdings + bank balance', accent: C.olive },
    { label: 'Market value (holdings)', value: CRs(R.totalCurrentValue), sub: `${R.scripCount} scrips` },
    { label: 'Bank balance', value: CRs(BK.balance), sub: BK.balance > 0 ? `${PU(BK.pct, 1)} of total` : 'not entered' },
    { label: 'Total investment', value: CRs(R.totalCost), sub: `${withCost} scrips with cost` },
  ], 4, 46);
  d.kpis([
    { label: 'Unrealized P&L', value: (R.totalPL >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(R.totalPL)), sub: PS(R.plPct), color: tone(R.totalPL), accent: tone(R.totalPL) },
    { label: 'Day change', value: (R.totalDayChange >= 0 ? '+' : '-') + 'Rs ' + compact(Math.abs(R.totalDayChange)), sub: PS(R.dayChangePct), color: tone(R.totalDayChange), accent: tone(R.totalDayChange) },
    { label: 'Health score', value: `${HS.score}/100`, sub: 'rule-based, not a rating' },
    { label: 'Scrips', value: String(R.scripCount), sub: `${R.profitCount} profit / ${R.lossCount} loss` },
  ], 4, 46);
  d.note(`Total portfolio value Rs ${fmtIN(BK.total, 2)} = market value of holdings Rs ${fmtIN(BK.market, 2)} + bank balance Rs ${fmtIN(BK.balance, 2)}`
    + (BK.balance > 0 ? '. Stock weights are measured on this total.' : ' (no bank balance was entered, so weights are measured on holdings only).'), 'info');

  const sumValues = R.rows.reduce((s, r) => s + (isNum(r.currentValue) ? r.currentValue : 0), 0);
  d.note(R.reconciliation
    ? `Reconciliation passed: the sum of scrip values (Rs ${fmtIN(sumValues, 2)}) equals the portfolio value.`
    : 'Reconciliation FAILED: the sum of scrip values does not equal the portfolio value. Check the column mapping before relying on this report.', R.reconciliation ? 'ok' : 'bad');
  if (R.dayChangeExcluded) d.note(`${R.dayChangeExcluded} previous-close value(s) look wrong and are left out of the day change (see Data quality at the end). Fix the column mapping on the Overview tab and download again.`, 'warn');

  d.gap(2);
  d.cols(() => {
    d.sec('Portfolio health');
    d.txt(String(HS.score), d.x0, d.y - 2, { size: 26, font: 'b', color: HS.score >= 70 ? C.ok : HS.score >= 40 ? C.warn : C.bad });
    d.txt('/ 100', d.x0 + d.width(String(HS.score), 26, 'b') + 6, d.y + 12, { size: 9, color: C.mute });
    d.y += 32;
    const names = { concentration: 'Concentration', diversification: 'Diversification', lossDepth: 'Loss depth', data: 'Data quality', pending: 'Pending units' };
    Object.entries(HS.subs).forEach(([k, v]) => {
      d.txt(names[k] || k, d.x0, d.y + 1, { size: 7.6 });
      const bx = d.x0 + 74, bw = d.cw - 74 - 44;
      d.rect(bx, d.y, bw, 8, { fill: C.zebra });
      d.rect(bx, d.y, Math.max(1, (Math.max(0, Math.min(100, v)) / 100) * bw), 8, { fill: v >= 70 ? C.ok : v >= 40 ? C.WATCH : C.bad });
      d.txt(`${Math.round(v)}  (w ${HS.weights[k]})`, d.x1, d.y + 1, { size: 7, align: 'right', color: C.mute });
      d.y += 13;
    });
  }, () => {
    d.sec('Signals');
    if (!hasMarket) { d.para('Screener data was not available, so signals use position data only.', { size: 7.8, color: C.mute }); return; }
    const order = ['HOLD', 'WATCH', 'SELL'];
    order.forEach((k) => {
      d.rect(d.x0, d.y + 1, 7, 7, { fill: C[k] });
      d.txt(`${sm[k].label}  ${SUM.counts[k]}`, d.x0 + 12, d.y, { size: 8, font: 'b' });
      const bx = d.x0 + 74, bw = d.cw - 74 - 40, share = SUM.value[k + 'Pct'] || 0;
      d.rect(bx, d.y, bw, 8, { fill: C.zebra });
      d.rect(bx, d.y, Math.max(0, (share / 100) * bw), 8, { fill: C[k] });
      d.txt(PU(share, 1), d.x1, d.y, { size: 7.4, align: 'right', color: C.mute });
      d.y += 15;
    });
    d.txt('Bars show the share of portfolio VALUE.', d.x0, d.y - 2, { size: 6.8, color: C.mute });
    d.y += 10;
    d.txt(`Trend: ${model.trend.Uptrend} up, ${model.trend.Mixed} mixed, ${model.trend.Downtrend} down.   Paused ${SUM.counts.PAUSED}, insufficient ${SUM.counts.NA}.`, d.x0, d.y, { size: 7.4, color: C.ink, max: d.cw });
    d.y += 11;
    d.txt('Rule-based scores. Not buy/sell advice.', d.x0, d.y, { size: 6.8, color: C.mute });
    d.y += 10;
  });

  d.gap(4);
  d.sec('Best and worst performers');
  const bw = new Map();
  const tag = (r, t) => { if (!r) return; const e = bw.get(r.scrip) || { row: r, tags: [] }; e.tags.push(t); bw.set(r.scrip, e); };
  tag(R.best, 'Best % return'); tag(R.worst, 'Worst % return'); tag(model.gainers[0], 'Largest Rs gain'); tag(model.losers[0], 'Largest Rs loss');
  d.table({
    cols: [
      { label: 'Scrip', w: 9, get: (e) => ({ t: e.row.scrip, bold: true }) },
      { label: 'Why listed', w: 27, get: (e) => e.tags.join(', ') },
      { label: 'P&L', w: 19, align: 'right', get: (e) => ({ t: RsS(e.row.pl), color: tone(e.row.pl) }) },
      { label: 'P&L %', w: 12, align: 'right', get: (e) => ({ t: PS(e.row.plPct), color: tone(e.row.plPct) }) },
      { label: 'Value', w: 19, align: 'right', get: (e) => Rs(e.row.currentValue) },
      { label: 'Weight', w: 10, align: 'right', get: (e) => PU(e.row.weight, 1) },
    ],
    rows: [...bw.values()], size: 7.6, pad: 2.6, empty: 'No profit or loss figures yet. Upload a WACC file with a cost for each scrip.',
  });

  d.sec('Attention list', 'Items the rules flag for a second look');
  const attn = model.attention;
  if (!attn.length) d.note('Nothing needs attention under the current rules.', 'ok');
  else {
    const room = Math.max(2, Math.floor((d.limit - d.y - 40) / 21));
    d.table({
      cols: [
        { label: 'Scrip', w: 9, get: (a) => ({ t: a.scrip, bold: true }) },
        { label: 'Why it is listed', w: 91, wrap: true, get: (a) => ({ t: a.text, color: a.tone === 'bad' ? C.bad : a.tone === 'wa' ? C.warn : C.ink }) },
      ],
      rows: attn.slice(0, Math.min(8, room)), size: 7.3, maxLines: 2, pad: 2.4,
    });
    if (attn.length > Math.min(8, room)) d.para(`+${attn.length - Math.min(8, room)} more: the Signal scorecard lists every holding with its reasons.`, { size: 7, color: C.mute, gapAfter: 2 });
  }

  if (model.insights.length && d.room(70)) {
    d.gap(4);
    d.sec('Key observations', 'Rule-based facts about the uploaded files. Not advice. Full list under Observations.');
    const fitN = Math.max(1, Math.min(model.insights.length, Math.floor((d.limit - d.y - 8) / 13)));
    d.bullets(model.insights.slice(0, fitN).map((l) => (l.scrip ? l.scrip : '') + l.text), { size: 7.6 });
  }

  /* ============================== PAGE 2: allocation ============================== */
  d.newPage(false);
  d.h1('Allocation and performance', 'Where the money sits and how each holding is doing');
  secStart = d.pages.length - 1;
  if (BK.balance > 0) d.stacked([{ label: 'Holdings', value: BK.market, color: C.olive }, { label: 'Bank balance', value: BK.balance, color: '#2f6f73' }], { title: `Total portfolio ${CRs(BK.total)}: holdings vs bank balance` });
  d.treemap([
    ...model.byValue.slice(0, 18).map((r, i) => ({ label: r.scrip, value: r.currentValue, color: PALETTE[i % PALETTE.length] })),
    ...(BK.balance > 0 ? [{ label: 'Bank balance', value: BK.balance, color: '#2f6f73' }] : []),
  ], { title: 'Share of total portfolio (largest 18 holdings' + (BK.balance > 0 ? ' + bank balance)' : ')'), h: BK.balance > 0 ? 138 : 150, pctBase: BK.total });

  const top8 = model.byValue.slice(0, 8);
  const restV = model.byValue.slice(8).reduce((s, r) => s + (isNum(r.currentValue) ? r.currentValue : 0), 0);
  d.cols(() => {
    d.donut([
      ...top8.map((r) => ({ label: r.scrip, value: r.currentValue, note: fmtIN(r.weight, 1) + '%' })),
      ...(restV > 0 ? [{ label: `Other ${model.byValue.length - 8}`, value: restV, color: '#c9ceb8', note: fmtIN((restV / BK.total) * 100, 1) + '%' }] : []),
      ...(BK.balance > 0 ? [{ label: 'Bank balance', value: BK.balance, color: '#2f6f73', note: fmtIN(BK.pct, 1) + '%' }] : []),
    ], { title: 'Share of total portfolio', size: 104, legendW: d.cw - 104 - 22 });
  }, () => {
    d.diverging(model.plTop.slice(0, 10).sort((a, b) => b.pl - a.pl).map((r) => ({ label: r.scrip, value: r.pl, text: RsS(r.pl, 0) })),
      { title: 'P&L by scrip (10 largest)', labelW: 40, barH: 9 });
  });

  d.gap(2);
  d.kpis([
    { label: 'HHI', value: (R.hhi * 100).toFixed(1), sub: 'sum of sq. weights' },
    { label: 'Eff. holdings', value: R.effectiveHoldings.toFixed(2), sub: BK.balance > 0 ? '1 / HHI, bank = 1' : '1 / HHI' },
    { label: 'Top 1', value: PU(R.top1, 1) }, { label: 'Top 3', value: PU(R.top3, 1) }, { label: 'Top 5', value: PU(R.top5, 1) },
    { label: 'Cost in loss', value: PU(R.pctCostInLoss, 1), sub: 'avg depth ' + PU(R.weightedLossDepth, 1) },
  ], 6, 44);

  const plCols = [
    { label: 'Scrip', w: 14, get: (r) => ({ t: r.scrip, bold: true }) },
    { label: 'P&L', w: 30, align: 'right', get: (r) => ({ t: RsS(r.pl), color: tone(r.pl) }) },
    { label: 'P&L %', w: 18, align: 'right', get: (r) => ({ t: PS(r.plPct), color: tone(r.plPct) }) },
  ];
  d.cols(() => { d.sec('Top gainers'); d.table({ cols: plCols, rows: model.gainers, empty: 'None.', size: 7.4, pad: 2.6 }); },
    () => { d.sec('Top losers'); d.table({ cols: plCols, rows: model.losers, empty: 'None.', size: 7.4, pad: 2.6 }); });

  const barRows = Math.max(4, Math.min(14, Math.floor((d.limit - d.y - 34) / 16)));
  d.hbars(model.byValue.slice(0, barRows).map((r) => ({ label: r.scrip, value: r.weight, text: fmtIN(r.weight, 2) + '%  ' + CRs(r.currentValue) })),
    { title: `Stock-wise allocation: the ${Math.min(barRows, model.byValue.length)} largest holdings (every holding is listed in Holdings and signals)`, labelW: 56, barH: 9 });

  /* ============================== PAGE 3: holdings ============================== */
  d.flow = true;
  beginSection();
  d.h1('Holdings and signals', 'Position, signal, trend and valuation for every holding in one table');
  if (hasMarket) {
    d.stacked(['HOLD', 'WATCH', 'SELL', 'PAUSED', 'NA'].map((k) => ({ label: sm[k].label, value: SUM.value[k], color: C[k] })), { title: 'Portfolio value by signal' });
  } else d.note('Screener data was not available: signal, trend, RSI, P/E and ROE columns show n/a instead of guesses.', 'warn');

  if (hasMarket) {
    const qs = items.filter((i) => i.market && quadrantOf(i));
    const QN = ['Uptrend + in profit', 'Uptrend + below WACC', 'Downtrend + in profit', 'Downtrend + below WACC'];
    d.scatter(qs.map((i) => ({ label: i.row.scrip, x: i.row.plPct, y: i.signal.blocks[0].score ?? 0, value: i.row.currentValue || 0, color: C[SIG(i)] })), {
      title: 'Signal vs your position (bubble = position value, colour = signal)', xLabel: 'P&L vs adjusted WACC (%)', yLabel: 'Trend score',
      quadrants: QN, h: 210, empty: 'No matched holding has both a P&L and a trend score yet.',
      note: QN.map((k) => `${k} ${qs.filter((i) => quadrantOf(i) === k).length}`).join('   |   '),
    });
  }

  const sigText = (r) => { const i = itemOf.get(r); if (!i) return ''; const k = SIG(i); return { t: k === 'NA' ? 'n/a' : `${sm[k].label} ${i.signal.score}`, color: C[k], bold: true }; };
  const mk = (r) => { const i = itemOf.get(r); return i ? i.market : null; };
  const trendShort = { Uptrend: 'Up', Downtrend: 'Down', Mixed: 'Mixed' };
  d.table({
    cols: [
      { label: 'Scrip', w: 8, get: (r) => ({ t: r.scrip, bold: true }) },
      { label: 'Qty', w: 5.5, align: 'right', get: (r) => N(r.adjustedQty, 0) },
      { label: 'WACC', w: 7.5, align: 'right', get: (r) => N(r.adjustedWacc) },
      { label: 'LTP', w: 7.5, align: 'right', get: (r) => N(r.ltp) },
      { label: 'Value', w: 10, align: 'right', get: (r) => N(r.currentValue, 0) },
      { label: 'P&L', w: 9.5, align: 'right', get: (r) => ({ t: S0(r.pl), color: tone(r.pl) }) },
      { label: 'P&L %', w: 7.5, align: 'right', get: (r) => ({ t: PS(r.plPct), color: tone(r.plPct) }) },
      { label: 'Wt %', w: 6.5, align: 'right', get: (r) => PU(r.weight, 1) },
      { label: 'Signal', w: 9.5, get: sigText },
      { label: 'Trend', w: 6, get: (r) => { const m = mk(r); return m && m.trend ? { t: trendShort[m.trend] || m.trend, color: m.trend === 'Uptrend' ? C.ok : m.trend === 'Downtrend' ? C.bad : C.ink } : (r._tot ? '' : 'n/a'); } },
      { label: 'RSI', w: 4.5, align: 'right', get: (r) => (r._tot ? '' : orNA(mk(r) && mk(r).rsi, 0)) },
      { label: 'P/E', w: 5.5, align: 'right', get: (r) => (r._tot ? '' : orNA(mk(r) && mk(r).peAnnual, 1)) },
      { label: 'ROE %', w: 5.5, align: 'right', get: (r) => (r._tot ? '' : orNA(mk(r) && mk(r).roeAnnual, 1)) },
    ],
    rows: model.byValue, size: 7, headSize: 6.4, pad: 2.1,
    totals: { scrip: 'Total', _tot: true, currentValue: R.totalCurrentValue, pl: R.totalPL, plPct: R.plPct, weight: R.rows.reduce((x, r) => x + (isNum(r.weight) ? r.weight : 0), 0) },
  });
  d.para('Amounts in Rs, rounded to whole rupees; WACC and LTP are per share. WACC includes pending bonus and right units. Wt % = market value / total portfolio value x 100' + (BK.balance > 0 ? ` (holdings + bank balance = Rs ${fmtIN(BK.total, 0)}; bank balance is ${PU(BK.pct, 1)} of it).` : '.') + ' Signal = rule-based score from -100 to +100 (Hold / Watch / Sell). It is a mechanical summary, not advice; reasons for every signal are on the Signals tab.', { size: 6.8, color: C.mute, gapAfter: 4 });

  if (hasMarket) {
    const bl = model.byValue.map((r) => itemOf.get(r)).filter((i) => i && i.market && isNum(i.row.ltp)).slice(0, 14);
    if (bl.length >= 3) {
      const rowsFit = Math.floor((d.limit - d.y - 40) / 22);
      if (rowsFit < Math.min(bl.length, 6)) d.newPage();                       // not enough room for a useful chart: new page
      const n = Math.min(bl.length, Math.max(6, Math.floor((d.limit - d.y - 40) / 22)));
      d.bullet(bl.slice(0, n), { title: `Price vs WACC and 52-week range (${n} largest holdings)` });
    }
  }

  /* ============================== PAGE 4: signal details and market data ============================== */
  d.flow = true;
  beginSection();
  d.h1('Signal details and market data', 'Why each signal fired, the numbers behind it, and what an exit would return, for every holding');
  const room4 = () => d.limit - d.y;
  const cap4 = (frac, rowH, fixed, min = 3) => Math.max(min, Math.floor((room4() * frac - fixed) / rowH));
  const sigOrder = { SELL: 0, WATCH: 1, PAUSED: 2, NA: 3, HOLD: 4 };      // same order as the Signals tab
  if (!hasMarket) {
    d.note('Screener data was not available, so signal reasons, fundamentals, technicals and price ranges cannot be shown. Nothing is estimated.', 'warn');
  } else {
    const scAll = items.slice().sort((a, b) => (sigOrder[SIG(a)] - sigOrder[SIG(b)]) || (a.signal.score - b.signal.score));
    const nSc = Infinity;                       // every holding is listed
    const bsc = (i, k) => (i.signal.blocks[k] && isNum(i.signal.blocks[k].score) ? String(i.signal.blocks[k].score) : 'n/a');
    d.sec('Signal scorecard', 'Score from -100 to +100. Blocks: trend, technical, fundamental, position. Agree: + supports, - against, ~ no data.');
    d.table({
      cols: [
        { label: 'Scrip', w: 7, get: (i) => ({ t: i.row.scrip, bold: true }) },
        { label: 'Signal', w: 9, get: (i) => ({ t: sm[SIG(i)].label, color: C[SIG(i)], bold: true }) },
        { label: 'Score', w: 5, align: 'right', get: (i) => String(i.signal.score) },
        { label: 'Conf.', w: 7, get: (i) => i.signal.confidence },
        { label: 'Trend', w: 5, align: 'right', get: (i) => bsc(i, 0) },
        { label: 'Tech', w: 4.5, align: 'right', get: (i) => bsc(i, 1) },
        { label: 'Fund.', w: 4.5, align: 'right', get: (i) => bsc(i, 2) },
        { label: 'Pos.', w: 4.5, align: 'right', get: (i) => bsc(i, 3) },
        { label: 'Agree', w: 7, get: (i) => i.signal.agreement.map((a) => (a == null ? '~' : a > 0 ? '+' : a < 0 ? '-' : '0')).join(' ') },
        { label: 'Main reasons', w: 46, wrap: true, get: (i) => (i.signal.reasons.length ? i.signal.reasons.slice(0, 3).map((r) => r.text).join('; ') : i.signal.detail) },
      ],
      rows: scAll.slice(0, nSc), size: 6.7, headSize: 6.3, maxLines: scAll.length > 8 ? 2 : 3, pad: 2.1,
    });
    if (scAll.length > nSc) d.para(`+${scAll.length - nSc} more holdings on the Signals tab.`, { size: 6.8, color: C.mute, gapAfter: 7 });

    const fAll = model.byValue.map((r) => itemOf.get(r)).filter(Boolean);
    const nF = Infinity;
    const sg = (v) => (isNum(v) ? (v >= 0 ? '+' : '') + v.toFixed(1) + '%' : 'n/a');
    d.sec('Fundamentals and technicals', `Screener data as of ${info.date || 'n/a'}. Flags are data checks, not advice.`);
    d.table({
      cols: [
        { label: 'Scrip', w: 8, get: (i) => ({ t: i.row.scrip, bold: true }) },
        { label: 'P/B', w: 5.5, align: 'right', get: (i) => orNA(i.market && i.market.pb) },
        { label: 'EPS', w: 6, align: 'right', get: (i) => orNA(i.market && i.market.epsTtm) },
        { label: 'Div. yld', w: 6, align: 'right', get: (i) => orNA(i.market && i.market.dividendYield, 2, '%') },
        { label: 'Quality', w: 5.5, align: 'right', get: (i) => orNA(i.market && i.market.qualityScore, 0) },
        { label: 'Valuation', w: 7.5, get: (i) => (i.market && i.market.valuation) || 'n/a' },
        { label: 'MACD', w: 6, align: 'right', get: (i) => ({ t: orNA(i.market && i.market.macd), color: isNum(i.market && i.market.macd) ? tone(i.market.macd) : C.ink }) },
        { label: 'ADX', w: 5, align: 'right', get: (i) => orNA(i.market && i.market.adx, 1) },
        { label: 'vs 20D', w: 6.5, align: 'right', get: (i) => sg(i.market && i.market.distSma20) },
        { label: 'vs 50D', w: 6.5, align: 'right', get: (i) => sg(i.market && i.market.distSma50) },
        { label: '52w pos.', w: 6, align: 'right', get: (i) => (i.market && isNum(i.market.rangePos) ? Math.round(i.market.rangePos) + '%' : 'n/a') },
        { label: 'RS', w: 4.5, align: 'right', get: (i) => orNA(i.market && i.market.rsRank, 0) },
        { label: 'Flags', w: 14, get: (i) => (i.market && i.market.flags && i.market.flags.length ? i.market.flags.join(', ') : '-') },
      ],
      rows: fAll.slice(0, nF), size: 6.8, headSize: 6.3, pad: 2.1,
    });
    if (fAll.length > nF) d.para(`+${fAll.length - nF} more holdings on the Fundamentals and Technicals tabs.`, { size: 6.8, color: C.mute, gapAfter: 7 });
  }

  /* exit estimate by holding (independent of screener data) */
  {
    const T4 = model.sellTotal;
    const nS = Infinity;
    {
      const sAll = model.sellRows.slice().sort((a, b) => (b.est.value || 0) - (a.est.value || 0));
      d.sec('Net if sold today, by holding (estimate)', 'Charges = commission + NEPSE fee + DP charge. Tax = capital gains tax at the rates on the Scenarios tab.');
      const shown = sAll.length > nS ? sAll.slice(0, nS - 1) : sAll;
      const hidden = sAll.length > nS ? sAll.slice(nS - 1) : [];
      const rowsS = hidden.length ? [...shown, { _more: hidden.length, est: {
        value: hidden.reduce((x, r) => x + (r.est.value || 0), 0), commission: hidden.reduce((x, r) => x + (r.est.commission || 0), 0),
        nepseFee: hidden.reduce((x, r) => x + (r.est.nepseFee || 0), 0), dp: hidden.reduce((x, r) => x + (r.est.dp || 0), 0),
        cgt: hidden.reduce((x, r) => x + (r.est.cgt || 0), 0), net: hidden.reduce((x, r) => x + (r.est.net || 0), 0) } }] : shown;
      d.table({
        cols: [
          { label: 'Scrip', w: 12, get: (x) => ({ t: x._more ? `+${x._more} more` : x.row.scrip, bold: true }) },
          { label: 'Sale value', w: 20, align: 'right', get: (x) => Rs(x.est.value) },
          { label: 'Charges', w: 16, align: 'right', get: (x) => Rs((x.est.commission || 0) + (x.est.nepseFee || 0) + (x.est.dp || 0)) },
          { label: 'Tax', w: 14, align: 'right', get: (x) => Rs(x.est.cgt) },
          { label: 'Net proceeds', w: 20, align: 'right', get: (x) => Rs(x.est.net) },
          { label: 'Held > 1y', w: 10, align: 'center', get: (x) => (x._more || x._tot ? '' : x.est.heldLong ? 'Yes' : 'No') },
        ],
        rows: rowsS, size: 6.9, pad: 2.1,
        totals: { _tot: true, est: { value: T4.value, commission: T4.charges, nepseFee: 0, dp: 0, cgt: T4.cgt, net: T4.net }, row: { scrip: 'Total' } },
      });
    }
  }


  /* ============================== PAGE 5: risk and scenarios ============================== */
  d.flow = true;
  beginSection();
  d.h1('Risk, valuation and scenarios', 'Stress, valuation, exit estimate and what it takes to break even');
  d.cols(() => {
    d.sec('Loss-depth buckets');
    d.table({
      cols: [
        { label: 'Bucket', w: 30, get: (b) => ({ t: b.label, bold: true }) },
        { label: 'Scrips', w: 16, align: 'right', get: (b) => String(b.rows.length) },
        { label: 'Cost', w: 34, align: 'right', get: (b) => Rs(b.cost, 0) },
      ], rows: model.lossBuckets, size: 7.4, pad: 2.6,
    });
  }, () => {
    d.sec('Rs-at-risk ladder', BK.balance > 0 ? 'Simulated fall in holdings; bank balance unchanged' : 'Simulated market-wide fall');
    d.table({
      cols: [
        { label: 'Shock', w: 12, get: (l) => `${l.shock}%` },
        { label: 'Holdings', w: 26, align: 'right', get: (l) => Rs(l.value, 0) },
        ...(BK.balance > 0 ? [{ label: 'Total + bank', w: 26, align: 'right', get: (l) => Rs(l.total, 0) }] : []),
        { label: 'P&L', w: 26, align: 'right', get: (l) => ({ t: RsS(l.pl, 0), color: tone(l.pl) }) },
      ], rows: model.ladder, size: 7.2, pad: 2.6,
    });
  });

  d.sec('Valuation and income', hasMarket ? `Weighted by your portfolio value. Screener data as of ${info.date || 'n/a'}; ${info.coverage.matched.length} of ${info.coverage.total} holdings matched.` : undefined);
  if (model.valuation) {
    const V = model.valuation;
    d.kpis([
      { label: 'Weighted P/E', value: orNA(V.pe), sub: V.pe < 0 ? 'negative: loss-making holdings' : 'annualised' },
      { label: 'Weighted P/B', value: orNA(V.pb), sub: 'price to book' },
      { label: 'Weighted ROE', value: orNA(V.roe, 2, '%'), sub: 'annualised' },
      { label: 'Est. annual dividend', value: Rs(V.divIncome, 0), sub: R.totalCost > 0 ? 'yield on cost ' + PU((V.divIncome / R.totalCost) * 100, 2) : 'value x dividend yield' },
    ], 4, 44);
  } else d.note('Valuation needs screener data, which was not available. Nothing is estimated.', 'warn');

  if (hasMarket) {
    const withPe = items.filter((i) => i.market && isNum(i.market.peAnnual) && i.market.peAnnual > 0 && isNum(i.market.roeAnnual));
    if (withPe.length) {
      if (!d.room(190)) d.newPage();
      d.scatter(withPe.map((i) => ({ label: i.row.scrip, x: i.market.peAnnual, y: i.market.roeAnnual, value: i.row.currentValue || 0, color: C[SIG(i)] })),
        { title: 'Valuation map: P/E vs ROE (bubble = position value)', xLabel: 'P/E (annualised)', yLabel: 'ROE %', zeroX: false, zeroY: true, h: 175 });
    }
  }


  d.sec('Net if sold today (estimate)', 'Commission, NEPSE fee, DP charge and capital gains tax at the fee settings on the Scenarios tab');
  const T = model.sellTotal;
  d.kpis([
    { label: 'Sale value', value: Rs(T.value, 0) },
    { label: 'Charges + tax', value: Rs(T.charges + T.cgt, 0), sub: `tax ${Rs(T.cgt, 0)}` },
    { label: 'Net proceeds', value: Rs(T.net, 0) },
    { label: 'Net P&L after exit', value: RsS(T.net - T.cost, 0), color: tone(T.net - T.cost), sub: 'vs total cost' },
  ], 4, 44);

  if (BK.balance > 0) d.para(`With your bank balance of ${Rs(BK.balance, 0)}, total cash if every holding were sold today would be about ${Rs(T.net + BK.balance, 0)}.`, { size: 7.6, gapAfter: 9 });
  const S = model.scenario;
  if (S.shock !== 0 || S.overrideCount) {
    d.para(`Simulator (as set on the Scenarios tab): market shock ${S.shock}%${S.overrideCount ? `, ${S.overrideCount} price override(s)` : ''} gives value ${Rs(S.sim.totalCurrentValue, 0)}, P&L ${RsS(S.sim.totalPL, 0)} (${PS(S.sim.plPct)}), health ${S.simHealth.score}/100.`, { size: 7.6, gapAfter: 4 });
  }

  const need = model.averagingRows.filter((x) => isNum(x.need) && x.need > 0).sort((a, b) => b.need - a.need);
  const pend = model.actions.pendingRows;
  d.sec('Break-even: every holding below WACC', 'Gain needed = rise from LTP to adjusted WACC (the break-even price). Largest gap first.');
  d.table({
    cols: [
      { label: 'Scrip', w: 12, get: (x) => ({ t: x.row.scrip, bold: true }) },
      { label: 'LTP', w: 14, align: 'right', get: (x) => N(x.row.ltp) },
      { label: 'Break-even (WACC)', w: 18, align: 'right', get: (x) => N(x.row.breakEven) },
      { label: 'Gain needed', w: 14, align: 'right', get: (x) => ({ t: PS(x.need), color: C.bad }) },
      { label: 'P&L %', w: 12, align: 'right', get: (x) => ({ t: PS(x.row.plPct), color: tone(x.row.plPct) }) },
      { label: 'Value', w: 18, align: 'right', get: (x) => Rs(x.row.currentValue, 0) },
    ], rows: need, size: 7.2, pad: 2.2, empty: 'No holding is below its WACC.',
  });
  d.sec('Pending bonus and right units', `Rights costed at Rs ${fmtIN(model.meta.rightPrice, 2)} per unit`);
  if (!pend.length) d.para('No pending bonus or right units in the uploaded files.', { size: 7.6, color: C.mute });
  else {
    d.table({
      cols: [
        { label: 'Scrip', w: 14, get: (r) => ({ t: r.scrip, bold: true }) },
        { label: 'Bonus', w: 12, align: 'right', get: (r) => N(r.pendingBonus, 0) },
        { label: 'Right', w: 12, align: 'right', get: (r) => N(r.pendingRight, 0) },
        { label: 'Adj. WACC', w: 18, align: 'right', get: (r) => N(r.adjustedWacc) },
        { label: 'Cash needed', w: 18, align: 'right', get: (r) => Rs(r.cashNeeded, 0) },
      ], rows: pend, size: 7.3, pad: 2.4,
    });
    d.para(`Cash needed for rights: ${Rs(model.actions.cash, 0)}.`, { size: 6.8, color: C.mute, gapAfter: 4 });
  }

  if (model.rebalanceUsed) {
    d.sec('Rebalance helper', 'Arithmetic from the target weights you entered. Not a recommendation.');
    d.table({
      cols: [
        { label: 'Scrip', w: 12, get: (x) => ({ t: x.row.scrip, bold: true }) },
        { label: 'Now %', w: 10, align: 'right', get: (x) => PU(x.row.weight, 2) },
        { label: 'Target %', w: 10, align: 'right', get: (x) => fmtIN(x.target, 2) + '%' },
        { label: 'Action', w: 10, get: (x) => (x.plan.valid ? x.plan.side : '—') },
        { label: 'Units', w: 10, align: 'right', get: (x) => (x.plan.valid ? (x.plan.units > 0 ? '+' : '') + fmtIN(x.plan.units, 0) : '—') },
        { label: 'Cash / proceeds', w: 20, align: 'right', get: (x) => (x.plan.valid ? Rs(x.plan.cash || x.plan.proceeds || 0, 0) : '—') },
      ], rows: model.rebalance.filter((x) => x.target > 0), size: 7.3, pad: 2.4,
    });
  }
  const avgRows = model.averagingRows.filter((x) => x.plan.valid);
  if (avgRows.length) {
    d.sec('Averaging plan', 'Quantities and prices you entered on the Scenarios tab');
    d.table({
      cols: [
        { label: 'Scrip', w: 12, get: (x) => ({ t: x.row.scrip, bold: true }) },
        { label: 'Add qty', w: 12, align: 'right', get: (x) => N(x.av.qty, 0) },
        { label: 'At price', w: 12, align: 'right', get: (x) => N(x.av.price) },
        { label: 'New WACC', w: 14, align: 'right', get: (x) => N(x.plan.newWacc) },
        { label: 'New break-even', w: 16, align: 'right', get: (x) => N(x.plan.breakEven) },
        { label: 'Cash', w: 16, align: 'right', get: (x) => Rs(x.plan.cash, 0) },
      ], rows: avgRows, size: 7.3, pad: 2.4,
    });
  }
  if (model.compare) {
    const K = model.compare;
    d.sec('Snapshot comparison');
    d.para(`Against the earlier snapshot: ${K.newCount} new scrip(s), ${K.exitCount} exited, ${K.qtyChanged} with a quantity change; value change at current prices ${Rs(K.valueChange, 0)}. Details are on the Compare tab.`, { size: 7.6 });
  }


  /* ============================== PAGE 6: observations, method, disclaimer ============================== */
  d.flow = false;
  d.newPage(false);
  d.h1('Observations, method and disclaimer', 'Plain rule-based facts, how every number is made, and the limits of this report');
  d.sec('Observations for review', 'Rule-based facts about the uploaded files. Not advice.');
  if (model.insights.length) d.bullets(model.insights.slice(0, 9).map((l) => (l.scrip ? l.scrip : '') + l.text), { size: 7.8 });
  else d.para('No rule-based observations yet.', { size: 7.8, color: C.mute });

  d.sec('Data quality');
  const dq = [`Scrips with cost and price: ${R.rows.length - R.missingWacc.length - R.ltpMissing.length} of ${R.rows.length} (${PU(R.dataCompleteness, 1)} complete).`];
  if (R.missingWacc.length) dq.push(`No WACC (cost and P&L left out): ${R.missingWacc.map((r) => r.scrip).join(', ')}.`);
  if (R.ltpMissing.length) dq.push(`No usable price: ${R.ltpMissing.map((r) => r.scrip).join(', ')}.`);
  if (model.meta.waccOnly && model.meta.waccOnly.length) dq.push(`In the WACC file but not in current holdings (${model.meta.waccOnly.length}): ${model.meta.waccOnly.slice(0, 12).join(', ')}${model.meta.waccOnly.length > 12 ? ` and ${model.meta.waccOnly.length - 12} more` : ''}.`);
  if (R.prevCloseFlagged.length) {
    const byIssue = new Map();
    R.prevCloseFlagged.forEach((r) => { const k = r.prevCloseIssue || 'unknown'; if (!byIssue.has(k)) byIssue.set(k, []); byIssue.get(k).push(r.scrip); });
    const parts = [...byIssue.entries()].map(([k, l]) => `${k}: ${l.length} scrip(s) (${l.slice(0, 6).join(', ')}${l.length > 6 ? ` and ${l.length - 6} more` : ''})`);
    dq.push(`Previous close looks wrong for ${R.prevCloseFlagged.length} scrip(s) - ${parts.join('; ')}. They are left out of the day change. Fix the mapping on the Overview tab.`);
  }
  else dq.push('All previous-close values passed the 10% circuit check.');
  d.bullets(dq, { size: 7.6 });
  if (model.sectorsTagged) d.para('Sector split (your tags): ' + model.sectors.map((x) => `${x.label} ${PU((x.value / R.totalCurrentValue) * 100, 1)}`).join(', ') + '.', { size: 7.6 });
  else d.para('Sector split: not available. The screener export has no sector column and no sectors were tagged, so nothing is guessed. Tag sectors in the app and download again to include it.', { size: 7.6, color: C.mute });

  d.sec('How this was calculated');
  d.bullets(model.calcNotes, { size: 7.2 });
  d.sec('Health score and signal rules (summary)');
  Object.entries(HS.rules).forEach(([k, t]) => d.para(`${k}: ${t}`, { size: 6.7, color: C.mute, gapAfter: 0.5 }));
  d.gap(2);
  const grouped = new Map();
  model.signalRules.forEach((r) => grouped.set(r[0], (grouped.get(r[0]) || []).concat(r[1])));
  grouped.forEach((rules, k) => d.para(`${k}: ${rules.join('; ')}.`, { size: 6.6, color: C.mute, gapAfter: 1.2 }));
  d.para('The full rule tables with sources are on the Signals tab of the website.', { size: 6.6, color: C.mute, gapAfter: 3 });

  const dis = [
    'Informational and educational only. This is not investment, financial, tax or legal advice, research, or an offer to buy or sell any security. Hold, Watch and Sell are mechanical, rule-based scores, not recommendations.',
    `Results depend entirely on the files you uploaded and on the screener snapshot dated ${info.date || 'n/a'}. Errors or stale data carry into this report. Verify against your broker, DP and MeroShare statements before acting.`,
    'Past performance and technical indicators do not predict future results. Share prices can fall as well as rise.',
    'Ex-bonus prices, sale charges and capital gains tax are estimates from simplified assumptions. Binjal Hub gives no guarantee of accuracy or completeness and accepts no liability for loss from using this report.',
    'Privacy: your files were processed only on your device and nothing was uploaded. This report contains your holdings, so store and share it carefully. For advice specific to you, consult a licensed adviser and refer to SEBON, NRB and NEPSE notices.',
  ];
  const dl = dis.map((t) => d.wrap(t, d.cw - 24, 7.2));
  const dh = dl.reduce((s, l) => s + l.length * 9.6 + 3, 0) + 30;
  const dy = Math.min(d.y + 4, d.limit - dh);
  d.rect(d.x0, dy, d.cw, dh, { fill: C.zebra, stroke: C.rule });
  d.rect(d.x0, dy, 3, dh, { fill: C.warn });
  d.txt('IMPORTANT NOTICE AND DISCLAIMER', d.x0 + 12, dy + 8, { size: 8, font: 'b', color: C.warn });
  let yy = dy + 22;
  dl.forEach((lines) => { lines.forEach((ln, k) => { d.txt((k === 0 ? '- ' : '  ') + ln, d.x0 + 12, yy, { size: 7.2 }); yy += 9.6; }); yy += 3; });
  d.y = dy + dh + 4;

  /* ---------------------------- even page count (double-sided printing) ---------------------------- */
  if (d.pages.length % 2 === 1) {
    d.flow = false;
    d.newPage(false);
    d.h1('Notes', 'Space for your own remarks, questions for your adviser, and follow-up actions');
    for (let y = d.y + 14; y < d.limit - 6; y += 24) d.line(d.x0, y, d.x1, y, C.rule, 0.6);
  }

  /* ---------------------------- header / footer ---------------------------- */
  const total = d.pages.length;
  d.pages.forEach((pg, idx) => {
    d.page = pg.page; d.W = pg.W; d.H = pg.H;
    if (pg.kind !== 'first') {
      d.rrect(d.M, 18, 17, 17, 4, { fill: C.olive2 });
      d.txt('BH', d.M + 8.5, 23.2, { size: 7.4, font: 'b', color: C.white, align: 'center' });
      d.txt('BINJAL HUB', d.M + 24, 20, { size: 8.4, font: 'b', color: C.ink });
      d.txt('Portfolio Review Report', d.M + 24, 29.5, { size: 6.8, color: C.mute });
      d.txt(longDate(when), pg.W - d.M, 23, { size: 7.6, color: C.mute, align: 'right' });
      d.line(d.M, 42, pg.W - d.M, 42, C.rule, 0.7);
    }
    d.line(d.M, pg.H - 30, pg.W - d.M, pg.H - 30, C.rule, 0.7);
    d.txt('Informational only. Not investment advice. Generated in your browser; no data was uploaded.', d.M, pg.H - 24, { size: 6.8, color: C.mute });
    d.txt(`Page ${idx + 1} of ${total}`, pg.W - d.M, pg.H - 24, { size: 7.4, font: 'b', color: C.ink, align: 'right' });
  });

  return pdf.save();
}
