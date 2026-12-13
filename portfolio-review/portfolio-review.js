/* portfolio-review.js — Portfolio Review (MeroShare + WACC) — in-memory only.
   No portfolio data is persisted: no localStorage/sessionStorage/IndexedDB/cookies/URL params.
   The only stored preference is the site-wide theme key (aiph_theme). */

import { h, dropzone, downloadText, downloadBlob, ensureScript } from '../tools/js/core.js';
import { parseCsv, detectColumns, isRequiredDetected, cleanNumber, normalizeScrip, rowsToObjects, filterFooterRows } from './parser.js';
import {
  applyScrip, computePortfolio, healthScore, DEFAULT_HEALTH_WEIGHTS, DEFAULT_FEES,
  sellEstimate, totalsForSell, averagingPlan, rebalanceTarget, simulate, exportCsv,
  fmtIN, compact, money, signedMoney, pct, MASK, num, clamp,
} from './calc.js';
import {
  loadBuiltInMarketData, ingestMarketCsv, hasMarketData, marketInfo, getMarketData,
  setSectorTag, getSectorTag, clearMarketData, marketRows, coverage, marketDuplicates,
} from './market-data.js';
import {
  computeSignal, summarizeSignals, quadrantOf, DEFAULT_SIGNAL_SETTINGS, PRESETS,
  SIGNAL_RULES, SIGNAL_META, SIGNAL_DISCLAIMER,
} from './signals.js';
import { RULES, TREND_RULE_ROWS } from './market-signals.js';
import {
  insightLines, attentionEntries, lossBuckets, sectorExposure, valuationStats,
  trendCounts, rsiZones, compareSnapshots, buildReportModel,
} from './report-model.js';

const THEME_KEY = 'aiph_theme';
const TABS = [
  ['overview', 'Overview'], ['signals', 'Signals'], ['holdings', 'Holdings'],
  ['fundamentals', 'Fundamentals'], ['technicals', 'Technicals'], ['scenarios', 'Scenarios'],
  ['actions', 'Actions'], ['risk', 'Risk'], ['compare', 'Compare'], ['insights', 'Insights'],
  ['report', 'Report'],
];

/* ---------- state ---------- */
const state = {
  holdingsRaw: null, waccRaw: null, snapshotRaw: null,
  holdings: [], wacc: [], snapshot: [],
  merged: [],
  rightPrice: 100,
  bankBalance: 0,           // typed in by the user; part of Total Portfolio Value
  waccMissingManual: {},
  manualScrips: [],
  mappingMode: { holdings: false, wacc: false, snapshot: false },
  tempMapping: { holdings: null, wacc: null },
  tab: 'overview',
  sortKey: 'scrip', sortDir: 'asc', filter: 'all', search: '',
  thresholds: { concentration: 20, loss: 20 },
  mask: false,
  healthWeights: { ...DEFAULT_HEALTH_WEIGHTS },
  fees: { ...DEFAULT_FEES },
  heldOverYear: {}, heldOverYearDefault: false,
  qtyChoice: {}, targetWeights: {}, averaging: {},
  shock: 0, overrides: {}, presets: false,
  showCalc: false,
  waccOnlyScrips: [],
  marketMsg: '',
  busy: false,
  signalSettings: { ...DEFAULT_SIGNAL_SETTINGS, weights: { ...DEFAULT_SIGNAL_SETTINGS.weights } },
  signalPreset: 'Balanced',
  sigFilter: 'all', signalFilter: 'all', trendFilter: 'all', valuationFilter: 'all',
  density: 'normal',
  colGroups: { position: true, signals: true, fundamental: true, technical: true },
  detailScrip: '',
  showSignalRules: false,
};

let apaint = 0;
function schedule() {
  if (apaint) return;
  apaint = requestAnimationFrame(() => { apaint = 0; render(); });
}

/* ---------- formatting that respects the privacy mask ---------- */
const M = (n, d = 2) => (state.mask ? MASK : money(n, d));
const MS = (n, d = 2) => (state.mask ? MASK : signedMoney(n, d));
const Q = (n) => (state.mask ? MASK : fmtIN(n, 0));
const P = (n, d = 2) => pct(n, d);
const CM = (n) => (state.mask ? MASK : 'Rs ' + compact(n));

function toast(msg, bad) {
  const t = h('div', { class: 't' + (bad ? ' bad' : '') }, msg);
  const c = document.getElementById('toast');
  if (c) { c.append(t); setTimeout(() => t.remove(), bad ? 7000 : 4000); }
}

/* ---------- theme ---------- */
function initTheme() {
  let t = 'light';
  try { t = localStorage.getItem(THEME_KEY) || 'light'; } catch (e) {}
  document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
}
function toggleTheme() {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  const btn = document.getElementById('themeBtn');
  if (btn) btn.setAttribute('aria-pressed', String(next === 'dark'));
}

/* ---------- CSV objects ---------- */
function buildHoldingObjects(raw) {
  const m = raw.mapping;
  const rows = filterFooterRows(raw.data, m.scrip);
  const out = [];
  const seen = new Map();
  for (const r of rows) {
    const scrip = normalizeScrip(r[m.scrip]);
    if (!scrip) continue;
    const qty = cleanNumber(r[m.qty]);
    if (!Number.isFinite(qty)) continue;
    const prevClose = m.prevClose >= 0 ? cleanNumber(r[m.prevClose]) : NaN;
    const ltp = m.ltp >= 0 ? cleanNumber(r[m.ltp]) : NaN;
    if (seen.has(scrip)) { seen.get(scrip).qty += qty; continue; } // duplicate scrips sum
    const o = { scrip, qty, prevClose, ltp };
    seen.set(scrip, o);
    out.push(o);
  }
  return { rows: out, rawCount: raw.data.length };
}

function buildWaccObjects(raw) {
  const m = raw.mapping;
  const rows = filterFooterRows(raw.data, m.scrip);
  const out = [];
  const seen = new Map();
  for (const r of rows) {
    const scrip = normalizeScrip(r[m.scrip]);
    if (!scrip) continue;
    const qty = m.qty >= 0 ? cleanNumber(r[m.qty]) : NaN;
    let rate = m.waccRate >= 0 ? cleanNumber(r[m.waccRate]) : NaN;
    let cost = m.totalCost >= 0 ? cleanNumber(r[m.totalCost]) : NaN;
    if (!Number.isFinite(cost) && Number.isFinite(rate) && Number.isFinite(qty)) cost = qty * rate;
    if (!Number.isFinite(rate) && Number.isFinite(cost) && qty) rate = cost / qty;
    if (seen.has(scrip)) continue;
    const o = { scrip, qty: Number.isFinite(qty) ? qty : null, waccRate: Number.isFinite(rate) ? rate : null, totalCost: Number.isFinite(cost) ? cost : null };
    seen.set(scrip, o);
    out.push(o);
  }
  return { rows: out, rawCount: raw.data.length };
}

/* ---------- reading uploaded CSV files (phones included) ----------
   Phones often label a downloaded CSV as application/vnd.ms-excel or text/plain, rename it, or drop the
   ".csv" ending. So the file picker accepts those types and we judge the file by its CONTENT, not its name. */
const CSV_ACCEPT = '.csv,.txt,text/csv,text/comma-separated-values,application/csv,application/x-csv,text/plain,application/vnd.ms-excel,application/octet-stream';
const NOT_CSV_EXT = /\.(xlsx|xlsm|xlsb|xls|pdf|zip|docx?|pptx?|png|jpe?g|heic|webp|gif)$/i;

async function readCsvText(file) {
  if (!file) return null;
  const name = file.name || '';
  const excelMsg = 'That is an Excel/other file, not a CSV. In Excel or MeroShare choose "Save as / Export as CSV", then upload the .csv file.';
  if (NOT_CSV_EXT.test(name)) { toast(excelMsg, true); return null; }
  if (typeof file.slice !== 'function') return await file.text();          // the built-in sample files
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] === 0x50 && head[1] === 0x4b) { toast(excelMsg, true); return null; }                // "PK" = zip/xlsx
  if (head[0] === 0x25 && head[1] === 0x50) { toast(excelMsg, true); return null; }                // "%P" = PDF
  const buf = await file.arrayBuffer();
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);       // Excel "Unicode text"
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  return new TextDecoder('utf-8').decode(buf);
}

async function handleHoldingsFile(file) {
  const text = await readCsvText(file);
  if (text == null) return;
  const { headers, data } = rowsToObjects(parseCsv(text));
  if (!headers.length) { toast('Empty or unreadable file. Please choose the CSV exported from MeroShare.', true); return; }
  const mapping = detectColumns(headers, 'holdings');
  state.holdingsRaw = { file, headers, data, mapping };
  if (!isRequiredDetected(mapping, 'holdings')) { state.mappingMode.holdings = true; }
  else { state.mappingMode.holdings = false; finalizeHoldings(); }
  render();
}

async function handleWaccFile(file) {
  const text = await readCsvText(file);
  if (text == null) return;
  const { headers, data } = rowsToObjects(parseCsv(text));
  if (!headers.length) { toast('Empty or unreadable file. Please choose the CSV exported from MeroShare.', true); return; }
  const mapping = detectColumns(headers, 'wacc');
  state.waccRaw = { file, headers, data, mapping };
  if (!isRequiredDetected(mapping, 'wacc')) { state.mappingMode.wacc = true; }
  else { state.mappingMode.wacc = false; finalizeWacc(); }
  render();
}

async function handleSnapshotFile(file) {
  const text = await readCsvText(file);
  if (text == null) return;
  const { headers, data } = rowsToObjects(parseCsv(text));
  if (!headers.length) { toast('Empty or unreadable file. Please choose the CSV exported from MeroShare.', true); return; }
  const mapping = detectColumns(headers, 'holdings');
  if (!isRequiredDetected(mapping, 'holdings')) { toast('Could not find scrip and quantity columns in the snapshot.', true); return; }
  const res = buildHoldingObjects({ headers, data, mapping });
  state.snapshotRaw = { file, headers, data, mapping, rowCount: res.rows.length };
  state.snapshot = res.rows;
  render();
}

async function handleMarketFile(file) {
  const mtext = await readCsvText(file);
  if (mtext == null) return;
  const n = ingestMarketCsv(mtext);
  state.marketMsg = n ? 'Loaded market data for ' + n + ' symbols (session only).' : 'No usable symbol column found.';
  render();
}

function finalizeHoldings() {
  if (!state.holdingsRaw) return;
  state.holdingsRaw.mapping = state.tempMapping.holdings || state.holdingsRaw.mapping;
  const res = buildHoldingObjects(state.holdingsRaw);
  state.holdings = res.rows;
  state.holdingsRaw.rowCount = res.rows.length;
  state.holdingsRaw.rawCount = res.rawCount;
  state.merged = [];
}
function finalizeWacc() {
  if (!state.waccRaw) return;
  state.waccRaw.mapping = state.tempMapping.wacc || state.waccRaw.mapping;
  const res = buildWaccObjects(state.waccRaw);
  state.wacc = res.rows;
  state.waccRaw.rowCount = res.rows.length;
  state.waccRaw.rawCount = res.rawCount;
  state.merged = [];
}

function mergeHoldings() {
  const prev = new Map((state.merged || []).map((r) => [r.scrip, r]));
  const waccBy = new Map(state.wacc.map((w) => [w.scrip, w]));
  const rows = [];
  for (const hh of state.holdings) {
    const w = waccBy.get(hh.scrip);
    let rate = w ? w.waccRate : null;
    const manual = state.waccMissingManual[hh.scrip];
    if ((rate == null) && manual != null) rate = manual;
    const waccMissing = rate == null;
    const p = prev.get(hh.scrip) || {};
    rows.push({
      scrip: hh.scrip, qty: hh.qty, prevClose: hh.prevClose, ltp: hh.ltp,
      waccRate: waccMissing ? null : rate,
      totalCost: waccMissing ? null : (w && w.totalCost != null ? w.totalCost : (rate != null ? rate * hh.qty : null)),
      waccQty: w ? w.qty : null,
      waccMissing, manualWacc: manual != null && (!w || w.waccRate == null),
      pendingBonus: p.pendingBonus || 0,
      pendingRight: p.pendingRight || 0,
      targetWeight: p.targetWeight || 0,
      pe: getMarketData(hh.scrip)?.peAnnual ?? NaN,
      sector: getMarketData(hh.scrip)?.sector || '',
    });
  }
  for (const ms of state.manualScrips) {
    const p = prev.get(ms.scrip) || {};
    const rate = ms.waccRate;
    rows.push({
      scrip: ms.scrip, qty: ms.qty, prevClose: ms.prevClose, ltp: ms.ltp,
      waccRate: rate, totalCost: rate != null ? rate * ms.qty : null, waccQty: null,
      waccMissing: rate == null, manualWacc: rate != null, manualEntry: true,
      pendingBonus: p.pendingBonus || 0, pendingRight: p.pendingRight || 0,
      targetWeight: p.targetWeight || 0,
      pe: getMarketData(ms.scrip)?.peAnnual ?? NaN, sector: getMarketData(ms.scrip)?.sector || '',
    });
  }
  const holdingSet = new Set(state.holdings.map((x) => x.scrip));
  state.waccOnlyScrips = state.wacc.filter((w) => !holdingSet.has(w.scrip)).map((w) => w.scrip);
  state.merged = rows;
}

function validationSummary() {
  const matched = state.merged.filter((r) => !r.waccMissing).length;
  return {
    hCount: state.holdings.length,
    wCount: state.wacc.length,
    matched,
    missing: state.merged.length - matched,
    waccOnly: state.waccOnlyScrips.length,
    qtyMismatches: state.merged.filter((r) => Number.isFinite(r.waccQty) && r.waccQty !== r.qty).length,
    ltpMissing: state.merged.filter((r) => !Number.isFinite(r.ltp) && !Number.isFinite(r.prevClose)).length,
    market: hasMarketData(),
  };
}

function ctx() {
  return {
    rightPrice: state.rightPrice,
    bank: state.bankBalance || 0,
    qtyChoice: state.qtyChoice,
    fees: state.fees,
    heldOverYear: state.heldOverYear,
    heldOverYearDefault: state.heldOverYearDefault,
  };
}

function currentResult() {
  return computePortfolio(state.merged, ctx());
}

/* ---------- generic UI bits ---------- */
const app = () => document.getElementById('app');

/* ---------- bank balance (Total portfolio value = market value + bank balance) ---------- */
function bankInput() {
  return h('input', {
    type: 'number', min: '0', step: 'any', inputmode: 'decimal', placeholder: state.mask ? MASK : '0',
    value: state.mask ? '' : (state.bankBalance || ''),
    onchange: (e) => { const v = num(e.target.value); state.bankBalance = (Number.isFinite(v) && v >= 0) ? v : 0; render(); },
  });
}
function bankPanel(result) {
  const bank = state.bankBalance || 0, mv = result.totalCurrentValue || 0, total = mv + bank;
  const cashPct = total > 0 ? (bank / total) * 100 : 0;
  const W = 720, wStock = total > 0 ? (mv / total) * W : W;
  let svg = `<rect x="0" y="8" width="${Math.max(1, wStock).toFixed(1)}" height="24" fill="#4d5b2a" fill-opacity=".85"><title>Holdings: ${pct(100 - cashPct, 1, false)} of total</title></rect>`;
  if (wStock > 110) svg += `<text x="${(wStock / 2).toFixed(1)}" y="25" text-anchor="middle" font-size="10" fill="#fff">Holdings ${Math.round(100 - cashPct)}%</text>`;
  if (bank > 0) {
    const wBank = W - wStock;
    svg += `<rect x="${wStock.toFixed(1)}" y="8" width="${Math.max(1, wBank).toFixed(1)}" height="24" fill="#2f6f73" fill-opacity=".85"><title>Bank balance: ${pct(cashPct, 1, false)} of total</title></rect>`;
    if (wBank > 110) svg += `<text x="${(wStock + wBank / 2).toFixed(1)}" y="25" text-anchor="middle" font-size="10" fill="#fff">Bank ${Math.round(cashPct)}%</text>`;
  }
  return panel('Total portfolio value',
    h('div', { class: 'pr-stats pr-stats4' },
      stat('Market value (holdings)', CM(mv), result.scripCount + ' scrips'),
      stat('Bank balance', CM(bank), bank > 0 ? (state.mask ? '' : pct(cashPct, 1, false) + ' of total') : 'not entered'),
      stat('Total portfolio value', CM(total), 'market value + bank balance'),
      stat('Invested in stocks', total > 0 ? pct(100 - cashPct, 1, false) : 'n/a', 'share of total'),
    ),
    svgBlock(svg, W, 46, 'Holdings versus bank balance', 'pr-stack'),
    h('div', { class: 'pr-row' }, field('Bank balance (Rs)', bankInput(), 'Typed in here; it is not read from your files.')),
    h('p', { class: 'pr-hint' }, 'Stock weight = market value ÷ total portfolio value × 100. Concentration, effective holdings and the health score use these weights (the bank balance counts as one position), so a bank balance lowers every stock\'s weight. P&L and cost are measured on holdings only.'),
  );
}

function field(label, input, hint) {
  return h('div', { class: 'pr-field' }, h('label', {}, label), input, hint ? h('small', { class: 'pr-hint' }, hint) : null);
}

function tabButton(key, label) {
  const on = state.tab === key;
  return h('button', {
    type: 'button', class: 'pr-tab' + (on ? ' on' : ''), role: 'tab', 'aria-selected': String(on), 'data-tab': key,
    onclick: () => {
      state.tab = key; render();
      // render() rebuilds the tab bar; keep keyboard focus on the tab that was chosen
      const again = document.querySelector('.pr-tab[data-tab="' + key + '"]');
      if (again) again.focus({ preventScroll: true });
    },
  }, label);
}

function stat(label, value, sub, title) {
  return h('div', { class: 'pr-stat', title: title || '' },
    h('small', {}, label), h('b', {}, value), sub ? h('span', {}, sub) : null);
}

function panel(title, ...kids) {
  return h('section', { class: 'pr-panel' }, title ? h('h3', {}, title) : null, ...kids);
}

function scripLink(scrip) {
  return h('button', { type: 'button', class: 'pr-link', onclick: () => { state.tab = 'holdings'; state.search = scrip; state.filter = 'all'; render(); } }, scrip);
}

