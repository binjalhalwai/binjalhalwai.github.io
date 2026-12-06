/* image-advanced.js — compare, contact sheet, colour-key background remover,
   colour replacer, perspective correction, metadata cleaner and size/DPI maths.
   All pixels stay in the page. */

import { h, status, loadImage, dropzone, makeCanvas, canvasBlob, downloadBlob, flatten, fmtBytes, gcd } from './core.js';
import { tabbed, fld, escapeHtml } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const row = (...kids) => h('div', { class: 'row wrap' }, ...kids);
const numInput = (v, attrs = {}) => h('input', { type: 'number', value: String(v), step: '1', ...attrs });

function pick(note, onImage, { multiple = false } = {}) {
  return dropzone({
    label: multiple ? 'Choose images' : 'Choose an image',
    hint: 'PNG, JPG, WebP, GIF or AVIF · up to 30 MB · never uploaded',
    accept: 'image/*',
    multiple,
    onFiles: async files => {
      try {
        status(note, 'Reading…', 'info');
        if (multiple) {
          const loaded = [];
          for (const f of files) loaded.push(await loadImage(f));
          onImage(loaded);
        } else {
          onImage(await loadImage(files[0]));
        }
        status(note, '', 'plain');
      } catch (e) { status(note, e.message || 'That image could not be opened.', 'err'); }
    },
  });
}

/* ================================================================ compare */

function buildCompare(pane) {
  const note = msg();
  const wrap = h('div', { class: 'compareWrap', hidden: true });
  const canvas = h('canvas', { class: 'compareCanvas', 'aria-label': 'Image comparison' });
  const before = h('span', { class: 'compareTag left' }, 'Before');
  const after = h('span', { class: 'compareTag right' }, 'After');
  const slider = h('input', { type: 'range', min: '0', max: '100', value: '50', 'aria-label': 'Comparison position' });
  const info = h('p', { class: 'hint' });
  const metric = h('p', { class: 'hint' });
  let a = null, b = null, pos = 0.5;

  const draw = () => {
    if (!a || !b) return;
    const W = 900;
    const ratio = Math.min(1, W / Math.max(a.width, b.width));
    const w = Math.round(Math.max(a.width, b.width) * ratio);
    const hgt = Math.round(Math.max(a.height, b.height) * ratio);
    canvas.width = w; canvas.height = hgt;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, hgt);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, hgt);
    ctx.drawImage(b.image, 0, 0, b.width, b.height, 0, 0, w, hgt);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w * pos, hgt);
    ctx.clip();
    ctx.drawImage(a.image, 0, 0, a.width, a.height, 0, 0, w, hgt);
    ctx.restore();
    ctx.strokeStyle = '#a3b565';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(w * pos, 0); ctx.lineTo(w * pos, hgt); ctx.stroke();

    // pixel difference on a small copy
    const small = 160;
    const ca = makeCanvas(small, Math.round(small * hgt / w));
    const cb = makeCanvas(small, Math.round(small * hgt / w));
    ca.getContext('2d').drawImage(a.image, 0, 0, ca.width, ca.height);
    cb.getContext('2d').drawImage(b.image, 0, 0, cb.width, cb.height);
    const da = ca.getContext('2d').getImageData(0, 0, ca.width, ca.height).data;
    const db = cb.getContext('2d').getImageData(0, 0, cb.width, cb.height).data;
    let diff = 0, total = 0;
    for (let i = 0; i < da.length; i += 4) {
      const d = (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])) / 3;
      if (d > 12) diff++;
      total++;
    }
    metric.textContent = `${(diff / total * 100).toFixed(2)}% of sampled pixels differ by more than 12/255.` +
      (a.width !== b.width || a.height !== b.height ? ' The images have different dimensions, so both are scaled to the same box.' : '');
    info.textContent = `A: ${a.width}×${a.height} (${fmtBytes(a.file.size)}) · B: ${b.width}×${b.height} (${fmtBytes(b.file.size)})`;
  };

  slider.addEventListener('input', () => { pos = Number(slider.value) / 100; draw(); });

  pane.append(
    panel(
      h('h3', {}, 'Image comparison'),
      h('div', { class: 'grid2' },
        h('div', {}, h('h4', {}, 'Before'), pick(note, img => { a = img; wrap.hidden = !(a && b); draw(); })),
        h('div', {}, h('h4', {}, 'After'), pick(note, img => { b = img; wrap.hidden = !(a && b); draw(); }))),
      note,
      info,
      metric,
    ),
    wrap,
    h('p', { class: 'hint' }, 'Drag the slider to reveal each image. The percentage compares downscaled pixels, so it is a visual indicator rather than a forensic diff.'),
  );
  wrap.append(canvas, before, after);
  pane.insertBefore(wrap, pane.lastChild);
  const sliderRow = h('div', { class: 'row' }, slider);
  pane.insertBefore(sliderRow, pane.lastChild);
}

