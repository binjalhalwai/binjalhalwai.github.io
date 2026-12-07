/* market-data.js — screener adapter for Portfolio Review.
   Sources, in priority order:
     1. The site's own screener file (screener_public.json, at the site root).
     2. An optional market / fundamentals CSV the user uploads for this session.
     3. Nothing: every module that needs market data says n/a or hides itself.
   Nothing is persisted and no request carries portfolio data.

   The screener file is {date, cols, rows}. All 79 columns are parsed: technicals
   (RSI, MACD, SMA/EMA, Bollinger, ADX, Stochastic, RVI, BETA), price history windows
   (1M/3M/6M/1Y/YTD, 52-week high/low), fundamentals (EPS, P/E, P/B, ROE, ROA, NIM, NPL,
   dividend) and ownership. Derived fields (trend, RS rank, trend checks, quality score,
   flags, percentiles, valuation badge) are computed by market-signals.js with the same
   rules the Stock Screener tab uses. */

import { parseCsv, rowsToObjects, cleanNumber, normalizeScrip, normalizeHeader } from './parser.js';
import { enrichMarketRows, FLAG_TEXT } from './market-signals.js';

const state = {
  loaded: false,
  source: '',
  date: '',
  rows: [],
  bySymbol: new Map(),
  aliases: new Map(),
  duplicates: [],
  sectorTags: new Map(), // session-only manual sector tagging
};

/* ---------- header helpers ---------- */

function pick(headers, names) {
  const norms = headers.map(normalizeHeader);
  for (const n of names) {
    const want = normalizeHeader(n);
    const idx = norms.indexOf(want);
    if (idx >= 0) return idx;
  }
  for (const n of names) {
    const want = normalizeHeader(n);
    if (!want) continue;
    // Fuzzy fallback only between meaningful headers; a blank normalised header
    // (for example '#') must never match everything through includes('').
    const idx = norms.findIndex((h) => h && h.length >= 3 && (h === want || h.includes(want) || (want.length >= 4 && want.includes(h))));
    if (idx >= 0) return idx;
  }
  return -1;
}

/** field -> candidate column names (screener uses LTP in the docs and Close in the export). */
const F = {
  idx: ['#'],
  symbol: ['Company', 'Symbol', 'Scrip', 'Ticker'],
  company: ['Company Name', 'Name'],
  ltp: ['LTP', 'Close', 'Last Price', 'Last Traded Price', 'Price'],
  change: ['Change'],
  pctChange: ['% Change'],
  vwap180: ['180D VWAP', 'VWAP'],
  dayHigh: ['Day High'],
  dayLow: ['Day Low'],
  marketCap: ['Market Cap'],
  m1: ['1M'], m3: ['3M'], m6: ['6M'], y1: ['1Y'], ytd: ['YTD'],
  high52: ['52 Wk High'], below52: ['% Below 52 Wk H'], low52: ['52 Wk Low'], above52: ['% Above 52 Wk L'],
  beta: ['BETA'], var: ['VAR'], macd: ['MACD'], rsi: ['RSI'], stochastic: ['Stochastic'], rvi: ['RVI'], adx: ['ADX'],
  sma5: ['SMA5'], sma10: ['SMA10'], sma20: ['SMA20'], smma25: ['SMMA25'], sma50: ['SMA50'],
  ema5: ['EMA5'], ema10: ['EMA10'], ema20: ['EMA20'], ema50: ['EMA50'],
  bbLower: ['Lower Band'], bbMiddle: ['Middle Band'], bbUpper: ['Upper Band'],
  fiscalYear: ['Fiscal Year', 'FY'], qtr: ['Qtr', 'Quarter'],
  paidUpCap: ['Paid Up Cap'], reserves: ['Reserves & Surplus'], deposits: ['Deposits'],
  totalAssets: ['Total Assets'], loans: ['Loans & Advances'], totalLiabilities: ['Total Liabilities'],
  revenue: ['Revenue'], grossProfit: ['Gross Profit'], operatingProfit: ['Operating Profit'],
  netProfit: ['Net Profit'], distributableProfit: ['Distributable Profit'],
  epsAnnual: ['EPS (Annu.)', 'EPS (Annual)'], distributableEps: ['Distributable EPS'], epsTtm: ['EPS (TTM)'],
  peAnnual: ['P/E (Annu.)', 'P/E (Annual)'], peLatest: ['P/E (Latest)'], peTtm: ['P/E (TTM)'],
  ps: ['P/S'], bvps: ['BVPS'], pb: ['P/B'], peg: ['PEG'], pevpb: ['PEVPB'],
  graham: ["Graham's No.", 'Grahams No.'],
  roeAnnual: ['ROE (Annu.)', 'ROE (Annual)'], roaAnnual: ['ROA (Annu.)', 'ROA (Annual)'],
  roeTtm: ['ROE (TTM)'], assetTurnover: ['Asset Turnover'], roaTtm: ['ROA (TTM)'],
  nim: ['NIM'], npm: ['NPM'], npl: ['NPL to Total Loan'], creditDeposit: ['Credit to Deposit'], rateSpread: ['Int. Rate Spread'],
  divFiscalYear: ['Fiscal Year.1', 'Dividend Fiscal Year'],
  cashDividend: ['Cash'], bonusPct: ['Bonus'], totalDiv: ['Total', 'Total Div'],
  dividendYield: ['Dividend Yield'], publicShare: ['Public Share'], promoterShare: ['Promotor Share'],
  sector: ['Sector', 'Industry', 'Group'],
};

