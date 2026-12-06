/* dev-toolbox.js — eight developer utilities in one tabbed app.
   All work happens in the page: nothing is uploaded and no key is needed. */

import { h, status, downloadText, debounce, fmtBytes } from './core.js';
import { tabbed, copyText, fld, escapeHtml, textToBase64, base64ToText, base64ToBytes,
  bytesToBase64, uuid4, randomToken, relativeTime } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const area = (placeholder, rows = 9, readonly = false) =>
  h('textarea', { rows, placeholder, spellcheck: 'false', readonly });
const actions = (...kids) => h('div', { class: 'row' }, ...kids);

/* ------------------------------------------------------------- JSON */

function jsonStats(value) {
  let keys = 0, depth = 0, arrays = 0, values = 0;
  const walk = (v, d) => {
    depth = Math.max(depth, d);
    if (Array.isArray(v)) { arrays++; values += v.length; v.forEach(x => walk(x, d + 1)); return; }
    if (v && typeof v === 'object') {
      const ks = Object.keys(v); keys += ks.length; values += ks.length;
      ks.forEach(k => walk(v[k], d + 1)); return;
    }
    values++;
  };
  walk(value, 1);
  return { keys, depth, arrays, values };
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort((a, b) => a.localeCompare(b)).reduce((acc, k) => {
      acc[k] = sortKeys(value[k]); return acc;
    }, {});
  }
  return value;
}

function buildJson(pane) {
  const input = area('Paste JSON here — an API response, a config file, anything…', 12);
  const note = msg();
  const info = h('div', { class: 'stats' });
  const indent = h('select', { 'aria-label': 'Indent' },
    h('option', { value: '2' }, '2 spaces'), h('option', { value: '4' }, '4 spaces'),
    h('option', { value: '\t' }, 'Tab'), h('option', { value: '0' }, 'Minified'));
  const sort = h('input', { type: 'checkbox' });

  const errPosition = e => {
    const m = /position (\d+)/i.exec(e.message || '');
    if (!m) return '';
    const pos = +m[1];
    const before = input.value.slice(0, pos);
    const line = before.split('\n').length;
    const col = pos - before.lastIndexOf('\n');
    return ` (line ${line}, column ${col})`;
  };

  const parse = () => {
    const text = input.value.trim();
    if (!text) { status(note, 'Paste some JSON first.', 'wa'); return null; }
    try { return JSON.parse(text); }
    catch (e) {
      status(note, 'Invalid JSON: ' + (e.message || 'could not parse') + errPosition(e), 'err');
      return null;
    }
  };

  const show = value => {
    const s = jsonStats(value);
    info.innerHTML = '';
    info.append(
      h('div', { class: 'stat' }, h('b', {}, s.keys.toLocaleString()), h('small', {}, 'Keys')),
      h('div', { class: 'stat' }, h('b', {}, String(s.depth)), h('small', {}, 'Max depth')),
      h('div', { class: 'stat' }, h('b', {}, String(s.arrays)), h('small', {}, 'Arrays')),
      h('div', { class: 'stat' }, h('b', {}, s.values.toLocaleString()), h('small', {}, 'Values')),
      h('div', { class: 'stat' }, h('b', {}, fmtBytes(new Blob([input.value]).size)), h('small', {}, 'Size')),
    );
  };

  const run = (mode, quiet = false) => {
    const value = parse();
    if (value === null && input.value.trim() !== 'null') return;
    const space = indent.value === '\t' ? '\t' : Number(indent.value);
    const data = sort.checked ? sortKeys(value) : value;
    let out;
    if (mode === 'minify') out = JSON.stringify(data);
    else out = JSON.stringify(data, null, space || 0);
    input.value = out;
    show(value);
    if (!quiet) {
      status(note, mode === 'minify'
        ? `Minified to ${fmtBytes(new Blob([out]).size)}.`
        : `Valid JSON · formatted with ${space === 0 ? 'no' : space === '\t' ? 'tabs' : space + ' spaces'}.`, 'ok');
    }
  };

  const fileInput = h('input', { type: 'file', accept: '.json,.txt,application/json,text/plain', hidden: true });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { status(note, 'That file is over 8 MB.', 'err'); return; }
    input.value = await f.text();
    status(note, `Loaded ${f.name}.`, 'ok');
    fileInput.value = '';
  });

  pane.append(
    panel(
      h('div', { class: 'row between' },
        h('div', { class: 'row' }, fld('Indent', indent), h('label', { class: 'check' }, sort, h('span', {}, 'Sort keys A→Z'))),
        h('button', { type: 'button', class: 'btn sm gh', onclick: () => fileInput.click() }, 'Open .json'),
      ),
      fileInput,
      input,
      actions(
        h('button', { type: 'button', class: 'btn', onclick: () => run('format') }, 'Format'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => run('minify') }, 'Minify'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          const v = parse(); if (v === null && input.value.trim() !== 'null') return;
          show(v); status(note, 'Valid JSON.', 'ok');
        } }, 'Validate'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => {
          if (!input.value) { status(note, 'Nothing to copy.', 'wa'); return; }
          status(note, (await copyText(input.value)) ? 'JSON copied.' : 'Copy failed.', 'ok');
        } }, 'Copy'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          if (!input.value) { status(note, 'Nothing to download.', 'wa'); return; }
          downloadText(input.value, 'data.json', 'application/json');
          status(note, 'Downloaded data.json.', 'ok');
        } }, 'Download'),
      ),
      info,
      note,
    ),
  );
}