/* ================================================================ contact sheet */

function buildContact(pane) {
  const note = msg();
  const cols = numInput(4, { min: '1', max: '10' });
  const cell = numInput(240, { min: '60', max: '800' });
  const gap = numInput(10, { min: '0', max: '60' });
  const bg = h('input', { type: 'color', value: '#ffffff' });
  const labelToggle = h('input', { type: 'checkbox', checked: true });
  const canvas = h('canvas', { 'aria-label': 'Contact sheet preview' });
  const countLine = h('p', { class: 'hint' });
  let images = [];

  const draw = () => {
    if (!images.length) { countLine.textContent = 'Choose two or more images to build a sheet.'; return; }
    const n = images.length;
    const c = Math.max(1, Math.min(10, Number(cols.value) || 4));
    const size = Math.max(60, Math.min(800, Number(cell.value) || 240));
    const g = Math.max(0, Number(gap.value) || 0);
    const rowsN = Math.ceil(n / c);
    const labelH = labelToggle.checked ? 18 : 0;
    const W = c * size + (c + 1) * g;
    const H = rowsN * (size + labelH) + (rowsN + 1) * g;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg.value;
    ctx.fillRect(0, 0, W, H);
    images.forEach((img, i) => {
      const cx = g + (i % c) * (size + g);
      const cy = g + Math.floor(i / c) * (size + labelH + g);
      const scale = Math.min(size / img.width, size / img.height);
      const w = img.width * scale, hh = img.height * scale;
      ctx.drawImage(img.image, cx + (size - w) / 2, cy + (size - hh) / 2, w, hh);
      if (labelToggle.checked) {
        ctx.fillStyle = '#333';
        ctx.font = '11px "Segoe UI", system-ui, sans-serif';
        ctx.textAlign = 'center';
        const name = img.file.name.length > 28 ? img.file.name.slice(0, 27) + '…' : img.file.name;
        ctx.fillText(name, cx + size / 2, cy + size + 13);
      }
    });
    countLine.textContent = `${n} image${n === 1 ? '' : 's'} · ${c} column${c === 1 ? '' : 's'} · ${W}×${H}px sheet`;
  };

  [cols, cell, gap, bg].forEach(el => el.addEventListener('input', draw));
  labelToggle.addEventListener('change', draw);

  pane.append(
    panel(
      h('h3', {}, 'Contact sheet'),
      pick(note, loaded => { images = loaded; draw(); }, { multiple: true }),
      h('div', { class: 'grid3' }, fld('Columns', cols), fld('Cell size (px)', cell), fld('Gap (px)', gap)),
      row(fld('Background', bg), h('label', { class: 'check' }, labelToggle, h('span', {}, 'Show file names'))),
      row(
        h('button', { type: 'button', class: 'btn gh', onclick: () => { images = []; draw(); status(note, 'Cleared.', 'ok'); } }, 'Clear'),
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          if (!images.length) { status(note, 'Choose images first.', 'wa'); return; }
          downloadBlob(await canvasBlob(canvas, 'image/png'), 'contact-sheet.png');
        } }, 'Download PNG'),
      ),
      note,
      countLine,
    ),
    h('div', { class: 'tablewrap' }, canvas),
    h('p', { class: 'hint' }, 'Images are fitted inside each cell without cropping and without upscaling beyond the cell. File names are drawn into the exported PNG.'),
  );
}

/* ================================================================ background remover */

