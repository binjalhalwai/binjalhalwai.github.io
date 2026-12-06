/* spreadsheet.js — Spreadsheet Studio: view, analyse, pivot, chart and validate
   CSV/XLSX/JSON data. Files are read in the page; nothing is uploaded. */

import { h, status, dropzone, fmtBytes, downloadBlob } from './core.js';
import { tabbed, copyText, fld, toCsv } from './shared.js';
import {
  readDataFile, readWorkbook, writeWorkbook, downloadTable, makeTable,
  detectType, stats, pearson, num, round, drawChart,
} from './shared3.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const row = (...kids) => h('div', { class: 'row' }, ...kids);

/* One store shared by every tab, so a file loaded in the viewer is already
   there when the visitor opens Statistics or Charts. */
const store = { name: '', headers: [], rows: [], types: [], sheets: null, sheet: '', size: 0 };
const listeners = new Set();
const emit = () => listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });

function acceptData(headers, rows, meta = {}) {
  store.headers = headers;
  store.rows = rows;
  store.types = headers.map((_, i) => detectType(rows.map(r => r[i])));
  store.name = meta.name || store.name || 'data';
  if (meta.sheets) { store.sheets = meta.sheets; store.sheet = meta.sheet || ''; }
  if (meta.size) store.size = meta.size;
  emit();
}

async function loadFile(file) {
  const data = await readDataFile(file);
  if (file.name.toLowerCase().endsWith('.xlsx')) {
    // keep the workbook so another sheet can be chosen without re-reading
    try { const full = await readWorkbook(file); store.sheets = full.sheets; } catch (e) { store.sheets = null; }
  } else store.sheets = null;
  acceptData(data.headers, data.rows, { name: file.name, size: file.size, sheet: data.sheet });
  return data;
}

function pickSheet(name) {
  if (!store.sheets) return;
  const sh = store.sheets.find(s => s.name === name);
  if (!sh) return;
  store.sheet = name;
  acceptData(sh.headers, sh.rows, { sheet: name });
}

function loader(note, { multiple = false } = {}) {
  const input = dropzone({
    label: 'Choose a file',
    hint: 'CSV, TSV, XLSX or JSON · read on this device, never uploaded',
    accept: '.csv,.tsv,.txt,.xlsx,.xlsm,.json,text/csv,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    onFiles: async files => {
      if (!files.length) return;
      status(note, 'Reading ' + files[0].name + '…', 'info');
      try {
        const data = await loadFile(files[0]);
        status(note, `Loaded ${data.rows.length.toLocaleString()} rows × ${data.headers.length} columns from ${files[0].name}.`, 'ok');
      } catch (e) {
        status(note, e.message || 'That file could not be read.', 'err');
      }
    },
  });
  return input;
}

function sheetPicker(note) {
  const wrap = h('div', { class: 'row', hidden: true });
  const sel = h('select', { 'aria-label': 'Worksheet' });
  sel.addEventListener('change', () => { pickSheet(sel.value); status(note, 'Showing sheet “' + sel.value + '”.', 'ok'); });
  wrap.append(h('label', { class: 'inline' }, 'Worksheet', sel));
  const sync = () => {
    wrap.hidden = !store.sheets || store.sheets.length < 2;
    if (wrap.hidden) return;
    sel.innerHTML = '';
    store.sheets.forEach(s => sel.append(h('option', { value: s.name, selected: s.name === store.sheet }, s.name)));
  };
  listeners.add(sync);
  sync();
  return wrap;
}

function datasetLine() {
  const line = h('p', { class: 'hint' });
  const sync = () => {
    line.textContent = store.rows.length
      ? `${store.name || 'dataset'}${store.sheet ? ' · ' + store.sheet : ''} · ${store.rows.length.toLocaleString()} rows · ${store.headers.length} columns · ${fmtBytes(store.size || 0)}`
      : 'No file loaded yet. Everything below uses the file you choose here.';
  };
  listeners.add(sync);
  sync();
  return line;
}

/* ================================================================ viewer */

