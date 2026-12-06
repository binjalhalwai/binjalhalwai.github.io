/* image-extras.js — favicon packs, batch watermarks, privacy blur and palette
   extraction. All pixels stay on the device. */

import { h, status, downloadBlob, canvasBlob, makeCanvas, loadImage, fmtBytes, safeName,
  dropzone, ensureJSZip, clamp, debounce } from './core.js';
import { tabbed, copyText, fld, rgbToHex } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const actions = (...kids) => h('div', { class: 'row' }, ...kids);

/* ------------------------------------------------------------- favicon */

const ICON_SIZES = [16, 32, 48, 64, 128, 180, 192, 512];

function icoFromPngs(entries) {
  const count = entries.length;
  const headerSize = 6 + 16 * count;
  const total = headerSize + entries.reduce((a, e) => a + e.bytes.length, 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, 0, true); dv.setUint16(2, 1, true); dv.setUint16(4, count, true);
  let offset = headerSize;
  entries.forEach((e, i) => {
    const o = 6 + i * 16;
    out[o] = e.size >= 256 ? 0 : e.size;
    out[o + 1] = e.size >= 256 ? 0 : e.size;
    out[o + 2] = 0; out[o + 3] = 0;
    dv.setUint16(o + 4, 1, true);
    dv.setUint16(o + 6, 32, true);
    dv.setUint32(o + 8, e.bytes.length, true);
    dv.setUint32(o + 12, offset, true);
    offset += e.bytes.length;
  });
  let at = headerSize;
  entries.forEach(e => { out.set(e.bytes, at); at += e.bytes.length; });
  return out;
}

function squareCanvas(img, size, background) {
  const c = makeCanvas(size, size);
  const ctx = c.getContext('2d');
  if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, size, size); }
  const scale = Math.min(size / img.width, size / img.height);
  const w = img.width * scale, hh = img.height * scale;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (size - w) / 2, (size - hh) / 2, w, hh);
  return c;
}

function buildFavicon(pane) {
  const note = msg();
  const siteName = h('input', { type: 'text', value: 'My Site', maxlength: '60' });
  const themeColor = h('input', { type: 'color', value: '#14170b' });
  const appleBg = h('input', { type: 'checkbox', checked: true });
  const preview = h('div', { class: 'iconGrid' });
  const sourceInfo = h('p', { class: 'hint' }, 'No image yet — choose a square PNG or JPG, at least 512 × 512 for the sharpest icons.');
  const controls = h('div', { class: 'row', hidden: true });
  let img = null, fileName = 'image';

  const reset = () => preview.innerHTML = '';

  const generate = async () => {
    if (!img) { status(note, 'Choose an image first.', 'wa'); return; }
    try {
      const blobs = new Map();
      for (const size of ICON_SIZES) {
        const bg = size === 180 && appleBg.checked ? '#ffffff' : null;
        const blob = await canvasBlob(squareCanvas(img, size, bg), 'image/png');
        blobs.set(size, blob);
      }
      preview.innerHTML = '';
      for (const size of ICON_SIZES) {
        const url = URL.createObjectURL(blobs.get(size));
        preview.append(h('div', { class: 'iconCell' },
          h('img', { src: url, width: Math.min(64, size), height: Math.min(64, size), alt: `${size} pixel icon` }),
          h('small', {}, `${size}×${size}`)));
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      controls.hidden = false;
      status(note, `Generated ${ICON_SIZES.length} PNG icons from ${fileName}.`, 'ok');

      controls.onclick = null;
      controls.replaceChildren(
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          const JSZip = await ensureJSZip();
          const zip = new JSZip();
          ICON_SIZES.forEach(size => {
            const name = size === 180 ? 'apple-touch-icon.png' : `favicon-${size}x${size}.png`;
            zip.file(name, blobs.get(size));
          });
          const icoEntries = await Promise.all([16, 32, 48].map(async size => ({
            size, bytes: new Uint8Array(await blobs.get(size).arrayBuffer()),
          })));
          zip.file('favicon.ico', icoFromPngs(icoEntries));
          zip.file('site.webmanifest', JSON.stringify({
            name: siteName.value || 'My Site', short_name: siteName.value || 'Site',
            start_url: '/', display: 'standalone',
            background_color: '#ffffff', theme_color: themeColor.value,
            icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
              { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
          }, null, 2));
          zip.file('snippet.html', [
            '<link rel="icon" href="/favicon.ico" sizes="any">',
            '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
            '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
            '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
            '<link rel="manifest" href="/site.webmanifest">',
            `<meta name="theme-color" content="${themeColor.value}">`,
          ].join('\n'));
          const blob = await zip.generateAsync({ type: 'blob' });
          downloadBlob(blob, safeName(siteName.value || 'icons', 'zip'));
          status(note, `Icon pack downloaded · ${fmtBytes(blob.size)} · ICO + ${ICON_SIZES.length} PNGs + manifest + snippet.`, 'ok');
        } }, 'Download icon pack (.zip)'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          copyText('<link rel="icon" href="/favicon.ico" sizes="any">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n<link rel="manifest" href="/site.webmanifest">')
            .then(ok => status(note, ok ? 'Link tags copied.' : 'Copy failed.', ok ? 'ok' : 'err'));
        } }, 'Copy link tags'),
      );
    } catch (e) {
      console.error(e);
      status(note, 'Could not build the icons: ' + (e.message || e), 'err');
    }
  };

  const zone = dropzone({
    label: 'Choose a source image', hint: 'PNG, JPG, WebP or SVG-free bitmap · square works best',
    accept: 'image/png,image/jpeg,image/webp,image/gif',
    onFiles: async files => {
      try {
        const loaded = await loadImage(files[0]);
        img = loaded.image;
        fileName = files[0].name;
        sourceInfo.textContent = `${files[0].name} · ${loaded.width} × ${loaded.height} · ${fmtBytes(files[0].size)}${loaded.width < 512 ? ' · smaller than 512 px, so large icons will be soft' : ''}`;
        reset();
        await generate();
      } catch (e) { status(note, e.message || String(e), 'err'); }
    },
  });

  const options = panel(
    h('h2', {}, 'Site details'),
    h('div', { class: 'row' }, fld('Site name (for the manifest)', siteName), fld('Theme colour', themeColor)),
    h('label', { class: 'check' }, appleBg, h('span', {}, 'White background behind the Apple touch icon')),
    controls,
    note,
  );

  pane.append(panel(zone, sourceInfo), options, panel(h('h2', {}, 'Icons'), preview));
}