/* ---------- upload screen ---------- */
function renderUpload() {
  const wrap = h('div', { class: 'pr-upload' });
  wrap.append(h('section', { class: 'pr-hero' },
    h('h1', {}, 'Portfolio ', h('span', {}, 'Review')),
    h('p', {}, 'Review your MeroShare portfolio with WACC, pending bonus/right shares, scenarios, risk and exit estimates. Everything runs in this browser; nothing is uploaded.'),
  ));
  wrap.append(h('div', { class: 'msg info' }, 'Your files stay in your browser and are cleared when you refresh or close this page.'));

  wrap.append(panel('How to use',
    h('ol', { class: 'pr-steps' },
      h('li', {}, 'Upload your MeroShare portfolio CSV (current holdings).'),
      h('li', {}, 'Upload your WACC CSV (weighted average cost).'),
      h('li', {}, 'Add pending bonus / right share units, then explore the tabs.'),
    ),
    h('div', { class: 'pr-row' },
      h('button', { type: 'button', class: 'btn', onclick: loadSamples }, 'Load sample data'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => { state.tab = 'compare'; render(); } }, 'Compare a snapshot'),
    ),
    h('p', { class: 'pr-hint' }, 'Sample CSVs are fake demo data in portfolio-review/samples/.'),
  ));

  const cardA = panel('A. MeroShare portfolio CSV (current holdings)');
  if (state.holdingsRaw) cardA.append(fileInfo('holdings', state.holdingsRaw));
  else cardA.append(dropzone({ label: 'Choose CSV or drop here', hint: 'CSV file (from MeroShare)', accept: CSV_ACCEPT, onFiles: (f) => handleHoldingsFile(f[0]) }));
  wrap.append(cardA);

  const cardB = panel('B. WACC CSV (weighted average cost)');
  if (state.waccRaw) cardB.append(fileInfo('wacc', state.waccRaw));
  else cardB.append(dropzone({ label: 'Choose CSV or drop here', hint: 'CSV file (from MeroShare)', accept: CSV_ACCEPT, onFiles: (f) => handleWaccFile(f[0]) }));
  wrap.append(cardB);

  const cardC = panel('Optional: earlier MeroShare snapshot (for Compare)');
  if (state.snapshotRaw) cardC.append(fileInfo('snapshot', state.snapshotRaw));
  else cardC.append(dropzone({ label: 'Choose earlier CSV (optional)', hint: 'Used only for the Compare tab', accept: CSV_ACCEPT, onFiles: (f) => handleSnapshotFile(f[0]) }));
  wrap.append(cardC);

  wrap.append(panel('Optional: market / fundamentals CSV',
    dropzone({ label: 'Choose market CSV (optional)', hint: 'Screener export: symbol, LTP, EPS, P/E, P/B, ROE, dividend yield, sector', accept: CSV_ACCEPT, onFiles: (f) => handleMarketFile(f[0]) }),
    h('p', { class: 'pr-hint' }, 'The site screener data is loaded automatically when available. Market data unlocks valuation and sector modules.'),
  ));
  return wrap;
}

function fileInfo(kind, raw) {
  const name = raw.file ? raw.file.name : '(loaded)';
  const rc = raw.rowCount != null ? raw.rowCount : (raw.data ? raw.data.length : 0);
  return h('div', { class: 'pr-row' },
    h('span', {}, h('b', {}, name), ' — ' + rc + ' usable rows'),
    h('button', {
      type: 'button', class: 'btn gh sm', onclick: () => {
        if (kind === 'holdings') { state.holdingsRaw = null; state.holdings = []; }
        else if (kind === 'wacc') { state.waccRaw = null; state.wacc = []; }
        else { state.snapshotRaw = null; state.snapshot = []; }
        state.merged = [];
        state.mappingMode[kind] = false;
        state.tempMapping[kind] = null;
        render();
      },
    }, 'Remove'),
  );
}

/* ---------- column mapping ---------- */
function renderMapping(kind) {
  const raw = kind === 'holdings' ? state.holdingsRaw : state.waccRaw;
  const fields = kind === 'holdings'
    ? [{ key: 'scrip', label: 'Scrip / Symbol (required)' }, { key: 'qty', label: 'Quantity / Current balance (required)' }, { key: 'prevClose', label: 'Previous closing price' }, { key: 'ltp', label: 'LTP / Last price' }]
    : [{ key: 'scrip', label: 'Scrip / Symbol (required)' }, { key: 'qty', label: 'Quantity' }, { key: 'waccRate', label: 'WACC rate / Average cost' }, { key: 'totalCost', label: 'Total cost' }];
  state.tempMapping[kind] = state.tempMapping[kind] || { ...raw.mapping };
  const wrap = panel('Column mapping — ' + (kind === 'holdings' ? 'MeroShare portfolio' : 'WACC'));
  wrap.append(h('p', { class: 'pr-hint' }, 'We could not auto-detect all required columns. Pick the right column for each field.'));

  const grid = h('div', { class: 'pr-grid2' });
  for (const f of fields) {
    const sel = h('select', { onchange: (e) => { state.tempMapping[kind][f.key] = parseInt(e.target.value, 10); } });
    sel.append(h('option', { value: '-1' }, '— not available —'));
    raw.headers.forEach((hd, idx) => {
      const o = h('option', { value: String(idx) }, hd || '(blank)');
      if (state.tempMapping[kind][f.key] === idx) o.selected = true;
      sel.append(o);
    });
    grid.append(field(f.label, sel));
  }
  wrap.append(grid);

  wrap.append(h('div', { class: 'pr-row' },
    h('button', {
      type: 'button', class: 'btn', onclick: () => {
        const m = state.tempMapping[kind];
        if (kind === 'holdings' ? (m.scrip < 0 || m.qty < 0) : m.scrip < 0) { toast('Scrip and quantity are required.', true); return; }
        if (kind === 'holdings') { state.holdingsRaw.mapping = m; finalizeHoldings(); }
        else { state.waccRaw.mapping = m; finalizeWacc(); }
        state.mappingMode[kind] = false;
        state.tempMapping[kind] = null;
        render();
      },
    }, 'Apply mapping'),
    h('button', {
      type: 'button', class: 'btn gh', onclick: () => {
        if (kind === 'holdings') state.holdingsRaw = null; else state.waccRaw = null;
        state.mappingMode[kind] = false; state.tempMapping[kind] = null; render();
      },
    }, 'Cancel'),
  ));

  const thead = h('thead', {}, h('tr', {}, raw.headers.map((hd) => h('th', {}, hd))));
  const tbody = h('tbody', {}, raw.data.slice(0, 5).map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))));
  wrap.append(h('div', { class: 'pr-scroll' }, h('table', { class: 'tbl' }, thead, tbody)));
  return wrap;
}

/* ---------- app shell ---------- */
function render() {
  const root = app();
  if (!root) return;
  if (state.mappingMode.holdings && state.holdingsRaw) { root.replaceChildren(renderMapping('holdings')); return; }
  if (state.mappingMode.wacc && state.waccRaw) { root.replaceChildren(renderMapping('wacc')); return; }
  if (!state.holdingsRaw || !state.waccRaw) { root.replaceChildren(renderUpload()); return; }
  if (!state.merged.length) mergeHoldings();

  const result = currentResult();
  const health = healthScore(result, { weights: state.healthWeights });
  const vs = validationSummary();

  const side = h('aside', { class: 'pr-side' }, renderSidebar(vs));
  const main = h('section', { class: 'pr-main' },
    renderTopbar(result, health),
    h('div', { class: 'pr-tabs', role: 'tablist' }, TABS.map(([k, l]) => tabButton(k, l))),
    h('div', { class: 'pr-tabbody', role: 'tabpanel' }, renderTab(result, health)),
  );
  root.replaceChildren(h('div', { class: 'pr-shell' }, side, main));
}

function resetMarketSortHref() { return '../'; }

function renderSidebar(vs) {
  const s = h('div', { class: 'pr-sideinner' });

  const files = h('div', { class: 'pr-sideblock' });
  files.append(h('h4', {}, 'Files'));
  files.append(sideFile('MeroShare CSV', s0('holdings', vs.hCount)));
  files.append(sideFile('WACC CSV', s0('wacc', vs.wCount)));
  if (state.snapshot.length) files.append(h('div', { class: 'pr-sidefile' }, h('span', {}, 'Snapshot: ' + (state.snapshotRaw?.file?.name || 'loaded')), h('button', { type: 'button', class: 'pr-x', onclick: () => { state.snapshotRaw = null; state.snapshot = []; render(); }, 'aria-label': 'Remove snapshot' }, '×')));
  s.append(files);

  const add = h('details', { class: 'pr-sideblock' });
  add.append(h('summary', {}, 'Add another file'));
  add.append(h('label', { class: 'pr-mini' }, 'Earlier snapshot (Compare)'));
  add.append(dropzone({ label: 'Snapshot CSV', hint: 'Optional', accept: CSV_ACCEPT, onFiles: (f) => handleSnapshotFile(f[0]) }));
  add.append(h('label', { class: 'pr-mini' }, 'Market / fundamentals CSV'));
  add.append(dropzone({ label: 'Market CSV', hint: 'Optional', accept: CSV_ACCEPT, onFiles: (f) => handleMarketFile(f[0]) }));
  s.append(add);

  const set = h('div', { class: 'pr-sideblock' });
  set.append(h('h4', {}, 'Settings'));
  set.append(field('Bank balance (Rs)', bankInput(), 'Added to market value for Total portfolio value'));
  set.append(field('Right share price / unit (Rs)', h('input', {
    type: 'number', min: '0', step: 'any', value: state.rightPrice,
    onchange: (e) => { const v = num(e.target.value); if (Number.isFinite(v) && v >= 0) { state.rightPrice = v; render(); } },
  })));
  set.append(field('Concentration threshold (%)', h('input', {
    type: 'number', min: '1', max: '100', step: '1', value: state.thresholds.concentration,
    onchange: (e) => { state.thresholds.concentration = clamp(num(e.target.value) || 20, 1, 100); render(); },
  })));
  set.append(field('Loss threshold (%)', h('input', {
    type: 'number', min: '1', max: '100', step: '1', value: state.thresholds.loss,
    onchange: (e) => { state.thresholds.loss = clamp(num(e.target.value) || 20, 1, 100); render(); },
  })));
  set.append(h('label', { class: 'pr-check' }, h('input', {
    type: 'checkbox', checked: state.heldOverYearDefault,
    onchange: (e) => { state.heldOverYearDefault = e.target.checked; render(); },
  }), ' Holds are over 1 year (default)'));
  s.append(set);

  const acts = h('div', { class: 'pr-sideblock' });
  acts.append(h('button', { type: 'button', class: 'btn gh sm', onclick: () => { state.mask = !state.mask; render(); } }, state.mask ? 'Show amounts' : 'Hide amounts (mask)'));
  acts.append(h('button', { type: 'button', class: 'btn gh sm', onclick: addScrip }, 'Add scrip (manual)'));
  acts.append(h('button', { type: 'button', class: 'btn gh sm', onclick: exportData }, 'Download CSV'));
  acts.append(h('button', { type: 'button', class: 'btn gh sm', onclick: () => window.print() }, 'Print / PDF'));
  acts.append(h('button', { type: 'button', class: 'btn danger sm', onclick: clearAll }, 'Clear all data'));
  s.append(acts);

  const v = h('div', { class: 'pr-sideblock pr-validate' });
  v.append(h('h4', {}, 'Validation'));
  v.append(h('div', { class: 'pr-chips' },
    h('span', { class: 'chip' }, 'Matched ' + vs.matched),
    vs.missing ? h('span', { class: 'chip bad' }, 'WACC missing ' + vs.missing) : null,
    vs.waccOnly ? h('span', { class: 'chip' }, 'WACC-only ' + vs.waccOnly) : null,
    vs.qtyMismatches ? h('span', { class: 'chip wa' }, 'Qty mismatch ' + vs.qtyMismatches) : null,
    vs.ltpMissing ? h('span', { class: 'chip wa' }, 'No price ' + vs.ltpMissing) : null,
    h('span', { class: 'chip' }, vs.market ? 'Market data ✓' : 'No market data'),
  ));
  if (state.waccOnlyScrips.length) {
    const d = h('details', {});
    d.append(h('summary', {}, 'Not in current holdings (' + state.waccOnlyScrips.length + ')'));
    d.append(h('p', { class: 'pr-hint' }, state.waccOnlyScrips.join(', ')));
    v.append(d);
  }
  s.append(v);

  const mi = marketInfo();
  const mkt = h('div', { class: 'pr-sideblock' });
  mkt.append(h('h4', {}, 'Market data'));
  if (mi.loaded) {
    mkt.append(h('div', { class: 'pr-sidefile' }, h('span', {}, 'Screener'), h('em', {}, mi.date || 'n/a')));
    const cov = coverage(state.merged.map((x) => x.scrip));
    mkt.append(h('div', { class: 'pr-chips' },
      h('span', { class: 'chip ' + (cov.pct === 100 ? 'ok' : 'wa') }, 'Match ' + Math.round(cov.pct) + '%'),
      h('span', { class: 'chip ' + (mi.stale ? 'wa' : 'ok') }, mi.ageTradingDays + 'd old'),
      mi.duplicates ? h('span', { class: 'chip wa' }, 'Duplicates ' + mi.duplicates) : null,
    ));
    if (cov.unmatched.length) mkt.append(h('p', { class: 'pr-hint' }, 'Not matched: ' + cov.unmatched.slice(0, 8).join(', ') + (cov.unmatched.length > 8 ? '…' : '')));
    mkt.append(h('a', { class: 'btn gh sm', href: resetMarketSortHref(), target: '_blank', rel: 'noopener' }, 'Open Stock Screener'));
  } else {
    mkt.append(h('p', { class: 'pr-hint' }, 'No screener file. Signals use position data only.'));
    mkt.append(dropzone({ label: 'Market CSV', hint: 'Optional, session only', accept: CSV_ACCEPT, onFiles: (f) => handleMarketFile(f[0]) }));
  }
  s.append(mkt);
  s.append(h('p', { class: 'pr-privacy' }, 'Files stay in this browser and are cleared on refresh. Nothing is stored.'));
  return s;

  function s0(kind, n) {
    const raw = kind === 'holdings' ? state.holdingsRaw : state.waccRaw;
    return raw ? n : 0;
  }
  function sideFile(label, n) {
    return h('div', { class: 'pr-sidefile' }, h('span', {}, label), h('em', {}, n + ''));
  }
}

function renderTopbar(result, health) {
  const day = result.totalDayChange;
  return h('header', { class: 'pr-top' },
    h('div', {},
      h('h1', {}, 'Portfolio Review'),
      h('p', { class: 'pr-sub' }, 'MeroShare + WACC. Informational only, not investment advice.'),
      reportButton('btn pr-pdfbtn'),
    ),
    h('div', { class: 'pr-topstats' },
      state.bankBalance > 0 ? h('div', { class: 'pr-tops' }, h('small', {}, 'TOTAL'), h('b', {}, CM(result.totalCurrentValue + state.bankBalance))) : null,
      h('div', { class: 'pr-tops' }, h('small', {}, state.bankBalance > 0 ? 'HOLDINGS' : 'VALUE'), h('b', {}, CM(result.totalCurrentValue))),
      h('div', { class: 'pr-tops ' + (result.totalPL >= 0 ? 'ok' : 'bad') }, h('small', {}, 'P&L'), h('b', {}, state.mask ? MASK : (result.totalPL >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(result.totalPL)))),
      h('div', { class: 'pr-tops ' + (day >= 0 ? 'ok' : 'bad') }, h('small', {}, 'DAY'), h('b', {}, state.mask ? MASK : (day >= 0 ? '▲ +' : '▼ −') + 'Rs ' + fmtIN(Math.abs(day), 0))),
      h('div', { class: 'pr-tops' }, h('small', {}, 'HEALTH'), h('b', {}, health.score + '/100')),
    ),
  );
}

function renderTab(result, health) {
  switch (state.tab) {
    case 'signals': return renderSignals(result);
    case 'fundamentals': return renderFundamentals(result);
    case 'technicals': return renderTechnicals(result);
    case 'report': return renderReport(result, health);
    case 'holdings': return renderHoldings(result);
    case 'scenarios': return renderScenarios(result, health);
    case 'actions': return renderActions(result);
    case 'risk': return renderRisk(result);
    case 'insights': return renderInsights(result);
    case 'compare': return renderCompare(result);
    default: return renderOverviewV3(result, health);
  }
}

/* ---------- charts ---------- */
const NEUTRAL = ['#6b7a8f', '#8a7f6b', '#6f8f7a', '#8f6b7a', '#7a6b8f', '#6b8f8f', '#8f8a6b', '#7a8f6b', '#8f7a6b', '#6b6f8f', '#9a8f7a'];

function donut(items, ariaLabel) {
  const size = 200, cx = 100, cy = 100, R = 72, stroke = 24, circ = 2 * Math.PI * R;
  const total = items.reduce((s, x) => s + Math.max(0, x.value), 0) || 1;
  let off = 0;
  const parts = items.map((x, i) => {
    const dash = Math.max(0, x.value) / total * circ;
    const c = x.color || NEUTRAL[i % NEUTRAL.length];
    const el = `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${c}" stroke-width="${stroke}" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-off}" transform="rotate(-90 ${cx} ${cy})"><title>${x.label}</title></circle>`;
    off += dash;
    return el;
  }).join('');
  const legend = h('div', { class: 'pr-legend' }, items.map((x, i) => h('div', {},
    h('span', { class: 'sw', style: { background: x.color || NEUTRAL[i % NEUTRAL.length] } }),
    h('span', {}, x.label), h('em', {}, x.note || ''))));
  return h('div', { class: 'pr-donutwrap' },
    h('div', { html: `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${ariaLabel}">${parts}</svg>` }),
    legend);
}

function plChart(rows) {
  const list = rows.filter((r) => Number.isFinite(r.pl)).slice().sort((a, b) => b.pl - a.pl);
  if (!list.length) return h('p', { class: 'pr-hint' }, 'Add WACC data to see P&L.');
  const rowH = 26, w = 720, labelW = 96, valueW = 150;
  const plotW = w - labelW - valueW;
  const mid = labelW + plotW / 2;
  const max = Math.max(1, ...list.map((r) => Math.abs(r.pl)));
  const height = list.length * rowH + 18;
  let svg = `<svg width="100%" viewBox="0 0 ${w} ${height}" role="img" aria-label="Profit and loss by scrip">`;
  svg += `<line x1="${mid}" y1="6" x2="${mid}" y2="${height - 6}" stroke="currentColor" stroke-opacity=".35" />`;
  list.forEach((r, i) => {
    const y = i * rowH + 8;
    const val = r.pl;
    const bw = Math.max(2, Math.abs(val) / max * (plotW / 2 - 6));
    const x = val >= 0 ? mid : mid - bw;
    const color = val >= 0 ? 'var(--ok)' : 'var(--bad)';
    const txt = state.mask ? MASK : (val >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(val));
    svg += `<text x="0" y="${y + 15}" font-size="11" fill="currentColor">${r.scrip}</text>`;
    svg += `<rect x="${x}" y="${y}" width="${bw}" height="${rowH - 10}" fill="${color}" rx="2"><title>${r.scrip}: ${txt}</title></rect>`;
    svg += `<text x="${val >= 0 ? mid + bw + 6 : mid - bw - 6}" y="${y + 15}" font-size="10.5" fill="currentColor" text-anchor="${val >= 0 ? 'start' : 'end'}">${txt}</text>`;
  });
  svg += '</svg>';
  return h('div', { class: 'pr-chart', html: svg });
}