function buildViewer(pane) {
  const note = msg();
  const info = h('div', { class: 'stats' });
  const host = h('div');

  const exportRow = h('div', { class: 'row' },
    h('button', { type: 'button', class: 'btn', disabled: true, onclick: () => downloadTable(store.headers, store.rows, store.name || 'data', 'csv') }, 'Download CSV'),
    h('button', { type: 'button', class: 'btn gh', disabled: true, onclick: () => downloadTable(store.headers, store.rows, store.name || 'data', 'xlsx') }, 'Download XLSX'),
    h('button', { type: 'button', class: 'btn gh', disabled: true, onclick: () => downloadTable(store.headers, store.rows, store.name || 'data', 'json') }, 'Download JSON'),
  );

  const table = makeTable({ headers: ['No file loaded'], rows: [], pageSize: 50 });

  const sync = () => {
    host.innerHTML = '';
    if (!store.rows.length) {
      info.innerHTML = '';
      table.setData(['No file loaded'], [], ['text']);
      exportRow.querySelectorAll('button').forEach(b => { b.disabled = true; });
      return;
    }
    exportRow.querySelectorAll('button').forEach(b => { b.disabled = false; });
    const counts = { number: 0, text: 0, date: 0, boolean: 0, empty: 0 };
    store.types.forEach(t => { counts[t] = (counts[t] || 0) + 1; });
    info.innerHTML = '';
    info.append(
      h('div', { class: 'stat' }, h('b', {}, store.rows.length.toLocaleString()), h('small', {}, 'Rows')),
      h('div', { class: 'stat' }, h('b', {}, String(store.headers.length)), h('small', {}, 'Columns')),
      h('div', { class: 'stat' }, h('b', {}, String(counts.number)), h('small', {}, 'Numeric')),
      h('div', { class: 'stat' }, h('b', {}, String(counts.text)), h('small', {}, 'Text')),
      h('div', { class: 'stat' }, h('b', {}, String(counts.date)), h('small', {}, 'Dates')),
    );
    table.setData(store.headers, store.rows, store.types);
    host.append(table.el);
  };
  listeners.add(sync);

  pane.append(
    panel(
      h('h3', {}, 'Open a spreadsheet'),
      loader(note),
      sheetPicker(note),
      datasetLine(),
      note,
    ),
    info,
    exportRow,
    host,
    h('p', { class: 'hint' }, 'Click any column heading to sort. The filter box searches every cell. Large files are paged 50 rows at a time. Dates recognised from Excel date formats are shown as YYYY-MM-DD.'),
  );
  sync();
}

/* ================================================================ statistics */

function buildStats(pane) {
  const note = msg();
  const out = h('div');
  const numeric = h('div');

  const sync = () => {
    out.innerHTML = '';
    numeric.innerHTML = '';
    if (!store.rows.length) { out.append(h('p', { class: 'hint' }, 'Load a file in the Viewer tab first — this tab analyses the same data.')); return; }
    const rows = [];
    store.headers.forEach((name, i) => {
      const vals = store.rows.map(r => r[i]);
      const type = store.types[i];
      const nonEmpty = vals.filter(v => v !== '' && v != null);
      if (type === 'number') {
        const s = stats(vals);
        rows.push([name, 'number', s.n, s.missing, new Set(nonEmpty).size, s.min, s.max, s.mean, s.median, s.sd, s.q1, s.q3]);
      } else {
        rows.push([name, type, nonEmpty.length, vals.length - nonEmpty.length, new Set(nonEmpty.map(String)).size, '', '', '', '', '', '', '']);
      }
    });
    const t = makeTable({
      headers: ['Column', 'Type', 'Count', 'Missing', 'Unique', 'Min', 'Max', 'Mean', 'Median', 'Std dev', 'Q1', 'Q3'],
      rows, pageSize: 100,
    });
    out.append(t.el);

    // correlation matrix for numeric columns (first 8)
    const numericCols = store.headers.map((n, i) => [n, i]).filter(([, i]) => store.types[i] === 'number');
    if (numericCols.length >= 2) {
      const picked = numericCols.slice(0, 8);
      const matrix = picked.map(([nameA, a]) => [
        nameA,
        ...picked.map(([, b]) => {
          if (a === b) return 1;
          const r = pearson(store.rows.map(r2 => r2[a]), store.rows.map(r2 => r2[b]));
          return r == null ? '' : round(r, 3);
        }),
      ]);
      numeric.append(
        h('h3', { style: { marginTop: '18px' } }, 'Correlation matrix'),
        h('p', { class: 'hint' }, 'Pearson r between numeric columns. 1 = moves together, −1 = moves opposite, 0 = no linear relationship.'),
        makeTable({ headers: ['', ...picked.map(([n]) => n)], rows: matrix, pageSize: 20 }).el,
      );
    }
  };

  listeners.add(sync);
  pane.append(
    panel(h('h3', {}, 'Column statistics'), datasetLine(), note,
      h('p', { class: 'hint' }, 'Missing values, distinct values and the full numeric summary for every column.')),
    out,
    numeric,
  );
  sync();
}

