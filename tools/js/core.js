/* core.js — small shared helpers for every Work Tool.
   No frameworks, no network calls: everything works on local File/Blob objects. */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/** Create an element: h('div', {class:'x', onclick:fn}, 'text', childNode) */
export function h(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k in node && k !== 'list' && typeof v !== 'string') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

/** Short status line inside a .msg element. */
export function status(node, text = '', tone = 'info') {
  if (!node) return;
  node.className = 'msg' + (tone && tone !== 'plain' ? ' ' + tone : '');
  node.textContent = text;
  node.hidden = !text;
}

export function fmtBytes(n) {
  if (n == null || isNaN(n)) return '—';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
  return (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 2 : 1) + ' MB';
}

export function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

export function debounce(fn, ms = 200) {
  let t = 0;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/** "photo (1).JPG" -> "photo-1" + chosen extension. */
export function safeName(name, ext) {
  const base = String(name || 'file').replace(/\.[^.]+$/, '')
    .replace(/[^\w\-. ]+/g, '').replace(/\s+/g, '-').slice(0, 80) || 'file';
  return ext ? base + '.' + ext.replace(/^\./, '') : base;
}

export function extFor(type) {
  return ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
    'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp' }[type] || 'png');
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, rel: 'noopener' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadText(text, filename, mime = 'text/plain;charset=utf-8') {
  downloadBlob(new Blob([text], { type: mime }), filename);
}

/** Promise<Blob> from a canvas. Rejects when the browser cannot encode the type. */
export function canvasBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('encode-failed')),
        type, type === 'image/png' ? undefined : quality);
    } catch (e) { reject(e); }
  });
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export const WEBP_OK = (() => {
  try { return document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp'); }
  catch (e) { return false; }
})();

/* ---------------------------------------------------------------- files */

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp'];
export const MAX_IMAGE_BYTES = 30 * 1024 * 1024;   // 30 MB per file
export const MAX_PIXELS = 50e6;                    // 50 MP: beyond this mobile canvases fail

/**
 * Read an image file for canvas work. Validates type, size and pixel count.
 * Returns { file, image, width, height, type } where `image` is a drawable
 * ImageBitmap (fast path) or HTMLImageElement.
 */
export async function loadImage(file) {
  if (!file) throw new Error('No file selected.');
  const type = (file.type || '').toLowerCase();
  const looksImage = type.startsWith('image/');
  if (!looksImage) throw new Error(`"${file.name}" is not an image file. Please choose PNG, JPG, WebP, GIF or AVIF.`);
  if (!IMAGE_TYPES.includes(type)) {
    throw new Error(`"${type}" images are not supported here. Please use PNG, JPG, WebP, GIF or AVIF.`);
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(`"${file.name}" is ${fmtBytes(file.size)}. The limit is ${fmtBytes(MAX_IMAGE_BYTES)} per image.`);
  }

  let image = null;
  let w = 0, hgt = 0;
  if (typeof createImageBitmap === 'function') {
    try { image = await createImageBitmap(file); w = image.width; hgt = image.height; } catch (e) { image = null; }
  }
  if (!image) {
    const url = URL.createObjectURL(file);
    try {
      image = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error(`"${file.name}" could not be opened. It may be damaged or not a real image.`));
        im.src = url;
      });
      w = image.naturalWidth || image.width;
      hgt = image.naturalHeight || image.height;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
  }
  if (!w || !hgt) throw new Error(`"${file.name}" has no readable pixels.`);
  if (w * hgt > MAX_PIXELS) {
    throw new Error(`${w} × ${hgt} = ${(w * hgt / 1e6).toFixed(1)} MP is too large for this browser (limit ${(MAX_PIXELS / 1e6)} MP). Resize it first.`);
  }
  return { file, image, width: w, height: hgt, type: type || 'image/png' };
}

