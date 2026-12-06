/* csv-cleaner.js — trim, de-duplicate and empty-row removal for CSV text.
   The parser follows RFC 4180 closely enough for real exports: quoted fields,
   escaped quotes and line breaks inside quotes are all handled. */

import {
  h, status, fmtBytes, num, downloadBlob, downloadText, readTextFile, debounce, safeName,
} from './core.js';

const MAX_TEXT = 10 * 1024 * 1024;      // 10 MB of text
const MAX_ROWS = 200000;
const SAMPLE = `Name , Email , City , Notes
Asha Sharma , asha@example.com , Kathmandu , "VIP, annual"
Bikash Thapa,bikash@example.com,Pokhara,
Asha Sharma , asha@example.com , Kathmandu , "VIP, annual"

,,
Rita Gurung,rita@example.com,Lalitpur,"Asked for a quote
on 3 Dec"
rita gurung , rita@example.com , Lalitpur ,`;

export function render(root) {
  let parsed = null;          // { rows, delim }
  let cleaned = null;         // { rows, stats, removed, header }
  let sourceName = '';        // name of the opened file, used for the download

  /* ---------------------------------------------------------------- input */

  const fileInput = h('input', { type: 'file', accept: '.csv,text/csv,text/plain,.tsv', hidden: true });
  const fileBtn = h('button', { type: 'button', class: 'btn', onclick: () => fileInput.click() }, 'Open CSV file');
  const sampleBtn = h('button', { type: 'button', class: 'btn gh', onclick: () => loadSample() }, 'Load sample');
  const clearBtn = h('button', { type: 'button', class: 'btn gh', onclick: clearAll }, 'Clear');
  const fileInfo = h('p', { class: 'hint' });
  const textarea = h('textarea', {
    placeholder: 'Paste CSV text here, or open a .csv file…',
    'aria-label': 'CSV text', spellcheck: 'false',
    style: { minHeight: '150px', fontFamily: 'Consolas, monospace', fontSize: '12px' },
  });
  const inputMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!f) return;
    try {
      const text = await readTextFile(f, MAX_TEXT);
      textarea.value = text;
      sourceName = f.name;
      fileInfo.textContent = `${f.name} · ${fmtBytes(f.size)}`;
      status(inputMsg, '', 'plain');
      analyse(true);
    } catch (e) { status(inputMsg, e.message || String(e), 'err'); }
  });

  function loadSample() {
    textarea.value = SAMPLE;
    fileInfo.textContent = 'Sample data (7 data rows, duplicates, blanks and a multi-line cell)';
    analyse(true);
  }

  function clearAll() {
    textarea.value = '';
    fileInfo.textContent = '';
    sourceName = '';
    parsed = null; cleaned = null;
    status(inputMsg, '', 'plain');
    renderOutput();
  }

  /* ---------------------------------------------------------------- options */

  const optTrim = h('input', { type: 'checkbox', checked: true });
  const optEmpty = h('input', { type: 'checkbox', checked: true });
  const optDupes = h('input', { type: 'checkbox', checked: true });
  const optHeader = h('input', { type: 'checkbox', checked: true });
  const optCollapse = h('input', { type: 'checkbox' });
  const delimSelect = h('select', {},
    h('option', { value: 'auto' }, 'Detect automatically'),
    h('option', { value: ',' }, 'Comma  ,'),
    h('option', { value: ';' }, 'Semicolon  ;'),
    h('option', { value: '\t' }, 'Tab'),
    h('option', { value: '|' }, 'Pipe  |'),
  );

  const optionsPanel = h('div', { class: 'panel' },
    h('h2', {}, '2. Clean-up rules'),
    h('div', { class: 'field' }, h('label', {}, 'Column separator'), delimSelect),
    h('label', { class: 'check' }, optTrim, h('span', {}, 'Trim spaces at the start and end of every cell')),
    h('label', { class: 'check' }, optCollapse, h('span', {}, 'Collapse repeated spaces inside cells')),
    h('label', { class: 'check' }, optEmpty, h('span', {}, 'Remove rows where every cell is empty')),
    h('label', { class: 'check' }, optDupes, h('span', {}, 'Remove duplicate rows (the first one is kept)')),
    h('label', { class: 'check' }, optHeader, h('span', {}, 'First row is a header (never removed or de-duplicated)')),
    h('div', { class: 'row', style: { marginTop: '12px' } },
      h('button', { type: 'button', class: 'btn', onclick: () => analyse(true) }, 'Preview changes'),
    ),
  );

  /* ---------------------------------------------------------------- output */

  const statsBox = h('div', { hidden: true });
  const previewTable = h('div');
  const removedBox = h('div', { class: 'hint', style: { marginTop: '10px' } });
  const outMsg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const btnDownload = h('button', { type: 'button', class: 'btn', disabled: true, onclick: download }, 'Download cleaned CSV');
  const btnCopy = h('button', { type: 'button', class: 'btn gh', disabled: true, onclick: copyOut }, 'Copy cleaned CSV');
  const countLabel = h('p', { class: 'count', role: 'status', 'aria-live': 'polite' });

  const outPanel = h('div', { class: 'panel' },
    h('h2', {}, '3. Result'),
    countLabel,
    statsBox,
    previewTable,
    removedBox,
    h('div', { class: 'row', style: { marginTop: '12px' } }, btnDownload, btnCopy),
    outMsg,
  );

  root.append(
    h('div', { class: 'split' },
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '1. Your data'),
          h('div', { class: 'row' }, fileBtn, sampleBtn, clearBtn),
          fileInfo,
          h('div', { class: 'field', style: { marginTop: '10px' } }, textarea),
          inputMsg,
          h('p', { class: 'hint' }, 'The file is read locally. Nothing is uploaded and no row is ever sent anywhere.'),
        ),
        optionsPanel,
      ),
      h('div', {}, outPanel),
    ),
  );

  /* ---------------------------------------------------------------- parsing */

  function detectDelimiter(text) {
    const head = text.slice(0, 5000).split(/\r?\n/).slice(0, 6).join('\n');
    const cands = [',', ';', '\t', '|'];
    let best = ',', bestScore = -1;
    for (const d of cands) {
      let inQ = false, count = 0;
      for (let i = 0; i < head.length; i++) {
        const c = head[i];
        if (c === '"') inQ = !inQ;
        else if (c === d && !inQ) count++;
      }
      if (count > bestScore) { bestScore = count; best = d; }
    }
    return best;
  }

  function parseCsv(text, delim) {
    const rows = [];
    let row = [], field = '', inQuotes = false, i = 0;
    const s = text.replace(/^\uFEFF/, '');
    while (i < s.length) {
      const c = s[i];
      if (inQuotes) {
        if (c === '"') {
          if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        field += c; i++; continue;
      }
      /* A quoted field may follow spaces ("a, \"b,c\"" is common in exports),
         so the quote opens a field whenever nothing but whitespace precedes it. */
      if (c === '"' && field.trim() === '') { inQuotes = true; field = ''; i++; continue; }
      if (c === delim) { row.push(field); field = ''; i++; continue; }
      if (c === '\r') { i++; continue; }
      if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
      field += c; i++;
    }
    /* last line without a trailing newline */
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    /* a trailing newline must not create a phantom empty row */
    while (rows.length && rows[rows.length - 1].every(v => v === '')) {
      if (rows.length === 1) break;
      rows.pop();
    }
    return rows;
  }

  function quoteCell(v, delim) {
    const s = String(v ?? '');
    const needs = s.includes(delim) || s.includes('"') || s.includes('\n') || s.includes('\r') || /^\s|\s$/.test(s);
    return needs ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(rows, delim) {
    return rows.map(r => r.map(c => quoteCell(c, delim)).join(delim)).join('\r\n');
  }

  /* ---------------------------------------------------------------- cleaning */

  function analyse(notify) {
    outMsg.hidden = true;
    const text = textarea.value;
    if (!text.trim()) {
      parsed = null; cleaned = null;
      renderOutput();
      if (notify) status(inputMsg, 'Paste some CSV text or open a file first.', 'wa');
      return;
    }
    if (text.length > MAX_TEXT) {
      status(inputMsg, `That text is ${fmtBytes(text.length)}; the limit is ${fmtBytes(MAX_TEXT)}.`, 'err');
      return;
    }
    const chosen = delimSelect.value;
    const delim = chosen === 'auto' ? detectDelimiter(text) : chosen;
    let rows;
    try { rows = parseCsv(text, delim); }
    catch (e) { status(inputMsg, 'The CSV could not be read: ' + (e.message || e), 'err'); return; }

    if (rows.length > MAX_ROWS) {
      status(inputMsg, `That file has about ${num(rows.length, 0)} rows; the limit is ${num(MAX_ROWS, 0)}.`, 'err');
      return;
    }
    parsed = { rows, delim };

    const hasHeader = optHeader.checked;
    const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
    const stats = {
      read: rows.length, kept: 0, dupes: 0, empties: 0, trimmed: 0,
      ragged: 0, cols: width, delim,
    };
    const seen = new Set();
    const out = [];
    const removed = [];

    rows.forEach((row, idx) => {
      const isHeader = hasHeader && idx === 0;
      let cells = row.map(v => String(v ?? ''));
      if (optTrim.checked) {
        cells = cells.map(v => {
          const t = v.trim();
          if (t !== v) stats.trimmed++;
          return t;
        });
      }
      if (optCollapse.checked) cells = cells.map(v => v.replace(/[ \t]{2,}/g, ' '));

      if (!isHeader) {
        if (optEmpty.checked && cells.every(v => v === '')) {
          stats.empties++; removed.push({ n: idx + 1, why: 'empty', text: row.join(stats.delim) }); return;
        }
        if (optDupes.checked) {
          const key = cells.join('\u0001');
          if (seen.has(key)) { stats.dupes++; removed.push({ n: idx + 1, why: 'duplicate', text: row.join(stats.delim) }); return; }
          seen.add(key);
        }
        if (width && cells.length !== width) stats.ragged++;
      }
      out.push(cells);
      stats.kept++;
    });

    cleaned = { rows: out, stats, removed, header: hasHeader ? (out[0] || []) : null, delim };
    renderOutput();
    if (notify) status(inputMsg, '', 'plain');
  }

  /* ---------------------------------------------------------------- rendering */

  function renderOutput() {
    statsBox.innerHTML = '';
    previewTable.innerHTML = '';
    removedBox.innerHTML = '';
    btnDownload.disabled = !cleaned;
    btnCopy.disabled = !cleaned;

    if (!cleaned) {
      countLabel.textContent = 'Nothing loaded yet.';
      previewTable.append(h('p', { class: 'hint' }, 'Add CSV data on the left to see a cleaned preview here.'));
      statsBox.hidden = true;
      return;
    }
    const s = cleaned.stats;
    countLabel.textContent = `${num(s.kept, 0)} rows kept from ${num(s.read, 0)} · separator “${s.delim === '\t' ? 'tab' : s.delim}”`;
    statsBox.hidden = false;
    statsBox.append(h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', {}, num(s.read, 0)), h('small', {}, 'Rows read')),
      h('div', { class: 'stat' }, h('b', {}, num(s.kept, 0)), h('small', {}, 'Rows kept')),
      h('div', { class: 'stat' }, h('b', {}, num(s.dupes, 0)), h('small', {}, 'Duplicates')),
      h('div', { class: 'stat' }, h('b', {}, num(s.empties, 0)), h('small', {}, 'Empty rows')),
      h('div', { class: 'stat' }, h('b', {}, num(s.trimmed, 0)), h('small', {}, 'Cells trimmed')),
      h('div', { class: 'stat' }, h('b', {}, num(s.cols, 0)), h('small', {}, 'Columns')),
    ));

    /* preview table: header + up to 40 data rows */
    const maxCols = Math.min(s.cols || 1, 12);
    const head = cleaned.header && cleaned.header.length ? cleaned.header : null;
    const bodyRows = (head ? cleaned.rows.slice(1) : cleaned.rows).slice(0, 40);
    const table = h('table', { class: 'tbl' });
    if (head) {
      table.append(h('thead', {}, h('tr', {}, head.slice(0, maxCols).map((c, i) =>
        h('th', { scope: 'col' }, c || `Column ${i + 1}`)))));
    }
    table.append(h('tbody', {}, bodyRows.map(r => h('tr', {}, r.slice(0, maxCols).map(c =>
      h('td', {}, c === '' ? h('span', { class: 'muted' }, '—') : c))))));
    previewTable.append(
      h('h3', { style: { marginBottom: '8px' } }, 'Preview' + (cleaned.rows.length - (head ? 1 : 0) > 40 ? ' (first 40 rows)' : '')),
      h('div', { class: 'scroll' }, table),
    );

    if (s.ragged) {
      previewTable.append(h('p', { class: 'msg wa', style: { marginTop: '10px' } },
        `${num(s.ragged, 0)} row(s) have a different number of cells than the widest row. They are kept exactly as they are — check them before importing.`));
    }

    if (cleaned.removed.length) {
      const list = h('details', {},
        h('summary', { style: { cursor: 'pointer', fontWeight: '600' } },
          `Removed rows (${num(cleaned.removed.length, 0)})`),
        h('div', { class: 'scroll', style: { marginTop: '8px' } },
          h('table', { class: 'tbl' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Row'), h('th', {}, 'Reason'), h('th', {}, 'Content'))),
            h('tbody', {}, cleaned.removed.slice(0, 100).map(r => h('tr', {},
              h('td', { class: 'num' }, String(r.n)),
              h('td', {}, r.why),
              h('td', { class: 'mono' }, r.text.length > 120 ? r.text.slice(0, 120) + '…' : r.text),
            ))),
          ),
        ),
        cleaned.removed.length > 100 ? h('p', { class: 'hint', style: { padding: '6px 8px' } }, 'Only the first 100 removed rows are listed.') : null,
      );
      removedBox.append(list);
    }
  }

  /* ---------------------------------------------------------------- output actions */

  function outputName() {
    if (!sourceName) return 'cleaned-data.csv';
    return safeName(sourceName, '').replace(/-csv$/, '') + '-cleaned.csv';
  }

  function download() {
    if (!cleaned) return;
    const csv = toCsv(cleaned.rows, cleaned.delim);
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), outputName());
    status(outMsg, `Downloaded ${num(cleaned.stats.kept, 0)} rows (${fmtBytes(csv.length)}).`, 'ok');
    btnDownload.disabled = false;
  }

  async function copyOut() {
    if (!cleaned) return;
    try {
      await navigator.clipboard.writeText(toCsv(cleaned.rows, cleaned.delim));
      status(outMsg, 'Cleaned CSV copied to the clipboard.', 'ok');
    } catch (e) {
      status(outMsg, 'Clipboard access was blocked. Use “Download cleaned CSV” instead.', 'wa');
    }
  }

  const live = debounce(() => analyse(false), 320);
  textarea.addEventListener('input', live);
  [optTrim, optEmpty, optDupes, optHeader, optCollapse, delimSelect].forEach(el =>
    el.addEventListener('change', () => analyse(false)));

  renderOutput();
  return () => { /* nothing to clean up */ };
}