/* ================================================================ pivot */

const AGGS = [['sum', 'Sum'], ['avg', 'Average'], ['count', 'Count'], ['min', 'Min'], ['max', 'Max'], ['distinct', 'Distinct count']];

function buildPivot(pane) {
  const note = msg();
  const rowSel = h('select', { 'aria-label': 'Group rows by' });
  const colSel = h('select', { 'aria-label': 'Split columns by (optional)' });
  const valSel = h('select', { 'aria-label': 'Value column' });
  const aggSel = h('select', { 'aria-label': 'Aggregation' }, ...AGGS.map(([v, t]) => h('option', { value: v }, t)));
  const runBtn = h('button', { type: 'button', class: 'btn' }, 'Build pivot');
  const out = h('div');

  const fill = () => {
    const opts = () => [['', '(none)'], ...store.headers.map((n, i) => [String(i), n])];
    const keep = el => el.value;
    const rv = keep(rowSel), cv = keep(colSel), vv = keep(valSel);
    rowSel.innerHTML = ''; colSel.innerHTML = ''; valSel.innerHTML = '';
    opts().forEach(([v, t]) => rowSel.append(h('option', { value: v }, t)));
    opts().forEach(([v, t]) => colSel.append(h('option', { value: v }, t)));
    store.headers.forEach((n, i) => valSel.append(h('option', { value: String(i) }, n)));
    const firstNum = store.types.findIndex(t => t === 'number');
    rowSel.value = rv && rv !== '' ? rv : '0';
    colSel.value = cv || '';
    valSel.value = vv || String(firstNum >= 0 ? firstNum : 0);
    if (aggSel.value === 'sum' && firstNum < 0) aggSel.value = 'count';
    rowSel.disabled = colSel.disabled = valSel.disabled = !store.rows.length;
    runBtn.disabled = !store.rows.length;
  };
  listeners.add(fill);

  const build = () => {
    out.innerHTML = '';
    if (!store.rows.length) { status(note, 'Load a file in the Viewer tab first.', 'wa'); return; }
    const ri = Number(rowSel.value);
    const ci = colSel.value === '' ? null : Number(colSel.value);
    const vi = Number(valSel.value);
    const agg = aggSel.value;
    if (rowSel.value === '') { status(note, 'Choose a column to group by.', 'wa'); return; }
    status(note, '', 'plain');

    const groups = new Map();
    const colKeys = new Set();
    for (const r of store.rows) {
      const key = String(r[ri] ?? '(blank)');
      const ck = ci == null ? '' : String(r[ci] ?? '(blank)');
      colKeys.add(ck);
      if (!groups.has(key)) groups.set(key, new Map());
      const inner = groups.get(key);
      if (!inner.has(ck)) inner.set(ck, []);
      inner.get(ck).push(r[vi]);
    }

    const reduce = values => {
      const nums = values.map(Number).filter(v => Number.isFinite(v));
      if (agg === 'count') return values.filter(v => v !== '' && v != null).length;
      if (agg === 'distinct') return new Set(values.filter(v => v !== '' && v != null)).size;
      if (!nums.length) return null;
      if (agg === 'sum') return nums.reduce((a, b) => a + b, 0);
      if (agg === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
      if (agg === 'min') return Math.min(...nums);
      if (agg === 'max') return Math.max(...nums);
      return null;
    };

    const cols = [...colKeys].sort();
    const headers = ['Group', ...(ci == null ? [store.headers[vi] + ' (' + agg + ')'] : cols), 'Total'];
    const rows = [];
    const totals = new Array(cols.length).fill(0);
    for (const [key, inner] of [...groups.entries()].slice(0, 200)) {
      const cells = cols.map(ck => reduce(inner.get(ck) || []));
      cells.forEach((v, i) => { if (agg === 'sum' || agg === 'count') totals[i] += (v || 0); });
      let total;
      if (agg === 'sum') total = cells.reduce((a, b) => a + (b || 0), 0);
      else if (agg === 'count') total = cells.reduce((a, b) => a + (b || 0), 0);
      else {
        const all = [...inner.values()].flat();
        total = reduce(all);
      }
      rows.push([key, ...cells.map(c => (c == null ? '' : c)), total == null ? '' : total]);
    }
    if (agg === 'sum' || agg === 'count') rows.push(['All groups', ...totals, totals.reduce((a, b) => a + b, 0)]);

    const table = makeTable({ headers, rows, pageSize: 100 });
    out.append(
      h('p', { class: 'hint' }, `${groups.size} group${groups.size === 1 ? '' : 's'}${groups.size > 200 ? ' (showing the first 200)' : ''} · value column “${store.headers[vi]}” · ${agg}`),
      table.el,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn gh', onclick: () => downloadTable(headers, rows, 'pivot', 'csv') }, 'Download CSV'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => downloadTable(headers, rows, 'pivot', 'xlsx') }, 'Download XLSX'),
      ),
    );
  };

  runBtn.addEventListener('click', build);
  listeners.add(fill);

  pane.append(
    panel(
      h('h3', {}, 'Pivot-style analysis'),
      datasetLine(),
      h('div', { class: 'grid3' },
        fld('Group rows by', rowSel),
        fld('Split columns by', colSel, 'Optional — one column per distinct value'),
        fld('Value column', valSel),
      ),
      row(fld('Aggregation', aggSel), runBtn),
      note,
    ),
    out,
  );
  fill();
}