const NUMERIC = new Set([
  'idx', 'ltp', 'change', 'pctChange', 'vwap180', 'dayHigh', 'dayLow', 'marketCap', 'm1', 'm3', 'm6', 'y1', 'ytd',
  'high52', 'below52', 'low52', 'above52', 'beta', 'var', 'macd', 'rsi', 'stochastic', 'rvi', 'adx',
  'sma5', 'sma10', 'sma20', 'smma25', 'sma50', 'ema5', 'ema10', 'ema20', 'ema50',
  'bbLower', 'bbMiddle', 'bbUpper', 'paidUpCap', 'reserves', 'deposits', 'totalAssets', 'loans', 'totalLiabilities',
  'revenue', 'grossProfit', 'operatingProfit', 'netProfit', 'distributableProfit',
  'epsAnnual', 'distributableEps', 'epsTtm', 'peAnnual', 'peLatest', 'peTtm', 'ps', 'bvps', 'pb', 'peg', 'pevpb',
  'graham', 'roeAnnual', 'roaAnnual', 'roeTtm', 'assetTurnover', 'roaTtm', 'nim', 'npm', 'npl', 'creditDeposit',
  'rateSpread', 'cashDividend', 'bonusPct', 'totalDiv', 'dividendYield', 'publicShare', 'promoterShare',
]);

function cellValue(headers, row, key) {
  const i = pick(headers, F[key] || []);
  if (i < 0) return key === 'symbol' || key === 'company' || key === 'fiscalYear' || key === 'qtr' || key === 'sector' || key === 'divFiscalYear' ? '' : NaN;
  return row[i];
}

function buildRecord(headers, row) {
  const rec = {};
  for (const key of Object.keys(F)) {
    const v = cellValue(headers, row, key);
    if (NUMERIC.has(key)) rec[key] = cleanNumber(v);
    else rec[key] = v == null ? '' : String(v).trim();
  }
  rec.symbol = normalizeScrip(rec.symbol || rec.company);
  if (!rec.symbol) return null;
  rec.company = rec.company || rec.symbol;
  rec.name = rec.company;
  rec.sector = rec.sector || '';
  rec.flagText = FLAG_TEXT;
  return rec;
}

/* ---------- indexes ---------- */

/** Loose key: uppercase letters and digits only; a trailing LTD/LIMITED is dropped. */
export function looseKey(v) {
  return normalizeScrip(v).replace(/[^A-Z0-9]/g, '').replace(/(LIMITED|LTD)$/, '');
}

function rebuildIndex(rows) {
  const by = new Map();
  const aliases = new Map();
  const duplicates = [];
  const seen = new Set();
  for (const r of rows) {
    if (seen.has(r.symbol)) {
      const prev = by.get(r.symbol);
      duplicates.push({ symbol: r.symbol, kept: prev ? prev.ltp : null, duplicate: r.ltp });
      continue;
    }
    seen.add(r.symbol);
    by.set(r.symbol, r);
    for (const a of [r.symbol, r.company]) {
      const k = looseKey(a);
      if (!k) continue;
      if (!aliases.has(k)) aliases.set(k, r.symbol);
    }
  }
  state.rows = rows;
  state.bySymbol = by;
  state.aliases = aliases;
  state.duplicates = duplicates;
}

/* ---------- ingest ---------- */

function ingestRows(headers, rawRows, { source, date }) {
  const records = [];
  for (const r of rawRows) {
    const rec = buildRecord(headers, r);
    if (rec) records.push(rec);
  }
  const enriched = enrichMarketRows(records);
  rebuildIndex(enriched);
  state.loaded = state.bySymbol.size > 0;
  state.source = source;
  state.date = date || '';
  return state.bySymbol.size;
}