function treemap(rows) {
  const list = rows.filter((r) => Number.isFinite(r.currentValue) && r.currentValue > 0).slice().sort((a, b) => b.currentValue - a.currentValue);
  if (!list.length) return h('p', { class: 'pr-hint' }, 'No values to layout.');
  const W = 760, H = 320, total = list.reduce((s, r) => s + r.currentValue, 0);
  // slice-and-dice
  const rects = [];
  let x = 0;
  list.forEach((r) => {
    const w = (r.currentValue / total) * W;
    rects.push({ r, x, y: 0, w, h: H });
    x += w;
  });
  const color = (r) => {
    if (!Number.isFinite(r.plPct)) return '#6b7a8f';
    return r.plPct >= 0 ? 'rgba(46,160,90,.72)' : 'rgba(200,60,60,.72)';
  };
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="none" role="img" aria-label="Allocation treemap by value, colour = P&L %">` +
    rects.map(({ r, x: rx, w }) => {
      const label = w > 54 ? r.scrip : '';
      return `<g><rect x="${rx + 1}" y="1" width="${Math.max(1, w - 2)}" height="${H - 2}" fill="${color(r)}"><title>${r.scrip}: ${state.mask ? MASK : 'Rs ' + fmtIN(r.currentValue, 0)} (${pct(r.plPct, 1, true)})</title></rect>` +
        (label ? `<text x="${rx + 6}" y="18" font-size="12" fill="#fff">${label}</text>` : '') + '</g>';
    }).join('') + '</svg>';
  return h('div', { class: 'pr-chart', html: svg });
}

/* ================= v3: signals, heat-mapped tables and charts ================= */

const SIG_COLOR = { HOLD: '#0f9d8f', WATCH: '#d99a1e', SELL: '#c0392b', PAUSED: '#8a929c', NA: '#a0a6ae' };
const SIG_ORDER = { SELL: 0, WATCH: 1, PAUSED: 2, NA: 3, HOLD: 4 };
const fmtOr = (v, d = 2, suffix = '') => (Number.isFinite(v) ? fmtIN(v, d) + suffix : 'n/a');

/** All holding rows + their screener record + signal, computed once per render. */
function signalItems(result) {
  const info = marketInfo();
  return result.rows.map((row) => {
    const market = getMarketData(row.scrip);
    const signal = computeSignal({
      row, market, settings: state.signalSettings,
      dataAgeDays: info.ageTradingDays, dataDate: info.date,
    });
    return { row, market, signal };
  });
}

function sigOf(item) { return item.signal ? item.signal.signal : 'NA'; }
function plTone(v) { return Number.isFinite(v) ? (v >= 0 ? 'ok' : 'bad') : ''; }
function sigMeta(item) { return SIGNAL_META[sigOf(item)] || SIGNAL_META.NA; }

function signalPill(item, small) {
  const s = sigOf(item);
  const meta = SIGNAL_META[s] || SIGNAL_META.NA;
  return h('span', {
    class: 'sig-pill sig-' + meta.tone + (small ? ' sm' : ''),
    title: meta.help,
  }, h('i', { 'aria-hidden': 'true' }, meta.icon), ' ', meta.label);
}

function trendBadge(trend) {
  if (!trend) return h('span', { class: 'mu' }, 'n/a');
  const icon = trend === 'Uptrend' ? '▲' : trend === 'Downtrend' ? '▼' : '▬';
  const cls = trend === 'Uptrend' ? 'ok' : trend === 'Downtrend' ? 'bad' : 'mu';
  return h('span', { class: 'trend-badge ' + cls }, icon + ' ' + trend);
}

function valuationBadge(v) {
  if (!v) return h('span', { class: 'mu' }, 'n/a');
  return h('span', { class: 'val-badge val-' + v.toLowerCase() }, v);
}

function signalDots(agreement) {
  const labels = ['Trend', 'Technical', 'Fundamental', 'Position'];
  return h('span', { class: 'sig-dots', 'aria-label': 'Signal agreement by block' },
    agreement.map((a, i) => h('i', {
      class: a == null ? 'na' : a > 0 ? 'pos' : a < 0 ? 'neg' : 'flat',
      title: labels[i] + ': ' + (a == null ? 'no data' : a > 0 ? 'positive' : a < 0 ? 'negative' : 'neutral'),
    })));
}

function miniBar(score, label) {
  const v = Number.isFinite(score) ? clamp((score + 100) / 2, 0, 100) : 0;
  return h('span', { class: 'mini-bar', title: label + ': ' + (Number.isFinite(score) ? score : 'n/a') },
    h('i', { style: { width: v + '%', background: Number.isFinite(score) ? (score >= 0 ? 'var(--ok)' : 'var(--bad)') : 'var(--ln)' } }));
}

/* ---------- heat scales ---------- */
function heatStyle(v, lo, hi, kind) {
  if (!Number.isFinite(v)) return {};
  const t = clamp((v - lo) / (hi - lo || 1), 0, 1);
  if (kind === 'pnl') {
    const a = 0.08 + 0.35 * Math.min(1, Math.abs(v) / 30);
    return { background: v >= 0 ? `rgba(15,157,143,${a.toFixed(3)})` : `rgba(192,57,43,${a.toFixed(3)})` };
  }
  if (kind === 'good') return { background: `rgba(15,157,143,${(0.05 + 0.32 * t).toFixed(3)})` };
  if (kind === 'bad') return { background: `rgba(192,57,43,${(0.05 + 0.32 * t).toFixed(3)})` };
  if (kind === 'valuation') return { background: `hsla(${210 - 190 * t}, 70%, 45%, ${(0.10 + 0.28 * t).toFixed(3)})` };
  if (kind === 'score') {
    const hue = v >= 0 ? 172 : 6;
    return { background: `hsla(${hue}, 65%, 42%, ${(0.06 + 0.34 * t).toFixed(3)})` };
  }
  return {};
}

function heatLegend(kind, lo, hi) {
  const steps = 5;
  const swatches = [];
  for (let i = 0; i < steps; i++) {
    const v = lo + ((hi - lo) * i) / (steps - 1);
    swatches.push(h('i', { style: Object.assign({ width: '26px', height: '10px', display: 'inline-block', borderRadius: '2px', border: '1px solid var(--ln)' }, heatStyle(v, lo, hi, kind)) }));
  }
  return h('div', { class: 'heat-legend' }, h('span', {}, fmtIN(lo, 0)), ...swatches, h('span', {}, fmtIN(hi, 0) + (kind === 'pnl' ? '%' : '')));
}

/* ---------- data freshness ---------- */
function dataChip() {
  const info = marketInfo();
  if (!info.loaded) {
    return h('div', { class: 'msg info' }, 'Screener data is not available. Signal, fundamental and technical modules say n/a and never invent numbers. ');
  }
  const stale = info.stale;
  return h('div', { class: 'pr-data' + (stale ? ' stale' : '') },
    h('b', {}, 'Screener data as of ' + info.date),
    ' · ' + info.count + ' companies · ',
    Number.isFinite(info.ageTradingDays) ? info.ageTradingDays + ' trading day(s) old' : 'age unknown',
    stale ? ' — stale: SELL is withheld, custom CSV overrides are not stale-checked.' : '',
    info.duplicates ? ' · ' + info.duplicates + ' duplicate symbol(s) ignored' : '',
  );
}

function screenerHref(sym) { return '../?q=' + encodeURIComponent(sym); }
function newsHref(sym) { return '../?news=' + encodeURIComponent(sym); }

function disclaimerBox() {
  return h('p', { class: 'pr-disclaimer', role: 'note' }, SIGNAL_DISCLAIMER);
}

/* ---------- SVG chart helpers ---------- */
function svgBlock(inner, w, hgt, label, cls) {
  return h('div', { class: 'pr-chart ' + (cls || ''), html: `<svg viewBox="0 0 ${w} ${hgt}" width="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${label}">${inner}</svg>` });
}

function scatterChart(items, opts) {
  const list = items.filter((i) => Number.isFinite(i.x) && Number.isFinite(i.y));
  if (!list.length) return h('p', { class: 'pr-hint' }, opts.empty || 'No data to plot.');
  const W = 760, H = 360, L = 56, R = 18, T = 18, B = 44;
  const xs = list.map((i) => i.x), ys = list.map((i) => i.y);
  let xmin = Math.min(0, ...xs), xmax = Math.max(0, ...xs), ymin = Math.min(0, ...ys), ymax = Math.max(0, ...ys);
  if (xmin === xmax) { xmin -= 1; xmax += 1; }
  if (ymin === ymax) { ymin -= 1; ymax += 1; }
  const xp = (xmax - xmin) * 0.08, yp = (ymax - ymin) * 0.08;
  xmin -= xp; xmax += xp; ymin -= yp; ymax += yp;
  const sx = (v) => L + ((v - xmin) / (xmax - xmin)) * (W - L - R);
  const sy = (v) => T + (1 - (v - ymin) / (ymax - ymin)) * (H - T - B);
  const maxVal = Math.max(1, ...list.map((i) => Math.abs(i.value || 0)));
  let svg = '';
  for (let g = 0; g <= 4; g++) {
    const yv = ymin + ((ymax - ymin) * g) / 4;
    svg += `<line x1="${L}" x2="${W - R}" y1="${sy(yv).toFixed(1)}" y2="${sy(yv).toFixed(1)}" stroke="currentColor" stroke-opacity=".12"/>`;
    svg += `<text x="${L - 6}" y="${(sy(yv) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="currentColor" opacity=".6">${fmtIN(yv, 1)}</text>`;
  }
  if (xmin < 0 && xmax > 0) svg += `<line x1="${sx(0).toFixed(1)}" x2="${sx(0).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="currentColor" stroke-opacity=".35" stroke-dasharray="4 3"/>`;
  if (ymin < 0 && ymax > 0) svg += `<line x1="${L}" x2="${W - R}" y1="${sy(0).toFixed(1)}" y2="${sy(0).toFixed(1)}" stroke="currentColor" stroke-opacity=".35" stroke-dasharray="4 3"/>`;
  for (let g = 0; g <= 4; g++) {
    const xv = xmin + ((xmax - xmin) * g) / 4;
    svg += `<text x="${sx(xv).toFixed(1)}" y="${H - B + 15}" text-anchor="middle" font-size="9" fill="currentColor" opacity=".6">${fmtIN(xv, 1)}</text>`;
  }
  svg += `<text x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle" font-size="10" fill="currentColor" opacity=".75">${opts.xLabel || ''}</text>`;
  svg += `<text x="14" y="${T + 10}" font-size="10" fill="currentColor" opacity=".75">${opts.yLabel || ''}</text>`;
  if (opts.quadrants) {
    svg += `<text x="${L + 8}" y="${T + 14}" font-size="9" fill="currentColor" opacity=".55">${opts.quadrants[1]}</text>`;
    svg += `<text x="${W - R - 8}" y="${T + 14}" text-anchor="end" font-size="9" fill="currentColor" opacity=".55">${opts.quadrants[0]}</text>`;
    svg += `<text x="${L + 8}" y="${H - B - 8}" font-size="9" fill="currentColor" opacity=".55">${opts.quadrants[3]}</text>`;
    svg += `<text x="${W - R - 8}" y="${H - B - 8}" text-anchor="end" font-size="9" fill="currentColor" opacity=".55">${opts.quadrants[2]}</text>`;
  }
  for (const i of list) {
    const r = 5 + 17 * Math.sqrt(Math.abs(i.value || 0) / maxVal);
    const color = i.color || '#6b7a8f';
    svg += `<circle cx="${sx(i.x).toFixed(1)}" cy="${sy(i.y).toFixed(1)}" r="${r.toFixed(1)}" fill="${color}" fill-opacity=".55" stroke="${color}" stroke-width="1.5" data-hl="${i.label}"><title>${i.label}: x ${fmtIN(i.x, 2)}, y ${fmtIN(i.y, 2)}, size ${i.note || ''}</title></circle>`;
    if (r > 11) svg += `<text x="${sx(i.x).toFixed(1)}" y="${(sy(i.y) + 3).toFixed(1)}" text-anchor="middle" font-size="8.5" fill="currentColor" pointer-events="none">${i.label}</text>`;
  }
  return svgBlock(svg, W, H, opts.label || 'scatter chart');
}

function hbars(items, opts) {
  const list = items.filter((i) => Number.isFinite(i.value));
  if (!list.length) return h('p', { class: 'pr-hint' }, opts.empty || 'No data.');
  const max = Math.max(1, ...list.map((i) => Math.abs(i.value)));
  const W = 720, rowH = 26, labelW = opts.labelW || 100, valueW = 96, H = list.length * rowH + 8;
  let svg = '';
  list.forEach((i, n) => {
    const y = n * rowH + 4;
    const bw = Math.max(2, (Math.abs(i.value) / max) * (W - labelW - valueW));
    svg += `<text x="0" y="${y + 14}" font-size="11" fill="currentColor">${i.label}</text>`;
    svg += `<rect x="${labelW}" y="${y + 3}" width="${bw.toFixed(1)}" height="${rowH - 12}" rx="2" fill="${i.color || 'var(--ac)'}" data-hl="${i.label}"><title>${i.label}: ${i.tip || fmtIN(i.value, 2)}</title></rect>`;
    svg += `<text x="${labelW + bw + 6}" y="${y + 14}" font-size="10" fill="currentColor">${i.text || fmtIN(i.value, 2)}</text>`;
  });
  return svgBlock(svg, W, H, opts.label || 'bar chart');
}

function valueBySignalBars(summary) {
  const keys = ['HOLD', 'WATCH', 'SELL', 'PAUSED', 'NA'];
  const total = summary.totalValue || 1;
  const W = 720, H = 46;
  let x = 0;
  let svg = '';
  for (const k of keys) {
    const v = summary.value[k] || 0;
    if (!v) continue;
    const w = (v / total) * W;
    svg += `<rect x="${x.toFixed(1)}" y="8" width="${Math.max(1, w).toFixed(1)}" height="24" fill="${SIG_COLOR[k]}" fill-opacity=".8"><title>${k}: ${pct((v / total) * 100, 1, false)} of value</title></rect>`;
    if (w > 58) svg += `<text x="${(x + w / 2).toFixed(1)}" y="25" text-anchor="middle" font-size="10" fill="#fff">${k} ${Math.round((v / total) * 100)}%</text>`;
    x += w;
  }
  return svgBlock(svg, W, H, 'Portfolio value by signal', 'pr-stack');
}

function waterfallChart(rows) {
  const list = rows.filter((r) => Number.isFinite(r.pl)).sort((a, b) => b.pl - a.pl);
  if (!list.length) return h('p', { class: 'pr-hint' }, 'Add WACC data to see return contribution.');
  const W = 760, H = 260, L = 48, R = 12, T = 18, B = 34;
  const total = list.reduce((s, r) => s + r.pl, 0);
  let run = 0;
  const pts = list.map((r) => { const start = run; run += r.pl; return { r, start, end: run }; });
  const lo = Math.min(0, ...pts.map((p) => Math.min(p.start, p.end)));
  const hi = Math.max(0, ...pts.map((p) => Math.max(p.start, p.end)));
  const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const bw = Math.max(2, (W - L - R) / Math.max(1, pts.length) - 3);
  let svg = `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="currentColor" stroke-opacity=".35"/>`;
  pts.forEach((p, i) => {
    const x = L + i * ((W - L - R) / Math.max(1, pts.length));
    const top = Math.min(y(p.start), y(p.end));
    const hgt = Math.max(1, Math.abs(y(p.start) - y(p.end)));
    svg += `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${hgt.toFixed(1)}" fill="${p.r.pl >= 0 ? 'var(--ok)' : 'var(--bad)'}" fill-opacity=".8" data-hl="${p.r.scrip}"><title>${p.r.scrip}: ${state.mask ? MASK : signedMoney(p.r.pl, 2)}</title></rect>`;
    if (pts.length <= 20) svg += `<text x="${(x + bw / 2).toFixed(1)}" y="${H - B + 13}" text-anchor="middle" font-size="8" fill="currentColor" transform="rotate(-35 ${(x + bw / 2).toFixed(1)} ${H - B + 13})">${p.r.scrip}</text>`;
  });
  svg += `<line x1="${L}" x2="${W - R}" y1="${y(total)}" y2="${y(total)}" stroke="var(--ac)" stroke-width="2" stroke-dasharray="5 4"/>`;
  svg += `<text x="${L - 6}" y="${(y(total) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="currentColor">${state.mask ? MASK : compact(total)}</text>`;
  return svgBlock(svg, W, H, 'P&L waterfall with running total');
}

function pairedCostValue(rows) {
  const list = rows.filter((r) => Number.isFinite(r.currentValue) && Number.isFinite(r.adjustedCost)).slice(0, 30);
  if (!list.length) return h('p', { class: 'pr-hint' }, 'No cost/value pairs yet.');
  const W = 760, H = 300, L = 46, R = 12, T = 14, B = 54;
  const max = Math.max(1, ...list.map((r) => Math.max(r.currentValue, r.adjustedCost)));
  const plotW = W - L - R, groupW = plotW / list.length;
  const y = (v) => T + (1 - v / max) * (H - T - B);
  let svg = '';
  list.forEach((r, i) => {
    const x = L + i * groupW;
    const bw = Math.min(14, groupW / 3);
    svg += `<rect x="${x + 2}" y="${y(r.adjustedCost)}" width="${bw}" height="${Math.max(1, y(0) - y(r.adjustedCost))}" fill="#8a929c" data-hl="${r.scrip}"><title>${r.scrip} cost ${state.mask ? MASK : money(r.adjustedCost, 0)}</title></rect>`;
    svg += `<rect x="${x + 2 + bw + 2}" y="${y(r.currentValue)}" width="${bw}" height="${Math.max(1, y(0) - y(r.currentValue))}" fill="${r.pl >= 0 ? 'var(--ok)' : 'var(--bad)'}" data-hl="${r.scrip}"><title>${r.scrip} value ${state.mask ? MASK : money(r.currentValue, 0)}</title></rect>`;
    if (list.length <= 18) svg += `<text x="${(x + bw + 3).toFixed(1)}" y="${H - B + 13}" text-anchor="middle" font-size="8" fill="currentColor" transform="rotate(-40 ${(x + bw + 3).toFixed(1)} ${H - B + 13})">${r.scrip}</text>`;
  });
  svg += `<text x="14" y="${T + 10}" font-size="10" fill="currentColor">Cost / value</text>`;
  return svgBlock(svg, W, H, 'Cost versus current value by scrip');
}