/* ================================================================ charts */

function buildCharts(pane) {
  const note = msg();
  const typeSel = h('select', { 'aria-label': 'Chart type' },
    h('option', { value: 'bar' }, 'Bar'), h('option', { value: 'line' }, 'Line'),
    h('option', { value: 'area' }, 'Area'), h('option', { value: 'pie' }, 'Pie'),
    h('option', { value: 'scatter' }, 'Scatter'));
  const labelSel = h('select', { 'aria-label': 'Category column' });
  const seriesBox = h('div', { class: 'checkboxGrid' });
  const canvas = h('canvas', { 'data-h': '340', role: 'img', 'aria-label': 'Chart preview' });
  const legendNote = h('p', { class: 'hint' });
  const drawBtn = h('button', { type: 'button', class: 'btn' }, 'Draw chart');
  const pngBtn = h('button', { type: 'button', class: 'btn gh' }, 'Download PNG');
  const tableHost = h('div');

  const fill = () => {
    labelSel.innerHTML = '';
    seriesBox.innerHTML = '';
    if (!store.rows.length) {
      labelSel.disabled = true; seriesBox.append(h('p', { class: 'hint' }, 'Load a file in the Viewer tab first.'));
      return;
    }
    labelSel.disabled = false;
    store.headers.forEach((n, i) => labelSel.append(h('option', { value: String(i) }, n)));
    store.headers.forEach((n, i) => {
      const cb = h('input', { type: 'checkbox', value: String(i), id: 'ser-' + i });
      if (store.types[i] === 'number') cb.checked = seriesBox.querySelectorAll('input:checked').length < 2;
      seriesBox.append(h('label', { class: 'check', for: 'ser-' + i }, cb, h('span', {}, n + (store.types[i] === 'number' ? '' : ' (text)'))));
    });
  };

  const draw = () => {
    if (!store.rows.length) { status(note, 'Load a file in the Viewer tab first.', 'wa'); return; }
    const li = Number(labelSel.value);
    const checked = [...seriesBox.querySelectorAll('input:checked')].map(c => Number(c.value));
    if (!checked.length) { status(note, 'Tick at least one value column.', 'wa'); return; }
    const type = typeSel.value;
    const labels = store.rows.map(r => String(r[li] ?? '').slice(0, 40));
    let series = checked.map(i => ({
      name: store.headers[i],
      values: store.rows.map(r => Number(r[i])).map(v => (Number.isFinite(v) ? v : NaN)),
    }));
    if (type === 'pie') series = series.slice(0, 1);
    status(note, '', 'plain');
    drawChart(canvas, { type, labels, series, title: `${store.name || 'Data'} — ${series.map(s => s.name).join(' vs ')}` });
    legendNote.textContent = `${labels.length} rows plotted · ${series.length} series. Empty and non-numeric cells are skipped.`;
    pngBtn.disabled = false;
    tableHost.innerHTML = '';
    tableHost.append(h('details', {}, h('summary', {}, 'Show plotted values'),
      makeTable({ headers: [store.headers[li], ...series.map(s => s.name)], rows: labels.map((l, i) => [l, ...series.map(s => (Number.isFinite(s.values[i]) ? s.values[i] : ''))]), pageSize: 30 }).el));
  };

  drawBtn.addEventListener('click', draw);
  pngBtn.addEventListener('click', () => {
    canvas.toBlob(b => { if (b) downloadBlob(b, 'chart.png'); }, 'image/png');
  });
  typeSel.addEventListener('change', draw);
  labelSel.addEventListener('change', draw);
  listeners.add(fill);

  pane.append(
    panel(
      h('h3', {}, 'Chart builder'),
      datasetLine(),
      h('div', { class: 'grid3' }, fld('Chart type', typeSel), fld('Category (x axis)', labelSel)),
      h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Value columns'),
        seriesBox, h('small', { class: 'hint' }, 'Numeric columns are plotted; text columns are ignored. Pie uses the first ticked column.')),
      row(drawBtn, pngBtn),
      note,
      canvas,
      legendNote,
    ),
    tableHost,
  );
  fill();
  const onResize = () => { if (!canvas.hidden) draw(); };
  window.addEventListener('resize', onResize);
  // draw once data exists, so the tab is never an empty canvas
  listeners.add(() => { if (store.rows.length && !canvas.dataset.drawn) { canvas.dataset.drawn = '1'; setTimeout(draw, 30); } });
}