/* ------------------------------------------------------------- Base64 */

function buildBase64(pane) {
  const note = msg();
  const mode = h('select', { 'aria-label': 'Mode' },
    h('option', { value: 'enc' }, 'Text → Base64'),
    h('option', { value: 'dec' }, 'Base64 → Text'),
    h('option', { value: 'file' }, 'File → Base64'));
  const input = area('Type or paste text…', 9);
  const output = area('Result appears here.', 9, true);
  const urlSafe = h('input', { type: 'checkbox' });
  const fileInput = h('input', { type: 'file', hidden: true });
  const fileRow = h('div', { class: 'row', hidden: true },
    h('button', { type: 'button', class: 'btn gh', onclick: () => fileInput.click() }, 'Choose file'),
    h('span', { class: 'hint', id: 'b64FileName' }, 'No file chosen'),
  );
  let fileBytes = null, fileName = '', fileMime = '';

  const toUrlSafe = s => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromUrlSafe = s => s.replace(/-/g, '+').replace(/_/g, '/');

  const run = () => {
    try {
      if (mode.value === 'enc') {
        const b64 = textToBase64(input.value);
        output.value = urlSafe.checked ? toUrlSafe(b64) : b64;
        status(note, input.value ? `Encoded ${input.value.length.toLocaleString()} characters to ${output.value.length.toLocaleString()} Base64 characters.` : 'Type some text first.', input.value ? 'ok' : 'wa');
      } else if (mode.value === 'dec') {
        if (!input.value.trim()) { output.value = ''; status(note, 'Paste Base64 to decode.', 'wa'); return; }
        const clean = fromUrlSafe(input.value.trim());
        output.value = base64ToText(clean);
        status(note, `Decoded ${output.value.length.toLocaleString()} characters.`, 'ok');
      } else {
        if (!fileBytes) { status(note, 'Choose a file first.', 'wa'); return; }
        const b64 = bytesToBase64(fileBytes);
        output.value = `data:${fileMime || 'application/octet-stream'};base64,${b64}`;
        status(note, `${fileName} · ${fmtBytes(fileBytes.length)} → ${fmtBytes(output.value.length)} of Base64 text.`, 'ok');
      }
    } catch (e) {
      output.value = '';
      status(note, 'That is not valid Base64: ' + (e.message || 'decode failed'), 'err');
    }
  };

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { status(note, `${f.name} is ${fmtBytes(f.size)}; the limit is 5 MB for Base64.`, 'err'); return; }
    fileBytes = new Uint8Array(await f.arrayBuffer());
    fileName = f.name;
    fileMime = f.type || 'application/octet-stream';
    const label = document.getElementById('b64FileName');
    if (label) label.textContent = `${f.name} (${fmtBytes(f.size)})`;
    mode.value = 'file';
    syncMode();
    run();
    fileInput.value = '';
  });

  function syncMode() {
    const isFile = mode.value === 'file';
    fileRow.hidden = !isFile;
    input.readOnly = false;
    input.placeholder = mode.value === 'dec' ? 'Paste Base64 (data: URLs are fine)…' : 'Type or paste text…';
    output.value = '';
  }

  mode.addEventListener('change', syncMode);
  input.addEventListener('input', debounce(run, 250));
  urlSafe.addEventListener('change', run);

  pane.append(
    panel(
      h('div', { class: 'row' }, fld('Mode', mode), h('label', { class: 'check' }, urlSafe, h('span', {}, 'URL-safe alphabet (- and _)'))),
      input,
      fileRow, fileInput,
      actions(
        h('button', { type: 'button', class: 'btn', onclick: run }, 'Convert'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => {
          if (!output.value) { status(note, 'Nothing to copy yet.', 'wa'); return; }
          status(note, (await copyText(output.value)) ? 'Copied.' : 'Copy failed.', 'ok');
        } }, 'Copy result'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          if (!output.value) { status(note, 'Nothing to download yet.', 'wa'); return; }
          downloadText(output.value, mode.value === 'file' ? 'base64.txt' : 'base64-output.txt');
          status(note, 'Downloaded the result.', 'ok');
        } }, 'Download'),
      ),
      note,
    ),
    panel(h('label', { for: 'b64Out' }, 'Result'), output),
  );
  output.id = 'b64Out';
}

