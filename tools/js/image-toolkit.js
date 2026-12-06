/* image-toolkit.js — convert, compress, resize, crop, batch and inspect images.
   All work happens on <canvas> in this tab; the File object never leaves the browser. */

import {
  h, $, status, fmtBytes, num, downloadBlob, canvasBlob, loadImage, makeCanvas,
  imageToCanvas, flatten, dropzone, safeName, extFor, clamp, WEBP_OK, fmtDate, gcd, ensureJSZip,
} from './core.js';

const PREVIEW_MAX = 1400;          // preview canvas long edge (keeps big photos fast)

export function render(root) {
  let src = null;                  // { file, image, width, height, type }
  let mode = 'convert';
  let previewScale = 1;
  let crop = null;                 // { x, y, w, h } in SOURCE pixels
  let compressResult = null;       // { blob, name, before, after }
  let batchFiles = [];             // [{ file, status, out }]

  /* ---------------------------------------------------------------- shell */

  const srcInfo = h('div', { class: 'hint' });
  const srcMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const picker = dropzone({
    label: 'Choose image',
    hint: 'or drop it here · PNG, JPG, WebP, GIF, AVIF · up to 30 MB',
    accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp',
    onFiles: files => useFile(files[0]),
  });

  const clearBtn = h('button', { type: 'button', class: 'btn gh sm', onclick: reset, hidden: true }, 'Remove image');

  const previewCanvas = h('canvas', { 'aria-label': 'Image preview' });
  const previewPh = h('p', { class: 'ph' }, 'Your image appears here.');
  const cropBox = h('div', { class: 'cropbox', hidden: true },
    h('span', { class: 'hd nw', 'data-h': 'nw' }), h('span', { class: 'hd ne', 'data-h': 'ne' }),
    h('span', { class: 'hd sw', 'data-h': 'sw' }), h('span', { class: 'hd se', 'data-h': 'se' }),
  );
  const cropWrap = h('div', { class: 'cropwrap' }, previewCanvas, cropBox);
  const previewPane = h('div', { class: 'preview' }, previewPh);
  const previewMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const resultBox = h('div', { hidden: true });

  /* mode switch */
  const modes = [
    ['convert', 'Convert'], ['compress', 'Compress'], ['resize', 'Resize'],
    ['crop', 'Crop'], ['batch', 'Batch'], ['info', 'Info'],
  ];
  const seg = h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Image job' });
  const segButtons = modes.map(([id, label]) => {
    const b = h('button', {
      type: 'button', class: 'seg-b' + (id === mode ? ' on' : ''), role: 'tab',
      'aria-selected': id === mode ? 'true' : 'false', 'data-mode': id,
    }, label);
    b.addEventListener('click', () => setMode(id));
    seg.append(b);
    return b;
  });

  /* ---------------------------------------------------------------- options */

  /* --- convert --- */
  const cvFormat = h('select', {}, [
    h('option', { value: 'image/png' }, 'PNG — lossless, keeps transparency'),
    h('option', { value: 'image/jpeg' }, 'JPG — small photos, no transparency'),
    h('option', { value: 'image/webp' }, 'WebP — smallest modern format'),
  ]);
  if (!WEBP_OK) cvFormat.querySelector('option[value="image/webp"]').disabled = true;
  const cvQuality = h('input', { type: 'range', min: '40', max: '100', value: '90', step: '1' });
  const cvQualityOut = h('output', { class: 'mono' }, '90%');
  const cvBg = h('input', { type: 'color', value: '#ffffff' });
  const cvBgRow = h('div', { class: 'field', hidden: true },
    h('label', {}, 'Background behind transparency'),
    h('div', { class: 'row' }, cvBg, h('span', { class: 'hint' }, 'JPG cannot store transparency, so it is filled with this colour.')),
  );
  const cvBtn = h('button', { type: 'button', class: 'btn block', onclick: doConvert }, 'Convert & download');
  const cvMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });

  const optConvert = h('div', {},
    h('div', { class: 'field' }, h('label', { for: 'cvFormat' }, 'Output format'), cvFormat),
    h('div', { class: 'field', id: 'cvQualField' },
      h('div', { class: 'row' }, h('label', { for: 'cvQual', style: { margin: '0', flex: '1' } }, 'Quality'), cvQualityOut),
      cvQuality,
    ),
    cvBgRow, cvBtn, cvMsg,
    h('p', { class: 'hint', style: { marginTop: '10px' } }, 'Conversion re-draws the pixels at the original size. Text and transparency keep their quality in PNG and WebP.'),
  );
  cvQuality.addEventListener('input', () => { cvQualityOut.textContent = cvQuality.value + '%'; });
  cvFormat.addEventListener('change', syncConvertFields);
  function syncConvertFields() {
    const t = cvFormat.value;
    cvQuality.closest('.field').hidden = t === 'image/png';
    cvBgRow.hidden = t !== 'image/jpeg';
  }

  /* --- compress --- */
  const cpFormat = h('select', {},
    h('option', { value: 'image/webp' }, WEBP_OK ? 'WebP — usually smallest' : 'WebP (not supported in this browser)'),
    h('option', { value: 'image/jpeg' }, 'JPG — widest compatibility'),
  );
  if (!WEBP_OK) cpFormat.value = 'image/jpeg';
  const cpQuality = h('input', { type: 'range', min: '30', max: '95', value: '75', step: '1' });
  const cpQualityOut = h('output', { class: 'mono' }, '75%');
  const cpMaxW = h('input', { type: 'number', min: '0', max: '12000', step: '10', value: '0', 'aria-label': 'Maximum width in pixels' });
  const cpBtn = h('button', { type: 'button', class: 'btn block', onclick: doCompress }, 'Compress now');
  const cpMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const cpStats = h('div', { hidden: true });

  const optCompress = h('div', {},
    h('div', { class: 'field' }, h('label', { for: 'cpFormat' }, 'Save as'), cpFormat),
    h('div', { class: 'field' },
      h('div', { class: 'row' }, h('label', { style: { margin: '0', flex: '1' } }, 'Quality'), cpQualityOut),
      cpQuality,
    ),
    h('div', { class: 'field' },
      h('label', { for: 'cpMaxW' }, 'Maximum width (px, 0 = keep original)'),
      cpMaxW,
    ),
    cpBtn, cpMsg, cpStats,
    h('p', { class: 'hint', style: { marginTop: '10px' } }, 'Compression re-encodes the image. Lower quality means a smaller file; check the preview before using it in print.'),
  );
  cpQuality.addEventListener('input', () => { cpQualityOut.textContent = cpQuality.value + '%'; });

  /* --- resize --- */
  const rsUnit = h('div', { class: 'seg', role: 'group', 'aria-label': 'Resize unit' });
  const rsUnitPx = h('button', { type: 'button', class: 'seg-b on' }, 'Pixels');
  const rsUnitPc = h('button', { type: 'button', class: 'seg-b' }, 'Percent');
  rsUnit.append(rsUnitPx, rsUnitPc);
  const rsW = h('input', { type: 'number', min: '1', max: '20000', step: '1', 'aria-label': 'Width in pixels' });
  const rsH = h('input', { type: 'number', min: '1', max: '20000', step: '1', 'aria-label': 'Height in pixels' });
  const rsLock = h('input', { type: 'checkbox', checked: true });
  const rsPercent = h('input', { type: 'range', min: '5', max: '200', step: '1', value: '50' });
  const rsPercentOut = h('output', { class: 'mono' }, '50%');
  const rsPxFields = h('div', { class: 'field' },
    h('div', { class: 'row' }, h('div', { class: 'grow' }, h('label', {}, 'Width (px)'), rsW),
      h('div', { class: 'grow' }, h('label', {}, 'Height (px)'), rsH)),
    h('label', { class: 'check', style: { marginTop: '8px' } }, rsLock, h('span', {}, 'Keep the aspect ratio')),
  );
  const rsPcFields = h('div', { class: 'field', hidden: true },
    h('div', { class: 'row' }, h('label', { style: { margin: '0', flex: '1' } }, 'Scale'), rsPercentOut),
    rsPercent,
  );
  const rsBtn = h('button', { type: 'button', class: 'btn block', onclick: doResize }, 'Resize & download');
  const rsMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });

  const optResize = h('div', {},
    h('div', { class: 'field' }, h('label', {}, 'Resize by'), rsUnit),
    rsPxFields, rsPcFields, rsBtn, rsMsg,
    h('p', { class: 'hint', style: { marginTop: '10px' } }, 'The output keeps the source format (PNG stays PNG, JPG stays JPG). Enlarging cannot add detail.'),
  );

  /* --- crop --- */
  const crAspect = h('select', {},
    h('option', { value: '0' }, 'Free'),
    h('option', { value: '1' }, 'Square (1:1)'),
    h('option', { value: '1.3333' }, 'Landscape (4:3)'),
    h('option', { value: '1.7778' }, 'Widescreen (16:9)'),
    h('option', { value: '1.5' }, 'Photo (3:2)'),
    h('option', { value: '0.8' }, 'Portrait (4:5)'),
  );
  const crRead = h('p', { class: 'hint mono' }, '—');
  const crReset = h('button', { type: 'button', class: 'btn gh sm', onclick: resetCrop }, 'Reset box');
  const crBtn = h('button', { type: 'button', class: 'btn block', onclick: doCrop }, 'Crop & download');
  const crMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const optCrop = h('div', {},
    h('div', { class: 'field' }, h('label', {}, 'Aspect ratio'), crAspect),
    h('div', { class: 'field' }, h('div', { class: 'row' }, crReset), crRead),
    crBtn, crMsg,
    h('p', { class: 'hint', style: { marginTop: '10px' } }, 'Drag the box to move it, or pull a corner to resize. The crop is applied at full resolution.'),
  );
  crAspect.addEventListener('change', () => {
    if (!src) return;
    const a = parseFloat(crAspect.value);
    if (a > 0 && crop) {
      let w = crop.w, hh = w / a;
      if (hh > src.height) { hh = src.height; w = hh * a; }
      crop = fitRect({ x: crop.x, y: crop.y, w, h: hh });
      drawCrop();
    }
  });

  /* --- batch --- */
  const btList = h('ul', { class: 'filelist' });
  const btFormat = h('select', {},
    h('option', { value: 'image/webp' }, 'WebP'),
    h('option', { value: 'image/jpeg' }, 'JPG'),
    h('option', { value: 'image/png' }, 'PNG'),
  );
  if (!WEBP_OK) btFormat.value = 'image/jpeg';
  const btQuality = h('input', { type: 'range', min: '30', max: '95', value: '80', step: '1' });
  const btQualityOut = h('output', { class: 'mono' }, '80%');
  const btMaxW = h('input', { type: 'number', min: '0', max: '12000', step: '10', value: '0', 'aria-label': 'Maximum width in pixels' });
  const btBtn = h('button', { type: 'button', class: 'btn block', onclick: doBatch }, 'Process images');
  const btZip = h('button', { type: 'button', class: 'btn gh block', hidden: true, onclick: downloadZip }, 'Download all as ZIP');
  const btMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const btPicker = dropzone({
    label: 'Add images', hint: 'choose several files or drop them here',
    accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp', multiple: true,
    onFiles: files => { batchFiles = batchFiles.concat(files.map(f => ({ file: f, state: 'ready', out: null }))); btZip.hidden = true; renderBatchList(); },
  });
  const btClear = h('button', { type: 'button', class: 'btn gh sm', onclick: () => { batchFiles = []; btZip.hidden = true; renderBatchList(); } }, 'Clear list');
  const btStats = h('div', { hidden: true });
  const optBatch = h('div', {},
    btPicker,
    h('div', { class: 'row', style: { marginTop: '10px' } }, btClear),
    btList,
    h('div', { class: 'row', style: { marginTop: '12px' } },
      h('div', { class: 'grow' }, h('label', {}, 'Format'), btFormat),
      h('div', { class: 'grow' }, h('label', {}, 'Max width'), btMaxW),
    ),
    h('div', { class: 'field' },
      h('div', { class: 'row' }, h('label', { style: { margin: '0', flex: '1' } }, 'Quality'), btQualityOut),
      btQuality,
    ),
    btBtn, btZip, btStats, btMsg,
    h('p', { class: 'hint', style: { marginTop: '10px' } }, 'Files are processed one at a time so the page stays responsive. The ZIP is built in the browser with the JSZip library.'),
  );
  btQuality.addEventListener('input', () => { btQualityOut.textContent = btQuality.value + '%'; });

  /* --- info --- */
  const infoBody = h('div');
  const optInfo = h('div', {}, infoBody);

  const optSections = { convert: optConvert, compress: optCompress, resize: optResize, crop: optCrop, batch: optBatch, info: optInfo };
  const optPane = h('div', {}, Object.values(optSections));

  /* ---------------------------------------------------------------- layout */

  root.append(
    h('div', { class: 'split' },
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '1. Image'),
          picker, srcInfo,
          h('div', { class: 'row', style: { marginTop: '10px' } }, clearBtn),
          srcMsg,
        ),
        h('div', { class: 'panel' },
          h('h2', {}, '2. What to do'),
          h('div', { style: { marginBottom: '12px' } }, seg),
          optPane,
        ),
      ),
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '3. Preview'),
          previewPane, previewMsg, resultBox,
        ),
      ),
    ),
  );

  /* ---------------------------------------------------------------- source */

  async function useFile(file) {
    srcMsg.hidden = true;
    try {
      previewMsg.hidden = true;
      const loaded = await loadImage(file);
      src = loaded;
      compressResult = null;
      resultBox.hidden = true;
      clearBtn.hidden = false;
      srcInfo.textContent = `${file.name} · ${fmtBytes(file.size)} · ${loaded.width} × ${loaded.height}`;
      drawPreview();
      resetCrop();
      fillInfo();
      syncFieldsFromSource();
      if (mode === 'batch') setMode('convert');
      status(srcMsg, 'Image loaded. Choose a job on the right.', 'ok');
    } catch (e) {
      status(srcMsg, e.message || String(e), 'err');
    }
  }

  function reset() {
    src = null; crop = null; compressResult = null;
    srcInfo.textContent = '';
    clearBtn.hidden = true;
    srcMsg.hidden = true;
    previewCanvas.remove();
    previewPane.append(previewPh);
    previewPh.hidden = false;
    previewMsg.hidden = true;
    resultBox.hidden = true;
    infoBody.innerHTML = '';
    crRead.textContent = '—';
  }

  function drawPreview() {
    if (!src) return;
    previewScale = Math.min(1, PREVIEW_MAX / Math.max(src.width, src.height));
    const w = Math.max(1, Math.round(src.width * previewScale));
    const hh = Math.max(1, Math.round(src.height * previewScale));
    previewCanvas.width = w;
    previewCanvas.height = hh;
    const ctx = previewCanvas.getContext('2d');
    ctx.clearRect(0, 0, w, hh);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src.image, 0, 0, w, hh);
    previewPh.hidden = true;
    if (!previewCanvas.isConnected) { previewPane.innerHTML = ''; previewPane.append(cropWrap); }
    if (mode === 'crop') drawCrop();
  }

  function syncFieldsFromSource() {
    if (!src) return;
    rsW.value = src.width;
    rsH.value = src.height;
    cvFormat.value = src.type === 'image/png' || src.type === 'image/gif' ? 'image/png' : 'image/jpeg';
    syncConvertFields();
  }

  /* ---------------------------------------------------------------- crop box */

  function fitRect(r) {
    if (!src) return r;
    const w = clamp(r.w, 8, src.width);
    const hh = clamp(r.h, 8, src.height);
    return { x: clamp(r.x, 0, src.width - w), y: clamp(r.y, 0, src.height - hh), w, h: hh };
  }

  function resetCrop() {
    if (!src) return;
    crop = { x: 0, y: 0, w: src.width, h: src.height };
    drawCrop();
  }

  function drawCrop() {
    if (!src || !crop || mode !== 'crop') { cropBox.hidden = true; return; }
    cropBox.hidden = false;
    /* Percentages keep the box aligned with the canvas even when CSS scales it. */
    cropBox.style.left = (crop.x / src.width * 100) + '%';
    cropBox.style.top = (crop.y / src.height * 100) + '%';
    cropBox.style.width = (crop.w / src.width * 100) + '%';
    cropBox.style.height = (crop.h / src.height * 100) + '%';
    crRead.textContent = `${Math.round(crop.x)}, ${Math.round(crop.y)} · ${Math.round(crop.w)} × ${Math.round(crop.h)} px`;
  }

  /** CSS pixels per source pixel, measured from the rendered canvas. */
  function displayScale() {
    const rect = previewCanvas.getBoundingClientRect();
    const w = rect.width || previewCanvas.width;
    return previewCanvas.width ? w / previewCanvas.width : 1;
  }

  /* pointer dragging: move the box or resize from a corner */
  let drag = null;
  cropBox.addEventListener('pointerdown', e => {
    if (!src || !crop) return;
    const handle = e.target.dataset.h || 'move';
    drag = { handle, sx: e.clientX, sy: e.clientY, start: { ...crop } };
    try { cropBox.setPointerCapture(e.pointerId); } catch (err) { /* synthetic or cancelled pointer */ }
    e.preventDefault();
  });
  cropBox.addEventListener('pointermove', e => {
    if (!drag || !src) return;
    const s = displayScale() || 1;
    const dx = (e.clientX - drag.sx) / s;
    const dy = (e.clientY - drag.sy) / s;
    const st = drag.start;
    let r = { ...st };
    if (drag.handle === 'move') { r.x = st.x + dx; r.y = st.y + dy; }
    else {
      if (drag.handle.includes('w')) { const nx = clamp(st.x + dx, 0, st.x + st.w - 8); r.x = nx; r.w = st.x + st.w - nx; }
      if (drag.handle.includes('e')) { r.w = clamp(st.w + dx, 8, src.width - st.x); }
      if (drag.handle.includes('n')) { const ny = clamp(st.y + dy, 0, st.y + st.h - 8); r.y = ny; r.h = st.y + st.h - ny; }
      if (drag.handle.includes('s')) { r.h = clamp(st.h + dy, 8, src.height - st.y); }
      const a = parseFloat(crAspect.value);
      if (a > 0) {
        if (drag.handle.includes('w') || drag.handle.includes('e')) { r.h = clamp(r.w / a, 8, src.height - r.y); if (drag.handle.includes('n')) r.y = clamp(st.y + st.h - r.h, 0, src.height - r.h); }
        else { r.w = clamp(r.h * a, 8, src.width - r.x); }
      }
    }
    crop = fitRect(r);
    drawCrop();
  });
  const endDrag = () => { drag = null; };
  cropBox.addEventListener('pointerup', endDrag);
  cropBox.addEventListener('pointercancel', endDrag);

  /* ---------------------------------------------------------------- mode */

  function setMode(id) {
    mode = id;
    segButtons.forEach(b => {
      const on = b.dataset.mode === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    Object.entries(optSections).forEach(([k, el]) => { el.hidden = k !== id; });
    cropBox.hidden = id !== 'crop';
    if (id === 'crop' && src) {
      if (!previewCanvas.isConnected) drawPreview();
      if (!crop) resetCrop(); else drawCrop();
    }
    if (id !== 'crop' && src && !previewCanvas.isConnected) drawPreview();
    resultBox.hidden = id !== 'compress' || !compressResult;
    if (id === 'info') fillInfo();
  }

  /* ---------------------------------------------------------------- actions */

  async function doConvert() {
    if (!src) return status(cvMsg, 'Choose an image first.', 'err');
    const type = cvFormat.value;
    status(cvMsg, 'Converting…', 'info');
    try {
      let canvas = imageToCanvas(src, src.width, src.height);
      if (type === 'image/jpeg') canvas = flatten(canvas, cvBg.value);
      const q = Number(cvQuality.value) / 100;
      const blob = await canvasBlob(canvas, type, q);
      const name = safeName(src.file.name, extFor(type));
      downloadBlob(blob, name);
      const delta = blob.size - src.file.size;
      status(cvMsg, `Saved ${name} (${fmtBytes(blob.size)}) at ${canvas.width} × ${canvas.height}.` +
        (delta < 0 ? ` ${fmtBytes(-delta)} smaller than the original.` : ''), 'ok');
    } catch (e) {
      status(cvMsg, 'Conversion failed: ' + (e.message || e) + (type === 'image/webp' ? ' This browser cannot create WebP files.' : ''), 'err');
    }
  }

  async function doCompress() {
    if (!src) return status(cpMsg, 'Choose an image first.', 'err');
    const type = cpFormat.value;
    const maxW = Math.max(0, Number(cpMaxW.value) || 0);
    status(cpMsg, 'Compressing…', 'info');
    try {
      const scale = maxW && maxW < src.width ? maxW / src.width : 1;
      const w = Math.max(1, Math.round(src.width * scale));
      const hh = Math.max(1, Math.round(src.height * scale));
      let canvas = imageToCanvas(src, w, hh);
      if (type === 'image/jpeg') canvas = flatten(canvas, '#ffffff');
      const blob = await canvasBlob(canvas, type, Number(cpQuality.value) / 100);
      compressResult = { blob, name: safeName(src.file.name, extFor(type)), before: src.file.size, after: blob.size };
      const saved = src.file.size - blob.size;
      cpStats.hidden = false;
      cpStats.innerHTML = '';
      cpStats.append(h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, fmtBytes(src.file.size)), h('small', {}, 'Before')),
        h('div', { class: 'stat' }, h('b', {}, fmtBytes(blob.size)), h('small', {}, 'After')),
        h('div', { class: 'stat' }, h('b', {}, saved > 0 ? Math.round(saved / src.file.size * 100) + '%' : '0%'), h('small', {}, 'Saved')),
        h('div', { class: 'stat' }, h('b', {}, w + '×' + hh), h('small', {}, 'Pixels')),
      ));
      const bigger = saved <= 0;
      status(cpMsg, bigger
        ? 'This image is already about as small as it gets in that format — try WebP or lower the quality.'
        : `Compressed to ${fmtBytes(blob.size)} (${fmtBytes(saved)} smaller). Check the preview, then download.`,
        bigger ? 'wa' : 'ok');
      resultBox.hidden = false;
      resultBox.innerHTML = '';
      resultBox.append(
        h('h2', { style: { marginTop: '14px' } }, 'Result preview'),
        h('div', { class: 'preview' }, canvas),
        h('div', { style: { marginTop: '10px' } },
          h('button', { type: 'button', class: 'btn', onclick: () => downloadBlob(compressResult.blob, compressResult.name) }, 'Download compressed file'),
        ),
      );
    } catch (e) {
      status(cpMsg, 'Compression failed: ' + (e.message || e), 'err');
    }
  }

  function doResize() {
    if (!src) return status(rsMsg, 'Choose an image first.', 'err');
    const byPercent = rsUnitPc.classList.contains('on');
    let w, hh;
    if (byPercent) {
      const p = clamp(Number(rsPercent.value) || 100, 1, 400);
      w = Math.round(src.width * p / 100);
      hh = Math.round(src.height * p / 100);
    } else {
      w = Math.round(Number(rsW.value) || 0);
      hh = Math.round(Number(rsH.value) || 0);
    }
    if (!(w > 0 && hh > 0)) return status(rsMsg, 'Enter a width and height greater than zero.', 'err');
    if (w * hh > 100e6) return status(rsMsg, 'That output is over 100 MP. Choose smaller dimensions.', 'err');
    try {
      const canvas = imageToCanvas(src, w, hh);
      const type = src.type === 'image/png' || src.type === 'image/gif' ? 'image/png' : (src.type === 'image/webp' ? 'image/webp' : 'image/jpeg');
      const out = type === 'image/jpeg' ? flatten(canvas, '#ffffff') : canvas;
      out.toBlob(blob => {
        if (!blob) return status(rsMsg, 'This browser could not create the file.', 'err');
        const name = safeName(src.file.name, extFor(type));
        downloadBlob(blob, name);
        status(rsMsg, `Saved ${name} at ${w} × ${hh} (${fmtBytes(blob.size)}).`, 'ok');
      }, type, 0.92);
    } catch (e) {
      status(rsMsg, 'Resize failed: ' + (e.message || e), 'err');
    }
  }

  async function doCrop() {
    if (!src) return status(crMsg, 'Choose an image first.', 'err');
    if (!crop || crop.w < 8 || crop.h < 8) return status(crMsg, 'Make the crop box bigger first.', 'err');
    status(crMsg, 'Cropping…', 'info');
    try {
      const canvas = imageToCanvas(src, Math.round(crop.w), Math.round(crop.h),
        Math.round(crop.x), Math.round(crop.y), Math.round(crop.w), Math.round(crop.h));
      const type = src.type === 'image/jpeg' ? 'image/jpeg' : (src.type === 'image/webp' && WEBP_OK ? 'image/webp' : 'image/png');
      const out = type === 'image/jpeg' ? flatten(canvas, '#ffffff') : canvas;
      const blob = await canvasBlob(out, type, 0.92);
      const name = safeName(src.file.name, extFor(type)).replace(/(\.[a-z]+)$/, '-crop$1');
      downloadBlob(blob, name);
      status(crMsg, `Saved ${name} (${out.width} × ${out.height}, ${fmtBytes(blob.size)}).`, 'ok');
    } catch (e) {
      status(crMsg, 'Crop failed: ' + (e.message || e), 'err');
    }
  }

  function renderBatchList() {
    btList.innerHTML = '';
    if (!batchFiles.length) {
      btList.append(h('li', { class: 'hint', style: { padding: '10px' } }, 'No images added yet.'));
      return;
    }
    batchFiles.forEach((item, i) => {
      btList.append(h('li', {},
        h('span', { class: 'nm', title: item.file.name }, item.file.name),
        h('span', { class: 'sz' }, item.out ? fmtBytes(item.out.blob.size) : fmtBytes(item.file.size)),
        h('span', { class: 'st ' + (item.state === 'done' ? 'ok' : item.state === 'error' ? 'err' : '') },
          item.state === 'done' ? 'done' : item.state === 'error' ? 'failed' : item.state === 'working' ? '…' : 'ready'),
        h('button', {
          type: 'button', class: 'btn gh sm', 'aria-label': 'Remove ' + item.file.name,
          onclick: () => { batchFiles.splice(i, 1); btZip.hidden = true; renderBatchList(); },
        }, '×'),
      ));
    });
  }
  renderBatchList();

  async function doBatch() {
    if (!batchFiles.length) return status(btMsg, 'Add at least one image.', 'err');
    const type = btFormat.value;
    const quality = Number(btQuality.value) / 100;
    const maxW = Math.max(0, Number(btMaxW.value) || 0);
    btZip.hidden = true;
    btStats.hidden = true;
    let done = 0, failed = 0, before = 0, after = 0;
    for (const item of batchFiles) {
      item.state = 'working'; item.out = null;
      renderBatchList();
      status(btMsg, `Processing ${done + failed + 1} of ${batchFiles.length}…`, 'info');
      await new Promise(r => setTimeout(r, 0));          // let the UI paint between files
      try {
        const loaded = await loadImage(item.file);
        const scale = maxW && maxW < loaded.width ? maxW / loaded.width : 1;
        const w = Math.max(1, Math.round(loaded.width * scale));
        const hh = Math.max(1, Math.round(loaded.height * scale));
        let canvas = imageToCanvas(loaded, w, hh);
        if (type === 'image/jpeg') canvas = flatten(canvas, '#ffffff');
        const blob = await canvasBlob(canvas, type, quality);
        const name = safeName(item.file.name, extFor(type));
        item.state = 'done';
        item.out = { blob, name };
        before += item.file.size; after += blob.size; done++;
      } catch (e) {
        item.state = 'error';
        item.error = e.message || String(e);
        failed++;
      }
      renderBatchList();
    }
    status(btMsg, `Finished: ${done} converted${failed ? `, ${failed} failed` : ''}.` +
      (done ? ` ${fmtBytes(before)} → ${fmtBytes(after)}.` : ''), failed ? 'wa' : 'ok');
    if (done) {
      btZip.hidden = false;
      btStats.hidden = false;
      btStats.innerHTML = '';
      btStats.append(h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, String(done)), h('small', {}, 'Converted')),
        h('div', { class: 'stat' }, h('b', {}, fmtBytes(before)), h('small', {}, 'Before')),
        h('div', { class: 'stat' }, h('b', {}, fmtBytes(after)), h('small', {}, 'After')),
        h('div', { class: 'stat' }, h('b', {}, before ? Math.round((before - after) / before * 100) + '%' : '0%'), h('small', {}, 'Saved')),
      ));
    }
  }

  async function downloadZip() {
    const ready = batchFiles.filter(x => x.out);
    if (!ready.length) return status(btMsg, 'Nothing to download yet.', 'err');
    status(btMsg, 'Building the ZIP…', 'info');
    try {
      const JSZip = await ensureJSZip();
      const zip = new JSZip();
      const used = new Set();
      ready.forEach(x => {
        let name = x.out.name;
        let n = 2;
        while (used.has(name)) name = x.out.name.replace(/(\.[a-z]+)$/, `-${n++}$1`);
        used.add(name);
        zip.file(name, x.out.blob);
      });
      const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      downloadBlob(blob, 'converted-images.zip');
      status(btMsg, `ZIP ready (${fmtBytes(blob.size)}) with ${ready.length} image(s).`, 'ok');
    } catch (e) {
      status(btMsg, 'ZIP could not be built (' + (e.message || e) + '). Use the download button on each file instead.', 'err');
      ready.forEach((x, i) => setTimeout(() => downloadBlob(x.out.blob, x.out.name), i * 400));
    }
  }

  function fillInfo() {
    infoBody.innerHTML = '';
    if (!src) { infoBody.append(h('p', { class: 'hint' }, 'Choose an image to see its details.')); return; }
    const f = src.file;
    const g = gcd(src.width, src.height);
    const rows = [
      ['File name', f.name],
      ['Format', (f.type || 'unknown').replace('image/', '').toUpperCase()],
      ['File size', `${fmtBytes(f.size)} (${num(f.size, 0)} bytes)`],
      ['Dimensions', `${src.width} × ${src.height} px`],
      ['Megapixels', (src.width * src.height / 1e6).toFixed(2) + ' MP'],
      ['Aspect ratio', src.width === src.height ? '1:1' : `${src.width / g}:${src.height / g}`],
      ['Orientation', src.width > src.height ? 'Landscape' : src.width < src.height ? 'Portrait' : 'Square'],
      ['Last modified', fmtDate(f.lastModified)],
      ['Transparency', src.type === 'image/png' || src.type === 'image/webp' || src.type === 'image/gif' ? 'Supported by this format' : 'Not supported by this format'],
    ];
    infoBody.append(
      h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
        h('tbody', {}, rows.map(([k, v]) => h('tr', {}, h('th', { scope: 'row', style: { width: '38%' } }, k), h('td', {}, v)))),
      )),
      h('p', { class: 'hint', style: { marginTop: '10px' } },
        'These are the facts the browser exposes for a local file. EXIF camera data, GPS position and embedded colour profiles are not read or sent anywhere. GIF images show their first frame when edited.'),
    );
  }

  /* unit switch for resize */
  rsUnitPx.addEventListener('click', () => {
    rsUnitPx.classList.add('on'); rsUnitPc.classList.remove('on');
    rsPxFields.hidden = false; rsPcFields.hidden = true;
  });
  rsUnitPc.addEventListener('click', () => {
    rsUnitPc.classList.add('on'); rsUnitPx.classList.remove('on');
    rsPxFields.hidden = true; rsPcFields.hidden = false;
  });
  rsW.addEventListener('input', () => {
    if (!src || !rsLock.checked) return;
    const w = Number(rsW.value);
    if (w > 0) rsH.value = Math.max(1, Math.round(w * src.height / src.width));
  });
  rsH.addEventListener('input', () => {
    if (!src || !rsLock.checked) return;
    const hh = Number(rsH.value);
    if (hh > 0) rsW.value = Math.max(1, Math.round(hh * src.width / src.height));
  });
  rsPercent.addEventListener('input', () => { rsPercentOut.textContent = rsPercent.value + '%'; });

  setMode('convert');
  fillInfo();

  return () => { /* nothing global to release: all state lives in this closure */ };
}