/* ------------------------------------------------------------- watermark */

const POSITIONS = {
  tl: ['Left', 'Top'], tc: ['Centre', 'Top'], tr: ['Right', 'Top'],
  ml: ['Left', 'Middle'], mc: ['Centre', 'Middle'], mr: ['Right', 'Middle'],
  bl: ['Left', 'Bottom'], bc: ['Centre', 'Bottom'], br: ['Right', 'Bottom'],
};

function drawWatermark(ctx, w, hh, o) {
  const size = Math.max(8, Math.round(hh * (o.size / 100)));
  ctx.save();
  ctx.font = `600 ${size}px -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = o.opacity;
  const pad = Math.round(Math.min(w, hh) * (o.margin / 100));
  const rot = (o.rotate * Math.PI) / 180;

  const paint = (x, y) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    if (o.outline) {
      ctx.lineWidth = Math.max(1, size / 12);
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.strokeText(o.text, 0, 0);
    }
    ctx.fillStyle = o.color;
    ctx.fillText(o.text, 0, 0);
    ctx.restore();
  };

  if (o.tile) {
    const tw = ctx.measureText(o.text).width;
    const stepX = Math.max(60, tw + size * 2);
    const stepY = Math.max(50, size * 2.6);
    for (let y = pad; y < hh + stepY; y += stepY) {
      for (let x = pad; x < w + stepX; x += stepX) paint(x, y);
    }
  } else {
    const [vx, vy] = POSITIONS[o.pos] || POSITIONS.br;
    const tw = ctx.measureText(o.text).width;
    const x = vx === 'Left' ? pad + tw / 2 : vx === 'Right' ? w - pad - tw / 2 : w / 2;
    const y = vy === 'Top' ? pad + size / 2 : vy === 'Bottom' ? hh - pad - size / 2 : hh / 2;
    paint(x, y);
  }
  ctx.restore();
}

function buildWatermark(pane) {
  const note = msg();
  const text = h('input', { type: 'text', value: 'SAMPLE', maxlength: '60' });
  const color = h('input', { type: 'color', value: '#ffffff' });
  const size = h('input', { type: 'range', min: '2', max: '24', value: '7' });
  const opacity = h('input', { type: 'range', min: '10', max: '100', value: '55' });
  const rotate = h('input', { type: 'range', min: '-90', max: '90', value: '0' });
  const margin = h('input', { type: 'range', min: '0', max: '20', value: '4' });
  const pos = h('select', {}, Object.entries(POSITIONS).map(([k, [a, b]]) => h('option', { value: k, selected: k === 'br' }, `${a} ${b}`)));
  const tile = h('input', { type: 'checkbox' });
  const outline = h('input', { type: 'checkbox', checked: true });
  const format = h('select', {}, h('option', { value: 'image/jpeg' }, 'JPG (smaller)'), h('option', { value: 'image/png' }, 'PNG (lossless)'));
  const preview = h('div', { class: 'preview' }, h('p', { class: 'ph' }, 'Choose images to see a preview'));
  const list = h('ul', { class: 'filelist' });
  const downloadBtn = h('button', { type: 'button', class: 'btn', disabled: true }, 'Download watermarked images');
  let files = [];

  const opts = () => ({
    text: text.value || 'SAMPLE', color: color.value, size: +size.value, opacity: +opacity.value / 100,
    rotate: +rotate.value, margin: +margin.value, pos: pos.value, tile: tile.checked, outline: outline.checked,
  });

  const render = async (file, quality = 0.9) => {
    const loaded = await loadImage(file);
    const base = makeCanvas(loaded.width, loaded.height);
    const ctx = base.getContext('2d');
    ctx.drawImage(loaded.image, 0, 0);
    drawWatermark(ctx, base.width, base.height, opts());
    const type = format.value;
    const out = type === 'image/jpeg' ? makeCanvas(base.width, base.height) : base;
    if (type === 'image/jpeg') {
      const octx = out.getContext('2d');
      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, out.width, out.height);
      octx.drawImage(base, 0, 0);
    }
    const blob = await canvasBlob(out, type, quality);
    return { blob, width: loaded.width, height: loaded.height, name: file.name };
  };

  const refreshPreview = debounce(async () => {
    if (!files.length) return;
    try {
      const { blob } = await render(files[0]);
      const url = URL.createObjectURL(blob);
      preview.innerHTML = '';
      preview.append(h('img', { src: url, alt: 'Watermark preview' }));
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) { status(note, e.message || String(e), 'err'); }
  }, 200);

  [text, color, pos].forEach(el => el.addEventListener('input', refreshPreview));
  [size, opacity, rotate, margin].forEach(el => {
    el.addEventListener('input', () => refreshPreview());
  });
  tile.addEventListener('change', refreshPreview);
  outline.addEventListener('change', refreshPreview);
  format.addEventListener('change', refreshPreview);

  const zone = dropzone({
    label: 'Choose images', hint: 'Up to 20 images · PNG, JPG, WebP or GIF',
    accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true,
    onFiles: async picked => {
      files = picked.slice(0, 20);
      list.innerHTML = '';
      for (const f of files) {
        list.append(h('li', {}, h('span', { class: 'nm' }, f.name), h('span', { class: 'sz' }, fmtBytes(f.size))));
      }
      downloadBtn.disabled = !files.length;
      downloadBtn.textContent = `Download ${files.length} watermarked image${files.length === 1 ? '' : 's'}`;
      status(note, `Loaded ${files.length} image${files.length === 1 ? '' : 's'}. Adjust the watermark and download when ready.`, 'ok');
      refreshPreview();
    },
  });

  downloadBtn.addEventListener('click', async () => {
    if (!files.length) { status(note, 'Choose images first.', 'wa'); return; }
    downloadBtn.disabled = true;
    const original = downloadBtn.textContent;
    downloadBtn.textContent = 'Working…';
    try {
      const results = [];
      for (const f of files) results.push({ ...(await render(f)), file: f });
      if (results.length === 1) {
        downloadBlob(results[0].blob, safeName(results[0].name, format.value === 'image/png' ? 'png' : 'jpg'));
        status(note, `Downloaded ${safeName(results[0].name, format.value === 'image/png' ? 'png' : 'jpg')} · ${fmtBytes(results[0].blob.size)}.`, 'ok');
      } else {
        const JSZip = await ensureJSZip();
        const zip = new JSZip();
        results.forEach((r, i) => zip.file(`${String(i + 1).padStart(2, '0')}-${safeName(r.name, format.value === 'image/png' ? 'png' : 'jpg')}`, r.blob));
        const blob = await zip.generateAsync({ type: 'blob' });
        downloadBlob(blob, 'watermarked-images.zip');
        status(note, `Downloaded ${results.length} images in a ZIP · ${fmtBytes(blob.size)}.`, 'ok');
      }
    } catch (e) {
      console.error(e);
      status(note, 'Could not watermark those images: ' + (e.message || e), 'err');
    } finally {
      downloadBtn.disabled = false;
      downloadBtn.textContent = original;
    }
  });

  pane.append(
    panel(zone, list, note),
    panel(
      h('h2', {}, 'Watermark'),
      h('div', { class: 'row' }, fld('Text', text), fld('Colour', color), fld('Position', pos)),
      h('div', { class: 'row between' },
        h('label', { class: 'check' }, tile, h('span', {}, 'Tile across the image')),
        h('label', { class: 'check' }, outline, h('span', {}, 'Outline for legibility'))),
      h('div', { class: 'row' }, fld('Size %', size), fld('Opacity %', opacity)),
      h('div', { class: 'row' }, fld('Rotation°', rotate), fld('Margin %', margin), fld('Format', format)),
      actions(downloadBtn),
    ),
    panel(h('h2', {}, 'Preview'), preview),
  );
}

/* ------------------------------------------------------------- privacy blur */

function buildBlur(pane) {
  const note = msg();
  const stage = h('div', { class: 'stage' });
  const canvas = h('canvas', { width: '10', height: '10', 'aria-label': 'Image with blur and redaction' });
  stage.append(canvas);
  const tool = h('select', {}, h('option', { value: 'blur' }, 'Blur brush'), h('option', { value: 'box' }, 'Black box'));
  const brush = h('input', { type: 'range', min: '8', max: '120', value: '28' });
  const undoBtn = h('button', { type: 'button', class: 'btn gh', disabled: true }, 'Undo');
  const saveBtn = h('button', { type: 'button', class: 'btn', disabled: true }, 'Download PNG');

  let base = null, blurred = null, actionsList = [], drawing = null, temp = null, scale = 1;

  const ctx = canvas.getContext('2d');

  const makeBlurred = (src, radius) => {
    const c = makeCanvas(src.width, src.height);
    const cc = c.getContext('2d');
    if (typeof cc.filter === 'string') {
      cc.filter = `blur(${radius}px)`;
      cc.drawImage(src, 0, 0);
      cc.filter = 'none';
    } else {
      const small = makeCanvas(Math.max(2, Math.round(src.width / 12)), Math.max(2, Math.round(src.height / 12)));
      small.getContext('2d').drawImage(src, 0, 0, small.width, small.height);
      cc.imageSmoothingEnabled = true;
      cc.drawImage(small, 0, 0, src.width, src.height);
    }
    return c;
  };

  const redraw = () => {
    if (!base) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);

    const blurs = actionsList.filter(a => a.type === 'blur');
    if (blurs.length && blurred) {
      const mask = makeCanvas(canvas.width, canvas.height);
      const m = mask.getContext('2d');
      m.strokeStyle = '#ffffff';
      m.fillStyle = '#ffffff';
      m.lineCap = 'round';
      m.lineJoin = 'round';
      blurs.forEach(a => {
        m.lineWidth = a.size;
        if (a.points.length === 1) {
          m.beginPath();
          m.arc(a.points[0].x, a.points[0].y, a.size / 2, 0, Math.PI * 2);
          m.fill();
        } else {
          m.beginPath();
          a.points.forEach((p, i) => i ? m.lineTo(p.x, p.y) : m.moveTo(p.x, p.y));
          m.stroke();
        }
      });
      const layer = makeCanvas(canvas.width, canvas.height);
      const l = layer.getContext('2d');
      l.drawImage(blurred, 0, 0);
      l.globalCompositeOperation = 'destination-in';
      l.drawImage(mask, 0, 0);
      ctx.drawImage(layer, 0, 0);
    }

    actionsList.filter(a => a.type === 'box').forEach(a => {
      ctx.fillStyle = '#000000';
      ctx.fillRect(Math.min(a.x1, a.x2), Math.min(a.y1, a.y2), Math.abs(a.x2 - a.x1), Math.abs(a.y2 - a.y1));
    });

    if (temp) {
      if (temp.type === 'box') {
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = Math.max(1, 2 / scale);
        ctx.setLineDash([6 / scale, 4 / scale]);
        ctx.strokeRect(Math.min(temp.x1, temp.x2), Math.min(temp.y1, temp.y2),
          Math.abs(temp.x2 - temp.x1), Math.abs(temp.y2 - temp.y1));
        ctx.setLineDash([]);
      } else {
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = '#ff3b30';
        ctx.lineWidth = temp.size;
        ctx.lineCap = 'round';
        ctx.beginPath();
        temp.points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.stroke();
        ctx.restore();
      }
    }
  };

  const toImage = e => {
    const r = canvas.getBoundingClientRect();
    return {
      x: clamp((e.clientX - r.left) * (canvas.width / r.width), 0, canvas.width),
      y: clamp((e.clientY - r.top) * (canvas.height / r.height), 0, canvas.height),
    };
  };

  canvas.addEventListener('pointerdown', e => {
    if (!base) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
    const p = toImage(e);
    drawing = tool.value === 'box'
      ? { type: 'box', x1: p.x, y1: p.y, x2: p.x, y2: p.y }
      : { type: 'blur', size: +brush.value, points: [p] };
    temp = drawing;
    redraw();
  });
  canvas.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = toImage(e);
    if (drawing.type === 'box') { drawing.x2 = p.x; drawing.y2 = p.y; }
    else drawing.points.push(p);
    temp = drawing;
    redraw();
  });
  const finish = () => {
    if (!drawing) return;
    if (drawing.type === 'box') {
      if (Math.abs(drawing.x2 - drawing.x1) > 3 && Math.abs(drawing.y2 - drawing.y1) > 3) actionsList.push(drawing);
    } else actionsList.push(drawing);
    drawing = null; temp = null;
    undoBtn.disabled = actionsList.length === 0;
    redraw();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('pointerleave', e => { if (drawing && e.buttons === 0) finish(); });

  undoBtn.addEventListener('click', () => {
    actionsList.pop();
    undoBtn.disabled = actionsList.length === 0;
    redraw();
    status(note, actionsList.length ? `${actionsList.length} edit${actionsList.length === 1 ? '' : 's'} left.` : 'All edits removed.', 'info');
  });

  saveBtn.addEventListener('click', async () => {
    if (!base) return;
    try {
      const blob = await canvasBlob(canvas, 'image/png');
      downloadBlob(blob, 'redacted-image.png');
      status(note, `Saved a flattened PNG · ${fmtBytes(blob.size)}. The blur and boxes are part of the pixels.`, 'ok');
    } catch (e) { status(note, 'Could not save the image.', 'err'); }
  });

  const zone = dropzone({
    label: 'Choose an image', hint: 'Screenshots, receipts or documents with private details',
    accept: 'image/png,image/jpeg,image/webp',
    onFiles: async files => {
      try {
        const loaded = await loadImage(files[0]);
        base = makeCanvas(loaded.width, loaded.height);
        base.getContext('2d').drawImage(loaded.image, 0, 0);
        canvas.width = base.width;
        canvas.height = base.height;
        canvas.style.maxWidth = '100%';
        const radius = Math.max(6, Math.round(base.width / 140));
        blurred = makeBlurred(base, radius);
        actionsList = [];
        undoBtn.disabled = true;
        saveBtn.disabled = false;
        redraw();
        const rect = canvas.getBoundingClientRect();
        scale = rect.width / canvas.width || 1;
        status(note, `Loaded ${files[0].name} (${loaded.width} × ${loaded.height}). Paint over anything private.`, 'ok');
      } catch (e) { status(note, e.message || String(e), 'err'); }
    },
  });

  new ResizeObserver(() => { scale = canvas.getBoundingClientRect().width / canvas.width || 1; }).observe(canvas);

  pane.append(
    panel(zone, note),
    panel(
      h('div', { class: 'row' }, fld('Tool', tool), fld('Blur brush size', brush)),
      h('p', { class: 'hint' }, 'The blur is baked into the pixels when you save — the original detail is not recoverable from the PNG.'),
      actions(undoBtn, saveBtn),
    ),
    panel(stage),
  );
}

/* ------------------------------------------------------------- palette */

function buildPalette(pane) {
  const note = msg();
  const image = h('img', { alt: 'Source image preview', class: 'paletteSrc' });
  const swatches = h('div', { class: 'swatchGrid' });
  const names = h('p', { class: 'hint' }, 'Choose an image to pull its colours.');
  let palette = [];

  const extract = src => {
    const max = 160;
    const w = Math.max(1, Math.round(src.width > src.height ? max : (src.width / src.height) * max));
    const hh = Math.max(1, Math.round(src.width > src.height ? (src.height / src.width) * max : max));
    const small = makeCanvas(w, hh);
    const sc = small.getContext('2d', { willReadFrequently: true });
    sc.drawImage(src, 0, 0, w, hh);
    const data = sc.getImageData(0, 0, w, hh).data;
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      let bucket = buckets.get(key);
      if (!bucket) { bucket = { n: 0, r: 0, g: 0, b: 0 }; buckets.set(key, bucket); }
      bucket.n++; bucket.r += r; bucket.g += g; bucket.b += b;
    }
    const list = [...buckets.values()].map(bu => ({
      n: bu.n, r: bu.r / bu.n, g: bu.g / bu.n, b: bu.b / bu.n,
    })).sort((a, b) => b.n - a.n);
    const total = list.reduce((a, c) => a + c.n, 0) || 1;
    const picked = [];
    for (const c of list) {
      if (picked.length >= 8) break;
      const far = picked.every(p => Math.hypot(p.r - c.r, p.g - c.g, p.b - c.b) > 38);
      if (far) picked.push(c);
    }
    return picked.map(c => ({ hex: rgbToHex(c.r, c.g, c.b), share: c.n / total }));
  };

  const draw = () => {
    swatches.innerHTML = '';
    palette.forEach((c, i) => {
      const chip = h('button', {
        type: 'button', class: 'swatchCard', title: `Copy ${c.hex}`,
        onclick: async () => {
          const ok = await copyText(c.hex);
          status(note, ok ? `${c.hex} copied.` : 'Copy failed.', ok ? 'ok' : 'err');
        },
      },
        h('span', { class: 'swChip', style: { background: c.hex } }),
        h('span', { class: 'swMeta' }, h('b', {}, c.hex.toUpperCase()), h('small', {}, `${(c.share * 100).toFixed(1)}%`)),
      );
      chip.dataset.idx = String(i);
      swatches.append(chip);
    });
    names.textContent = palette.length ? `${palette.length} distinct colours, most common first. Click a colour to copy its hex code.` : 'No colours found.';
  };

  const zone = dropzone({
    label: 'Choose an image', hint: 'Logos, photos or screenshots — colours are read locally',
    accept: 'image/png,image/jpeg,image/webp,image/gif',
    onFiles: async files => {
      try {
        const loaded = await loadImage(files[0]);
        const previewUrl = URL.createObjectURL(files[0]);
        image.onload = () => URL.revokeObjectURL(previewUrl);
        image.src = previewUrl;
        image.hidden = false;
        palette = extract(loaded.image);
        draw();
        status(note, `Extracted ${palette.length} colours from ${files[0].name}.`, 'ok');
      } catch (e) { status(note, e.message || String(e), 'err'); }
    },
  });

  pane.append(
    panel(zone, note),
    panel(h('div', { class: 'row between' },
      h('h2', {}, 'Palette'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn sm gh', onclick: async () => {
          if (!palette.length) { status(note, 'Choose an image first.', 'wa'); return; }
          const ok = await copyText(palette.map((c, i) => `${c.hex}`).join('\n'));
          status(note, ok ? 'Hex list copied.' : 'Copy failed.', ok ? 'ok' : 'err');
        } }, 'Copy hex list'),
        h('button', { type: 'button', class: 'btn sm gh', onclick: async () => {
          if (!palette.length) { status(note, 'Choose an image first.', 'wa'); return; }
          const css = ':root {\n' + palette.map((c, i) => `  --color-${i + 1}: ${c.hex};`).join('\n') + '\n}';
          const ok = await copyText(css);
          status(note, ok ? 'CSS variables copied.' : 'Copy failed.', ok ? 'ok' : 'err');
        } }, 'Copy CSS variables'),
        h('button', { type: 'button', class: 'btn sm gh', onclick: () => {
          if (!palette.length) { status(note, 'Choose an image first.', 'wa'); return; }
          downloadBlob(new Blob([JSON.stringify(palette, null, 2)], { type: 'application/json' }), 'palette.json');
          status(note, 'Downloaded palette.json.', 'ok');
        } }, 'Download JSON'),
      )),
    ),
    panel(swatches, names, image),
  );
  image.hidden = true;
}

/* ------------------------------------------------------------- render */

export function render(root, opts = {}) {
  tabbed(root, [
    { key: 'favicon', label: 'Favicon pack', build: buildFavicon },
    { key: 'watermark', label: 'Watermark', build: buildWatermark },
    { key: 'blur', label: 'Privacy blur', build: buildBlur },
    { key: 'palette', label: 'Palette', build: buildPalette },
  ], opts.tab, { app: 'image-extras', label: 'Image tools' });
  return () => {};
}