function buildBg(pane) {
  const note = msg();
  const canvas = h('canvas', { class: 'editCanvas', 'aria-label': 'Background removal preview' });
  const keyColor = h('input', { type: 'color', value: '#ffffff' });
  const tolerance = h('input', { type: 'range', min: '0', max: '120', value: '26' });
  const feather = h('input', { type: 'range', min: '0', max: '30', value: '6' });
  const checker = h('input', { type: 'checkbox', checked: true });
  const stats = h('p', { class: 'hint' });
  let img = null, outCanvas = null;

  const render = () => {
    if (!img) return;
    const c = makeCanvas(img.width, img.height);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img.image, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    const px = data.data;
    const key = hexRgb(keyColor.value);
    const tol = Number(tolerance.value);
    const soft = Math.max(1, Number(feather.value));
    let cleared = 0;
    for (let i = 0; i < px.length; i += 4) {
      const d = Math.max(Math.abs(px[i] - key.r), Math.abs(px[i + 1] - key.g), Math.abs(px[i + 2] - key.b));
      if (d <= tol) { px[i + 3] = 0; cleared++; }
      else if (d <= tol + soft) { px[i + 3] = Math.round(px[i + 3] * ((d - tol) / soft)); }
    }
    outCanvas = c;
    const preview = makeCanvas(c.width, c.height);
    const pctx = preview.getContext('2d');
    if (checker.checked) {
      const s = 12;
      for (let y = 0; y < preview.height; y += s) for (let x = 0; x < preview.width; x += s) {
        pctx.fillStyle = ((x / s + y / s) % 2) ? '#dddddd' : '#ffffff';
        pctx.fillRect(x, y, s, s);
      }
    }
    pctx.drawImage(c, 0, 0);
    canvas.width = Math.min(preview.width, 900);
    canvas.height = Math.round(preview.height * (canvas.width / preview.width));
    canvas.getContext('2d').drawImage(preview, 0, 0, canvas.width, canvas.height);
    stats.textContent = `${cleared.toLocaleString()} pixels made transparent · output ${c.width}×${c.height} PNG · tolerance ${tol}`;
  };

  [keyColor, tolerance, feather, checker].forEach(el => el.addEventListener('input', render));
  canvas.addEventListener('click', e => {
    if (!img) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.round((e.clientX - rect.left) * (img.width / rect.width));
    const y = Math.round((e.clientY - rect.top) * (img.height / rect.height));
    const c = makeCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img.image, 0, 0);
    const d = c.getContext('2d').getImageData(x, y, 1, 1).data;
    keyColor.value = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
    render();
  });

  pane.append(
    panel(
      h('h3', {}, 'Background remover (colour key)'),
      h('p', { class: 'hint' }, 'This removes a flat background colour — logos, product shots, scans and screenshots. It is not an AI subject detector, so photos with busy backgrounds need the manual brush in Privacy Blur.'),
      pick(note, loaded => { img = loaded; render(); }),
      h('div', { class: 'grid3' },
        fld('Background colour', keyColor, 'Or click the preview to sample it'),
        fld('Tolerance', tolerance),
        fld('Edge softness', feather)),
      row(h('label', { class: 'check' }, checker, h('span', {}, 'Checkerboard preview')),
        h('button', { type: 'button', class: 'btn', onclick: async () => { if (!outCanvas) return; downloadBlob(await canvasBlob(outCanvas, 'image/png'), 'no-background.png'); } }, 'Download transparent PNG'),
        h('button', { type: 'button', class: 'btn gh', onclick: render }, 'Re-apply')),
      note,
      stats,
    ),
    canvas,
  );
  if (!img) note.hidden = true;
}

function hexRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return { r: 255, g: 255, b: 255 };
  return { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16) };
}

/* ================================================================ colour replace */