/* ------------------------------------------------------------- URL */

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_ga|ref|igshid|si)$/i;

function buildUrl(pane) {
  const note = msg();
  const input = h('input', { type: 'text', placeholder: 'https://example.com/page?utm_source=newsletter&id=42' });
  const output = h('input', { type: 'text', readonly: true, placeholder: 'Result' });
  const table = h('div');
  const tracker = h('div');

  const parse = () => {
    const raw = input.value.trim();
    if (!raw) { status(note, 'Paste a URL first.', 'wa'); table.innerHTML = ''; tracker.innerHTML = ''; return null; }
    try {
      const u = new URL(raw.includes('://') ? raw : 'https://' + raw);
      return u;
    } catch (e) {
      status(note, 'That does not look like a valid URL.', 'err');
      table.innerHTML = ''; tracker.innerHTML = '';
      return null;
    }
  };

  const draw = () => {
    const u = parse();
    if (!u) return;
    const rows = [
      ['Protocol', u.protocol.replace(':', '')], ['Host', u.hostname], ['Port', u.port || '(default)'],
      ['Path', u.pathname], ['Hash', u.hash || '(none)'],
    ];
    const params = [...u.searchParams.entries()];
    table.innerHTML = '';
    const t = h('table', { class: 'tbl' });
    rows.forEach(([k, v]) => t.append(h('tr', {}, h('th', {}, k), h('td', { class: 'mono' }, v))));
    table.append(t);

    const q = h('table', { class: 'tbl' });
    q.append(h('tr', {}, h('th', {}, 'Query parameter'), h('th', {}, 'Value')));
    if (params.length) params.forEach(([k, v]) => q.append(h('tr', {}, h('td', { class: 'mono' }, k), h('td', { class: 'mono' }, v))));
    else q.append(h('tr', {}, h('td', { colspan: '2', class: 'hint' }, 'No query parameters.')));
    table.append(h('h3', {}, `Query parameters (${params.length})`), q);

    const trackers = params.filter(([k]) => TRACKING.test(k));
    tracker.innerHTML = '';
    if (trackers.length) {
      tracker.append(
        h('p', { class: 'hint' }, `This link carries ${trackers.length} tracking parameter${trackers.length === 1 ? '' : 's'}: ${trackers.map(([k]) => k).join(', ')}.`),
        h('button', { type: 'button', class: 'btn sm', onclick: () => {
          const clean = new URL(u.toString());
          trackers.forEach(([k]) => clean.searchParams.delete(k));
          output.value = clean.toString();
          status(note, 'Tracking parameters removed — the cleaned link is in the result box.', 'ok');
        } }, 'Remove tracking'),
      );
    }
  };

  const encodeAll = full => {
    try {
      output.value = full ? encodeURI(input.value) : encodeURIComponent(input.value);
      status(note, full ? 'Encoded as a full URL.' : 'Encoded as a single component.', 'ok');
    } catch (e) { status(note, 'Could not encode that text.', 'err'); }
  };

  pane.append(
    panel(
      h('label', { for: 'urlIn' }, 'URL'), input,
      actions(
        h('button', { type: 'button', class: 'btn', onclick: draw }, 'Parse'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => encodeAll(true) }, 'Encode URL'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => encodeAll(false) }, 'Encode component'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          if (!input.value.trim()) { status(note, 'Paste an encoded URL to decode.', 'wa'); return; }
          try { output.value = decodeURIComponent(input.value); status(note, 'Decoded as a component.', 'ok'); }
          catch (e) { try { output.value = decodeURI(input.value); status(note, 'Decoded as a URL.', 'ok'); } catch (e2) { status(note, 'That is not valid percent-encoding.', 'err'); } }
        } }, 'Decode'),
      ),
      h('label', { for: 'urlOut' }, 'Result'), output,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn gh sm', onclick: async () => {
        if (!output.value) { status(note, 'Nothing to copy.', 'wa'); return; }
        status(note, (await copyText(output.value)) ? 'Copied.' : 'Copy failed.', 'ok');
      } }, 'Copy result')),
      tracker,
      note,
    ),
    panel(h('h2', {}, 'Breakdown'), table),
  );
  input.id = 'urlIn'; output.id = 'urlOut';
}