/* ================================================================ convert */

function buildConvert(pane) {
  const note = msg();
  const input = h('textarea', { rows: 10, spellcheck: 'false', placeholder: 'Paste CSV, TSV or JSON here…' });
  const fromSel = h('select', { 'aria-label': 'Input format' },
    h('option', { value: 'auto' }, 'Detect automatically'), h('option', { value: 'csv' }, 'CSV'),
    h('option', { value: 'tsv' }, 'TSV'), h('option', { value: 'json' }, 'JSON'));
  const toSel = h('select', { 'aria-label': 'Output format' },
    h('option', { value: 'json' }, 'JSON (array of objects)'), h('option', { value: 'csv' }, 'CSV'),
    h('option', { value: 'tsv' }, 'TSV'), h('option', { value: 'md' }, 'Markdown table'));
  const out = h('textarea', { rows: 10, readonly: true, spellcheck: 'false', placeholder: 'Converted output appears here…' });
  const statsLine = h('p', { class: 'hint' });

  const convert = () => {
    const text = input.value.trim();
    if (!text) { status(note, 'Paste something first.', 'wa'); return; }
    let headers, rows;
    try {
      let fmt = fromSel.value;
      if (fmt === 'auto') fmt = /^[\[{]/.test(text) ? 'json' : (text.split('\n')[0].includes('\t') && !text.split('\n')[0].includes(',') ? 'tsv' : 'csv');
      if (fmt === 'json') {
        const data = JSON.parse(text);
        const list = Array.isArray(data) ? data : (Array.isArray(data.rows) ? data.rows : null);
        if (!list) throw new Error('JSON must be an array of objects.');
        headers = [...new Set(list.flatMap(o => Object.keys(o || {})))];
        rows = list.map(o => headers.map(k => o?.[k] ?? ''));
      } else {
        const delim = fmt === 'tsv' ? '\t' : ',';
        const all = text.split(/\r?\n/).filter(Boolean).map(l => l.split(delim));
        headers = all[0].map((c, i) => c.trim() || `Column ${i + 1}`);
        rows = all.slice(1);
      }
      if (!headers.length) throw new Error('No columns found.');
      const to = toSel.value;
      let result;
      if (to === 'json') result = JSON.stringify(rows.map(r => Object.fromEntries(headers.map((k, i) => [k, r[i] ?? '']))), null, 2);
      else if (to === 'md') {
        const cell = v => String(v ?? '').replace(/\|/g, '\\|');
        result = ['| ' + headers.map(cell).join(' | ') + ' |',
          '| ' + headers.map(() => '---').join(' | ') + ' |',
          ...rows.map(r => '| ' + headers.map((_, i) => cell(r[i])).join(' | ') + ' |')].join('\n');
      } else {
        result = toCsv([headers, ...rows], to === 'tsv' ? '\t' : ',');
      }
      out.value = result;
      statsLine.textContent = `${rows.length} rows × ${headers.length} columns → ${to.toUpperCase()}`;
      status(note, 'Converted. Copy it or download the file.', 'ok');
    } catch (e) {
      status(note, 'Could not convert: ' + (e.message || e), 'err');
      out.value = '';
    }
  };

  pane.append(
    panel(
      h('h3', {}, 'Convert between CSV, TSV, JSON and Markdown'),
      h('div', { class: 'grid3' }, fld('From', fromSel), fld('To', toSel)),
      input,
      row(
        h('button', { type: 'button', class: 'btn', onclick: convert }, 'Convert'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; out.value = ''; status(note, '', 'plain'); statsLine.textContent = ''; } }, 'Clear'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(out.value)) status(note, 'Copied to the clipboard.', 'ok'); } }, 'Copy result'),
      ),
      note,
    ),
    panel(h('h3', {}, 'Result'), statsLine, out,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn gh', onclick: () => downloadBlob(new Blob([out.value], { type: 'text/plain' }), 'converted.txt') }, 'Download .txt'),
      )),
    h('p', { class: 'hint' }, 'The converter above is independent of the uploaded file. To export the file you loaded, use the Viewer tab.'),
  );
}