function buildReplace(pane) {
  const note = msg();
  const canvas = h('canvas', { class: 'editCanvas', 'aria-label': 'Colour replacement preview' });
  const from = h('input', { type: 'color', value: '#ffffff' });
  const to = h('input', { type: 'color', value: '#a3b565' });
  const tolerance = h('input', { type: 'range', min: '0', max: '160', value: '20' });
  const keepShading = h('input', { type: 'checkbox', checked: true });
  const info = h('p', { class: 'hint' });
  let img = null;

  const render = () => {
    if (!img) return;
    const c = makeCanvas(img.width, img.height);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img.image, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    const px = data.data;
    const a = hexRgb(from.value), b = hexRgb(to.value);
    const tol = Number(tolerance.value);
    let changed = 0;
    for (let i = 0; i < px.length; i += 4) {
      const dr = px[i] - a.r, dg = px[i + 1] - a.g, db = px[i + 2] - a.b;
      if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) > tol) continue;
      if (keepShading.checked) {
        // keep relative brightness so folds and edges survive
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        const baseLum = 0.299 * a.r + 0.587 * a.g + 0.114 * a.b || 1;
        const k = lum / baseLum;
        px[i] = Math.min(255, b.r * k);
        px[i + 1] = Math.min(255, b.g * k);
        px[i + 2] = Math.min(255, b.b * k);
      } else { px[i] = b.r; px[i + 1] = b.g; px[i + 2] = b.b; }
      changed++;
    }
    ctx.putImageData(data, 0, 0);
    canvas.width = Math.min(c.width, 900);
    canvas.height = Math.round(c.height * (canvas.width / c.width));
    canvas.getContext('2d').drawImage(c, 0, 0, canvas.width, canvas.height);
    canvas._full = c;
    info.textContent = `${changed.toLocaleString()} pixels recoloured (${(changed / (c.width * c.height) * 100).toFixed(1)}% of the image).`;
  };

  [from, to, tolerance, keepShading].forEach(el => el.addEventListener('input', render));
  canvas.addEventListener('click', e => {
    if (!img) return;
    const rect = canvas.getBoundingClientRect();
    const c = makeCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img.image, 0, 0);
    const x = Math.round((e.clientX - rect.left) * (img.width / rect.width));
    const y = Math.round((e.clientY - rect.top) * (img.height / rect.height));
    const d = c.getContext('2d').getImageData(x, y, 1, 1).data;
    from.value = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
    render();
  });

  pane.append(
    panel(
      h('h3', {}, 'Colour replacer'),
      pick(note, loaded => { img = loaded; render(); }),
      h('div', { class: 'grid3' }, fld('Replace this colour', from, 'Click the preview to sample'), fld('With this colour', to), fld('Tolerance', tolerance)),
      row(h('label', { class: 'check' }, keepShading, h('span', {}, 'Keep shading (folds, edges)')),
        h('button', { type: 'button', class: 'btn', onclick: async () => { if (!canvas._full) return; downloadBlob(await canvasBlob(canvas._full, 'image/png'), 'recoloured.png'); } }, 'Download PNG')),
      note,
      info,
    ),
    canvas,
    h('p', { class: 'hint' }, 'Useful for changing a logo colour or recolouring a flat garment. With shading on, the replaced area keeps its brightness pattern instead of becoming a solid block.'),
  );
}

/* ================================================================ perspective */

/** Solve H (3×3, h22=1) mapping four destination points to four source points. */
function homography(dst, src) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = dst[i], { x: u, y: v } = src[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // Gaussian elimination with partial pivoting
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-12) return null;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    const piv = A[c][c];
    for (let k = c; k < 8; k++) A[c][k] /= piv;
    b[c] /= piv;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c];
      if (!f) continue;
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return b;
}

function sample(px, w, hgt, u, v) {
  if (u < 0 || v < 0 || u >= w - 1 || v >= hgt - 1) return [255, 255, 255, 0];
  const x0 = Math.floor(u), y0 = Math.floor(v);
  const fx = u - x0, fy = v - y0;
  const i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4;
  const out = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) {
    out[k] = px[i00 + k] * (1 - fx) * (1 - fy) + px[i10 + k] * fx * (1 - fy) +
      px[i01 + k] * (1 - fx) * fy + px[i11 + k] * fx * fy;
  }
  return out;
}