function radarChart(labels, values, averages) {
  const W = 320, H = 300, cx = 160, cy = 150, R = 100;
  const n = labels.length;
  const pt = (v, i, r) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    const d = (clamp(v, 0, 100) / 100) * r;
    return [cx + d * Math.cos(a), cy + d * Math.sin(a)];
  };
  let svg = '';
  for (const ring of [25, 50, 75, 100]) {
    const pts = labels.map((_, i) => pt(ring, i, R).map((x) => x.toFixed(1)).join(',')).join(' ');
    svg += `<polygon points="${pts}" fill="none" stroke="currentColor" stroke-opacity=".14"/>`;
  }
  labels.forEach((l, i) => {
    const [x, y] = pt(100, i, R + 16);
    svg += `<line x1="${cx}" y1="${cy}" x2="${pt(100, i, R)[0].toFixed(1)}" y2="${pt(100, i, R)[1].toFixed(1)}" stroke="currentColor" stroke-opacity=".14"/>`;
    svg += `<text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="middle" font-size="9" fill="currentColor">${l}</text>`;
  });
  const poly = (vals, color, dash) => {
    const pts = vals.map((v, i) => pt(v, i, R).map((x) => x.toFixed(1)).join(',')).join(' ');
    return `<polygon points="${pts}" fill="${color}" fill-opacity=".18" stroke="${color}" stroke-width="2" ${dash ? 'stroke-dasharray="4 3"' : ''}/>`;
  };
  svg += poly(averages, '#8a929c', true);
  svg += poly(values, '#0f9d8f', false);
  return svgBlock(svg, W, H, 'Radar of trend, technical, fundamental and position scores');
}

function bulletChart(items) {
  const list = items.filter((i) => i.market && Number.isFinite(i.row.ltp));
  if (!list.length) return h('p', { class: 'pr-hint' }, 'No price data for a bullet chart.');
  const W = 760, rowH = 34, H = list.length * rowH + 10, L = 92, R = 16;
  const maxAll = Math.max(1, ...list.map((i) => Math.max(i.market.high52 || 0, i.row.ltp || 0, i.row.breakEven || 0, i.row.adjustedWacc || 0)));
  const x = (v) => L + (Math.max(0, v) / maxAll) * (W - L - R);
  let svg = '';
  list.forEach((i, n) => {
    const y = n * rowH + 8;
    const m = i.market;
    const lo = Number.isFinite(m.low52) ? m.low52 : 0;
    const hi = Number.isFinite(m.high52) ? m.high52 : maxAll;
    svg += `<text x="0" y="${y + 12}" font-size="10.5" fill="currentColor">${i.row.scrip}</text>`;
    svg += `<line x1="${L}" x2="${W - R}" y1="${y + 9}" y2="${y + 9}" stroke="currentColor" stroke-opacity=".18" stroke-width="8"/>`;
    svg += `<line x1="${x(lo).toFixed(1)}" x2="${x(hi).toFixed(1)}" y1="${y + 9}" y2="${y + 9}" stroke="#8a929c" stroke-opacity=".55" stroke-width="8"/>`;
    const mark = (v, color, label) => Number.isFinite(v) ? `<line x1="${x(v).toFixed(1)}" x2="${x(v).toFixed(1)}" y1="${y + 1}" y2="${y + 17}" stroke="${color}" stroke-width="2"><title>${i.row.scrip} ${label} ${fmtIN(v, 2)}</title></line>` : '';
    svg += mark(i.row.ltp, '#0f9d8f', 'LTP');
    svg += mark(i.row.adjustedWacc, '#d99a1e', 'WACC');
    svg += mark(i.row.breakEven, '#c0392b', 'Break-even');
    svg += `<text x="${W - R}" y="${y + 12}" text-anchor="end" font-size="9" fill="currentColor" opacity=".65">52w ${fmtIN(lo, 0)}–${fmtIN(hi, 0)}</text>`;
  });
  return svgBlock(svg, W, H, 'Price against WACC, break-even and the 52-week range');
}

function fanChart(result) {
  const shocks = [-30, -20, -10, 0, 10, 20, 30];
  const pts = shocks.map((s) => ({ s, v: simulate(state.merged, ctx(), s, {}).totalCurrentValue }));
  const W = 760, H = 240, L = 60, R = 18, T = 18, B = 32;
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const x = (i) => L + (i / (pts.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const line = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  let svg = `<polygon points="${L},${H - B} ${line} ${W - R},${H - B}" fill="var(--ac)" fill-opacity=".12"/>`;
  svg += `<polyline points="${line}" fill="none" stroke="var(--ac)" stroke-width="2"/>`;
  pts.forEach((p, i) => {
    svg += `<circle cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="3.5" fill="var(--ac)"><title>${p.s >= 0 ? '+' : ''}${p.s}%: ${state.mask ? MASK : money(p.v, 0)}</title></circle>`;
    svg += `<text x="${x(i).toFixed(1)}" y="${H - B + 14}" text-anchor="middle" font-size="9" fill="currentColor">${p.s >= 0 ? '+' : ''}${p.s}%</text>`;
  });
  svg += `<text x="10" y="${T + 10}" font-size="10" fill="currentColor">Value</text>`;
  return svgBlock(svg, W, H, 'Pressure-test fan of portfolio value');
}

function trendBoard(items) {
  const list = items.filter((i) => i.market && i.market.trend);
  if (!list.length) return h('p', { class: 'pr-hint' }, 'No trend data available.');
  return h('div', { class: 'trend-board' }, list.map((i) => h('button', {
    type: 'button', class: 'tb-cell tb-' + i.market.trend.toLowerCase().replace('trend', ''), 'data-hl': i.row.scrip,
    onclick: () => { state.tab = 'holdings'; state.search = i.row.scrip; state.detailScrip = i.row.scrip; render(); },
    title: i.row.scrip + ' — ' + i.market.trend,
  }, h('b', {}, i.row.scrip), h('span', {}, i.market.shortTrend === 'up' ? '▲' : i.market.shortTrend === 'down' ? '▼' : '▬'),
    h('small', {}, Number.isFinite(i.market.distSma20) ? (i.market.distSma20 >= 0 ? '+' : '') + i.market.distSma20.toFixed(1) + '% vs 20D' : 'n/a'))));
}

function trendStrip(items) {
  const counts = trendCounts(items);
  return h('div', { class: 'trend-strip' },
    h('span', { class: 'ok' }, '▲ Uptrend ' + counts.Uptrend),
    h('span', { class: 'mu' }, '▬ Mixed ' + counts.Mixed),
    h('span', { class: 'bad' }, '▼ Downtrend ' + counts.Downtrend),
    counts.none ? h('span', { class: 'mu' }, 'n/a ' + counts.none) : null);
}

/* ---------- attention ---------- */
function attentionList(items, result) {
  const out = attentionEntries(items, state.signalSettings);
  if (!out.length) return h('p', { class: 'pr-hint' }, 'Nothing needs attention under the current rules.');
  return h('ul', { class: 'attention' }, out.slice(0, 12).map((a) => h('li', { class: 'att-' + a.tone },
    h('span', {}, a.text),
    h('button', {
      type: 'button', class: 'pr-link', onclick: () => { state.tab = 'holdings'; state.search = a.scrip; state.detailScrip = a.scrip; render(); },
    }, 'Open ' + a.scrip))));
}

/* ---------- signal summary panel ---------- */
function signalSummaryPanel(items, summary) {
  const p = panel('Signal summary');
  p.append(h('div', { class: 'pr-stats pr-stats4' },
    stat('Hold', String(summary.counts.HOLD), pct(summary.value.HOLDPct, 1, false) + ' of value'),
    stat('Watch', String(summary.counts.WATCH), pct(summary.value.WATCHPct, 1, false) + ' of value'),
    stat('Sell', String(summary.counts.SELL), pct(summary.value.SELLPct, 1, false) + ' of value'),
    stat('Value in downtrend', pct(summary.downtrendPct, 1, false), 'share of portfolio value'),
  ));
  p.append(h('p', { class: 'pr-hint' }, 'Your price source: the LTP column of your uploaded MeroShare file. Screener date: ' + (marketInfo().date || 'n/a') + '.'));
  p.append(h('div', { class: 'pr-grid2charts' },
    h('div', {}, h('h4', {}, 'Count by signal'), donut(['HOLD', 'WATCH', 'SELL', 'PAUSED', 'NA']
      .filter((k) => summary.counts[k])
      .map((k) => ({ label: SIGNAL_META[k].label, value: summary.counts[k], color: SIG_COLOR[k], note: summary.counts[k] + '' })), 'Number of holdings by signal')),
    h('div', {}, h('h4', {}, 'Portfolio value by signal'), valueBySignalBars(summary)),
  ));
  p.append(disclaimerBox());
  return p;
}

/* ---------- signal settings + rules ---------- */
function signalSettingsPanel() {
  const s = state.signalSettings;
  const p = panel('How signals work');
  p.append(h('p', { class: 'pr-hint' }, 'Every rule below is applied with the values shown. Thresholds and block weights are editable for this session only.'));
  p.append(h('div', { class: 'pr-row pr-presets' }, ...Object.keys(PRESETS).map((name) => h('button', {
    type: 'button', class: 'btn gh sm' + (state.signalPreset === name ? ' on' : ''),
    onclick: () => { state.signalPreset = name; state.signalSettings = { ...PRESETS[name], weights: { ...PRESETS[name].weights } }; render(); },
  }, name))));
  const w = h('div', { class: 'pr-grid3' });
  for (const k of ['trend', 'technical', 'fundamental', 'position']) {
    w.append(field(k + ' weight', h('input', {
      type: 'number', min: '0', max: '100', step: '5', value: s.weights[k],
      onchange: (e) => { state.signalSettings.weights[k] = clamp(num(e.target.value) || 0, 0, 100); render(); },
    })));
  }
  const g = h('div', { class: 'pr-grid3' },
    field('Stale limit (trading days)', h('input', { type: 'number', min: '0', max: '60', step: '1', value: s.staleDays, onchange: (e) => { state.signalSettings.staleDays = clamp(Math.trunc(num(e.target.value) || 0), 0, 40); render(); } })),
    field('Minimum evidence blocks', h('input', { type: 'number', min: '1', max: '4', step: '1', value: s.minBlocks, onchange: (e) => { state.signalSettings.minBlocks = clamp(Math.trunc(num(e.target.value) || 1), 1, 4); render(); } })),
    field('HOLD at score ≥', h('input', { type: 'number', min: '-100', max: '100', step: '5', value: s.holdAt, onchange: (e) => { state.signalSettings.holdAt = clamp(num(e.target.value) || 0, -100, 100); render(); } })),
    field('SELL at score ≤', h('input', { type: 'number', min: '-100', max: '100', step: '5', value: s.sellAt, onchange: (e) => { state.signalSettings.sellAt = clamp(num(e.target.value) || 0, -100, 100); render(); } })),
    field('Concentration limit (%)', h('input', { type: 'number', min: '1', max: '100', step: '1', value: s.concentration, onchange: (e) => { state.signalSettings.concentration = clamp(num(e.target.value) || 20, 1, 100); render(); } })),
    field('Big-loss review (%)', h('input', { type: 'number', min: '-100', max: '0', step: '1', value: s.bigLoss, onchange: (e) => { state.signalSettings.bigLoss = clamp(num(e.target.value) || -25, -100, 0); render(); } })),
  );
  const d = h('details', { class: 'pr-drawer', open: state.showSignalRules });
  d.append(h('summary', {}, 'Show the rule table (' + SIGNAL_RULES.length + ' rules)'));
  const t = h('table', { class: 'tbl rules-tbl' });
  t.append(h('thead', {}, h('tr', {}, h('th', {}, 'Block'), h('th', {}, 'Rule / threshold'), h('th', {}, 'Source'))));
  t.append(h('tbody', {}, SIGNAL_RULES.map((r) => h('tr', {}, h('td', {}, r[0]), h('td', {}, r[1]), h('td', {}, r[2])))));
  d.append(h('div', { class: 'pr-scroll' }, t));
  d.append(h('h4', {}, 'Trend rules shared with the Stock Screener'));
  const t2 = h('table', { class: 'tbl rules-tbl' });
  t2.append(h('thead', {}, h('tr', {}, h('th', {}, 'Group'), h('th', {}, 'Label'), h('th', {}, 'Rule'), h('th', {}, 'Source'))));
  t2.append(h('tbody', {}, TREND_RULE_ROWS.map((r) => h('tr', {}, r.map((c) => h('td', {}, c))))));
  d.append(h('div', { class: 'pr-scroll' }, t2));
  p.append(w, g, d);
  p.append(h('div', { class: 'pr-row' }, h('button', {
    type: 'button', class: 'btn gh sm',
    onclick: () => { state.signalSettings = { ...DEFAULT_SIGNAL_SETTINGS, weights: { ...DEFAULT_SIGNAL_SETTINGS.weights } }; state.signalPreset = 'Balanced'; render(); },
  }, 'Reset to Balanced')));
  p.append(disclaimerBox());
  return p;
}

/* ---------- Signals tab ---------- */
function renderSignals(result) {
  const wrap = h('div', { class: 'pr-tabpane' });
  const items = signalItems(result);
  const summary = summarizeSignals(items);
  wrap.append(dataChip());
  if (!hasMarketData()) {
    wrap.append(panel('Signal engine is waiting for market data',
      h('p', { class: 'pr-hint' }, 'Signals combine the site screener with your position. Without screener data only the position block is available, so most holdings show “Insufficient data” instead of a guess.'),
      dropzone({ label: 'Choose market CSV (optional)', hint: 'Same columns as the screener export', accept: CSV_ACCEPT, onFiles: (f) => handleMarketFile(f[0]) }),
    ));
  }
  wrap.append(signalSummaryPanel(items, summary));
  wrap.append(panel('Attention list', attentionList(items, result)));

  const q = items.filter((i) => i.market && quadrantOf(i));
  const qp = panel('Signal vs your position (bubble size = portfolio weight)');
  qp.append(scatterChart(q.map((i) => ({
    label: i.row.scrip, x: i.row.plPct, y: i.signal.blocks[0].score ?? 0,
    value: i.row.currentValue || 0, color: SIG_COLOR[sigOf(i)],
    note: (state.mask ? MASK : 'Rs ' + compact(i.row.currentValue || 0)) + ', ' + sigOf(i),
  })), {
    xLabel: 'P&L vs adjusted WACC (%)', yLabel: 'Trend score', label: 'Signal versus position quadrant',
    quadrants: ['Uptrend + in profit', 'Uptrend + below WACC', 'Downtrend + in profit', 'Downtrend + below WACC'],
    empty: 'No matched holding has both a P&L and a trend score yet.',
  }));
  qp.append(h('p', { class: 'pr-hint' }, 'Bubbles: ' + ['Uptrend + in profit', 'Uptrend + below WACC', 'Downtrend + in profit', 'Downtrend + below WACC']
    .map((k) => k + ' ' + q.filter((i) => quadrantOf(i) === k).length).join(' · ')));
  wrap.append(qp);

  wrap.append(renderScorecard(items));
  wrap.append(renderSignalDetail(items));
  wrap.append(signalSettingsPanel());
  return wrap;
}

function renderScorecard(items) {
  const p = panel('Scorecard — why each signal fired');
  if (!items.length) { p.append(h('p', { class: 'pr-hint' }, 'No holdings loaded.')); return p; }
  const s = h('div', { class: 'pr-row pr-controls' });
  const sel = h('select', { 'aria-label': 'Filter by signal', onchange: (e) => { state.signalFilter = e.target.value; render(); } });
  [['all', 'All signals'], ['HOLD', 'Hold'], ['WATCH', 'Watch'], ['SELL', 'Sell'], ['PAUSED', 'Paused'], ['NA', 'Insufficient data']].forEach(([v, l]) => {
    const o = h('option', { value: v }, l); if (state.signalFilter === v) o.selected = true; sel.append(o);
  });
  s.append(sel);
  p.append(s);
  const t = h('table', { class: 'tbl scorecard' });
  t.append(h('thead', {}, h('tr', {},
    h('th', {}, 'Scrip'), h('th', {}, 'Signal'), h('th', {}, 'Score'), h('th', {}, 'Confidence'),
    h('th', {}, 'Trend'), h('th', {}, 'Tech'), h('th', {}, 'Fund.'), h('th', {}, 'Pos.'),
    h('th', {}, 'Blocks'), h('th', {}, 'Top reason'))));
  const tb = h('tbody', {});
  const boardRows = items.filter((i) => state.signalFilter === 'all' || sigOf(i) === state.signalFilter)
    .sort((a, b) => (SIG_ORDER[sigOf(a)] - SIG_ORDER[sigOf(b)]) || (a.signal.score - b.signal.score));
  appendInChunks(tb, boardRows, (i) => {
      const b = i.signal.blocks;
      return h('tr', { class: 'sig-row sig-' + sigMeta(i).tone, 'data-hl': i.row.scrip, tabindex: '0', onclick: () => { state.detailScrip = i.row.scrip; render(); }, onkeydown: (e) => { if (e.key === 'Enter') { state.detailScrip = i.row.scrip; render(); } } },
        h('td', {}, h('b', {}, i.row.scrip)),
        h('td', {}, signalPill(i, true)),
        h('td', { class: 'num', style: heatStyle(i.signal.score, -100, 100, 'score') }, i.signal.score),
        h('td', {}, i.signal.confidence),
        h('td', {}, miniBar(b[0].score, 'Trend')),
        h('td', {}, miniBar(b[1].score, 'Technical')),
        h('td', {}, miniBar(b[2].score, 'Fundamental')),
        h('td', {}, miniBar(b[3].score, 'Position')),
        h('td', {}, signalDots(i.signal.agreement)),
        h('td', { class: 'whycell' }, i.signal.reasons.length ? i.signal.reasons[0].text : i.signal.detail),
      );
  }, 40);
  t.append(tb);
  p.append(h('div', { class: 'pr-scroll' }, t));
  p.append(h('p', { class: 'pr-hint' }, 'Click a row for the full “why” panel. Agreement dots: Trend, Technical, Fundamental, Position.'));
  return p;
}

function renderSignalDetail(items) {
  const item = (state.detailScrip && items.find((i) => i.row.scrip === state.detailScrip)) || items[0];
  if (!item) return h('div', {});
  const p = panel('Holding detail — ' + item.row.scrip);
  p.append(h('div', { class: 'pr-row pr-detailhead' },
    signalPill(item), h('b', {}, 'Score ' + item.signal.score), h('span', { class: 'mu' }, item.signal.confidence + ' confidence'),
    h('span', { class: 'mu' }, item.signal.blockCount + ' of 4 blocks available'),
    h('span', { class: 'sp' }),
    h('a', { class: 'btn gh sm', href: screenerHref(item.row.scrip), target: '_blank', rel: 'noopener' }, 'Open in Screener'),
    h('a', { class: 'btn gh sm', href: newsHref(item.row.scrip), target: '_blank', rel: 'noopener' }, 'News for this scrip'),
  ));
  p.append(h('p', { class: 'pr-hint' }, 'Data as of ' + (item.signal.dataDate || 'n/a') + (Number.isFinite(item.signal.dataAgeDays) ? ' (' + item.signal.dataAgeDays + ' trading days old)' : '') + '. Your price source: the LTP column in your uploaded MeroShare file.'));
  const scores = item.signal.blocks.map((b) => (Number.isFinite(b.score) ? clamp((b.score + 100) / 2, 0, 100) : 0));
  const avg = [0, 1, 2, 3].map((k) => {
    const vals = items.map((i) => i.signal.blocks[k].score).filter(Number.isFinite);
    return vals.length ? clamp((vals.reduce((a, b) => a + b, 0) / vals.length + 100) / 2, 0, 100) : 0;
  });
  p.append(h('div', { class: 'pr-grid2' },
    h('div', {}, h('h4', {}, 'Profile vs portfolio average'), radarChart(['Trend', 'Technical', 'Fundamental', 'Position'], scores, avg),
      h('p', { class: 'pr-hint' }, 'Solid = this holding, dashed = portfolio average. 0 = −100 score, 100 = +100.')),
    h('div', {}, h('h4', {}, 'Why'), item.signal.reasons.length
      ? h('ul', { class: 'why-list' }, item.signal.reasons.map((r) => h('li', { class: 'why-' + r.block }, h('span', { class: 'why-block' }, r.block), h('span', {}, r.text), r.value ? h('em', {}, r.value) : null)))
      : h('p', { class: 'pr-hint' }, item.signal.detail)),
  ));
  p.append(disclaimerBox());
  return p;
}

/* ---------- Fundamentals tab ---------- */
function renderFundamentals(result) {
  const wrap = h('div', { class: 'pr-tabpane' });
  const items = signalItems(result);
  const info = marketInfo();
  wrap.append(dataChip());
  if (!info.loaded) {
    wrap.append(panel('Fundamentals need screener data',
      h('p', { class: 'pr-hint' }, 'No screener file was available, so this tab stays locked. It never falls back to invented numbers.'),
      dropzone({ label: 'Choose market CSV', hint: 'Optional, session only', accept: CSV_ACCEPT, onFiles: (f) => handleMarketFile(f[0]) }),
    ));
    return wrap;
  }
  const cov = coverage(result.rows.map((r) => r.scrip));
  const vstats = valuationStats(result.rows, getMarketData);
  const weighted = (key) => ({ peAnnual: vstats.pe, pb: vstats.pb, roeAnnual: vstats.roe })[key];
  const divIncome = vstats.divIncome;
  const cost = result.totalCost || 0;
  wrap.append(panel('Valuation and income (weighted by your portfolio value)',
    h('div', { class: 'pr-stats pr-stats4' },
      stat('Weighted P/E', fmtOr(weighted('peAnnual')), 'annualised, from the screener'),
      stat('Weighted P/B', fmtOr(weighted('pb')), 'price to book'),
      stat('Weighted ROE', fmtOr(weighted('roeAnnual'), 2, '%'), 'annualised'),
      stat('Est. annual dividend', M(divIncome), Number.isFinite(cost) && cost > 0 ? 'yield on cost ' + pct(divIncome / cost * 100, 2, false) : 'value × dividend yield'),
    ),
    h('p', { class: 'pr-hint' }, cov.matched.length + ' of ' + cov.total + ' holdings matched the screener (' + pct(cov.pct, 0, false) + '). '
      + (cov.unmatched.length ? 'Unmatched: ' + cov.unmatched.join(', ') + '.' : 'Coverage is complete.')),
  ));

  const withPe = items.filter((i) => i.market && Number.isFinite(i.market.peAnnual) && i.market.peAnnual > 0 && Number.isFinite(i.market.roeAnnual));
  wrap.append(panel('Valuation map — P/E vs ROE (bubble = your position value)',
    scatterChart(withPe.map((i) => ({
      label: i.row.scrip, x: i.market.peAnnual, y: i.market.roeAnnual,
      value: i.row.currentValue || 0, color: SIG_COLOR[sigOf(i)],
      note: state.mask ? MASK : 'Rs ' + compact(i.row.currentValue || 0),
    })), { xLabel: 'P/E (Annu.)', yLabel: 'ROE (Annu.) %', label: 'Valuation map', empty: 'No holding has both P/E and ROE in the screener.' })));

  wrap.append(renderFundamentalTable(items));
  wrap.append(panel('Dividend income estimate (screener yield × your value)',
    hbars(items.filter((i) => i.market && i.market.dividendYield > 0).sort((a, b) => (b.market.dividendYield * (b.row.currentValue || 0)) - (a.market.dividendYield * (a.row.currentValue || 0))).slice(0, 20)
      .map((i) => ({ label: i.row.scrip, value: (i.row.currentValue || 0) * i.market.dividendYield / 100, text: state.mask ? MASK : money((i.row.currentValue || 0) * i.market.dividendYield / 100, 0), color: '#6b7a8f', tip: i.market.dividendYield.toFixed(2) + '% yield' })), { label: 'Dividend income by scrip', empty: 'No matched holding pays a dividend in this dataset.' })));
  return wrap;
}

function renderFundamentalTable(items) {
  const p = panel('Fundamental heat map');
  const cols = [
    ['scrip', 'Scrip'], ['sector', 'Sector'], ['peAnnual', 'P/E'], ['pb', 'P/B'], ['roeAnnual', 'ROE %'],
    ['epsTtm', 'EPS (TTM)'], ['dividendYield', 'Div. yield %'], ['qualityScore', 'Quality'], ['valuation', 'Valuation'],
    ['marketCap', 'Mkt cap (Arba)'], ['flags', 'Flags'],
  ];
  const t = h('table', { class: 'tbl heat-tbl' });
  t.append(h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c[1])))));
  const tb = h('tbody', {});
  appendInChunks(tb, items.slice().sort((a, b) => (a.row.scrip > b.row.scrip ? 1 : -1)), (i) => {
    const m = i.market || {};
    return h('tr', { class: 'sig-row sig-' + sigMeta(i).tone, 'data-hl': i.row.scrip },
      h('td', {}, h('b', {}, i.row.scrip)),
      h('td', {}, m.sector || 'n/a'),
      h('td', { class: 'num', style: heatStyle(m.peAnnual, 0, 60, 'valuation') }, fmtOr(m.peAnnual)),
      h('td', { class: 'num', style: heatStyle(m.pb, 0, 10, 'valuation') }, fmtOr(m.pb)),
      h('td', { class: 'num', style: heatStyle(m.roeAnnual, -10, 40, 'good') }, fmtOr(m.roeAnnual, 2, '%')),
      h('td', { class: 'num' }, fmtOr(m.epsTtm)),
      h('td', { class: 'num', style: heatStyle(m.dividendYield, 0, 10, 'good') }, fmtOr(m.dividendYield, 2, '%')),
      h('td', { class: 'num', style: heatStyle(m.qualityScore, 0, 100, 'good') }, fmtOr(m.qualityScore, 0)),
      h('td', {}, valuationBadge(m.valuation)),
      h('td', { class: 'num' }, Number.isFinite(m.marketCap) ? fmtIN(m.marketCap / 1e6, 2) : 'n/a'),
      h('td', { class: 'flags' }, (m.flags && m.flags.length) ? m.flags.map((f) => h('span', { class: 'pill flag', title: m.flagText ? m.flagText[f] : '' }, f)) : '—'),
    );
  }, 40);
  t.append(tb);
  p.append(h('div', { class: 'pr-scroll' }, t));
  p.append(h('p', { class: 'pr-hint' }, 'P/E and P/B heat: cool = cheaper on the screener distribution, warm = richer. ROE, yield and quality: greener = higher. Sector is n/a unless you tag it (the screener export has no sector column).'));
  p.append(disclaimerBox());
  return p;
}

