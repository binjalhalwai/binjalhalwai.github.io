/* annotator.js — mark up a screenshot.
   Annotations are stored in IMAGE pixels, so the exported file is drawn at full
   resolution even when the on-screen preview is scaled down. */

import {
  h, status, fmtBytes, downloadBlob, canvasBlob, loadImage, makeCanvas, dropzone,
  safeName, flatten, askText, clamp, extFor,
} from './core.js';

const PREVIEW_MAX = 1400;
const COLORS = ['#e11d48', '#f59e0b', '#16a34a', '#2563eb', '#111827', '#ffffff'];

export function render(root) {
  let src = null;                  // { image, width, height, file, type }
  let scale = 1;
  let unit = 1;                    // 1 unit = 1 px on a 1000 px wide image
  let tool = 'arrow';
  let color = COLORS[0];
  let lineW = 4;                   // in units
  let fontSize = 22;               // in units
  let objects = [];
  let redoStack = [];
  let draft = null;
  let counter = 0;
  let dragStart = null;

  /* ---------------------------------------------------------------- ui */

  const canvas = h('canvas', { 'aria-label': 'Annotation canvas' });
  const ctx = canvas.getContext('2d');
  const stage = h('div', { class: 'stage' }, canvas);
  const ph = h('p', { class: 'ph' }, 'Open a screenshot to start annotating.');

  const msg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const info = h('p', { class: 'hint' });

  const TOOLS = [
    ['arrow', 'Arrow', '<path d="M5 19 19 5M19 5h-7M19 5v7"/>'],
    ['rect', 'Box', '<rect x="4" y="5" width="16" height="14" rx="1.5"/>'],
    ['ellipse', 'Ellipse', '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>'],
    ['number', 'Number', '<circle cx="12" cy="12" r="8.5"/><path d="M10.5 10.5 12 9v6"/>'],
    ['text', 'Text', '<path d="M5 6h14M12 6v12M9 18h6"/>'],
    ['pen', 'Pen', '<path d="M4 20 3 15l9.5-9.5a2.1 2.1 0 0 1 3 3L6 18z"/>'],
  ];
  const toolWrap = h('div', { class: 'tools', role: 'group', 'aria-label': 'Annotation tool' });
  const toolButtons = TOOLS.map(([id, label, icon]) => {
    const b = h('button', {
      type: 'button', class: 'tool-btn' + (id === tool ? ' on' : ''), 'aria-pressed': id === tool ? 'true' : 'false',
      html: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icon}</svg><span>${label}</span>`,
    });
    b.addEventListener('click', () => {
      tool = id;
      toolButtons.forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
    });
    toolWrap.append(b);
    return b;
  });

  const swWrap = h('div', { class: 'tools', role: 'group', 'aria-label': 'Colour' });
  const swatches = COLORS.map(c => {
    const b = h('button', { type: 'button', class: 'sw' + (c === color ? ' on' : ''), style: { background: c }, 'aria-label': 'Colour ' + c });
    b.addEventListener('click', () => {
      color = c;
      swatches.forEach(x => x.classList.toggle('on', x === b));
    });
    swWrap.append(b);
    return b;
  });
  const colorInput = h('input', { type: 'color', value: color, 'aria-label': 'Custom colour' });
  colorInput.addEventListener('input', () => {
    color = colorInput.value;
    swatches.forEach(x => x.classList.remove('on'));
  });
  swWrap.append(colorInput);

  const widthRange = h('input', { type: 'range', min: '1', max: '12', value: String(lineW), step: '1', 'aria-label': 'Line thickness' });
  const widthOut = h('output', { class: 'mono' }, String(lineW));
  const sizeRange = h('input', { type: 'range', min: '10', max: '60', value: String(fontSize), step: '1', 'aria-label': 'Text size' });
  const sizeOut = h('output', { class: 'mono' }, String(fontSize));
  widthRange.addEventListener('input', () => { lineW = Number(widthRange.value); widthOut.textContent = widthRange.value; });
  sizeRange.addEventListener('input', () => { fontSize = Number(sizeRange.value); sizeOut.textContent = sizeRange.value; });

  const undoBtn = h('button', { type: 'button', class: 'btn gh sm', onclick: undo }, 'Undo');
  const redoBtn = h('button', { type: 'button', class: 'btn gh sm', onclick: redo }, 'Redo');
  const clearBtn = h('button', { type: 'button', class: 'btn danger sm', onclick: clearAll }, 'Clear marks');
  const formatSel = h('select', { style: { maxWidth: '130px' } },
    h('option', { value: 'image/png' }, 'PNG'), h('option', { value: 'image/jpeg' }, 'JPG'));
  const saveBtn = h('button', { type: 'button', class: 'btn', disabled: true, onclick: save }, 'Download image');
  const outMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });

  root.append(
    h('div', { class: 'split' },
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '1. Screenshot'),
          dropzone({
            label: 'Choose screenshot', hint: 'or drop it here, or paste with Ctrl+V',
            accept: 'image/png,image/jpeg,image/webp', onFiles: files => useFile(files[0]),
          }),
          info,
          msg,
          h('p', { class: 'hint', style: { marginTop: '10px' } }, 'PNG, JPG or WebP up to 30 MB. The file is never uploaded.'),
        ),
        h('div', { class: 'panel' },
          h('h2', {}, '2. Tools'),
          toolWrap,
          h('h3', {}, 'Colour'), swWrap,
          h('div', { class: 'row', style: { marginTop: '10px' } },
            h('div', { class: 'grow' }, h('label', {}, 'Thickness'), widthRange),
            h('span', { class: 'hint' }, widthOut),
          ),
          h('div', { class: 'row' },
            h('div', { class: 'grow' }, h('label', {}, 'Text size'), sizeRange),
            h('span', { class: 'hint' }, sizeOut),
          ),
          h('div', { class: 'row', style: { marginTop: '12px' } }, undoBtn, redoBtn, clearBtn),
          h('p', { class: 'hint', style: { marginTop: '10px' } }, 'Keyboard: Ctrl+Z undo, Ctrl+Shift+Z redo. Numbers increase automatically; “Clear marks” restarts them.'),
        ),
      ),
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '3. Canvas'),
          stage, ph,
          h('div', { class: 'row', style: { marginTop: '12px' } },
            formatSel, saveBtn,
          ),
          outMsg,
        ),
      ),
    ),
  );

  /* ---------------------------------------------------------------- loading */

  async function useFile(file) {
    try {
      const loaded = await loadImage(file);
      src = loaded;
      scale = Math.min(1, PREVIEW_MAX / Math.max(loaded.width, loaded.height));
      unit = Math.max(1, loaded.width / 1000);
      objects = []; redoStack = []; draft = null; counter = 0;
      sizeCanvas();
      ph.hidden = true;
      saveBtn.disabled = false;
      info.textContent = `${file.name} · ${fmtBytes(file.size)} · ${loaded.width} × ${loaded.height}`;
      status(msg, 'Screenshot loaded. Pick a tool and draw on the canvas.', 'ok');
      paint();
    } catch (e) {
      status(msg, e.message || String(e), 'err');
    }
  }

  function sizeCanvas() {
    if (!src) return;
    canvas.width = Math.max(1, Math.round(src.width * scale));
    canvas.height = Math.max(1, Math.round(src.height * scale));
    if (!canvas.isConnected) {
      if (ph.parentNode) ph.parentNode.insertBefore(canvas, ph);
    }
  }

  /* ---------------------------------------------------------------- painting */

  function paint() {
    if (!src) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(src.image, 0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.scale(unit, unit);                       // draw in "design units"
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    objects.forEach(o => drawObject(ctx, o));
    if (draft) drawObject(ctx, draft);
  }

  /* Draw one annotation onto `g`. The caller has already applied the
     unit transform, so coordinates and sizes here are design units. */
  function drawObject(g, o) {
    const lw = Math.max(0.3, o.width ?? lineW);
    g.strokeStyle = o.color;
    g.fillStyle = o.color;
    g.lineWidth = lw;
    if (o.type === 'pen') {
      if (o.points.length < 2) {
        g.beginPath();
        g.arc(o.points[0][0], o.points[0][1], lw / 2, 0, Math.PI * 2);
        g.fill();
        return;
      }
      g.beginPath();
      g.moveTo(o.points[0][0], o.points[0][1]);
      for (let i = 1; i < o.points.length; i++) g.lineTo(o.points[i][0], o.points[i][1]);
      g.stroke();
      return;
    }
    if (o.type === 'rect') {
      g.strokeRect(o.x0, o.y0, o.x1 - o.x0, o.y1 - o.y0);
      return;
    }
    if (o.type === 'ellipse') {
      const cx = (o.x0 + o.x1) / 2, cy = (o.y0 + o.y1) / 2;
      g.beginPath();
      g.ellipse(cx, cy, Math.abs(o.x1 - o.x0) / 2, Math.abs(o.y1 - o.y0) / 2, 0, 0, Math.PI * 2);
      g.stroke();
      return;
    }
    if (o.type === 'arrow') {
      const ang = Math.atan2(o.y1 - o.y0, o.x1 - o.x0);
      const head = Math.max(lw * 3, 8);
      g.beginPath();
      g.moveTo(o.x0, o.y0);
      g.lineTo(o.x1, o.y1);
      g.stroke();
      g.beginPath();
      g.moveTo(o.x1, o.y1);
      g.lineTo(o.x1 - head * Math.cos(ang - 0.42), o.y1 - head * Math.sin(ang - 0.42));
      g.lineTo(o.x1 - head * Math.cos(ang + 0.42), o.y1 - head * Math.sin(ang + 0.42));
      g.closePath();
      g.fill();
      return;
    }
    if (o.type === 'number') {
      const r = Math.max(8, o.size * 0.62);
      g.beginPath();
      g.arc(o.x, o.y, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#ffffff';
      g.font = `700 ${r * 1.15}px "Segoe UI",system-ui,sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(String(o.n), o.x, o.y + r * 0.05);
      g.textAlign = 'start';
      g.textBaseline = 'alphabetic';
      return;
    }
    if (o.type === 'text') {
      g.font = `700 ${o.size}px "Segoe UI",system-ui,sans-serif`;
      const pad = o.size * 0.28;
      const metrics = g.measureText(o.text);
      const wd = metrics.width + pad * 2;
      const ht = o.size * 1.32;
      g.save();
      g.fillStyle = 'rgba(255,255,255,.92)';
      g.beginPath();
      const rr = Math.min(6, ht / 3);
      const x = o.x, y = o.y - ht + pad, w2 = wd, h2 = ht;
      g.moveTo(x + rr, y);
      g.arcTo(x + w2, y, x + w2, y + h2, rr);
      g.arcTo(x + w2, y + h2, x, y + h2, rr);
      g.arcTo(x, y + h2, x, y, rr);
      g.arcTo(x, y, x + w2, y, rr);
      g.fill();
      g.fillStyle = o.color;
      g.textBaseline = 'alphabetic';
      g.fillText(o.text, o.x + pad, o.y);
      g.restore();
    }
  }

  /* ---------------------------------------------------------------- pointer */

  function toImage(e) {
    const rect = canvas.getBoundingClientRect();
    const sx = (e.clientX - rect.left) * (canvas.width / rect.width);
    const sy = (e.clientY - rect.top) * (canvas.height / rect.height);
    return [sx / scale / unit, sy / scale / unit];   // design units
  }

  canvas.addEventListener('pointerdown', e => {
    if (!src) return;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or cancelled pointer */ }
    const p = toImage(e);
    if (tool === 'pen') {
      draft = { type: 'pen', points: [p], color, width: lineW };
      paint();
      return;
    }
    if (tool === 'number') {
      objects.push({ type: 'number', x: p[0], y: p[1], n: ++counter, color, size: fontSize === 22 ? 26 : fontSize });
      paint();
      return;
    }
    if (tool === 'text') {
      askText({ title: 'Add a note', label: 'Text on the screenshot', placeholder: 'What should it say?', value: '' })
        .then(text => {
          if (text == null || !text.trim()) return;
          objects.push({ type: 'text', x: p[0], y: p[1], text: text.trim().slice(0, 200), color, size: fontSize });
          paint();
        });
      return;
    }
    dragStart = p;
    draft = { type: tool, x0: p[0], y0: p[1], x1: p[0], y1: p[1], color, width: lineW };
    paint();
  });

  canvas.addEventListener('pointermove', e => {
    if (!draft || !src) return;
    const p = toImage(e);
    if (draft.type === 'pen') draft.points.push(p);
    else {
      if (e.shiftKey && (draft.type === 'rect' || draft.type === 'ellipse' || draft.type === 'arrow')) {
        const d = Math.max(Math.abs(p[0] - draft.x0), Math.abs(p[1] - draft.y0));
        draft.x1 = draft.x0 + Math.sign(p[0] - draft.x0) * d;
        draft.y1 = draft.y0 + Math.sign(p[1] - draft.y0) * d;
      } else { draft.x1 = p[0]; draft.y1 = p[1]; }
    }
    paint();
  });

  const finish = () => {
    if (!draft) return;
    const d = draft;
    draft = null;
    if (d.type !== 'pen') {
      const far = Math.hypot(d.x1 - d.x0, d.y1 - d.y0) > 3;
      if (!far) { paint(); dragStart = null; return; }
    } else if (d.points.length < 2) {
      paint(); return;
    }
    objects.push(d);
    redoStack = [];
    dragStart = null;
    paint();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);

  /* paste a screenshot straight from the clipboard */
  const onPaste = e => {
    const item = Array.from(e.clipboardData?.items || []).find(i => i.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (file) { e.preventDefault(); useFile(file); }
  };
  document.addEventListener('paste', onPaste);

  const onKey = e => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    if (e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  };
  document.addEventListener('keydown', onKey);

  /* ---------------------------------------------------------------- actions */

  function undo() {
    if (!objects.length) return;
    redoStack.push(objects.pop());
    paint();
  }
  function redo() {
    if (!redoStack.length) return;
    objects.push(redoStack.pop());
    paint();
  }
  function clearAll() {
    objects = []; redoStack = []; draft = null; counter = 0;
    paint();
    if (src) status(outMsg, 'All marks removed. The screenshot itself is unchanged.', 'ok');
  }

  async function save() {
    if (!src) return;
    const type = formatSel.value;
    try {
      const out = makeCanvas(src.width, src.height);
      const octx = out.getContext('2d');
      octx.drawImage(src.image, 0, 0, src.width, src.height);
      /* replay annotations at full resolution */
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.scale(unit, unit);
      octx.lineCap = 'round'; octx.lineJoin = 'round';
      objects.forEach(o => drawObject(octx, o));
      let final = out;
      if (type === 'image/jpeg') final = flatten(out, '#ffffff');
      const blob = await canvasBlob(final, type, 0.92);
      const name = safeName(src.file.name, extFor(type)).replace(/(\.[a-z]+)$/, '-annotated$1');
      downloadBlob(blob, name);
      status(outMsg, `Saved ${name} at ${src.width} × ${src.height} (${fmtBytes(blob.size)}).`, 'ok');
    } catch (e) {
      status(outMsg, 'Could not save the image: ' + (e.message || e), 'err');
    }
  }

  /* ---------------------------------------------------------------- init */

  stage.innerHTML = '';
  stage.append(ph);
  saveBtn.disabled = true;
  return () => {
    document.removeEventListener('paste', onPaste);
    document.removeEventListener('keydown', onKey);
  };
}