/* ------------------------------------------------------------- HTML entities */

function buildHtml(pane) {
  const note = msg();
  const input = area('<p>Hello & welcome</p> — or text with &amp; entities to decode', 9);
  const output = area('Result', 9, true);
  pane.append(
    panel(
      input,
      actions(
        h('button', { type: 'button', class: 'btn', onclick: () => {
          output.value = escapeHtml(input.value);
          status(note, 'Escaped all HTML special characters.', 'ok');
        } }, 'Encode'),
        h('button', { type: 'button', class: 'btn', onclick: () => {
          const ta = document.createElement('textarea');
          ta.innerHTML = input.value;
          output.value = ta.value;
          status(note, 'Decoded HTML entities.', 'ok');
        } }, 'Decode'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          const div = document.createElement('div');
          div.innerHTML = input.value;
          output.value = (div.textContent || '').replace(/\s+\n/g, '\n').trim();
          status(note, 'Stripped every HTML tag and kept the text.', 'ok');
        } }, 'Strip tags'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => {
          if (!output.value) { status(note, 'Nothing to copy yet.', 'wa'); return; }
          status(note, (await copyText(output.value)) ? 'Copied.' : 'Copy failed.', 'ok');
        } }, 'Copy'),
      ),
      note,
    ),
    panel(h('label', { for: 'htmlOut' }, 'Result'), output),
  );
  output.id = 'htmlOut';
}

/* ------------------------------------------------------------- hash */