function buildPerspective(pane) {
  const note = msg();
  const stage = h('div', { class: 'perspStage' });
  const preview = h('canvas', { class: 'perspCanvas', 'aria-label': 'Perspective preview with draggable corners' });
  const outW = numInput(1000, { min: '50', max: '3000' });
  const outH = numInput(700, { min: '50', max: '3000' });
  const outCanvas = h('canvas', { class: 'editCanvas', 'aria-label': 'Corrected image' });
  const info = h('p', { class: 'hint' });
  let img = null;
  let pts = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];

  const drawPreview = () => {
    if (!img) return;
    const maxW = Math.min(760, stage.clientWidth || 760);
    const scale = Math.min(1, maxW / img.width);
    preview.width = Math.round(img.width * scale);
    preview.height = Math.round(img.height * scale);
    const ctx = preview.getContext('2d');
    ctx.drawImage(img.image, 0, 0, preview.width, preview.height);
    ctx.strokeStyle = '#a3b565';
    ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = p.x * preview.width, y = p.y * preview.height;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
    pts.forEach(p => {
      ctx.beginPath();
      ctx.arc(p.x * preview.width, p.y * preview.height, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#a3b565';
      ctx.fill();
      ctx.strokeStyle = '#14170b';
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  };

  const correct = () => {
    if (!img) { status(note, 'Choose an image first.', 'wa'); return; }
    const W = Math.max(50, Math.min(3000, Number(outW.value) || 1000));
    const H = Math.max(50, Math.min(3000, Number(outH.value) || 700));
    const srcPts = pts.map(p => ({ x: p.x * img.width, y: p.y * img.height }));
    const Hm = homography([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], srcPts);
    if (!Hm) { status(note, 'Those corners are degenerate — move them apart.', 'err'); return; }
    const base = makeCanvas(img.width, img.height);
    base.getContext('2d').drawImage(img.image, 0, 0);
    const src = base.getContext('2d').getImageData(0, 0, img.width, img.height).data;
    const out = makeCanvas(W, H);
    const octx = out.getContext('2d');
    const imgData = octx.createImageData(W, H);
    const dst = imgData.data;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const den = Hm[6] * x + Hm[7] * y + 1;
        const u = (Hm[0] * x + Hm[1] * y + Hm[2]) / den;
        const v = (Hm[3] * x + Hm[4] * y + Hm[5]) / den;
        const c = sample(src, img.width, img.height, u, v);
        const o = (y * W + x) * 4;
        dst[o] = c[0]; dst[o + 1] = c[1]; dst[o + 2] = c[2]; dst[o + 3] = c[3];
      }
    }
    octx.putImageData(imgData, 0, 0);
    outCanvas.width = W; outCanvas.height = H;
    outCanvas.getContext('2d').drawImage(out, 0, 0);
    outCanvas._full = out;
    info.textContent = `Rendered ${W}×${H}. The four handles are mapped to the corners of the output using a projective transform.`;
    status(note, 'Corrected. Adjust the handles and run again if the edges are not straight.', 'ok');
  };

  let drag = -1;
  const pos = e => {
    const r = preview.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  preview.addEventListener('pointerdown', e => {
    if (!img) return;
    const p = pos(e);
    let best = -1, bestD = 0.06;
    pts.forEach((q, i) => { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bestD) { best = i; bestD = d; } });
    drag = best;
    if (drag >= 0) preview.setPointerCapture(e.pointerId);
  });
  preview.addEventListener('pointermove', e => {
    if (drag < 0) return;
    const p = pos(e);
    pts[drag] = { x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) };
    drawPreview();
  });
  preview.addEventListener('pointerup', () => { drag = -1; });
  preview.addEventListener('pointercancel', () => { drag = -1; });

  pane.append(
    panel(
      h('h3', {}, 'Perspective correction'),
      h('p', { class: 'hint' }, 'Drag the four handles onto the corners of a photographed page, sign or whiteboard, then correct it into a rectangle. Sampling is bilinear; output runs on the main thread, so keep it under a few megapixels.'),
      pick(note, loaded => { img = loaded; outW.value = String(Math.min(2000, img.width)); outH.value = String(Math.min(2000, Math.round(img.width * 0.7))); drawPreview(); }),
      row(
        h('button', { type: 'button', class: 'btn', onclick: correct }, 'Correct perspective'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { pts = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }]; drawPreview(); } }, 'Reset corners'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (!outCanvas._full) { status(note, 'Correct the image first.', 'wa'); return; } downloadBlob(await canvasBlob(outCanvas._full, 'image/png'), 'perspective-fixed.png'); } }, 'Download PNG'),
      ),
      note,
    ),
    stage,
    panel(h('h3', {}, 'Output size'), h('div', { class: 'grid3' }, fld('Width (px)', outW), fld('Height (px)', outH)), info, outCanvas),
  );
  stage.append(preview);
  stage._draw = drawPreview;
  const sync = () => { if (img) drawPreview(); };
  window.addEventListener('resize', sync);
}