/** Parse a screener-shaped object ({date, cols, rows}) or an array of row objects. */
export function ingestScreenerObject(obj) {
  if (!obj) return 0;
  if (Array.isArray(obj.cols) && Array.isArray(obj.rows)) {
    const headers = obj.cols.map((c) => String(c));
    return ingestRows(headers, obj.rows, { source: 'site screener', date: obj.date || '' });
  }
  if (Array.isArray(obj.rows) && obj.rows.length && typeof obj.rows[0] === 'object' && !Array.isArray(obj.rows[0])) {
    const headers = Object.keys(obj.rows[0]);
    return ingestRows(headers, obj.rows.map((r) => headers.map((k) => r[k])), { source: 'site screener', date: obj.date || '' });
  }
  if (Array.isArray(obj) && obj.length && typeof obj[0] === 'object') {
    const headers = Object.keys(obj[0]);
    return ingestRows(headers, obj.map((r) => headers.map((k) => r[k])), { source: 'uploaded rows', date: '' });
  }
  return 0;
}

/** Parse an uploaded CSV (same flexible header detection). */
export function ingestMarketCsv(text) {
  const rows = parseCsv(text);
  const { headers, data } = rowsToObjects(rows);
  if (!headers.length) return 0;
  const n = ingestRows(headers, data, { source: 'uploaded CSV', date: '' });
  if (n) state.source = 'uploaded CSV';
  return n;
}

/** Try the site's own screener file once. Never throws, never sends portfolio data. */
export async function loadBuiltInMarketData(url = '../screener_public.json') {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return 0;
    const obj = await res.json();
    return ingestScreenerObject(obj);
  } catch (e) {
    return 0;
  }
}

/* ---------- queries ---------- */

export function hasMarketData() { return state.loaded && state.bySymbol.size > 0; }

export function marketInfo() {
  return {
    loaded: state.loaded,
    source: state.source,
    date: state.date,
    count: state.bySymbol.size,
    duplicates: state.duplicates.length,
    ageTradingDays: tradingDaysOld(state.date),
    stale: tradingDaysOld(state.date) > 3,
  };
}

/** Trading days (Mon-Fri) between the data date and today in Nepal time. */
export function tradingDaysOld(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (!m) return null;
  const npt = new Date(Date.now() + 345 * 60000); // Nepal time (UTC+5:45)
  const today = Date.UTC(npt.getUTCFullYear(), npt.getUTCMonth(), npt.getUTCDate());
  let d = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  let n = 0;
  for (d += 864e5; d < today; d += 864e5) {
    const w = new Date(d).getUTCDay();
    if (w >= 1 && w <= 5) n++;
  }
  return n;
}

export function marketRows() { return state.rows.slice(); }
export function marketDuplicates() { return state.duplicates.slice(); }

/** Match one MeroShare symbol to a screener record; reports how it matched. */
export function matchMarket(symbol) {
  const sym = normalizeScrip(symbol);
  if (!sym) return { record: null, how: 'none' };
  const exact = state.bySymbol.get(sym);
  if (exact) return { record: exact, how: 'exact' };
  const key = looseKey(sym);
  const alias = key ? state.aliases.get(key) : null;
  if (alias) return { record: state.bySymbol.get(alias) || null, how: 'alias' };
  return { record: null, how: 'none' };
}

export function getMarketData(symbol) {
  const { record } = matchMarket(symbol);
  const sym = normalizeScrip(symbol);
  const sector = state.sectorTags.get(sym) || (record && record.sector) || '';
  if (!record) return sector ? { symbol: sym, company: sym, sector } : null;
  return { ...record, sector: sector || record.sector || '' };
}

/** Coverage report for a list of portfolio symbols. */
export function coverage(symbols) {
  const matched = [];
  const unmatched = [];
  for (const s of symbols || []) {
    if (matchMarket(s).record) matched.push(s);
    else unmatched.push(s);
  }
  return { matched, unmatched, total: (symbols || []).length, pct: symbols && symbols.length ? (matched.length / symbols.length) * 100 : 0 };
}

export function setSectorTag(symbol, sector) {
  const sym = normalizeScrip(symbol);
  if (!sym) return;
  if (sector) state.sectorTags.set(sym, String(sector).trim());
  else state.sectorTags.delete(sym);
}

export function getSectorTag(symbol) {
  return state.sectorTags.get(normalizeScrip(symbol)) || '';
}

export function listSectorTags() { return new Map(state.sectorTags); }

/** Clear session market data (used by "Clear all data"). Keeps nothing. */
export function clearMarketData() {
  state.loaded = false;
  state.source = '';
  state.date = '';
  state.rows = [];
  state.bySymbol = new Map();
  state.aliases = new Map();
  state.duplicates = [];
  state.sectorTags = new Map();
}