/* ---------- Technicals tab ---------- */
function renderTechnicals(result) {
  const wrap = h('div', { class: 'pr-tabpane' });
  const items = signalItems(result);
  const info = marketInfo();
  wrap.append(dataChip());
  if (!info.loaded) {
    wrap.append(panel('Technicals need screener data', h('p', { class: 'pr-hint' }, 'No screener file was available. Technical modules say n/a; they never invent a price series.')));
    return wrap;
  }
  const tech = items.filter((i) => i.market && (Number.isFinite(i.market.rsi) || i.market.trend));
  const byValue = items.slice().sort((a, b) => (b.row.currentValue || 0) - (a.row.currentValue || 0));
  wrap.append(panel('Trend and momentum board (largest 30 by value)', trendStrip(items), trendBoard(byValue.slice(0, 30)),
    h('p', { class: 'pr-hint' }, 'Same rule as the Stock Screener: Uptrend = LTP > SMA20 > SMA50, Downtrend = LTP < SMA20 < SMA50, otherwise Mixed. Percent is distance from the 20-day average.')));

  const zones = rsiZones(items);
  wrap.append(panel('RSI distribution',
    h('div', { class: 'pr-stats pr-stats4' },
      stat('Oversold (<30)', String(zones.Oversold), 'potential snap-back zone'),
      stat('Neutral', String(zones.Neutral), '30–70'),
      stat('Overbought (>70)', String(zones.Overbought), 'stretched'),
      stat('No RSI', String(zones['n/a']), 'unmatched or missing'),
    )));

  const t = h('table', { class: 'tbl heat-tbl' });
  t.append(h('thead', {}, h('tr', {}, ['Scrip', 'Trend', 'RSI', 'Zone', 'MACD', 'Stoch.', 'ADX', 'BETA', 'vs 20D', 'vs 50D', '52w range', 'RS rank', 'Checks'].map((x) => h('th', {}, x)))));
  const tb = h('tbody', {});
  appendInChunks(tb, items.slice().sort((a, b) => a.row.scrip.localeCompare(b.row.scrip)), (i) => {
    const m = i.market || {};
    return h('tr', { class: 'sig-row sig-' + sigMeta(i).tone, 'data-hl': i.row.scrip },
      h('td', {}, h('b', {}, i.row.scrip)),
      h('td', {}, trendBadge(m.trend)),
      h('td', { class: 'num', style: heatStyle(m.rsi, 0, 100, 'bad') }, fmtOr(m.rsi, 1)),
      h('td', {}, m.rsiZone || 'n/a'),
      h('td', { class: 'num ' + (Number.isFinite(m.macd) ? (m.macd >= 0 ? 'ok' : 'bad') : '') }, fmtOr(m.macd, 2)),
      h('td', { class: 'num' }, fmtOr(m.stochastic, 1)),
      h('td', { class: 'num' }, fmtOr(m.adx, 1)),
      h('td', { class: 'num' }, fmtOr(m.beta, 2)),
      h('td', { class: 'num ' + (Number.isFinite(m.distSma20) ? (m.distSma20 >= 0 ? 'ok' : 'bad') : '') }, Number.isFinite(m.distSma20) ? (m.distSma20 >= 0 ? '+' : '') + m.distSma20.toFixed(1) + '%' : 'n/a'),
      h('td', { class: 'num ' + (Number.isFinite(m.distSma50) ? (m.distSma50 >= 0 ? 'ok' : 'bad') : '') }, Number.isFinite(m.distSma50) ? (m.distSma50 >= 0 ? '+' : '') + m.distSma50.toFixed(1) + '%' : 'n/a'),
      h('td', { class: 'num' }, Number.isFinite(m.rangePos) ? Math.round(m.rangePos) + '%' : 'n/a'),
      h('td', { class: 'num' }, Number.isFinite(m.rsRank) ? m.rsRank : 'n/a'),
      h('td', { class: 'num' }, Number.isFinite(m.trendChecks) ? m.trendChecks + '/5' : 'n/a'),
    );
  }, 40);
  t.append(tb);
  wrap.append(panel('Technical heat map', h('div', { class: 'pr-scroll' }, t),
    h('p', { class: 'pr-hint' }, 'RSI heat: redder = more overbought. No price-history sparkline is drawn because the screener export contains indicators, not a daily price series.')));
  wrap.append(disclaimerBox());
  wrap.append(panel('Price vs WACC, break-even and the 52-week range (largest 30 by value)', bulletChart(byValue.filter((i) => i.market && Number.isFinite(i.row.ltp)).slice(0, 30)),
    h('div', { class: 'chart-key' }, h('span', { class: 'key-ltp' }, 'LTP'), h('span', { class: 'key-wacc' }, 'WACC'), h('span', { class: 'key-be' }, 'Break-even'), h('span', { class: 'key-range' }, '52-week low–high'))));
  return wrap;
}

/* ---------- Report tab ---------- */
function renderReport(result, health) {
  const wrap = h('div', { class: 'pr-tabpane pr-report' });
  const items = signalItems(result);
  const summary = summarizeSignals(items);
  const info = marketInfo();
  wrap.append(panel('Portfolio report',
    h('div', { class: 'pr-row' },
      reportButton('btn'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => window.print() }, 'Print / Save as PDF'),
      h('button', { type: 'button', class: 'btn gh', onclick: exportData }, 'Download CSV'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => { state.mask = !state.mask; render(); } }, state.mask ? 'Show amounts' : 'Mask amounts'),
    ),
    h('p', { class: 'pr-hint' }, 'Printed from this browser session. Nothing leaves this device.'),
  ));
  wrap.append(panel('Summary',
    h('div', { class: 'pr-stats pr-stats4' },
      state.bankBalance > 0
        ? stat('Total portfolio value', CM(result.totalCurrentValue + state.bankBalance), state.mask ? '' : 'holdings ' + compact(result.totalCurrentValue) + ' + bank ' + compact(state.bankBalance))
        : stat('Portfolio value', CM(result.totalCurrentValue), result.scripCount + ' scrips'),
      stat('Unrealized P&L', state.mask ? MASK : (result.totalPL >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(result.totalPL)), state.mask ? '' : P(result.plPct)),
      stat('Health score', health.score + '/100', 'rule-based'),
      stat('Signals', summary.counts.HOLD + ' hold / ' + summary.counts.WATCH + ' watch / ' + summary.counts.SELL + ' sell', summary.counts.PAUSED + ' paused, ' + summary.counts.NA + ' insufficient'),
    ),
    h('p', {}, 'Screener data: ' + (info.loaded ? info.date + ' (' + info.count + ' companies, ' + info.ageTradingDays + ' trading days old)' : 'not available') + '.'),
    h('p', {}, 'Portfolio files: ' + (state.holdingsRaw ? (state.holdingsRaw.file ? state.holdingsRaw.file.name : 'loaded') : 'none') + ' and ' + (state.waccRaw ? (state.waccRaw.file ? state.waccRaw.file.name : 'loaded') : 'none') + '. Uploaded in this browser session only.'),
  ));
  const t = h('table', { class: 'tbl report-tbl' });
  t.append(h('thead', {}, h('tr', {}, h('th', {}, 'Scrip'), h('th', {}, 'Qty'), h('th', {}, 'Value'), h('th', {}, 'P&L %'), h('th', {}, 'Signal'), h('th', {}, 'Score'), h('th', {}, 'Trend'), h('th', {}, 'Top reasons'))));
  t.append(h('tbody', {}, items.map((i) => h('tr', {},
    h('td', {}, i.row.scrip), h('td', { class: 'num' }, Q(i.row.adjustedQty)), h('td', { class: 'num' }, M(i.row.currentValue)),
    h('td', { class: 'num ' + plTone(i.row.plPct) }, P(i.row.plPct, 2)), h('td', {}, signalPill(i, true)),
    h('td', { class: 'num' }, i.signal.score), h('td', {}, i.market ? (i.market.trend || 'n/a') : 'n/a'),
    h('td', { class: 'whycell' }, i.signal.reasons.slice(0, 3).map((r) => r.text).join('; ') || i.signal.detail),
  ))));
  wrap.append(panel('All holdings', h('div', { class: 'pr-scroll' }, t)));
  wrap.append(panel('Method and limitations',
    h('ul', { class: 'pr-hint' },
      h('li', {}, 'Signals are rule-based scores from four evidence blocks; every rule is listed in the Signals tab.'),
      h('li', {}, 'The screener export has no sector column, no daily price series and no volatility/beta beyond BETA, so a sector donut, sparklines and a volatility scatter are not drawn unless you tag sectors yourself.'),
      h('li', {}, 'PE/PB heat uses the screener distribution, not an analyst fair value.'),
      h('li', {}, 'Portfolio data lives in memory only and is cleared on refresh. No portfolio data appears in URLs or network requests.'),
    ),
    disclaimerBox(),
  ));
  return wrap;
}

/* ---------- Overview ---------- */
function renderOverview(result, health) {
  const wrap = h('div', { class: 'pr-tabpane' });

  const cards = h('div', { class: 'pr-stats' });
  cards.append(stat('Total investment', CM(result.totalCost), result.rows.filter((r) => r.adjustedCost != null).length + ' scrips with cost'));
  cards.append(stat('Current value', CM(result.totalCurrentValue), result.scripCount + ' scrips'));
  cards.append(stat('Unrealized P&L', state.mask ? MASK : (result.totalPL >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(result.totalPL)), state.mask ? '' : P(result.plPct), state.mask ? '' : 'Rs ' + fmtIN(result.totalPL, 2) + ' (' + pct(result.plPct, 2) + ')'));
  cards.append(stat('Day change', state.mask ? MASK : (result.totalDayChange >= 0 ? '▲ +' : '▼ −') + 'Rs ' + compact(Math.abs(result.totalDayChange)), state.mask ? '' : pct(result.dayChangePct, 2), state.mask ? '' : 'Rs ' + fmtIN(result.totalDayChange, 2)));
  cards.append(stat('Scrips', String(result.scripCount), result.profitCount + ' profit · ' + result.lossCount + ' loss'));
  cards.append(stat('Effective holdings', state.mask ? MASK : result.effectiveHoldings.toFixed(2), '1 ÷ HHI (' + (result.hhi * 100).toFixed(1) + ')'));
  wrap.append(cards);

  const rline = h('div', { class: 'pr-recon ' + (result.reconciliation ? 'ok' : 'bad') },
    (result.reconciliation ? '✓ ' : '✕ ') + (state.mask ? 'Sum of scrip values matches portfolio value.' : 'Sum of scrip values = ' + M(result.rows.reduce((s, r) => s + (Number.isFinite(r.currentValue) ? r.currentValue : 0), 0)) + ' = portfolio value ' + M(result.totalCurrentValue)));
  if (result.dayChangeExcluded) {
    rline.append(h('button', {
      type: 'button', class: 'pr-link', onclick: () => { state.tab = 'holdings'; state.filter = 'missing'; render(); },
    }, ' ' + result.dayChangeExcluded + ' previous-close value(s) look wrong — check the column mapping.'));
  }
  wrap.append(rline);

  // previous-close anomaly panel
  if (result.prevCloseFlagged.length) {
    const p = panel('Previous close needs attention');
    p.append(h('p', { class: 'pr-hint' }, 'These rows have a previous-close value that implies a day move beyond the 10% circuit. They are excluded from the day-change total until fixed.'));
    const t = h('table', { class: 'tbl' });
    t.append(h('thead', {}, h('tr', {}, h('th', {}, 'Scrip'), h('th', {}, 'LTP'), h('th', {}, 'Previous close used'), h('th', {}, 'Issue'), h('th', {}, ''))));
    const tb = h('tbody', {});
    result.prevCloseFlagged.forEach((r) => tb.append(h('tr', {},
      h('td', {}, scripLink(r.scrip)),
      h('td', {}, Number.isFinite(r.ltp) ? fmtIN(r.ltp, 2) : '—'),
      h('td', {}, Number.isFinite(r.prevClosePrice) ? fmtIN(r.prevClosePrice, 2) : '—'),
      h('td', {}, r.prevCloseIssue),
      h('td', {}, h('button', { type: 'button', class: 'pr-link', onclick: () => { state.mappingMode.holdings = true; state.tempMapping.holdings = null; render(); } }, 'Fix mapping')),
    )));
    t.append(tb);
    p.append(h('div', { class: 'pr-scroll' }, t));
    wrap.append(p);
  }

  // health
  const hp = panel('Portfolio Health Score');
  hp.append(h('div', { class: 'pr-health' },
    h('div', { class: 'pr-ring', style: { '--v': health.score } }, h('b', {}, String(health.score)), h('small', {}, '/100')),
    h('div', { class: 'pr-healthsub' },
      Object.entries(health.subs).map(([k, v]) => h('div', { class: 'pr-bars' },
        h('span', {}, k), h('i', { style: { width: clamp(v, 0, 100) + '%' } }), h('em', {}, Math.round(v)))),
      h('p', { class: 'pr-hint' }, 'Rule-based summary of the uploaded file. Not a rating or advice.'),
    ),
  ));
  const hd = h('details', { class: 'pr-drawer' });
  hd.append(h('summary', {}, 'How this score is built (and edit weights)'));
  Object.entries(health.rules).forEach(([k, text]) => hd.append(h('p', { class: 'pr-hint' }, h('b', {}, k + ': '), text)));
  const grid = h('div', { class: 'pr-grid3' });
  Object.keys(health.weights).forEach((k) => grid.append(field(k + ' weight', h('input', {
    type: 'number', min: '0', max: '100', step: '5', value: health.weights[k],
    onchange: (e) => { state.healthWeights[k] = clamp(num(e.target.value) || 0, 0, 100); render(); },
  }))));
  hd.append(grid);
  hp.append(hd);
  wrap.append(hp);

  const byValueRows = result.rows.slice().sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0));
  wrap.append(panel('Allocation', h('div', { class: 'pr-grid2charts' },
    h('div', {}, h('h4', {}, 'By value (largest 18)'), treemap(byValueRows.slice(0, 18))),
    h('div', {}, h('h4', {}, 'Share of portfolio'), donut(result.rows.slice().sort((a, b) => b.currentValue - a.currentValue).slice(0, 10).map((r) => ({ label: r.scrip, value: r.currentValue, note: state.mask ? '' : fmtIN(r.weight, 1) + '%' })).concat(state.bankBalance > 0 ? [{ label: 'Bank balance', value: state.bankBalance, color: '#2f6f73', note: state.mask ? '' : fmtIN(result.cashPct, 1) + '%' }] : []), 'Allocation by scrip'))),
  ));

  const plTop = result.rows.filter((r) => Number.isFinite(r.pl)).sort((a, b) => Math.abs(b.pl) - Math.abs(a.pl)).slice(0, 20);
  wrap.append(panel('P&L by scrip (20 largest contributors)', plChart(plTop)));

  const gain = result.rows.filter((r) => Number.isFinite(r.pl) && r.pl > 0).sort((a, b) => b.pl - a.pl).slice(0, 5);
  const lose = result.rows.filter((r) => Number.isFinite(r.pl) && r.pl < 0).sort((a, b) => a.pl - b.pl).slice(0, 5);
  wrap.append(h('div', { class: 'pr-grid2' }, topTable('Top gainers', gain, 'ok'), topTable('Top losers', lose, 'bad')));

  wrap.append(renderMarketSection(result));
  wrap.append(renderCalcDrawer(result));
  return wrap;
}