/* ================================================================ metadata cleaner */

function hasExif(bytes) {
  const text = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 200000)));
  return text.includes('Exif') || text.includes('http://ns.adobe.com/xap') || text.includes('Photoshop 3.0');
}

function buildClean(pane) {
  const note = msg();
  const canvas = h('canvas', { class: 'editCanvas', 'aria-label': 'Image preview' });
  const before = h('div', { class: 'stats' });
  const after = h('div', { class: 'stats' });
  const quality = h('input', { type: 'range', min: '50', max: '100', value: '92' });
  const format = h('select', { 'aria-label': 'Output format' },
    h('option', { value: 'image/jpeg' }, 'JPEG'), h('option', { value: 'image/png' }, 'PNG'), h('option', { value: 'image/webp' }, 'WebP'));
  let img = null, originalBytes = null, cleanedBlob = null;

  const render = async () => {
    if (!img) return;
    const q = Number(quality.value) / 100;
    const c = makeCanvas(img.width, img.height);
    c.getContext('2d').drawImage(img.image, 0, 0);
    const type = format.value;
    const target = type === 'image/jpeg' ? flatten(c, '#ffffff') : c;
    cleanedBlob = await canvasBlob(target, type, q);
    canvas.width = Math.min(c.width, 720);
    canvas.height = Math.round(c.height * (canvas.width / c.width));
    canvas.getContext('2d').drawImage(c, 0, 0, canvas.width, canvas.height);
    const bytes = new Uint8Array(await cleanedBlob.arrayBuffer());
    before.innerHTML = '';
    before.append(
      h('div', { class: 'stat' }, h('b', {}, fmtBytes(originalBytes.length)), h('small', {}, 'Original file')),
      h('div', { class: 'stat' }, h('b', {}, hasExif(originalBytes) ? 'Yes' : 'Not detected'), h('small', {}, 'EXIF / XMP found')),
      h('div', { class: 'stat' }, h('b', {}, `${img.width}×${img.height}`), h('small', {}, 'Pixels')),
    );
    after.innerHTML = '';
    after.append(
      h('div', { class: 'stat' }, h('b', {}, fmtBytes(cleanedBlob.size)), h('small', {}, 'Cleaned file')),
      h('div', { class: 'stat' }, h('b', {}, hasExif(bytes) ? 'Yes' : 'No'), h('small', {}, 'EXIF / XMP')),
      h('div', { class: 'stat' }, h('b', {}, ((bytes.length / originalBytes.length) * 100).toFixed(0) + '%'), h('small', {}, 'Of original size')),
    );
  };

  [quality, format].forEach(el => el.addEventListener('input', render));

  pane.append(
    panel(
      h('h3', {}, 'Metadata cleaner'),
      h('p', { class: 'hint' }, 'Re-encodes the picture through a canvas, which drops EXIF, GPS coordinates, camera model, software tags and comments. Pixels are preserved at full resolution (JPEG is re-compressed at the quality you choose).'),
      pick(note, async loaded => {
        img = loaded;
        originalBytes = new Uint8Array(await loaded.file.arrayBuffer());
        await render();
      }),
      h('div', { class: 'grid3' }, fld('Output format', format), fld('JPEG / WebP quality', quality)),
      note,
      row(h('h4', {}, 'Before'), h('span'), h('h4', {}, 'After')),
      before, after,
      row(h('button', { type: 'button', class: 'btn', onclick: () => { if (!cleanedBlob) return; downloadBlob(cleanedBlob, 'cleaned.' + (format.value === 'image/jpeg' ? 'jpg' : format.value.split('/')[1])); } }, 'Download cleaned image')),
    ),
    canvas,
    h('p', { class: 'hint' }, 'The check looks for EXIF/XMP markers in the first 200 KB. It cannot list every proprietary tag, but a canvas re-encode removes all embedded metadata because only pixels are copied.'),
  );
}

/* ================================================================ aspect & dpi */

const PRESETS = [['1:1', 1, 1], ['4:3', 4, 3], ['3:2', 3, 2], ['16:9', 16, 9], ['9:16', 9, 16], ['4:5', 4, 5], ['2:3', 2, 3], ['3:4', 3, 4], ['21:9', 21, 9], ['5:4', 5, 4]];