function buildHash(pane) {
  const note = msg();
  const algo = h('select', { 'aria-label': 'Algorithm' },
    h('option', { value: 'SHA-256' }, 'SHA-256'), h('option', { value: 'SHA-1' }, 'SHA-1'),
    h('option', { value: 'SHA-384' }, 'SHA-384'), h('option', { value: 'SHA-512' }, 'SHA-512'));
  const input = area('Type or paste text to hash…', 7);
  const expected = h('input', { type: 'text', placeholder: 'Expected hash (optional) — paste to compare' });
  const out = h('div', { class: 'hashOut' });
  const fileInput = h('input', { type: 'file', hidden: true });
  const fileLabel = h('span', { class: 'hint' }, 'No file chosen');
  let mode = 'text';
  let fileData = null;

  const render = (hex, b64, bytes) => {
    out.innerHTML = '';
    const row = (label, value) => {
      const code = h('code', { class: 'mono wrap' }, value);
      return h('div', { class: 'hashRow' },
        h('span', { class: 'hashLabel' }, label), code,
        h('button', { type: 'button', class: 'btn sm gh', onclick: async () => {
          status(note, (await copyText(value)) ? `${label} copied.` : 'Copy failed.', 'ok');
        } }, 'Copy'));
    };
    out.append(row('Hex', hex), row('Base64', b64));
    if (bytes != null) out.append(h('p', { class: 'hint' }, `Hashed ${fmtBytes(bytes)} of data with ${algo.value}.`));

    const want = expected.value.trim().replace(/^sha\d+[-:]?/i, '').toLowerCase();
    if (want) {
      const match = want === hex.toLowerCase() || want === b64.toLowerCase();
      out.append(h('p', { class: 'msg ' + (match ? 'ok' : 'err') }, match ? '✓ The hash matches your expected value.' : '✗ The hash does not match your expected value.'));
    }
  };

  const digest = async data => {
    if (!(window.crypto && crypto.subtle)) {
      status(note, 'Hashing needs a secure page (https:// or localhost). Open the site over https and try again.', 'err');
      return;
    }
    try {
      const buf = typeof data === 'string' ? new TextEncoder().encode(data) : data;
      const hash = await crypto.subtle.digest(algo.value, buf);
      const bytes = new Uint8Array(hash);
      const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
      render(hex, bytesToBase64(bytes), typeof data === 'string' ? new TextEncoder().encode(data).length : data.byteLength);
      status(note, `${algo.value} hash ready.`, 'ok');
    } catch (e) {
      status(note, 'Could not hash that data: ' + (e.message || e), 'err');
    }
  };

  const run = () => { if (mode === 'file' && fileData) digest(fileData); else if (input.value) digest(input.value); else status(note, 'Type something to hash.', 'wa'); };

  algo.addEventListener('change', run);
  expected.addEventListener('input', debounce(run, 300));
  input.addEventListener('input', debounce(() => { if (mode === 'text') run(); }, 350));

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > 100 * 1024 * 1024) { status(note, 'Files over 100 MB are not supported here.', 'err'); return; }
    fileData = new Uint8Array(await f.arrayBuffer());
    mode = 'file';
    fileLabel.textContent = `${f.name} (${fmtBytes(f.size)})`;
    input.value = '';
    run();
    fileInput.value = '';
  });

  pane.append(
    panel(
      h('div', { class: 'row' }, fld('Algorithm', algo)),
      input,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn gh', onclick: () => fileInput.click() }, 'Hash a file instead'),
        fileLabel, fileInput,
      ),
      h('label', { for: 'hashExpected' }, 'Compare with an expected hash'),
      expected,
      actions(h('button', { type: 'button', class: 'btn', onclick: () => { mode = 'text'; run(); } }, 'Hash text')),
      note,
    ),
    panel(h('h2', {}, 'Digest'), out, h('p', { class: 'hint' }, 'MD5 is not available in the browser’s built-in crypto. These are the SHA-2 family digests used by GitHub, npm and most download pages.')),
  );
  expected.id = 'hashExpected';
}

/* ------------------------------------------------------------- JWT */

function b64urlJson(part) {
  const clean = part.replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - clean.length % 4) % 4);
  const text = new TextDecoder().decode(base64ToBytes(padded));
  return JSON.parse(text);
}

function buildJwt(pane) {
  const note = msg();
  const input = area('Paste a JWT (three parts separated by dots)…', 6);
  const out = h('div');
  const claims = h('div');

  const decode = () => {
    out.innerHTML = ''; claims.innerHTML = '';
    const token = input.value.trim();
    if (!token) { status(note, 'Paste a token first.', 'wa'); return; }
    const parts = token.split('.');
    if (parts.length !== 3) { status(note, 'A JWT has three parts separated by dots — this one has ' + parts.length + '.', 'err'); return; }
    let header, payload;
    try { header = b64urlJson(parts[0]); } catch (e) { status(note, 'The header is not valid Base64URL JSON.', 'err'); return; }
    try { payload = b64urlJson(parts[1]); } catch (e) { status(note, 'The payload is not valid Base64URL JSON.', 'err'); return; }

    out.append(
      h('h3', {}, 'Header'), h('pre', { class: 'codebox' }, JSON.stringify(header, null, 2)),
      h('h3', {}, 'Payload'), h('pre', { class: 'codebox' }, JSON.stringify(payload, null, 2)),
    );

    const now = Math.floor(Date.now() / 1000);
    const rows = [];
    if (payload.iss) rows.push(['Issuer (iss)', payload.iss]);
    if (payload.sub) rows.push(['Subject (sub)', payload.sub]);
    if (payload.aud) rows.push(['Audience (aud)', Array.isArray(payload.aud) ? payload.aud.join(', ') : payload.aud]);
    if (payload.exp) {
      const d = new Date(payload.exp * 1000);
      rows.push(['Expires (exp)', `${d.toLocaleString()} · ${payload.exp < now ? 'EXPIRED' : relativeTime(d).replace('from now', 'left')}`]);
    }
    if (payload.iat) rows.push(['Issued (iat)', new Date(payload.iat * 1000).toLocaleString()]);
    if (payload.nbf) rows.push(['Not before (nbf)', new Date(payload.nbf * 1000).toLocaleString() + (payload.nbf > now ? ' · not valid yet' : '')]);
    const t = h('table', { class: 'tbl' });
    rows.forEach(([k, v]) => t.append(h('tr', {}, h('th', {}, k), h('td', {}, v))));
    const expired = payload.exp ? payload.exp < now : false;
    claims.append(
      h('p', { class: 'msg ' + (expired ? 'err' : 'ok') }, expired ? 'This token is expired.' : 'This token is not expired (expiry is not proof of validity).'),
      rows.length ? t : h('p', { class: 'hint' }, 'No registered claims in the payload.'),
      h('p', { class: 'hint' }, 'The signature is shown below but NOT verified — verification needs the issuer’s secret or public key, which must never be pasted into a web page.'),
      h('code', { class: 'mono wrap' }, parts[2].slice(0, 120) + (parts[2].length > 120 ? '…' : '')),
    );
    status(note, 'Decoded locally. Treat the contents as untrusted input.', 'ok');
  };

  pane.append(
    panel(input, actions(
      h('button', { type: 'button', class: 'btn', onclick: decode }, 'Decode token'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; out.innerHTML = ''; claims.innerHTML = ''; status(note, '', 'plain'); } }, 'Clear'),
    ), note),
    panel(h('h2', {}, 'Claims'), claims),
    panel(h('h2', {}, 'Decoded'), out),
  );
}

