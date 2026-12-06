/* signature.js — draw a signature and download a trimmed, transparent PNG.
   A visual electronic signature only: this is not a certificate-based
   digital signature and carries no cryptographic proof of who signed. */

import { h, status, fmtBytes, downloadBlob, canvasBlob, makeCanvas, safeName, clamp } from './core.js';

const PAD_W = 900;        // logical drawing surface, scaled to fit the panel
const PAD_H = 320;
const COLORS = ['#111827', '#1d4ed8', '#0f766e', '#b91c1c', '#6d28d9'];

export function render(root) {
  let strokes = [];        // [{ points:[[x,y]...], color, width }]
  let drawing = null;
  let inkColor = COLORS[0];
  let penWidth = 3;
  let previewBlob = null;
  let previewName = '';
  let hasInk = false;

  /* ---------------------------------------------------------------- ui */

  const pad = h('canvas', { class: 'sig', 'aria-label': 'Draw your signature here' });
  const pctx = pad.getContext('2d');
  const padMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const outMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const result = h('div', { hidden: true });
  const dims = h('p', { class: 'hint mono' }, 'No signature drawn yet.');

  const colorWrap = h('div', { class: 'tools', role: 'group', 'aria-label': 'Ink colour' });
  const swatches = COLORS.map(c => {
    const b = h('button', { type: 'button', class: 'sw' + (c === inkColor ? ' on' : ''), style: { background: c }, 'aria-label': 'Ink ' + c });
    b.addEventListener('click', () => {
      inkColor = c; swatches.forEach(x => x.classList.toggle('on', x === b));
      if (hasInk) renderPreview();
    });
    colorWrap.append(b);
    return b;
  });
  const custom = h('input', { type: 'color', value: inkColor, 'aria-label': 'Custom ink colour' });
  custom.addEventListener('input', () => {
    inkColor = custom.value;
    swatches.forEach(x => x.classList.remove('on'));
    if (hasInk) renderPreview();
  });
  colorWrap.append(custom);

  const widthRange = h('input', { type: 'range', min: '1', max: '10', value: String(penWidth), step: '1', 'aria-label': 'Pen thickness' });
  const widthOut = h('output', { class: 'mono' }, penWidth + ' px');
  widthRange.addEventListener('input', () => {
    penWidth = Number(widthRange.value);
    widthOut.textContent = penWidth + ' px';
    sizePad();                       // line width is baked into the canvas setup
    redraw();
  });

  const undoBtn = h('button', { type: 'button', class: 'btn gh sm', onclick: undo }, 'Undo');
  const clearBtn = h('button', { type: 'button', class: 'btn danger sm', onclick: clearAll }, 'Clear');
  const saveBtn = h('button', { type: 'button', class: 'btn', onclick: save }, 'Download transparent PNG');

  root.append(
    h('div', { class: 'split' },
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, 'Signature pad'),
          h('div', { class: 'stage', style: { background: '#fff' } }, pad),
          h('p', { class: 'hint', style: { marginTop: '8px' } }, 'Draw with a mouse, trackpad, finger or stylus. Sign inside the box.'),
          padMsg,
        ),
        h('div', { class: 'panel' },
          h('h2', {}, 'Ink'),
          colorWrap,
          h('div', { class: 'row', style: { marginTop: '10px' } },
            h('div', { class: 'grow' }, h('label', {}, 'Pen thickness'), widthRange),
            h('span', { class: 'hint' }, widthOut),
          ),
          h('div', { class: 'row', style: { marginTop: '12px' } }, undoBtn, clearBtn),
          h('p', { class: 'hint', style: { marginTop: '10px' } }, 'Thickness changes apply to new strokes; existing strokes keep the width they were drawn with.'),
        ),
      ),
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, 'Result'),
          dims,
          result,
          h('div', { class: 'row', style: { marginTop: '12px' } }, saveBtn),
          outMsg,
          h('p', { class: 'hint', style: { marginTop: '10px' } },
            'The PNG has a transparent background and is cropped to the ink, so it can be placed straight onto a document. Many organisations require a handwritten or certificate-based signature for legal documents — check before relying on this.'),
        ),
      ),
    ),
  );

  /* ---------------------------------------------------------------- canvas */

  function sizePad() {
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2.5);
    pad.width = Math.round(PAD_W * dpr);
    pad.height = Math.round(PAD_H * dpr);
    pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pctx.lineCap = 'round';
    pctx.lineJoin = 'round';
    redraw();
  }

  function redraw() {
    pctx.clearRect(0, 0, PAD_W, PAD_H);
    /* a faint guide line, not part of the drawing */
    pctx.save();
    pctx.strokeStyle = 'rgba(120,140,80,.35)';
    pctx.setLineDash([6, 6]);
    pctx.lineWidth = 1;
    pctx.beginPath();
    pctx.moveTo(40, PAD_H - 70);
    pctx.lineTo(PAD_W - 40, PAD_H - 70);
    pctx.stroke();
    pctx.restore();
    strokes.forEach(s => drawStroke(pctx, s));
    if (drawing) drawStroke(pctx, drawing);
  }

  function drawStroke(g, s) {
    g.strokeStyle = s.color;
    g.lineWidth = s.width;
    if (s.points.length === 1) {
      g.beginPath();
      g.arc(s.points[0][0], s.points[0][1], s.width / 2, 0, Math.PI * 2);
      g.fillStyle = s.color;
      g.fill();
      return;
    }
    g.beginPath();
    g.moveTo(s.points[0][0], s.points[0][1]);
    for (let i = 1; i < s.points.length - 1; i++) {
      const mx = (s.points[i][0] + s.points[i + 1][0]) / 2;
      const my = (s.points[i][1] + s.points[i + 1][1]) / 2;
      g.quadraticCurveTo(s.points[i][0], s.points[i][1], mx, my);
    }
    const last = s.points[s.points.length - 1];
    g.lineTo(last[0], last[1]);
    g.stroke();
  }

  function pt(e) {
    const r = pad.getBoundingClientRect();
    return [(e.clientX - r.left) * PAD_W / r.width, (e.clientY - r.top) * PAD_H / r.height];
  }

  pad.addEventListener('pointerdown', e => {
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or cancelled pointer */ }
    drawing = { points: [pt(e)], color: inkColor, width: penWidth };
    hasInk = true;
    redraw();
  });
  pad.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = pt(e);
    const last = drawing.points[drawing.points.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.1) return;   // skip jitter
    drawing.points.push(p);
    redraw();
  });
  const endStroke = () => {
    if (!drawing) return;
    strokes.push(drawing);
    drawing = null;
    redraw();
    renderPreview();
  };
  pad.addEventListener('pointerup', endStroke);
  pad.addEventListener('pointercancel', endStroke);
  pad.addEventListener('pointerleave', e => { if (drawing && e.buttons === 0) endStroke(); });

  /* ---------------------------------------------------------------- trim + preview */

  /** Ink bounds on the pad surface, in logical pixels. */
  function inkBounds() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    strokes.forEach(s => s.points.forEach(([x, y]) => {
      const pad2 = s.width / 2;
      minX = Math.min(minX, x - pad2); maxX = Math.max(maxX, x + pad2);
      minY = Math.min(minY, y - pad2); maxY = Math.max(maxY, y + pad2);
    }));
    if (!isFinite(minX)) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }

  /** Render the signature at 2× the pad resolution with a transparent background. */
  function buildSignature(scaleFactor = 2, padding = 24) {
    const b = inkBounds();
    if (!b) return null;
    const w = Math.ceil((b.w + padding * 2) * scaleFactor);
    const hh = Math.ceil((b.h + padding * 2) * scaleFactor);
    const out = makeCanvas(w, hh);
    const g = out.getContext('2d');
    g.scale(scaleFactor, scaleFactor);
    g.translate(-b.x + padding, -b.y + padding);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    strokes.forEach(s => drawStroke(g, s));
    return out;
  }

  async function renderPreview() {
    if (!hasInk) return;
    const canvas = buildSignature(2, 24);
    if (!canvas) return;
    try {
      previewBlob = await canvasBlob(canvas, 'image/png');
      previewName = safeName('signature', 'png');
      result.hidden = false;
      result.innerHTML = '';
      result.append(
        h('div', { class: 'preview', style: { background: '#fff' } }, canvas),
        h('p', { class: 'hint', style: { marginTop: '8px' } },
          `Exported size: ${canvas.width} × ${canvas.height} px · ${fmtBytes(previewBlob.size)} · transparent background.`),
      );
      dims.textContent = `${strokes.length} stroke(s) · ${canvas.width} × ${canvas.height} px output`;
      status(padMsg, '', 'plain');
    } catch (e) {
      status(padMsg, 'Preview failed: ' + (e.message || e), 'err');
    }
  }

  /* ---------------------------------------------------------------- actions */

  function undo() {
    if (!strokes.length) return;
    strokes.pop();
    redraw();
    if (strokes.length) renderPreview();
    else {
      hasInk = false; previewBlob = null;
      result.hidden = true; result.innerHTML = '';
      dims.textContent = 'No signature drawn yet.';
    }
  }

  function clearAll() {
    strokes = []; drawing = null; hasInk = false; previewBlob = null;
    redraw();
    result.hidden = true; result.innerHTML = '';
    dims.textContent = 'No signature drawn yet.';
    status(padMsg, 'Cleared.', 'ok');
  }

  async function save() {
    if (!hasInk) return status(outMsg, 'Draw your signature first.', 'err');
    try {
      const canvas = buildSignature(2, 24);
      if (!canvas) return status(outMsg, 'Draw your signature first.', 'err');
      const blob = await canvasBlob(canvas, 'image/png');
      downloadBlob(blob, previewName || 'signature.png');
      status(outMsg, `Saved ${previewName || 'signature.png'} (${canvas.width} × ${canvas.height} px, transparent).`, 'ok');
    } catch (e) {
      status(outMsg, 'Could not save the PNG: ' + (e.message || e), 'err');
    }
  }

  /* re-fit the pad when the panel width changes */
  let raf = 0;
  const onResize = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { sizePad(); });
  };
  window.addEventListener('resize', onResize);

  sizePad();
  return () => {
    window.removeEventListener('resize', onResize);
    cancelAnimationFrame(raf);
  };
}