function buildAspect(pane) {
  const note = msg();
  const w = numInput(1920, { min: '1' });
  const hh = numInput(1080, { min: '1' });
  const dpi = numInput(300, { min: '1' });
  const widthCm = h('input', { type: 'number', value: '10', step: '0.1', min: '0.1' });
  const out = h('div');
  const picker = h('select', { 'aria-label': 'Common ratios' },
    h('option', { value: '' }, 'Apply a common ratio…'),
    ...PRESETS.map(([label, a, b]) => h('option', { value: `${a}:${b}` }, label)));

  const calc = () => {
    const W = Math.max(1, Number(w.value) || 0);
    const H = Math.max(1, Number(hh.value) || 0);
    const d = Math.max(1, Number(dpi.value) || 1);
    const g = gcd(Math.round(W), Math.round(H));
    const rw = Math.round(W / g), rh = Math.round(H / g);
    const ratio = W / H;
    const near = PRESETS.map(([label, a, b]) => ({ label, diff: Math.abs(ratio - a / b) })).sort((x, y) => x.diff - y.diff)[0];
    const cmW = (W / d) * 2.54, cmH = (H / d) * 2.54;
    out.innerHTML = '';
    out.append(
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, `${rw}:${rh}`), h('small', {}, 'Simplified ratio')),
        h('div', { class: 'stat' }, h('b', {}, ratio.toFixed(4)), h('small', {}, 'Width ÷ height')),
        h('div', { class: 'stat' }, h('b', {}, near.label), h('small', {}, 'Closest standard')),
        h('div', { class: 'stat' }, h('b', {}, (W * H / 1e6).toFixed(2) + ' MP'), h('small', {}, 'Megapixels')),
        h('div', { class: 'stat' }, h('b', {}, `${cmW.toFixed(1)} × ${cmH.toFixed(1)} cm`), h('small', {}, `At ${d} DPI`)),
      ),
      h('p', { class: 'hint' }, `Printable at ${d} DPI: ${(cmW / 2.54).toFixed(1)} × ${(cmH / 2.54).toFixed(1)} inches. For a sharp A4 print (21 × 29.7 cm) at 300 DPI you need about 2480 × 3508 px.`),
    );
    // target size helper
    const cm = Math.max(0.1, Number(widthCm.value) || 0);
    const needW = Math.round((cm / 2.54) * d);
    const needH = Math.round(needW / ratio);
    out.append(h('p', { class: 'hint' }, `To print ${cm} cm wide at ${d} DPI: ${needW} × ${needH} px.`));
  };

  [w, hh, dpi, widthCm].forEach(el => el.addEventListener('input', calc));
  picker.addEventListener('change', () => {
    if (!picker.value) return;
    const [a, b] = picker.value.split(':').map(Number);
    const W = Math.max(1, Number(w.value) || 1);
    hh.value = String(Math.round(W * b / a));
    calc();
  });

  pane.append(
    panel(
      h('h3', {}, 'Aspect ratio & print size'),
      h('div', { class: 'grid3' }, fld('Width (px)', w), fld('Height (px)', hh), fld('DPI', dpi)),
      row(fld('Common ratios', picker), fld('Print width (cm)', widthCm)),
      note,
      out,
    ),
    h('p', { class: 'hint' }, 'DPI is only metadata for screens: a 1920×1080 image is 1920×1080 whatever number you type. This calculator converts between pixels, print size and DPI; it does not resample the picture.'),
  );
  calc();
}

/* ================================================================ app */

export function render(host, ctx = {}) {
  tabbed(host, [
    { key: 'compare', label: 'Compare', build: buildCompare },
    { key: 'contact', label: 'Contact sheet', build: buildContact },
    { key: 'bg', label: 'Background remover', build: buildBg },
    { key: 'replace', label: 'Colour replacer', build: buildReplace },
    { key: 'perspective', label: 'Perspective', build: buildPerspective },
    { key: 'clean', label: 'Metadata cleaner', build: buildClean },
    { key: 'aspect', label: 'Size & DPI', build: buildAspect },
  ], ctx.tab, { app: 'image-advanced', label: 'Image sections' });
}