function renderOverviewV3(result, health) {
  const wrap = h('div', { class: 'pr-tabpane' });
  const items = signalItems(result);
  const summary = summarizeSignals(items);
  wrap.append(dataChip());
  wrap.append(bankPanel(result));
  wrap.append(panel('Attention list', attentionList(items, result)));
  wrap.append(signalSummaryPanel(items, summary));
  const attention = items.filter((i) => sigOf(i) === 'SELL' || (i.market && i.market.trend === 'Downtrend')).length;
  wrap.append(panel('10-second read',
    h('div', { class: 'pr-stats pr-stats4' },
      stat('How much', CM(result.totalCurrentValue), result.scripCount + ' scrips'),
      stat('How I am doing', state.mask ? MASK : (result.totalPL >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(result.totalPL)), state.mask ? '' : P(result.plPct, 2)),
      stat('Trending against me', String(attention), 'sell signals or downtrends'),
      stat('Value in downtrend', pct(summary.downtrendPct, 1, false), 'share of portfolio value'),
    ),
    trendStrip(items),
  ));
  const old = renderOverview(result, health);
  while (old.firstChild) wrap.append(old.firstChild);
  return wrap;
}

function topTable(title, list, tone) {
  const p = panel(title);
  if (!list.length) { p.append(h('p', { class: 'pr-hint' }, 'None.')); return p; }
  const t = h('table', { class: 'tbl' });
  t.append(h('thead', {}, h('tr', {}, h('th', {}, 'Scrip'), h('th', {}, 'P&L'), h('th', {}, 'P&L %'))));
  const tb = h('tbody', {});
  list.forEach((r) => tb.append(h('tr', {},
    h('td', {}, scripLink(r.scrip)),
    h('td', { class: 'num ' + tone }, MS(r.pl, 2)),
    h('td', { class: 'num ' + tone }, P(r.plPct, 2)),
  )));
  t.append(tb);
  p.append(h('div', { class: 'pr-scroll' }, t));
  return p;
}

/* ---------- Holdings (v3: signals, heat map, column groups) ---------- */
const HOLDING_COLS = [
  { key: 'signal', label: 'Signal', group: 'signals', w: 104 },
  { key: 'scrip', label: 'Scrip', group: 'position', w: 112 },
  { key: 'qty', label: 'Qty', group: 'position', w: 74 },
  { key: 'waccRate', label: 'WACC', group: 'position', w: 88 },
  { key: 'adjustedCost', label: 'Cost', group: 'position', w: 104 },
  { key: 'pendingBonus', label: 'Bonus', group: 'position', w: 68 },
  { key: 'pendingRight', label: 'Right', group: 'position', w: 68 },
  { key: 'adjustedQty', label: 'Adj qty', group: 'position', w: 80 },
  { key: 'adjustedWacc', label: 'Adj WACC', group: 'position', w: 92 },
  { key: 'ltp', label: 'LTP', group: 'position', w: 80 },
  { key: 'currentValue', label: 'Value', group: 'position', w: 108 },
  { key: 'pl', label: 'P&L', group: 'position', w: 112 },
  { key: 'plPct', label: 'P&L %', group: 'position', w: 82 },
  { key: 'dayChange', label: 'Day chg', group: 'position', w: 104 },
  { key: 'weight', label: 'Weight', group: 'position', w: 92 },
  { key: 'breakEven', label: 'Break-even', group: 'position', w: 96 },
  { key: 'contribution', label: 'Contrib.', group: 'position', w: 84 },
  { key: 'peAnnual', label: 'P/E', group: 'fundamental', w: 68 },
  { key: 'pb', label: 'P/B', group: 'fundamental', w: 68 },
  { key: 'roeAnnual', label: 'ROE %', group: 'fundamental', w: 76 },
  { key: 'dividendYield', label: 'Div %', group: 'fundamental', w: 68 },
  { key: 'valuation', label: 'Valuation', group: 'fundamental', w: 84 },
  { key: 'trend', label: 'Trend', group: 'technical', w: 96 },
  { key: 'rsi', label: 'RSI', group: 'technical', w: 62 },
  { key: 'macd', label: 'MACD', group: 'technical', w: 72 },
  { key: 'below52', label: '% below 52w H', group: 'technical', w: 104 },
  { key: 'rangePos', label: '52w pos.', group: 'technical', w: 82 },
  { key: 'score', label: 'Score', group: 'signals', w: 66 },
];

function renderHoldings(result) {
  mergeHoldings();
  const res = currentResult();
  const items = signalItems(res);
  const wrap = h('div', { class: 'pr-tabpane' });
  wrap.append(dataChip());

  const controls = h('div', { class: 'pr-row pr-controls' });
  controls.append(h('input', {
    type: 'search', id: 'prSearch', placeholder: 'Search scrip', value: state.search || '', 'aria-label': 'Search scrip',
    oninput: (e) => { state.search = e.target.value; paintHoldings(); },
  }));
  const mkSelect = (label, value, options, onChange) => {
    const s = h('select', { 'aria-label': label, onchange: (e) => { onChange(e.target.value); paintHoldings(); } });
    options.forEach(([v, l]) => { const o = h('option', { value: v }, l); if (v === value) o.selected = true; s.append(o); });
    return s;
  };
  controls.append(mkSelect('Filter holdings', state.filter, [
    ['all', 'All'], ['profit', 'Profit'], ['loss', 'Loss'], ['pending', 'Pending bonus/right'],
    ['missing', 'WACC missing'], ['mismatch', 'Quantity mismatch'], ['unmatched', 'No screener match'],
  ], (v) => { state.filter = v; }));
  controls.append(mkSelect('Signal filter', state.signalFilter, [
    ['all', 'All signals'], ['HOLD', 'Hold'], ['WATCH', 'Watch'], ['SELL', 'Sell'], ['PAUSED', 'Paused'], ['NA', 'Insufficient'],
  ], (v) => { state.signalFilter = v; }));
  controls.append(mkSelect('Trend filter', state.trendFilter, [
    ['all', 'All trends'], ['Uptrend', 'Uptrend'], ['Mixed', 'Mixed'], ['Downtrend', 'Downtrend'], ['none', 'No trend data'],
  ], (v) => { state.trendFilter = v; }));
  controls.append(mkSelect('Valuation filter', state.valuationFilter, [
    ['all', 'All valuations'], ['Cheap', 'Cheap'], ['Fair', 'Fair'], ['Rich', 'Rich'], ['none', 'n/a'],
  ], (v) => { state.valuationFilter = v; }));
  controls.append(h('button', {
    type: 'button', class: 'btn gh sm',
    onclick: () => { state.filter = 'all'; state.signalFilter = 'all'; state.trendFilter = 'all'; state.valuationFilter = 'all'; state.search = ''; render(); },
  }, 'Reset'));
  controls.append(h('button', {
    type: 'button', class: 'btn gh sm',
    onclick: () => { state.density = state.density === 'compact' ? 'normal' : 'compact'; render(); },
  }, state.density === 'compact' ? 'Comfortable rows' : 'Compact rows'));
  const groupBox = h('details', { class: 'pr-colgroups' });
  groupBox.append(h('summary', {}, 'Columns'));
  for (const [g, label] of [['position', 'Position'], ['signals', 'Signals'], ['fundamental', 'Fundamental'], ['technical', 'Technical']]) {
    groupBox.append(h('label', { class: 'pr-check' }, h('input', {
      type: 'checkbox', checked: state.colGroups[g],
      onchange: (e) => { state.colGroups[g] = e.target.checked; render(); },
    }), ' ' + label));
  }
  controls.append(groupBox);
  wrap.append(controls);

  if (state.detailScrip && items.some((i) => i.row.scrip === state.detailScrip)) {
    const d = h('div', { class: 'pr-detailbox' }, renderSignalDetail(items),
      h('button', { type: 'button', class: 'btn gh sm', onclick: () => { state.detailScrip = ''; render(); } }, 'Close detail'));
    wrap.append(d);
  }

  const table = h('table', { class: 'tbl pr-holdings' + (state.density === 'compact' ? ' compact' : '') });
  const cols = HOLDING_COLS.filter((c) => state.colGroups[c.group] !== false);
  const headRow = h('tr', {});
  cols.forEach((c) => {
    headRow.append(h('th', {
      class: c.key === 'scrip' ? 'sticky-col' : '', title: c.label,
      style: { minWidth: c.w + 'px', cursor: 'pointer' },
      onclick: () => {
        if (state.sortKey === c.key) state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        else { state.sortKey = c.key; state.sortDir = 'asc'; }
        render();
      },
    }, c.label + (state.sortKey === c.key ? (state.sortDir === 'asc' ? ' ▲' : ' ▼') : '')));
  });
  table.append(h('thead', {}, headRow));
  const tbody = h('tbody', { id: 'prTbody' });
  table.append(tbody);
  fillRows(tbody, res, items);
  wrap.append(h('div', { class: 'pr-scroll pr-scrolltable' }, table));
  wrap.append(h('p', { class: 'pr-hint' }, 'Heat map: P&L red/green, valuation cool→warm, ROE and yield greener when higher, RSI redder when overbought. Quantity mismatch uses the MeroShare quantity by default; edit it from the chip on that row.'));
  wrap.append(disclaimerBox());
  if (state.waccOnlyScrips.length) {
    const d = h('details', { class: 'pr-drawer' });
    d.append(h('summary', {}, 'WACC rows not in current holdings (' + state.waccOnlyScrips.length + ')'));
    d.append(h('p', { class: 'pr-hint' }, state.waccOnlyScrips.join(', ')));
    wrap.append(d);
  }
  return wrap;
}

function paintHoldings() {
  const tb = document.getElementById('prTbody');
  if (tb) fillRows(tb, currentResult(), signalItems(currentResult()));
}

function filteredItems(items) {
  let list = items.slice();
  const q = (state.search || '').trim().toLowerCase();
  if (q) list = list.filter((i) => i.row.scrip.toLowerCase().includes(q));
  if (state.filter === 'profit') list = list.filter((i) => Number.isFinite(i.row.pl) && i.row.pl > 0);
  else if (state.filter === 'loss') list = list.filter((i) => Number.isFinite(i.row.pl) && i.row.pl < 0);
  else if (state.filter === 'pending') list = list.filter((i) => i.row.pendingBonus > 0 || i.row.pendingRight > 0);
  else if (state.filter === 'missing') list = list.filter((i) => i.row.waccMissing || i.row.prevCloseIssue);
  else if (state.filter === 'mismatch') list = list.filter((i) => i.row.qtyMismatch);
  else if (state.filter === 'unmatched') list = list.filter((i) => !i.market);
  if (state.signalFilter !== 'all') list = list.filter((i) => sigOf(i) === state.signalFilter);
  if (state.trendFilter !== 'all') list = list.filter((i) => (i.market && i.market.trend ? i.market.trend : 'none') === state.trendFilter);
  if (state.valuationFilter !== 'all') list = list.filter((i) => (i.market && i.market.valuation ? i.market.valuation : 'none') === state.valuationFilter);
  const key = state.sortKey, dir = state.sortDir === 'asc' ? 1 : -1;
  const val = (i, k) => {
    if (k === 'signal') return SIG_ORDER[sigOf(i)];
    if (k === 'score') return i.signal.score;
    if (k === 'trend') return i.market ? ['Uptrend', 'Mixed', 'Downtrend'].indexOf(i.market.trend) : 9;
    if (k === 'valuation') return i.market ? ['Cheap', 'Fair', 'Rich'].indexOf(i.market.valuation) : 9;
    if (k in i.row) return i.row[k];
    return i.market ? i.market[k] : NaN;
  };
  list.sort((a, b) => {
    const va = val(a, key), vb = val(b, key);
    if (typeof va === 'string' || typeof vb === 'string') return String(va ?? '').localeCompare(String(vb ?? '')) * dir;
    const na = Number.isFinite(va) ? va : (dir > 0 ? Infinity : -Infinity);
    const nb = Number.isFinite(vb) ? vb : (dir > 0 ? Infinity : -Infinity);
    return (na - nb) * dir;
  });
  return list;
}


/** Append table rows in animation-frame chunks so a 300-holding file stays responsive. */
function appendInChunks(tbody, list, build, size = 40) {
  let i = 0;
  const step = () => {
    const frag = document.createDocumentFragment();
    const end = Math.min(list.length, i + size);
    for (; i < end; i++) frag.append(build(list[i], i));
    tbody.append(frag);
    if (i < list.length) requestAnimationFrame(() => { if (tbody.isConnected) step(); });
  };
  step();
}