/* ================================================================ validate */

function buildValidate(pane) {
  const note = msg();
  const out = h('div');
  const summary = h('div', { class: 'stats' });

  const run = () => {
    out.innerHTML = '';
    summary.innerHTML = '';
    if (!store.rows.length) { status(note, 'Load a file in the Viewer tab first.', 'wa'); return; }
    status(note, '', 'plain');
    const issues = [];
    const seen = new Map();

    store.headers.forEach((name, i) => {
      if (!name || !String(name).trim()) issues.push({ row: '—', column: `#${i + 1}`, issue: 'Empty column heading', detail: 'Give the column a name.' });
      const vals = store.rows.map(r => r[i]);
      const nonEmpty = vals.filter(v => v !== '' && v != null);
      const emptyCount = vals.length - nonEmpty.length;
      if (emptyCount) issues.push({ row: '—', column: name, issue: 'Missing values', detail: `${emptyCount} of ${vals.length} cells are empty (${Math.round((emptyCount / vals.length) * 100)}%).` });
      if (store.types[i] === 'number') {
        const bad = [];
        vals.forEach((v, ri) => {
          if (v === '' || v == null) return;
          if (!Number.isFinite(Number(v))) bad.push(ri + 2);
        });
        if (bad.length) issues.push({ row: bad.slice(0, 5).join(', '), column: name, issue: 'Text in a numeric column', detail: `${bad.length} value(s) do not parse as numbers.` });
      }
      if (store.types[i] === 'text') {
        const spaced = vals.filter(v => typeof v === 'string' && v !== v.trim()).length;
        if (spaced) issues.push({ row: '—', column: name, issue: 'Leading or trailing spaces', detail: `${spaced} cell(s) have spaces that break grouping and lookups.` });
      }
      const dupes = new Map();
      nonEmpty.forEach(v => { const k = String(v); dupes.set(k, (dupes.get(k) || 0) + 1); });
      const repeated = [...dupes.entries()].filter(([, n]) => n > 1);
      if (repeated.length && store.types[i] !== 'number') {
        issues.push({ row: '—', column: name, issue: 'Repeated values', detail: `${repeated.length} value(s) appear more than once, e.g. “${repeated[0][0]}” ×${repeated[0][1]}.` });
      }
    });

    store.rows.forEach((r, i) => {
      const key = r.map(c => String(c ?? '').trim()).join('\u0001');
      if (seen.has(key)) issues.push({ row: i + 2, column: '—', issue: 'Duplicate row', detail: `Same values as row ${seen.get(key) + 2}.` });
      else seen.set(key, i);
    });

    summary.append(
      h('div', { class: 'stat' }, h('b', {}, String(issues.length)), h('small', {}, 'Findings')),
      h('div', { class: 'stat' }, h('b', {}, String(store.rows.length)), h('small', {}, 'Rows checked')),
      h('div', { class: 'stat' }, h('b', {}, String(store.headers.length)), h('small', {}, 'Columns')),
    );

    if (!issues.length) {
      out.append(h('p', { class: 'msg ok' }, 'No structural problems found: no duplicate rows, no missing values, no text in numeric columns.'));
      return;
    }
    const table = makeTable({
      headers: ['Row', 'Column', 'Issue', 'Detail'],
      rows: issues.map(i => [i.row, i.column, i.issue, i.detail]),
      pageSize: 40,
    });
    out.append(table.el, h('div', { class: 'row', style: { marginTop: '10px' } },
      h('button', { type: 'button', class: 'btn gh', onclick: () => downloadTable(['Row', 'Column', 'Issue', 'Detail'], issues.map(i => [i.row, i.column, i.issue, i.detail]), 'data-issues', 'csv') }, 'Download findings CSV')));
  };

  const fixTrim = () => {
    if (!store.rows.length) return;
    let changed = 0;
    store.rows = store.rows.map(r => r.map(c => {
      if (typeof c !== 'string') return c;
      const t = c.trim();
      if (t !== c) changed++;
      return t;
    }));
    emit();
    status(note, `Trimmed ${changed} cell${changed === 1 ? '' : 's'}.`, 'ok');
    run();
  };

  const fixDedupe = () => {
    if (!store.rows.length) return;
    const seen = new Set();
    const before = store.rows.length;
    store.rows = store.rows.filter(r => {
      const k = r.map(c => String(c ?? '').trim()).join('\u0001');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    emit();
    status(note, `Removed ${before - store.rows.length} duplicate row${before - store.rows.length === 1 ? '' : 's'}.`, 'ok');
    run();
  };

  pane.append(
    panel(
      h('h3', {}, 'Data validation'),
      datasetLine(),
      row(
        h('button', { type: 'button', class: 'btn', onclick: run }, 'Check the data'),
        h('button', { type: 'button', class: 'btn gh', onclick: fixTrim }, 'Trim spaces'),
        h('button', { type: 'button', class: 'btn gh', onclick: fixDedupe }, 'Remove duplicate rows'),
      ),
      note,
      h('p', { class: 'hint' }, 'Checks: empty headings, missing values, text in numeric columns, stray spaces, repeated values and fully duplicated rows. Fixes update the shared dataset, so the Viewer and exports see them too.'),
    ),
    summary,
    out,
  );
}

/* ================================================================ app */

export function render(host, ctx = {}) {
  tabbed(host, [
    { key: 'viewer', label: 'Viewer', build: buildViewer },
    { key: 'stats', label: 'Statistics', build: buildStats },
    { key: 'pivot', label: 'Pivot', build: buildPivot },
    { key: 'charts', label: 'Charts', build: buildCharts },
    { key: 'convert', label: 'CSV ↔ JSON', build: buildConvert },
    { key: 'validate', label: 'Validate', build: buildValidate },
  ], ctx.tab, { app: 'spreadsheet', label: 'Spreadsheet sections' });
}
