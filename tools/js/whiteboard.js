/* whiteboard.js — a fixed-size 1600×1000 sketch surface.
   Keeping one logical canvas means the drawing never distorts when the page is
   resized; points are stored normalised, so the PNG export is identical. */

import { h, status, fmtBytes, downloadBlob, canvasBlob, makeCanvas, clamp } from './core.js';

const W = 1600, H = 1000, GAP = 40;

export function render(root) {
  let strokes = [];          // [{ tool:'pen'|'eraser', color, w, pts:[[x,y]...] }] (normalised points)
  let redoStack = [];
  let drawing = null;
  let tool = 'pen';
  let color = '#14170b';
  let penSize = 6;
  let showGrid = true;

  const canvas = h('canvas', { width: String(W), height: String(H), 'aria-label': 'Whiteboard canvas' });
  const ctx = canvas.getContext('2d');
  const msg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const outMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });

  const COLOR_LIST = ['#14170b', '#e11d48', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed'];
  const SIZE_LIST = [2, 4, 8, 16, 26];

  /* ---------------------------------------------------------------- controls */

  const penBtn = h('button', { type: 'button', class: 'tool-btn on', 'aria-pressed': 'true' }, 'Pen');
  const eraserBtn = h('button', { type: 'button', class: 'tool-btn', 'aria-pressed': 'false' }, 'Eraser');
  function setTool(t) {
    tool = t;
    penBtn.classList.toggle('on', t === 'pen');
    eraserBtn.classList.toggle('on', t === 'eraser');
    penBtn.setAttribute('aria-pressed', t === 'pen' ? 'true' : 'false');
    eraserBtn.setAttribute('aria-pressed', t === 'eraser' ? 'true' : 'false');
    canvas.style.cursor = t === 'eraser' ? 'cell' : 'crosshair';
  }
  penBtn.addEventListener('click', () => setTool('pen'));
  eraserBtn.addEventListener('click', () => setTool('eraser'));

  const colorWrap = h('div', { class: 'tools', role: 'group', 'aria-label': 'Pen colour' });
  const swatches = COLOR_LIST.map(c => {
    const b = h('button', { type: 'button', class: 'sw' + (c === color ? ' on' : ''), style: { background: c }, 'aria-label': 'Colour ' + c });
    b.addEventListener('click', () => {
      color = c;
      swatches.forEach(x => x.classList.toggle('on', x === b));
      setTool('pen');
    });
    colorWrap.append(b);
    return b;
  });

  const sizeWrap = h('div', { class: 'tools', role: 'group', 'aria-label': 'Pen size' });
  const sizeButtons = SIZE_LIST.map(s => {
    const b = h('button', { type: 'button', class: 'tool-btn' + (s === penSize ? ' on' : ''), 'aria-pressed': s === penSize ? 'true' : 'false' }, String(s));
    b.addEventListener('click', () => {
      penSize = s;
      sizeButtons.forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
    });
    sizeWrap.append(b);
    return b;
  });

  const undoBtn = h('button', { type: 'button', class: 'btn gh sm', onclick: undo }, 'Undo');
  const redoBtn = h('button', { type: 'button', class: 'btn gh sm', onclick: redo }, 'Redo');
  const clearBtn = h('button', { type: 'button', class: 'btn danger sm', onclick: clearAll }, 'Clear board');
  const gridChk = h('input', { type: 'checkbox', checked: true });
  gridChk.addEventListener('change', () => { showGrid = gridChk.checked; paint(); });
  const saveBtn = h('button', { type: 'button', class: 'btn', onclick: save }, 'Export PNG');

  root.append(
    h('div', { class: 'split' },
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, 'Board'),
          h('div', { class: 'wb-wrap' }, h('div', { class: 'stage' }, canvas)),
          msg,
          h('p', { class: 'hint', style: { marginTop: '8px' } }, '1600 × 1000 px board. Draw with a mouse, finger or stylus.'),
        ),
      ),
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, 'Tools'),
          h('div', { class: 'tools' }, penBtn, eraserBtn),
          h('h3', {}, 'Colour'), colorWrap,
          h('h3', {}, 'Pen size'), sizeWrap,
          h('label', { class: 'check', style: { marginTop: '12px' } }, gridChk, h('span', {}, 'Show grid')),
          h('div', { class: 'row', style: { marginTop: '12px' } }, undoBtn, redoBtn, clearBtn),
          h('div', { class: 'row', style: { marginTop: '12px' } }, saveBtn),
          outMsg,
          h('p', { class: 'hint', style: { marginTop: '10px' } }, 'Ctrl+Z undoes, Ctrl+Shift+Z redoes. The eraser paints the board colour, so exported PNGs stay clean.'),
        ),
      ),
    ),
  );

  /* ---------------------------------------------------------------- painting */

  function grid(g) {
    g.save();
    g.strokeStyle = 'rgba(120,140,80,.22)';
    g.lineWidth = 1;
    for (let x = GAP; x < W; x += GAP) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
    for (let y = GAP; y < H; y += GAP) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
    g.restore();
  }

  function strokeOn(g, s) {
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = s.tool === 'eraser' ? '#ffffff' : s.color;
    g.fillStyle = g.strokeStyle;
    g.lineWidth = s.w;
    if (s.pts.length === 1) {
      const [x, y] = s.pts[0];
      g.beginPath();
      g.arc(x * W, y * H, s.w / 2, 0, Math.PI * 2);
      g.fill();
      return;
    }
    g.beginPath();
    g.moveTo(s.pts[0][0] * W, s.pts[0][1] * H);
    for (let i = 1; i < s.pts.length; i++) g.lineTo(s.pts[i][0] * W, s.pts[i][1] * H);
    g.stroke();
  }

  function paint() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    if (showGrid) grid(ctx);
    strokes.forEach(s => strokeOn(ctx, s));
    if (drawing) strokeOn(ctx, drawing);
  }

  function toPoint(e) {
    const r = canvas.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)];
  }

  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or cancelled pointer */ }
    drawing = { tool, color, w: tool === 'eraser' ? penSize * 3 : penSize, pts: [toPoint(e)] };
    paint();
  });
  canvas.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = toPoint(e);
    const last = drawing.pts[drawing.pts.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.0015) return;
    drawing.pts.push(p);
    paint();
  });
  const finish = () => {
    if (!drawing) return;
    strokes.push(drawing);
    drawing = null;
    redoStack = [];
    paint();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);

  /* ---------------------------------------------------------------- actions */

  function undo() {
    if (!strokes.length) return;
    redoStack.push(strokes.pop());
    paint();
  }
  function redo() {
    if (!redoStack.length) return;
    strokes.push(redoStack.pop());
    paint();
  }
  function clearAll() {
    if (!strokes.length) return status(outMsg, 'The board is already empty.', 'wa');
    strokes = []; redoStack = []; drawing = null;
    paint();
    status(outMsg, 'Board cleared.', 'ok');
  }

  async function save() {
    try {
      const out = makeCanvas(W, H);
      const g = out.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, W, H);
      if (showGrid) {
        g.strokeStyle = 'rgba(120,140,80,.22)';
        g.lineWidth = 1;
        for (let x = GAP; x < W; x += GAP) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
        for (let y = GAP; y < H; y += GAP) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
      }
      strokes.forEach(s => strokeOn(g, s));
      const blob = await canvasBlob(out, 'image/png');
      downloadBlob(blob, 'whiteboard.png');
      status(outMsg, `Saved whiteboard.png (${W} × ${H}, ${fmtBytes(blob.size)}).`, 'ok');
    } catch (e) {
      status(outMsg, 'Export failed: ' + (e.message || e) + '. If the board is very full, undo a few strokes and try again.', 'err');
    }
  }

  const onKey = e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if (e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  };
  document.addEventListener('keydown', onKey);

  paint();
  return () => { document.removeEventListener('keydown', onKey); };
}