function fillRows(tbody, result, items) {
  const list = filteredItems(items || signalItems(result));
  tbody.replaceChildren();
  if (!list.length) {
    tbody.append(h('tr', {}, h('td', { colspan: Math.max(6, HOLDING_COLS.filter((c) => state.colGroups[c.group] !== false).length), class: 'pr-hint' }, 'No rows match.')));
    return;
  }
  const shownRows = list.length > 300 ? list.slice(0, 300) : list;
  const buildRow = (i) => {
      const r = i.row, m = i.market || {};
    const tr = h('tr', { class: 'sig-row sig-' + sigMeta(i).tone + (list.length > 150 ? ' cv-row' : ''), 'data-hl': r.scrip });
    const notes = [];
    if (r.waccMissing) notes.push(h('span', { class: 'chip bad' }, 'WACC missing'));
    if (r.ltpFallback) notes.push(h('span', { class: 'chip wa' }, 'used prev close'));
    if (r.prevCloseIssue) notes.push(h('span', { class: 'chip wa' }, 'check prev close'));
    if (r.pendingBonus > 0 || r.pendingRight > 0) notes.push(h('span', { class: 'chip' }, (r.pendingBonus > 0 ? 'Bonus ' : '') + (r.pendingRight > 0 ? 'Right' : '') + ' pending'));
    if (!i.market) notes.push(h('span', { class: 'chip wa' }, 'not in screener'));
    if (i.signal.stale) notes.push(h('span', { class: 'chip wa' }, 'stale data'));
    if (m.qtyMismatch) notes.push(h('span', { class: 'chip wa' }, 'Qty mismatch'));

    const scripTd = h('td', { class: 'sticky-col' },
      h('button', { type: 'button', class: 'pr-link', onclick: () => { state.detailScrip = r.scrip; render(); } }, r.scrip),
      notes.length ? h('div', { class: 'pr-notes' }, notes) : null);
    if (r.qtyMismatch) {
      scripTd.append(h('div', { class: 'pr-notes' },
        h('span', { class: 'chip wa' }, 'Qty ' + Q(r.qty) + ' vs ' + Q(r.waccQty)),
        h('button', {
          type: 'button', class: 'pr-link', onclick: () => { state.qtyChoice[r.scrip] = state.qtyChoice[r.scrip] === 'wacc' ? 'ms' : 'wacc'; render(); },
        }, r.qtyChoice === 'wacc' ? 'use MeroShare' : 'use WACC qty')));
    }

    const cells = [];
    if (state.colGroups.signals !== false) {
      cells.push(h('td', {}, signalPill(i, true)));
    }
    cells.push(scripTd);
    if (state.colGroups.position !== false) {
      cells.push(
        h('td', { class: 'num' }, Q(r.qty)),
        h('td', { class: 'num' }, r.waccMissing
          ? h('input', {
            type: 'number', min: '0', step: 'any', placeholder: 'WACC', class: 'pr-cellinput',
            value: state.waccMissingManual[r.scrip] != null ? state.waccMissingManual[r.scrip] : '',
            onchange: (e) => { const v = num(e.target.value); if (Number.isFinite(v) && v >= 0) { state.waccMissingManual[r.scrip] = v; state.merged = state.merged.map((x) => x.scrip === r.scrip ? { ...x, waccRate: v } : x); render(); } },
          })
          : fmtIN(r.waccRate, 2)),
        h('td', { class: 'num' }, M(r.adjustedCost)),
        h('td', {}, h('input', {
          type: 'number', min: '0', step: '1', class: 'pr-cellinput', value: r.pendingBonus,
          'aria-label': 'Pending bonus units for ' + r.scrip,
          onchange: (e) => { const v = Math.max(0, Math.trunc(num(e.target.value) || 0)); state.merged = state.merged.map((x) => x.scrip === r.scrip ? { ...x, pendingBonus: v } : x); render(); },
        })),
        h('td', {}, h('input', {
          type: 'number', min: '0', step: '1', class: 'pr-cellinput', value: r.pendingRight,
          'aria-label': 'Pending right units for ' + r.scrip,
          onchange: (e) => { const v = Math.max(0, Math.trunc(num(e.target.value) || 0)); state.merged = state.merged.map((x) => x.scrip === r.scrip ? { ...x, pendingRight: v } : x); render(); },
        })),
        h('td', { class: 'num' }, Q(r.adjustedQty)),
        h('td', { class: 'num' }, Number.isFinite(r.adjustedWacc) ? fmtIN(r.adjustedWacc, 2) : '—'),
        h('td', { class: 'num' }, Number.isFinite(r.ltp) ? fmtIN(r.ltp, 2) : (r.ltpFallback ? fmtIN(r.ltpUsed, 2) + '*' : '—')),
        h('td', { class: 'num' }, M(r.currentValue)),
        h('td', { class: 'num ' + plTone(r.pl), style: heatStyle(r.plPct, -30, 30, 'pnl') }, MS(r.pl, 2)),
        h('td', { class: 'num ' + plTone(r.pl), style: heatStyle(r.plPct, -30, 30, 'pnl') }, P(r.plPct, 2)),
        h('td', { class: 'num ' + plTone(r.dayChange) }, MS(r.dayChange, 2)),
        h('td', { class: 'num' }, Number.isFinite(r.weight)
          ? h('span', { class: 'cellbar-wrap' }, h('i', { class: 'cellbar', style: { width: clamp(r.weight, 0, 100) + '%' } }), h('b', {}, fmtIN(r.weight, 1) + '%'))
          : '—'),
        h('td', { class: 'num' }, Number.isFinite(r.breakEven) ? fmtIN(r.breakEven, 2) : '—'),
        h('td', { class: 'num' }, Number.isFinite(r.contribution) ? P(r.contribution, 2) : '—'),
      );
    }
    if (state.colGroups.fundamental !== false) {
      cells.push(
        h('td', { class: 'num', style: heatStyle(m.peAnnual, 0, 60, 'valuation') }, fmtOr(m.peAnnual)),
        h('td', { class: 'num', style: heatStyle(m.pb, 0, 10, 'valuation') }, fmtOr(m.pb)),
        h('td', { class: 'num', style: heatStyle(m.roeAnnual, -10, 40, 'good') }, Number.isFinite(m.roeAnnual) ? fmtIN(m.roeAnnual, 1) + '%' : 'n/a'),
        h('td', { class: 'num', style: heatStyle(m.dividendYield, 0, 10, 'good') }, Number.isFinite(m.dividendYield) ? fmtIN(m.dividendYield, 1) + '%' : 'n/a'),
        h('td', {}, valuationBadge(m.valuation)),
      );
    }
    if (state.colGroups.technical !== false) {
      cells.push(
        h('td', {}, trendBadge(m.trend)),
        h('td', { class: 'num', style: heatStyle(m.rsi, 30, 70, 'bad') }, fmtOr(m.rsi, 1)),
        h('td', { class: 'num ' + (Number.isFinite(m.macd) ? (m.macd >= 0 ? 'ok' : 'bad') : '') }, fmtOr(m.macd, 2)),
        h('td', { class: 'num' }, Number.isFinite(m.below52) ? fmtIN(m.below52, 1) + '%' : 'n/a'),
        h('td', { class: 'num' }, Number.isFinite(m.rangePos) ? Math.round(m.rangePos) + '%' : 'n/a'),
      );
    }
    if (state.colGroups.signals !== false) {
      cells.push(h('td', { class: 'num', style: heatStyle(i.signal.score, -100, 100, 'score') }, i.signal.score));
    }
    tr.append(...cells);
    return tr;
  };
  appendInChunks(tbody, shownRows, buildRow, 40);
  if (list.length > shownRows.length) {
    tbody.append(h('tr', {}, h('td', { colspan: 28, class: 'pr-hint' }, 'Showing the first 300 of ' + list.length + ' rows. Narrow the filters or search to see the rest.')));
  }
}

/* ---------- Actions (bonus / right planner) ---------- */
function renderActions(result) {
  const wrap = h('div', { class: 'pr-tabpane' });
  const pending = result.rows.filter((r) => r.pendingBonus > 0 || r.pendingRight > 0);
  const cash = result.rows.reduce((s, r) => s + (Number.isFinite(r.cashNeeded) ? r.cashNeeded : 0), 0);
  wrap.append(panel('Pending corporate actions',
    h('div', { class: 'pr-stats pr-stats4' },
      stat('Scrips with pending units', String(pending.length)),
      stat('Cash needed for rights', M(cash), 'at Rs ' + fmtIN(state.rightPrice, 2) + '/unit'),
      stat('Bonus units added', Q(result.rows.reduce((s, r) => s + r.pendingBonus, 0))),
      stat('Right units added', Q(result.rows.reduce((s, r) => s + r.pendingRight, 0))),
    ),
    h('p', { class: 'pr-hint' }, 'Bonus units cost Rs 0. Right units add their subscription cost to your cost base. Changes recalculate instantly.'),
  ));

  const t = h('table', { class: 'tbl' });
  t.append(h('thead', {}, h('tr', {},
    h('th', {}, 'Scrip'), h('th', {}, 'Bonus'), h('th', {}, 'Right'),
    h('th', {}, 'Qty now'), h('th', {}, 'Qty after'), h('th', {}, 'Cost after'),
    h('th', {}, 'WACC after'), h('th', {}, 'Cash needed'), h('th', {}, 'Ex-bonus price (est.)'),
  )));
  const tb = h('tbody', {});
  appendInChunks(tb, result.rows, (r) => (h('tr', {},
      h('td', {}, scripLink(r.scrip)),
      h('td', {}, h('input', {
        type: 'number', min: '0', step: '1', class: 'pr-cellinput', value: r.pendingBonus,
        'aria-label': 'Bonus units for ' + r.scrip,
        onchange: (e) => { const v = Math.max(0, Math.trunc(num(e.target.value) || 0)); state.merged = state.merged.map((x) => x.scrip === r.scrip ? { ...x, pendingBonus: v } : x); render(); },
      })),
      h('td', {}, h('input', {
        type: 'number', min: '0', step: '1', class: 'pr-cellinput', value: r.pendingRight,
        'aria-label': 'Right units for ' + r.scrip,
        onchange: (e) => { const v = Math.max(0, Math.trunc(num(e.target.value) || 0)); state.merged = state.merged.map((x) => x.scrip === r.scrip ? { ...x, pendingRight: v } : x); render(); },
      })),
      h('td', { class: 'num' }, Q(r.baseQty)),
      h('td', { class: 'num' }, Q(r.adjustedQty)),
      h('td', { class: 'num' }, M(r.adjustedCost)),
      h('td', { class: 'num' }, Number.isFinite(r.adjustedWacc) ? fmtIN(r.adjustedWacc, 2) : '—'),
      h('td', { class: 'num' }, M(r.cashNeeded)),
      h('td', { class: 'num' }, Number.isFinite(r.exBonusPrice) ? fmtIN(r.exBonusPrice, 2) : '—'),
    )), 40);
  t.append(tb);
  wrap.append(h('div', { class: 'pr-scroll' }, t));
  return wrap;
}

/* ---------- Scenarios ---------- */
function renderScenarios(result, health) {
  const wrap = h('div', { class: 'pr-tabpane' });
  const sim = simulate(state.merged, ctx(), state.shock, state.overrides);
  const simHealth = healthScore(sim, { weights: state.healthWeights });
  const dv = sim.totalCurrentValue - result.totalCurrentValue;
  const dp = sim.totalPL - result.totalPL;

  wrap.append(panel('What-if simulator',
    h('div', { class: 'pr-row pr-controls' },
      h('label', { class: 'pr-inline' }, h('span', {}, 'Market shock'), h('input', {
        type: 'range', min: '-30', max: '30', step: '1', value: state.shock, 'aria-label': 'Market-wide shock percent',
        oninput: (e) => { state.shock = num(e.target.value) || 0; schedule(); },
      }), h('b', {}, state.shock + '%')),
    ),
    h('div', { class: 'pr-row pr-presets' },
      ...[[0, 'Now'], [-10, '−10%'], [-20, '−20%'], [10, '+10%']].map(([v, l]) => h('button', {
        type: 'button', class: 'btn gh sm', onclick: () => { state.shock = v; render(); },
      }, l)),
      h('button', { type: 'button', class: 'btn gh sm', onclick: stressLargest }, 'Largest holding −25%'),
      h('button', { type: 'button', class: 'btn gh sm', onclick: () => { state.shock = 0; state.overrides = {}; render(); } }, 'Clear overrides'),
    ),
    h('div', { class: 'pr-stats pr-stats4' },
      stat('Simulated value', CM(sim.totalCurrentValue), state.mask ? '' : 'Change ' + (dv >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(dv))),
      stat('Simulated P&L', state.mask ? MASK : (sim.totalPL >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(sim.totalPL)), state.mask ? '' : 'Change ' + (dp >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(dp))),
      stat('P&L %', state.mask ? MASK : P(sim.plPct, 2)),
      stat('Health score', simHealth.score + '/100', (simHealth.score - health.score >= 0 ? '+' : '') + (simHealth.score - health.score) + ' vs now'),
    ),
  ));

  // per-scrip overrides
  const ov = h('details', { class: 'pr-drawer', open: Object.keys(state.overrides).length > 0 });
  ov.append(h('summary', {}, 'Per-scrip price override'));
  const t = h('table', { class: 'tbl' });
  t.append(h('thead', {}, h('tr', {}, h('th', {}, 'Scrip'), h('th', {}, 'LTP'), h('th', {}, 'Override price'), h('th', {}, 'Target price'), h('th', {}, 'Simulated value'))));
  const tb = h('tbody', {});
  const origBy = new Map(result.rows.map((x) => [x.scrip, x]));
  appendInChunks(tb, sim.rows, (r) => {
    const orig = origBy.get(r.scrip) || r;
    return h('tr', {},
      h('td', {}, r.scrip),
      h('td', { class: 'num' }, Number.isFinite(orig.ltp) ? fmtIN(orig.ltp, 2) : '—'),
      h('td', {}, h('input', {
        type: 'number', min: '0', step: 'any', class: 'pr-cellinput', value: state.overrides[r.scrip] ?? '',
        'aria-label': 'Price override for ' + r.scrip,
        onchange: (e) => { const v = num(e.target.value); if (Number.isFinite(v) && v >= 0) state.overrides[r.scrip] = v; else delete state.overrides[r.scrip]; render(); },
      })),
      h('td', { class: 'num' }, M(r.breakEven)),
      h('td', { class: 'num' }, M(r.currentValue)),
    );
  }, 40);
  t.append(tb);
  ov.append(h('div', { class: 'pr-scroll pr-scrollshort' }, t));
  wrap.append(panel('Stress the portfolio', ov));

  wrap.append(renderBreakEven(result));
  wrap.append(renderSell(result));
  return wrap;
}

function stressLargest() {
  const res = currentResult();
  const largest = res.rows.slice().sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0))[0];
  if (!largest) return;
  state.shock = 0;
  state.overrides[largest.scrip] = Math.max(0.01, (largest.ltp || 0) * 0.75);
  render();
}

function renderBreakEven(result) {
  const p = panel('Break-even, recovery and averaging');
  p.append(h('p', { class: 'pr-hint' }, 'Break-even is the adjusted WACC. “Gain needed” is the rise from LTP to that price.'));
  const t = h('table', { class: 'tbl' });
  t.append(h('thead', {}, h('tr', {},
    h('th', {}, 'Scrip'), h('th', {}, 'LTP'), h('th', {}, 'Break-even'), h('th', {}, 'Gain needed'),
    h('th', {}, 'Add qty'), h('th', {}, 'At price'), h('th', {}, 'New WACC'), h('th', {}, 'New break-even'), h('th', {}, 'Cash'),
  )));
  const tb = h('tbody', {});
  appendInChunks(tb, result.rows, (r) => {
    const av = state.averaging[r.scrip] || {};
    const plan = averagingPlan(r, av.qty || 0, av.price || 0, ctx());
    const need = Number.isFinite(r.ltp) && r.ltp > 0 && Number.isFinite(r.breakEven) ? ((r.breakEven - r.ltp) / r.ltp) * 100 : NaN;
    return h('tr', {},
      h('td', {}, scripLink(r.scrip)),
      h('td', { class: 'num' }, fmtIN(r.ltp, 2)),
      h('td', { class: 'num' }, Number.isFinite(r.breakEven) ? fmtIN(r.breakEven, 2) : '—'),
      h('td', { class: 'num ' + (need > 0 ? 'bad' : 'ok') }, Number.isFinite(need) ? P(need, 2) : '—'),
      h('td', {}, h('input', {
        type: 'number', min: '0', step: '1', class: 'pr-cellinput', value: av.qty ?? '', 'aria-label': 'Averaging units for ' + r.scrip,
        onchange: (e) => { state.averaging[r.scrip] = { ...(state.averaging[r.scrip] || {}), qty: Math.max(0, Math.trunc(num(e.target.value) || 0)) }; render(); },
      })),
      h('td', {}, h('input', {
        type: 'number', min: '0', step: 'any', class: 'pr-cellinput', value: av.price ?? '', 'aria-label': 'Averaging price for ' + r.scrip,
        onchange: (e) => { state.averaging[r.scrip] = { ...(state.averaging[r.scrip] || {}), price: num(e.target.value) }; render(); },
      })),
      h('td', { class: 'num' }, plan.valid ? fmtIN(plan.newWacc, 2) : '—'),
      h('td', { class: 'num' }, plan.valid ? fmtIN(plan.breakEven, 2) : '—'),
      h('td', { class: 'num' }, plan.valid ? M(plan.cash) : '—'),
    );
  }, 40);
  t.append(tb);
  p.append(h('div', { class: 'pr-scroll pr-scrollshort' }, t));
  p.append(h('p', { class: 'pr-hint' }, 'Averaging includes estimated buy commission, NEPSE fee and DP charge.'));
  return p;
}

function renderSell(result) {
  const p = panel('Net if sold today (estimate)');
  const total = totalsForSell(result, ctx());
  p.append(h('div', { class: 'pr-stats pr-stats4' },
    stat('Sale value', M(total.value)),
    stat('Charges', M(total.charges)),
    stat('Capital gains tax', M(total.cgt)),
    stat('Net proceeds', M(total.net), state.mask ? '' : 'Net P&L ' + (total.net - total.cost >= 0 ? '+' : '−') + 'Rs ' + compact(Math.abs(total.net - total.cost))),
  ));
  const t = h('table', { class: 'tbl' });
  t.append(h('thead', {}, h('tr', {},
    h('th', {}, 'Scrip'), h('th', {}, 'Value'), h('th', {}, 'Commission'), h('th', {}, 'NEPSE fee'),
    h('th', {}, 'DP'), h('th', {}, 'Tax'), h('th', {}, 'Net'), h('th', {}, 'Held > 1y'),
  )));
  const tb = h('tbody', {});
  appendInChunks(tb, result.rows, (r) => {
    const e = sellEstimate(r, ctx());
    return h('tr', {},
      h('td', {}, scripLink(r.scrip)),
      h('td', { class: 'num' }, M(e.value)),
      h('td', { class: 'num' }, M(e.commission)),
      h('td', { class: 'num' }, M(e.nepseFee)),
      h('td', { class: 'num' }, M(e.dp)),
      h('td', { class: 'num' }, M(e.cgt)),
      h('td', { class: 'num' }, M(e.net)),
      h('td', {}, h('input', {
        type: 'checkbox', checked: e.heldLong, 'aria-label': 'Held over one year for ' + r.scrip,
        onchange: (ev) => { state.heldOverYear[r.scrip] = ev.target.checked; render(); },
      })),
    );
  }, 40);
  t.append(tb);
  p.append(h('div', { class: 'pr-scroll pr-scrollshort' }, t));
  p.append(renderFeeConfig());
  return p;
}

function renderFeeConfig() {
  const f = state.fees;
  const d = h('details', { class: 'pr-drawer' });
  d.append(h('summary', {}, 'Editable fee and tax rates'));
  const grid = h('div', { class: 'pr-grid3' });
  const rateField = (label, key, scale = 1, step = '0.0001') => field(label, h('input', {
    type: 'number', min: '0', step, value: f[key] * scale,
    onchange: (e) => { const v = num(e.target.value); if (Number.isFinite(v) && v >= 0) { state.fees[key] = v / scale; render(); } },
  }));
  grid.append(rateField('NEPSE fee %', 'nepseFeeRate', 0.01));
  grid.append(rateField('CGT short-term %', 'cgtShort', 0.01));
  grid.append(rateField('CGT long-term %', 'cgtLong', 0.01));
  grid.append(field('DP charge (Rs)', h('input', { type: 'number', min: '0', step: '1', value: f.dpCharge, onchange: (e) => { state.fees.dpCharge = Math.max(0, num(e.target.value) || 0); render(); } })));
  grid.append(field('Minimum commission (Rs)', h('input', { type: 'number', min: '0', step: '1', value: f.minCommission, onchange: (e) => { state.fees.minCommission = Math.max(0, num(e.target.value) || 0); render(); } })));
  d.append(grid);
  const t = h('table', { class: 'tbl' });
  t.append(h('thead', {}, h('tr', {}, h('th', {}, 'Trade value up to'), h('th', {}, 'Commission %'))));
  const tb = h('tbody', {});
  f.commissionTiers.forEach((tier, i) => tb.append(h('tr', {},
    h('td', {}, Number.isFinite(tier.upTo) ? 'Rs ' + fmtIN(tier.upTo, 0) : 'Above'),
    h('td', {}, h('input', {
      type: 'number', min: '0', step: '0.01', class: 'pr-cellinput', value: (tier.rate * 100).toFixed(2),
      onchange: (e) => { const v = num(e.target.value); if (Number.isFinite(v) && v >= 0) { state.fees.commissionTiers = state.fees.commissionTiers.map((x, j) => j === i ? { ...x, rate: v / 100 } : x); render(); } },
    }), '%')),
  ));
  t.append(tb);
  d.append(h('div', { class: 'pr-scroll pr-scrollshort' }, t));
  d.append(h('p', { class: 'pr-hint' }, 'Commission: SEBON Schedule 14 (effective 14 May 2024). NEPSE transaction fee 0.015% (Schedule 15). DP Rs 25 per scrip.'));
  d.append(h('p', { class: 'pr-hint' }, 'CGT resident individual, listed shares: 3.75% if held over 365 days, 5% if 365 days or less — Nepal Gazette notice, 22 Sep 2026. Institutions pay 10%. Estimates only.'));
  return d;
}