/** Draw a loaded image (or a region of it) onto a new canvas. */
export function imageToCanvas(source, w, h, sx = 0, sy = 0, sw = source.width, sh = source.height) {
  const canvas = makeCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source.image ?? source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Flatten transparency onto a solid colour (needed for JPEG output). */
export function flatten(canvas, color = '#ffffff') {
  const out = makeCanvas(canvas.width, canvas.height);
  const ctx = out.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0);
  return out;
}

export async function readTextFile(file, maxBytes = 8 * 1024 * 1024) {
  if (!file) throw new Error('No file selected.');
  if (file.size > maxBytes) throw new Error(`"${file.name}" is ${fmtBytes(file.size)}; the limit is ${fmtBytes(maxBytes)}.`);
  return await file.text();
}

/* ------------------------------------------------- dynamically loaded vendor libs */

const _scripts = new Map();
/** Load a classic vendor script once (e.g. the QR encoder or JSZip). */
export function ensureScript(src) {
  if (_scripts.has(src)) return _scripts.get(src);
  const p = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[data-lib="${src}"]`);
    if (existing) { existing.addEventListener('load', () => resolve()); return; }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.dataset.lib = src;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Could not load ${src}. Check that the file was uploaded.`));
    document.head.append(s);
  });
  _scripts.set(src, p);
  return p;
}

export const ensureQR = () => ensureScript('vendor/qrcode-generator.js').then(() => window.qrcode);
export const ensureJSQR = () => ensureScript('vendor/jsQR.js').then(() => window.jsQR);
export const ensureJSZip = () => ensureScript('vendor/jszip.min.js').then(() => window.JSZip);

/** Drop-zone wiring: click, keyboard and drag-and-drop, with type filtering. */
export function dropzone({ label, hint, accept, multiple = false, onFiles }) {
  const input = h('input', { type: 'file', accept, multiple, hidden: true });
  const zone = h('div', {
    class: 'drop', tabindex: '0', role: 'button', 'aria-label': label,
    onclick: () => input.click(),
    onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } },
    ondragover: e => { e.preventDefault(); zone.classList.add('over'); },
    ondragleave: () => zone.classList.remove('over'),
    ondrop: e => {
      e.preventDefault(); zone.classList.remove('over');
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length) onFiles(multiple ? files : files.slice(0, 1));
    },
  },
    h('span', { class: 'btn' }, label),
    h('p', {}, hint),
  );
  input.addEventListener('change', () => {
    const files = Array.from(input.files || []);
    if (files.length) onFiles(files);
    input.value = '';                      // let the user choose the same file again
  });
  const wrap = h('div', {}, zone, input);
  return wrap;
}

/** Minimal modal with a text input; resolves to the value or null. */
export function askText({ title, label, value = '', placeholder = '', ok = 'Add' }) {
  return new Promise(resolve => {
    const field = h('input', { type: 'text', value, placeholder, maxlength: '200' });
    const modal = h('div', { class: 'modal' },
      h('div', { class: 'box', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h3', {}, title),
        h('label', { for: 'askTextIn' }, label),
        field,
        h('div', { class: 'acts' },
          h('button', { type: 'button', class: 'btn gh', onclick: done }, 'Cancel'),
          h('button', { type: 'button', class: 'btn', onclick: () => finish(field.value) }, ok),
        ),
      ),
    );
    field.id = 'askTextIn';
    function done() { modal.remove(); document.removeEventListener('keydown', keys); resolve(null); }
    function finish(v) { modal.remove(); document.removeEventListener('keydown', keys); resolve(v); }
    function keys(e) {
      if (e.key === 'Escape') done();
      if (e.key === 'Enter' && document.activeElement === field) finish(field.value);
    }
    document.addEventListener('keydown', keys);
    document.body.append(modal);
    setTimeout(() => { field.focus(); field.select(); }, 30);
  });
}

/** Format a number for display without trailing noise. */
export function num(n, d = 2) {
  if (n == null || isNaN(n)) return '—';
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: d });
}

/** Human date for File.lastModified. */
export function fmtDate(ms) {
  if (!ms) return '—';
  try { return new Date(ms).toLocaleString(); } catch (e) { return '—'; }
}

export function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a || 1; }