/* ------------------------------------------------------------- UUID */

function buildUuid(pane) {
  const note = msg();
  const count = h('input', { type: 'number', min: '1', max: '200', value: '5', 'aria-label': 'How many' });
  const upper = h('input', { type: 'checkbox' });
  const noHyphens = h('input', { type: 'checkbox' });
  const tokLen = h('input', { type: 'number', min: '8', max: '128', value: '32', 'aria-label': 'Token length' });
  const out = area('', 10, true);

  const makeUuids = () => {
    const n = Math.max(1, Math.min(200, parseInt(count.value, 10) || 1));
    const list = Array.from({ length: n }, () => {
      let v = uuid4();
      if (noHyphens.checked) v = v.replace(/-/g, '');
      if (upper.checked) v = v.toUpperCase();
      return v;
    });
    out.value = list.join('\n');
    status(note, `${n} UUID v4 value${n === 1 ? '' : 's'} generated.`, 'ok');
  };

  pane.append(
    panel(
      h('div', { class: 'row' }, fld('How many', count),
        h('label', { class: 'check' }, upper, h('span', {}, 'Uppercase')),
        h('label', { class: 'check' }, noHyphens, h('span', {}, 'No hyphens'))),
      actions(h('button', { type: 'button', class: 'btn', onclick: makeUuids }, 'Generate UUIDs')),
      h('hr'),
      h('div', { class: 'row' }, fld('Token length', tokLen),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          const n = Math.max(8, Math.min(128, parseInt(tokLen.value, 10) || 32));
          out.value = Array.from({ length: Math.max(1, Math.min(200, parseInt(count.value, 10) || 1)) }, () => randomToken(n)).join('\n');
          status(note, `Random token${count.value > 1 ? 's' : ''} of ${n} characters generated from the browser’s CSPRNG.`, 'ok');
        } }, 'Generate tokens')),
      note,
    ),
    panel(h('label', { for: 'uuidOut' }, 'Output'), out, actions(
      h('button', { type: 'button', class: 'btn', onclick: async () => {
        if (!out.value) makeUuids();
        status(note, (await copyText(out.value)) ? 'Copied.' : 'Copy failed.', 'ok');
      } }, 'Copy'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => {
        if (!out.value) makeUuids();
        downloadText(out.value, 'uuids.txt'); status(note, 'Downloaded uuids.txt.', 'ok');
      } }, 'Download'),
    )),
  );
  out.id = 'uuidOut';
  makeUuids();
}

/* ------------------------------------------------------------- timestamp */