/* ---------- Risk ---------- */
function renderRisk(result) {
  const wrap = h('div', { class: 'pr-tabpane' });
  wrap.append(panel('Concentration',
    h('div', { class: 'pr-stats pr-stats4' },
      stat('HHI', (result.hhi * 100).toFixed(1), 'sum of squared weights × 100'),
      stat('Effective holdings', result.effectiveHoldings.toFixed(2), '1 ÷ HHI'),
      stat('Top 1', P(result.top1, 1, false), result.rows[0] ? '' : ''),
      stat('Top 3', P(result.top3, 1, false)),
      stat('Top 5', P(result.top5, 1, false)),
      stat('Cost in loss', P(result.pctCostInLoss, 1, false)),
      stat('Avg loss depth', P(result.weightedLossDepth, 1, false)),
      stat('Data completeness', P(result.dataCompleteness, 1, false)),
    ),
  ));

  const bp = panel('Loss-depth buckets');
  lossBuckets(result).forEach((b) => {
    const { rows, cost } = b;
    bp.append(h('div', { class: 'pr-bucket' },
      h('b', {}, b.label), h('span', {}, rows.length + ' scrips'), h('em', {}, M(cost)),
      h('div', { class: 'pr-chips' }, rows.map((r) => h('span', { class: 'chip' }, r.scrip))),
    ));
  });
  wrap.append(bp);

  const ladder = panel('Rs at risk ladder (from the simulator)');
  const ladderRows = [0, -10, -20, -30].map((s) => ({ s, r: simulate(state.merged, ctx(), s, state.overrides) }));
  const lt = h('table', { class: 'tbl' });
  lt.append(h('thead', {}, h('tr', {}, h('th', {}, 'Shock'), h('th', {}, 'Value'), h('th', {}, 'Loss vs now'), h('th', {}, 'P&L'))));
  const ltb = h('tbody', {});
  ladderRows.forEach(({ s, r }) => ltb.append(h('tr', {},
    h('td', {}, s + '%'),
    h('td', { class: 'num' }, M(r.totalCurrentValue)),
    h('td', { class: 'num bad' }, M(r.totalCurrentValue - result.totalCurrentValue)),
    h('td', { class: 'num ' + plTone(r.totalPL) }, MS(r.totalPL, 2)),
  )));
  lt.append(ltb);
  ladder.append(h('div', { class: 'pr-scroll pr-scrollshort' }, lt));
  wrap.append(ladder);

  // rebalance
  const rp = panel('Rebalance helper (optional target weights)');
  rp.append(h('p', { class: 'pr-hint' }, 'Enter a target weight per scrip. Units are whole numbers; buys include estimated charges. Pure arithmetic, not a recommendation.'));
  const rt = h('table', { class: 'tbl' });
  rt.append(h('thead', {}, h('tr', {}, h('th', {}, 'Scrip'), h('th', {}, 'Now %'), h('th', {}, 'Target %'), h('th', {}, 'Action'), h('th', {}, 'Units'), h('th', {}, 'Cash needed'), h('th', {}, 'Proceeds'))));
  const rtb = h('tbody', {});
  appendInChunks(rtb, result.rows, (r) => {
    const tw = state.targetWeights[r.scrip] ?? 0;
    const plan = rebalanceTarget(r, tw, result.totalPortfolioValue, ctx());
    return h('tr', {},
      h('td', {}, scripLink(r.scrip)),
      h('td', { class: 'num' }, fmtIN(r.weight, 2) + '%'),
      h('td', {}, h('input', {
        type: 'number', min: '0', max: '100', step: '0.5', class: 'pr-cellinput', value: tw || '',
        'aria-label': 'Target weight for ' + r.scrip,
        onchange: (e) => { state.targetWeights[r.scrip] = clamp(num(e.target.value) || 0, 0, 100); render(); },
      })),
      h('td', {}, plan.valid ? plan.side : '—'),
      h('td', { class: 'num' }, plan.valid ? (plan.units > 0 ? '+' : '') + fmtIN(plan.units, 0) : '—'),
      h('td', { class: 'num' }, plan.valid && plan.cash ? M(plan.cash) : '—'),
      h('td', { class: 'num' }, plan.valid && plan.proceeds ? M(plan.proceeds) : '—'),
    );
  }, 40);
  rt.append(rtb);
  rp.append(h('div', { class: 'pr-scroll pr-scrollshort' }, rt));
  wrap.append(rp);
  return wrap;
}

/* ---------- Insights ---------- */
function renderInsights(result) {
  const wrap = h('div', { class: 'pr-tabpane' });
  const items = insightLines(result, state.thresholds, M).map((l) => h('li', l.ok ? { class: 'ok' } : {},
    ...(l.scrip ? [h('b', {}, scripLink(l.scrip)), l.text] : [l.text])));

  wrap.append(panel('Insights', items.length ? h('ul', { class: 'pr-insights' }, items.map((n) => n)) : h('p', { class: 'pr-hint' }, 'No rule-based insights yet.'),
    h('p', { class: 'pr-hint' }, 'Thresholds are editable in the left panel. These are factual rules about your uploaded file, not advice.'),
  ));

  // sector tagging / exposure
  const market = hasMarketData();
  if (market) {
    wrap.append(panel('Sector exposure', donut(sectorExposure(result.rows, getSectorTag, getMarketData, state.bankBalance), 'Sector exposure')));
  }
  return wrap;
}

/* ---------- Compare ---------- */
function renderCompare(result) {
  const wrap = h('div', { class: 'pr-tabpane' });
  if (!state.snapshot.length) {
    wrap.append(panel('Compare with an earlier snapshot',
      h('p', { class: 'pr-hint' }, 'Upload an earlier MeroShare CSV to see what changed. The snapshot is held in memory only.'),
      dropzone({ label: 'Choose earlier MeroShare CSV', hint: '.csv only', accept: CSV_ACCEPT, onFiles: (f) => handleSnapshotFile(f[0]) }),
    ));
    return wrap;
  }
  const { rows, newCount, exitCount } = compareSnapshots(state.snapshot, state.holdings);
  wrap.append(panel('Snapshot comparison',
    h('div', { class: 'pr-stats pr-stats4' },
      stat('New scrips', String(newCount)),
      stat('Exited scrips', String(exitCount)),
      stat('Quantity changed', String(rows.filter((r) => r.prevQty !== r.nowQty && r.prevQty && r.nowQty).length)),
      stat('Value change', M(rows.reduce((s, r) => s + r.deltaVal, 0))),
    ),
    h('p', { class: 'pr-hint' }, 'Values use the current file’s LTP for both snapshots, so the change isolates quantity changes.'),
  ));
  const t = h('table', { class: 'tbl' });
  t.append(h('thead', {}, h('tr', {}, h('th', {}, 'Scrip'), h('th', {}, 'Qty then'), h('th', {}, 'Qty now'), h('th', {}, 'Δ qty'), h('th', {}, 'Value then'), h('th', {}, 'Value now'), h('th', {}, 'Δ value'))));
  const tb = h('tbody', {});
  rows.forEach((r) => tb.append(h('tr', {},
    h('td', {}, r.sym),
    h('td', { class: 'num' }, Q(r.prevQty)),
    h('td', { class: 'num' }, Q(r.nowQty)),
    h('td', { class: 'num' }, (r.nowQty - r.prevQty > 0 ? '+' : '') + Q(r.nowQty - r.prevQty)),
    h('td', { class: 'num' }, M(r.prevVal)),
    h('td', { class: 'num' }, M(r.nowVal)),
    h('td', { class: 'num ' + plTone(r.deltaVal) }, MS(r.deltaVal, 2)),
  )));
  t.append(tb);
  wrap.append(h('div', { class: 'pr-scroll' }, t));
  return wrap;
}

/* ---------- market modules ---------- */
function renderMarketSection(result) {
  const wrap = h('div', {});
  const info = marketInfo();
  if (!info.loaded) {
    wrap.append(panel('Valuation & sector (locked)',
      h('p', { class: 'pr-hint' }, 'Add market / fundamentals data to unlock valuation, sector exposure and dividend estimates. Nothing is faked.'),
      dropzone({ label: 'Choose market CSV', hint: 'Optional, session only', accept: CSV_ACCEPT, onFiles: (f) => handleMarketFile(f[0]) }),
    ));
    return wrap;
  }
  const rows = result.rows;
  const withData = rows.filter((r) => getMarketData(r.scrip));
  const vstats = valuationStats(rows, getMarketData);
  const weighted = (key) => ({ peAnnual: vstats.pe, pb: vstats.pb, roeAnnual: vstats.roe })[key];
  const divIncome = vstats.divIncome;

  wrap.append(panel('Valuation (from ' + info.source + (info.date ? ', ' + info.date : '') + ')',
    h('div', { class: 'pr-stats pr-stats4' },
      stat('Weighted P/E', Number.isFinite(weighted('peAnnual')) ? fmtIN(weighted('peAnnual'), 2) : '—'),
      stat('Weighted P/B', Number.isFinite(weighted('pb')) ? fmtIN(weighted('pb'), 2) : '—'),
      stat('Weighted ROE', Number.isFinite(weighted('roeAnnual')) ? fmtIN(weighted('roeAnnual'), 2) + '%' : '—'),
      stat('Est. annual dividend', M(divIncome), 'value × dividend yield'),
    ),
    h('p', { class: 'pr-hint' }, withData.length + ' of ' + rows.length + ' scrips matched market data.'),
  ));

  // sector donut + tagging
  const sectors = sectorExposure(rows, getSectorTag, getMarketData, state.bankBalance);
  const sp = panel('Sector exposure (neutral palette)');
  sp.append(donut(sectors, 'Sector exposure'));
  const tag = h('details', { class: 'pr-drawer' });
  tag.append(h('summary', {}, 'Tag sectors yourself (session only)'));
  const grid = h('div', { class: 'pr-grid3' });
  rows.forEach((r) => grid.append(field(r.scrip, h('input', {
    type: 'text', value: getSectorTag(r.scrip), placeholder: getMarketData(r.scrip)?.sector || 'e.g. Banking',
    onchange: (e) => { setSectorTag(r.scrip, e.target.value); render(); },
  }))));
  tag.append(grid);
  sp.append(tag);
  wrap.append(sp);
  return wrap;
}

/* ---------- calculation drawer ---------- */
function renderCalcDrawer(result) {
  const d = h('details', { class: 'pr-drawer', open: state.showCalc });
  d.append(h('summary', {}, 'How this was calculated'));
  d.append(h('ul', { class: 'pr-hint' },
    h('li', {}, 'Adjusted quantity = MeroShare balance + pending bonus + pending right units.'),
    h('li', {}, 'Adjusted cost = original cost + (right units × right price). Bonus units add zero cost.'),
    h('li', {}, 'Adjusted WACC = adjusted cost ÷ adjusted quantity.'),
    h('li', {}, 'Value = adjusted quantity × LTP (previous close is used and flagged if LTP is missing).'),
    h('li', {}, 'Unrealized P&L = value − adjusted cost. Return contribution = scrip P&L ÷ total cost.'),
    h('li', {}, 'Day change = adjusted quantity × (LTP − previous close price). Rows implying a move beyond 10% are excluded.'),
    h('li', {}, 'HHI = sum of squared portfolio weights; effective holdings = 1 ÷ HHI.'),
    h('li', {}, 'Ex-bonus price is an estimate: LTP × quantity ÷ (quantity + bonus). The market price adjusts at book close.'),
  ));
  d.append(h('p', { class: 'pr-recon ' + (result.reconciliation ? 'ok' : 'bad') }, result.reconciliation ? '✓ Sum of scrip values equals portfolio value.' : '✕ Reconciliation failed.'));
  return d;
}

/* ---------- actions ---------- */
function addScrip() {
  const scrip = prompt('Scrip symbol (manual entry):');
  if (!scrip) return;
  const sym = normalizeScrip(scrip);
  if (!sym) return;
  const qty = Math.max(0, Math.trunc(num(prompt('Quantity (units):', '0')) || 0));
  const ltp = num(prompt('LTP (leave blank if unknown):', ''));
  const pc = num(prompt('Previous close (leave blank if unknown):', ''));
  const wacc = num(prompt('WACC per unit (leave blank if unknown):', ''));
  state.manualScrips.push({ scrip: sym, qty, ltp, prevClose: pc, waccRate: Number.isFinite(wacc) ? wacc : null });
  state.merged = [];
  render();
}

async function loadSamples() {
  try {
    const [a, b] = await Promise.all([
      fetch('samples/meroshare_portfolio.csv').then((r) => r.text()),
      fetch('samples/wacc.csv').then((r) => r.text()),
    ]);
    const A = rowsToObjects(parseCsv(a));
    const B = rowsToObjects(parseCsv(b));
    state.holdingsRaw = { file: { name: 'meroshare_portfolio.csv' }, headers: A.headers, data: A.data, mapping: detectColumns(A.headers, 'holdings') };
    state.waccRaw = { file: { name: 'wacc.csv' }, headers: B.headers, data: B.data, mapping: detectColumns(B.headers, 'wacc') };
    finalizeHoldings(); finalizeWacc();
    state.merged = [];
    render();
    toast('Sample data loaded (fake demo data).');
  } catch (e) {
    toast('Could not load samples. Upload your CSVs instead.', true);
  }
}

/* ---------- complete PDF report ---------- */
let pdfBusy = false;
const REPORT_LABEL = 'Download Complete PDF Report';

function reportButton(cls) {
  return h('button', {
    type: 'button', class: cls, title: 'One multi-page PDF with every analysis on these tabs, built in your browser',
    onclick: (e) => downloadReport(e.currentTarget),
  }, REPORT_LABEL);
}

function collectReportInput(result, health) {
  const items = signalItems(result);
  const c = ctx();
  const fileName = (raw, fallback) => (raw && raw.file && raw.file.name ? raw.file.name : (raw ? fallback : ''));
  return {
    result, health, items, summary: summarizeSignals(items),
    info: marketInfo(), cov: coverage(result.rows.map((r) => r.scrip)),
    files: { holdings: fileName(state.holdingsRaw, 'MeroShare CSV'), wacc: fileName(state.waccRaw, 'WACC CSV'), snapshot: fileName(state.snapshotRaw, '') },
    thresholds: state.thresholds, signalSettings: state.signalSettings, signalPreset: state.signalPreset,
    rightPrice: state.rightPrice, bankBalance: state.bankBalance || 0, fees: state.fees, targetWeights: state.targetWeights, averaging: state.averaging,
    overrides: state.overrides, shock: state.shock, waccOnly: state.waccOnlyScrips,
    snapshot: state.snapshot, holdings: state.holdings, generatedAt: new Date(),
    getTag: getSectorTag, getMarket: getMarketData,
    signalMeta: SIGNAL_META, signalRules: SIGNAL_RULES, trendRules: TREND_RULE_ROWS, signalDisclaimer: SIGNAL_DISCLAIMER,
    deps: {
      simulate: (shock, overrides) => simulate(state.merged, c, shock, overrides),
      healthOf: (res) => healthScore(res, { weights: state.healthWeights }),
      rebalanceTarget: (row, tw, total) => rebalanceTarget(row, tw, total, c),
      averagingPlan: (row, qty, price) => averagingPlan(row, qty, price, c),
      sellEstimate: (row) => sellEstimate(row, c),
      totalsForSell: () => totalsForSell(result, c),
      fmtMoney: (n) => money(n),
    },
  };
}

async function downloadReport(btn) {
  if (pdfBusy) return;
  if (state.mask) { toast('Turn off the privacy mask before downloading the report: it contains your amounts.', true); return; }
  if (!state.merged.length) { toast('Upload your MeroShare and WACC files first.', true); return; }
  pdfBusy = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Preparing PDF…'; }
  try {
    const [mod] = await Promise.all([
      import('./report-pdf.js'),
      ensureScript('../pdf-editor/vendor/pdf-lib/pdf-lib.min.js'),
    ]);
    if (!window.PDFLib) throw new Error('The PDF library did not load. Check your connection and try again.');
    await new Promise((r) => setTimeout(r, 30));          // let the button repaint before the heavy work
    const result = currentResult();
    const health = healthScore(result, { weights: state.healthWeights });
    const model = buildReportModel(collectReportInput(result, health));
    const bytes = await mod.generateReport(model, window.PDFLib);
    downloadBlob(new Blob([bytes], { type: 'application/pdf' }), mod.reportFileName(model.meta.generatedAt));
    toast('Report downloaded (' + Math.max(1, Math.round(bytes.length / 1024)) + ' KB). It stays on your device.');
  } catch (err) {
    console.error(err);
    toast('Could not create the PDF report: ' + (err && err.message ? err.message : err), true);
  } finally {
    pdfBusy = false;
    if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = REPORT_LABEL; }
  }
}

function exportData() {
  if (state.mask) { toast('Turn off the privacy mask before exporting amounts.', true); return; }
  const result = currentResult();
  const csv = exportCsv(result.rows, ctx());
  downloadText(csv, 'portfolio-review.csv', 'text/csv;charset=utf-8');
}

function clearAll() {
  state.holdingsRaw = null; state.waccRaw = null; state.snapshotRaw = null;
  state.holdings = []; state.wacc = []; state.snapshot = []; state.merged = [];
  state.manualScrips = []; state.waccMissingManual = {};
  state.mappingMode = { holdings: false, wacc: false, snapshot: false };
  state.tempMapping = { holdings: null, wacc: null };
  state.bankBalance = 0;
  state.qtyChoice = {}; state.targetWeights = {}; state.averaging = {};
  state.overrides = {}; state.shock = 0; state.heldOverYear = {}; state.sectorTags = {};
  state.signalSettings = { ...DEFAULT_SIGNAL_SETTINGS, weights: { ...DEFAULT_SIGNAL_SETTINGS.weights } };
  state.signalPreset = 'Balanced';
  state.signalFilter = 'all'; state.trendFilter = 'all'; state.valuationFilter = 'all';
  state.detailScrip = '';
  clearMarketData();
  state.marketMsg = '';
  render();
  toast('All data cleared.');
}

/* ---------- init ---------- */
function init() {
  initTheme();
  const themeBtn = document.getElementById('themeBtn');
  if (themeBtn) {
    themeBtn.addEventListener('click', toggleTheme);
    themeBtn.setAttribute('aria-pressed', String(document.documentElement.getAttribute('data-theme') === 'dark'));
  }
  // Cross-highlighting: hovering a chart bubble or a table row highlights the same scrip everywhere.
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest && e.target.closest('[data-hl]');
    document.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl'));
    if (!t) return;
    const sym = t.getAttribute('data-hl');
    document.querySelectorAll('[data-hl="' + sym.replace(/"/g, '\\"') + '"]').forEach((n) => n.classList.add('hl'));
  });
  document.addEventListener('mouseout', (e) => {
    if (e.target.closest && e.target.closest('[data-hl]')) document.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl'));
  });
  render();
  // Optional market data: the site's own screener file, if published.
  loadBuiltInMarketData().then((n) => {
    if (n) render();
    else if (state.holdingsRaw) toast('Market data unavailable — signal and fundamental modules say n/a.', true);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
