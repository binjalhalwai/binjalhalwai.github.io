/* qr-studio.js — QR creation (URL, text, contact, Wi-Fi) and scanning.
   Encoding uses the vendored qrcode-generator (MIT); decoding uses jsQR (Apache-2.0).
   Both are loaded only when this tool is opened. Nothing is uploaded. */

import {
  h, status, downloadBlob, downloadText, makeCanvas, safeName, ensureQR, ensureJSQR, dropzone, clamp,
} from './core.js';

const EC_LEVELS = [['L', 'L — smallest'], ['M', 'M — standard'], ['Q', 'Q — strong'], ['H', 'H — strongest']];

export function render(root) {
  let mode = 'create';
  let type = 'url';
  let payload = '';
  let stream = null;              // camera stream, stopped on cleanup
  let scanTimer = 0;
  let lastScan = null;

  /* ---------------------------------------------------------------- tabs */

  const createPane = h('div');
  const scanPane = h('div', { hidden: true });
  const tabCreate = h('button', { type: 'button', class: 'seg-b on' }, 'Create a code');
  const tabScan = h('button', { type: 'button', class: 'seg-b' }, 'Scan a code');
  const tabs = h('div', { class: 'seg', role: 'tablist', 'aria-label': 'QR mode' }, tabCreate, tabScan);
  tabCreate.addEventListener('click', () => setMode('create'));
  tabScan.addEventListener('click', () => setMode('scan'));

  /* ---------------------------------------------------------------- create: type */

  const typeSeg = h('div', { class: 'seg', role: 'group', 'aria-label': 'QR content type' });
  const TYPES = [['url', 'Link'], ['text', 'Text'], ['contact', 'Contact'], ['wifi', 'Wi-Fi']];
  const typeButtons = TYPES.map(([id, label]) => {
    const b = h('button', { type: 'button', class: 'seg-b' + (id === type ? ' on' : '') }, label);
    b.addEventListener('click', () => { type = id; typeButtons.forEach(x => x.classList.toggle('on', x === b)); showFields(); });
    typeSeg.append(b);
    return b;
  });

  /* fields per type */
  const fUrl = h('input', { type: 'url', placeholder: 'https://example.com/page', inputmode: 'url' });
  const fText = h('textarea', { placeholder: 'Type or paste any text…', maxlength: '1200', style: { minHeight: '92px' } });
  const fName = h('input', { type: 'text', placeholder: 'Full name' });
  const fOrg = h('input', { type: 'text', placeholder: 'Company (optional)' });
  const fTitle = h('input', { type: 'text', placeholder: 'Job title (optional)' });
  const fPhone = h('input', { type: 'tel', placeholder: '+977 98…' });
  const fEmail = h('input', { type: 'email', placeholder: 'name@example.com' });
  const fSite = h('input', { type: 'url', placeholder: 'https://… (optional)' });
  const fSsid = h('input', { type: 'text', placeholder: 'Network name (SSID)' });
  const fPass = h('input', { type: 'text', placeholder: 'Password' });
  const fSec = h('select', {},
    h('option', { value: 'WPA' }, 'WPA / WPA2 / WPA3'),
    h('option', { value: 'WEP' }, 'WEP'),
    h('option', { value: 'nopass' }, 'Open network (no password)'),
  );
  const fHidden = h('input', { type: 'checkbox' });

  const fieldSets = {
    url: h('div', {}, h('div', { class: 'field' }, h('label', {}, 'Destination link'), fUrl,
      h('p', { class: 'hint', style: { marginTop: '5px' } }, 'If you leave out https:// it is added for you.'))),
    text: h('div', {}, h('div', { class: 'field' }, h('label', {}, 'Text'), fText,
      h('p', { class: 'hint', style: { marginTop: '5px' } }, 'Up to roughly 1,200 characters; very long text needs a denser code that older phones struggle to read.'))),
    contact: h('div', {},
      h('div', { class: 'row' },
        h('div', { class: 'field grow' }, h('label', {}, 'Name'), fName),
        h('div', { class: 'field grow' }, h('label', {}, 'Phone'), fPhone),
      ),
      h('div', { class: 'row' },
        h('div', { class: 'field grow' }, h('label', {}, 'Email'), fEmail),
        h('div', { class: 'field grow' }, h('label', {}, 'Company'), fOrg),
      ),
      h('div', { class: 'row' },
        h('div', { class: 'field grow' }, h('label', {}, 'Job title'), fTitle),
        h('div', { class: 'field grow' }, h('label', {}, 'Website'), fSite),
      ),
      h('p', { class: 'hint' }, 'Saves as a vCard 3.0 contact when scanned. Name and phone (or email) are required.'),
    ),
    wifi: h('div', {},
      h('div', { class: 'field' }, h('label', {}, 'Network name (SSID)'), fSsid),
      h('div', { class: 'row' },
        h('div', { class: 'field grow' }, h('label', {}, 'Security'), fSec),
        h('div', { class: 'field grow' }, h('label', {}, 'Password'), fPass),
      ),
      h('label', { class: 'check' }, fHidden, h('span', {}, 'This is a hidden network')),
      h('p', { class: 'hint' }, 'Phones join the network when the code is scanned. Passwords are shown in the code, so do not print it for public display.'),
    ),
  };
  const fieldsHost = h('div', {}, Object.values(fieldSets));

  /* design controls */
  const fSize = h('select', {},
    h('option', { value: '256' }, '256 px'), h('option', { value: '512', selected: true }, '512 px'),
    h('option', { value: '1024' }, '1024 px'), h('option', { value: '2048' }, '2048 px'),
  );
  const fEc = h('select', {}, EC_LEVELS.map(([v, l]) => h('option', { value: v, selected: v === 'M' ? true : null }, l)));
  const fMargin = h('input', { type: 'number', min: '0', max: '10', step: '1', value: '4', 'aria-label': 'Quiet margin in modules' });
  const fFg = h('input', { type: 'color', value: '#14170b', 'aria-label': 'Foreground colour' });
  const fBg = h('input', { type: 'color', value: '#ffffff', 'aria-label': 'Background colour' });

  const canvas = h('canvas', { width: '512', height: '512', role: 'img', 'aria-label': 'QR code preview' });
  const previewMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const payloadInfo = h('p', { class: 'hint mono' });

  const btnPng = h('button', { type: 'button', class: 'btn', onclick: downloadPng }, 'Download PNG');
  const btnSvg = h('button', { type: 'button', class: 'btn gh', onclick: downloadSvg }, 'Download SVG');
  const btnCopy = h('button', { type: 'button', class: 'btn gh', onclick: copyPayload }, 'Copy content');

  createPane.append(
    h('div', { class: 'split' },
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '1. What should the code say?'),
          h('div', { style: { marginBottom: '12px' } }, typeSeg),
          fieldsHost,
        ),
        h('div', { class: 'panel' },
          h('h2', {}, '2. Appearance'),
          h('div', { class: 'row' },
            h('div', { class: 'field grow' }, h('label', {}, 'PNG size'), fSize),
            h('div', { class: 'field grow' }, h('label', {}, 'Error correction'), fEc),
          ),
          h('div', { class: 'row' },
            h('div', { class: 'field grow' }, h('label', {}, 'Margin'), fMargin),
            h('div', { class: 'field' }, h('label', {}, 'Dark'), fFg),
            h('div', { class: 'field' }, h('label', {}, 'Light'), fBg),
          ),
          h('p', { class: 'hint' }, 'Keep a strong contrast: scanners need dark modules on a light background. Error correction H still reads if up to 30% is covered.'),
        ),
      ),
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '3. Preview and download'),
          h('div', { class: 'preview' }, canvas),
          payloadInfo,
          previewMsg,
          h('div', { class: 'row', style: { marginTop: '12px' } }, btnPng, btnSvg, btnCopy),
          h('p', { class: 'hint', style: { marginTop: '10px' } }, 'PNG is best for screens and print; SVG stays sharp at any size. The code is generated here — no QR service is contacted.'),
        ),
      ),
    ),
  );

  /* ---------------------------------------------------------------- scan pane */

  const scanVideo = h('video', { playsinline: true, muted: true, style: { width: '100%', borderRadius: '8px', background: '#000' } });
  const scanCanvas = makeCanvas(1, 1);
  const scanMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const scanResult = h('div', { hidden: true });
  const camBtn = h('button', { type: 'button', class: 'btn', onclick: startCamera }, 'Start camera');
  const camStop = h('button', { type: 'button', class: 'btn gh', hidden: true, onclick: stopCamera }, 'Stop camera');

  scanPane.append(
    h('div', { class: 'split' },
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '1. Choose a QR image'),
          dropzone({
            label: 'Choose image', hint: 'screenshot or photo of a QR code · PNG, JPG, WebP',
            accept: 'image/png,image/jpeg,image/webp,image/gif', onFiles: files => scanFile(files[0]),
          }),
          h('div', { class: 'row', style: { marginTop: '10px' } }, camBtn, camStop),
          h('p', { class: 'hint', style: { marginTop: '10px' } }, 'The camera is used only on this device and is switched off when you leave the tool.'),
          scanMsg,
        ),
        h('div', { class: 'panel' }, h('h2', {}, 'Camera'), h('div', { class: 'preview' }, scanVideo)),
      ),
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '2. Result'),
          scanResult,
          h('p', { class: 'hint' }, 'A scanned code is decoded locally. Treat unknown links with care: open only what you expected to scan.'),
        ),
      ),
    ),
  );
  renderScanPlaceholder();

  root.append(tabs, createPane, scanPane);

  /* ---------------------------------------------------------------- payload building */

  function buildPayload() {
    if (type === 'url') {
      let v = fUrl.value.trim();
      if (!v) throw new Error('Enter the link for the QR code.');
      if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v;
      let u;
      try { u = new URL(v); } catch (e) { throw new Error('That link is not a valid URL.'); }
      if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https links can be encoded.');
      return u.href;
    }
    if (type === 'text') {
      const v = fText.value.trim();
      if (!v) throw new Error('Type the text you want in the QR code.');
      return v;
    }
    if (type === 'contact') {
      const name = fName.value.trim(), phone = fPhone.value.trim(), email = fEmail.value.trim();
      if (!name) throw new Error('A contact code needs at least a name.');
      if (!phone && !email) throw new Error('Add a phone number or an email address.');
      const esc = s => String(s || '').replace(/([\\;,])/g, '\\$1').replace(/\n/g, ' ');
      const lines = ['BEGIN:VCARD', 'VERSION:3.0', 'N:' + esc(name), 'FN:' + esc(name)];
      if (fOrg.value.trim()) lines.push('ORG:' + esc(fOrg.value.trim()));
      if (fTitle.value.trim()) lines.push('TITLE:' + esc(fTitle.value.trim()));
      if (phone) lines.push('TEL;TYPE=CELL:' + esc(phone));
      if (email) lines.push('EMAIL;TYPE=INTERNET:' + esc(email));
      if (fSite.value.trim()) lines.push('URL:' + esc(fSite.value.trim()));
      lines.push('END:VCARD');
      return lines.join('\n');
    }
    const ssid = fSsid.value.trim();
    if (!ssid) throw new Error('Enter the Wi-Fi network name.');
    const sec = fSec.value;
    if (sec !== 'nopass' && !fPass.value) throw new Error('Enter the Wi-Fi password, or choose “Open network”.');
    const esc = s => String(s || '').replace(/([\\;,":])/g, '\\$1');
    return `WIFI:T:${sec};S:${esc(ssid)};${sec !== 'nopass' ? 'P:' + esc(fPass.value) + ';' : ''}${fHidden.checked ? 'H:true;' : ''};`;
  }

  /* ---------------------------------------------------------------- rendering */

  let qr = null;

  async function draw() {
    try {
      const text = buildPayload();
      payload = text;
      const lib = await ensureQR();
      /* Byte mode with real UTF-8 so Nepali and other non-Latin text survives. */
      lib.stringToBytes = s => Array.from(new TextEncoder().encode(s));
      const ec = fEc.value;
      qr = lib(0, ec);
      qr.addData(text, 'Byte');
      qr.make();
      const n = qr.getModuleCount();
      const margin = clamp(parseInt(fMargin.value, 10) || 0, 0, 10);
      const size = 512;
      const cell = Math.max(1, Math.floor(size / (n + margin * 2)));
      const px = cell * (n + margin * 2);
      canvas.width = px; canvas.height = px;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = fBg.value;
      ctx.fillRect(0, 0, px, px);
      ctx.fillStyle = fFg.value;
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          if (qr.isDark(r, c)) ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
        }
      }
      const bytes = new TextEncoder().encode(text).length;
      payloadInfo.textContent = `${n} × ${n} modules · ${bytes} bytes · level ${ec}` + (bytes > 900 ? ' · quite dense: test it on a phone' : '');
      status(previewMsg, '', 'plain');
      [btnPng, btnSvg, btnCopy].forEach(b => { b.disabled = false; });
    } catch (e) {
      qr = null;
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      payloadInfo.textContent = '';
      [btnPng, btnSvg, btnCopy].forEach(b => { b.disabled = true; });
      status(previewMsg, e.message || String(e), 'err');
    }
  }

  const redraw = () => { draw(); };

  [fUrl, fText, fName, fOrg, fTitle, fPhone, fEmail, fSite, fSsid, fPass, fMargin].forEach(el =>
    el.addEventListener('input', redraw));
  [fSec, fEc, fSize, fFg, fBg].forEach(el => el.addEventListener('change', redraw));
  fHidden.addEventListener('change', redraw);

  function showFields() {
    Object.entries(fieldSets).forEach(([k, el]) => { el.hidden = k !== type; });
    draw();
  }

  /* ---------------------------------------------------------------- downloads */

  async function downloadPng() {
    if (!qr) return;
    try {
      const target = clamp(parseInt(fSize.value, 10) || 512, 128, 2048);
      const n = qr.getModuleCount();
      const margin = clamp(parseInt(fMargin.value, 10) || 0, 0, 10);
      const cell = Math.max(1, Math.round(target / (n + margin * 2)));
      const px = cell * (n + margin * 2);
      const out = makeCanvas(px, px);
      const ctx = out.getContext('2d');
      ctx.fillStyle = fBg.value;
      ctx.fillRect(0, 0, px, px);
      ctx.fillStyle = fFg.value;
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + margin) * cell, (r + margin) * cell, cell, cell);
      }
      out.toBlob(blob => {
        if (!blob) return status(previewMsg, 'The PNG could not be created.', 'err');
        downloadBlob(blob, safeName('qr-' + type, 'png'));
        status(previewMsg, `PNG saved (${px} × ${px} px).`, 'ok');
      }, 'image/png');
    } catch (e) { status(previewMsg, 'Download failed: ' + (e.message || e), 'err'); }
  }

  function svgString() {
    const n = qr.getModuleCount();
    const margin = clamp(parseInt(fMargin.value, 10) || 0, 0, 10);
    const total = n + margin * 2;
    let path = '';
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < n) {
        if (!qr.isDark(r, c)) { c++; continue; }
        let len = 0;
        while (c + len < n && qr.isDark(r, c + len)) len++;
        path += `M${c + margin} ${r + margin}h${len}v1h-${len}z`;
        c += len;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${total * 8}" height="${total * 8}" shape-rendering="crispEdges" role="img" aria-label="QR code">` +
      `<rect width="${total}" height="${total}" fill="${fBg.value}"/><path d="${path}" fill="${fFg.value}"/></svg>`;
  }

  function downloadSvg() {
    if (!qr) return;
    try {
      downloadText(svgString(), safeName('qr-' + type, 'svg'), 'image/svg+xml;charset=utf-8');
      status(previewMsg, 'SVG saved — it stays sharp at any printed size.', 'ok');
    } catch (e) { status(previewMsg, 'Download failed: ' + (e.message || e), 'err'); }
  }

  async function copyPayload() {
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload);
      status(previewMsg, 'Content copied to the clipboard.', 'ok');
    } catch (e) {
      status(previewMsg, 'The browser blocked clipboard access. Select the text below and copy it manually:\n' + payload, 'wa');
    }
  }

  /* ---------------------------------------------------------------- scanning */

  function renderScanPlaceholder() {
    scanResult.hidden = false;
    scanResult.innerHTML = '';
    scanResult.append(h('p', { class: 'hint' }, 'Decoded text appears here.'));
  }

  function showScan(text, source) {
    lastScan = text;
    scanResult.innerHTML = '';
    const isUrl = /^https?:\/\//i.test(text.trim());
    scanResult.append(
      h('h3', { style: { marginBottom: '8px' } }, 'Decoded ' + (isUrl ? 'link' : 'content')),
      h('textarea', { readonly: true, rows: '5', 'aria-label': 'Decoded content', style: { minHeight: '96px' } }, text),
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('button', {
          type: 'button', class: 'btn gh sm',
          onclick: async () => {
            try { await navigator.clipboard.writeText(text); status(scanMsg, 'Copied.', 'ok'); }
            catch (e) { status(scanMsg, 'Copy was blocked by the browser; select the text instead.', 'wa'); }
          },
        }, 'Copy'),
        isUrl ? h('a', { class: 'btn sm', href: text, target: '_blank', rel: 'noopener noreferrer' }, 'Open link') : null,
      ),
      h('p', { class: 'hint', style: { marginTop: '8px' } }, 'Source: ' + source),
    );
    status(scanMsg, 'Code read successfully.', 'ok');
  }

  async function scanFile(file) {
    status(scanMsg, 'Reading the image…', 'info');
    try {
      const jsQR = await ensureJSQR();
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const hh = Math.max(1, Math.round(bmp.height * scale));
      scanCanvas.width = w; scanCanvas.height = hh;
      const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0, w, hh);
      const data = ctx.getImageData(0, 0, w, hh);
      const found = jsQR(data.data, w, hh, { inversionAttempts: 'attemptBoth' });
      if (!found || !found.data) {
        status(scanMsg, 'No QR code was found. Try a sharper, closer image with the whole code visible.', 'wa');
        return;
      }
      showScan(found.data, file.name);
    } catch (e) {
      status(scanMsg, 'Scan failed: ' + (e.message || e), 'err');
    }
  }

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return status(scanMsg, 'This browser cannot open a camera here. Upload a screenshot of the code instead.', 'wa');
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      scanVideo.srcObject = stream;
      await scanVideo.play();
      camBtn.hidden = true; camStop.hidden = false;
      status(scanMsg, 'Point the camera at a QR code…', 'info');
      const jsQR = await ensureJSQR();
      const tick = () => {
        if (!stream) return;
        if (scanVideo.readyState === scanVideo.HAVE_ENOUGH_DATA) {
          const w = scanVideo.videoWidth, hh = scanVideo.videoHeight;
          if (w && hh) {
            const scale = Math.min(1, 900 / Math.max(w, hh));
            scanCanvas.width = Math.round(w * scale);
            scanCanvas.height = Math.round(hh * scale);
            const ctx = scanCanvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(scanVideo, 0, 0, scanCanvas.width, scanCanvas.height);
            const img = ctx.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
            const found = jsQR(img.data, scanCanvas.width, scanCanvas.height, { inversionAttempts: 'dontInvert' });
            if (found && found.data && found.data !== lastScan) { showScan(found.data, 'camera'); }
          }
        }
        scanTimer = setTimeout(() => requestAnimationFrame(tick), 220);
      };
      tick();
    } catch (e) {
      const msg = e && e.name === 'NotAllowedError'
        ? 'Camera permission was refused. Allow it in the address bar, or upload an image instead.'
        : 'The camera could not start (' + (e.message || e) + '). Upload an image instead.';
      status(scanMsg, msg, 'wa');
      stopCamera();
    }
  }

  function stopCamera() {
    clearTimeout(scanTimer); scanTimer = 0;
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    scanVideo.srcObject = null;
    camBtn.hidden = false; camStop.hidden = true;
  }

  function setMode(m) {
    mode = m;
    const scan = m === 'scan';
    tabCreate.classList.toggle('on', !scan);
    tabScan.classList.toggle('on', scan);
    createPane.hidden = scan;
    scanPane.hidden = !scan;
    if (!scan) stopCamera();
  }

  showFields();

  return () => stopCamera();
}