function buildTimestamp(pane) {
  const note = msg();
  const now = h('div', { class: 'stats' });
  const input = h('input', { type: 'text', placeholder: '1700000000 or 2026-12-06T10:30:00Z' });
  const out = h('div');
  const localInput = h('input', { type: 'datetime-local' });

  const fmt = d => isNaN(d) ? null : {
    iso: d.toISOString(),
    local: d.toLocaleString(),
    date: d.toDateString(),
    time: d.toLocaleTimeString(),
    rel: relativeTime(d),
    unix: Math.floor(d.getTime() / 1000),
    ms: d.getTime(),
  };

  const drawNow = () => {
    const d = new Date();
    const f = fmt(d);
    now.innerHTML = '';
    now.append(
      h('div', { class: 'stat' }, h('b', {}, String(f.unix)), h('small', {}, 'Unix seconds')),
      h('div', { class: 'stat' }, h('b', {}, String(f.ms)), h('small', {}, 'Unix milliseconds')),
      h('div', { class: 'stat' }, h('b', {}, f.local), h('small', {}, 'Local time')),
      h('div', { class: 'stat' }, h('b', {}, d.toISOString().slice(11, 19)), h('small', {}, 'UTC time')),
    );
  };

  const convert = () => {
    const raw = input.value.trim();
    if (!raw) { status(note, 'Enter a timestamp or a date first.', 'wa'); out.innerHTML = ''; return; }
    let d;
    if (/^-?\d+(\.\d+)?$/.test(raw)) {
      const n = Number(raw);
      d = new Date(Math.abs(n) > 1e11 ? n : n * 1000);
    } else {
      d = new Date(raw);
    }
    if (isNaN(d)) { status(note, 'Could not read that as a date or timestamp.', 'err'); out.innerHTML = ''; return; }
    const f = fmt(d);
    const rows = [
      ['ISO 8601 (UTC)', f.iso], ['Local time', f.local], ['Date only', f.date], ['Time only', f.time],
      ['Unix seconds', String(f.unix)], ['Unix milliseconds', String(f.ms)], ['Relative', f.rel],
    ];
    out.innerHTML = '';
    const t = h('table', { class: 'tbl' });
    rows.forEach(([k, v]) => t.append(h('tr', {}, h('th', {}, k), h('td', { class: 'mono' }, v),
      h('td', {}, h('button', { type: 'button', class: 'btn sm gh', onclick: async () => {
        status(note, (await copyText(v)) ? `${k} copied.` : 'Copy failed.', 'ok');
      } }, 'Copy')))));
    out.append(t);
    status(note, `Interpreted as ${/^-?\d+$/.test(raw) ? (Math.abs(Number(raw)) > 1e11 ? 'milliseconds' : 'seconds') : 'a date string'}.`, 'ok');
  };

  localInput.addEventListener('change', () => {
    if (!localInput.value) return;
    const d = new Date(localInput.value);
    if (isNaN(d)) { status(note, 'That date could not be read.', 'err'); return; }
    input.value = String(Math.floor(d.getTime() / 1000));
    convert();
  });

  pane.append(
    panel(
      h('div', { class: 'row between' },
        h('h2', {}, 'Right now'), h('button', { type: 'button', class: 'btn sm gh', onclick: drawNow }, 'Refresh')),
      now,
    ),
    panel(
      h('label', { for: 'tsIn' }, 'Timestamp or date'), input,
      actions(
        h('button', { type: 'button', class: 'btn', onclick: convert }, 'Convert'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          input.value = String(Math.floor(Date.now() / 1000)); convert();
        } }, 'Use now'),
      ),
      h('label', { for: 'tsLocal' }, '…or pick a local date and time'), localInput,
      note,
    ),
    panel(h('h2', {}, 'All formats'), out),
  );
  input.id = 'tsIn'; localInput.id = 'tsLocal';
  drawNow(); convert();
  tsTimer = setInterval(drawNow, 30000);
}

let tsTimer = 0;

/* ------------------------------------------------------------- render */

export function render(root, opts = {}) {
  const cleanup = tabbed(root, [
    { key: 'json', label: 'JSON', build: buildJson },
    { key: 'base64', label: 'Base64', build: buildBase64 },
    { key: 'url', label: 'URL', build: buildUrl },
    { key: 'html', label: 'HTML entities', build: buildHtml },
    { key: 'hash', label: 'Hash', build: buildHash },
    { key: 'jwt', label: 'JWT', build: buildJwt },
    { key: 'uuid', label: 'UUID', build: buildUuid },
    { key: 'timestamp', label: 'Timestamp', build: buildTimestamp },
  ], opts.tab, { app: 'dev-toolbox', label: 'Developer tools' });
  return () => { clearInterval(tsTimer); tsTimer = 0; };
}
