/* parser.js — CSV parsing and column detection for Portfolio Review.
   Pure-ish functions; no DOM, no network, no persistence. */

export function parseCsv(text) {
  // Strip BOM
  if (text && text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const rows = [];
  let cur = '';
  let row = [];
  let inQ = false;
  let fieldStarted = false;
  // We'll parse char by char
  let i = 0;
  const n = text.length;
  // accumulate
  let field = '';
  let currentRow = [];
  // state machine
  let state = 'fieldStart'; // fieldStart, inField, inQuoted, afterQuote
  // simpler: use standard algorithm
  const lines = [];
  let current = '';
  // We'll do a proper state machine over characters
  const out = [];
  let r = [];
  let f = '';
  let quoted = false;
  let any = false;
  for (i = 0; i < n; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { f += '"'; i++; }
        else { quoted = false; }
      } else {
        f += c;
      }
      any = true;
    } else {
      if (c === '"') {
        quoted = true;
        any = true;
        // if field already has content, keep; standard allows quotes only at start; we allow mid but treat as literal-ish
      } else if (c === ',') {
        r.push(f);
        f = '';
        any = false;
      } else if (c === '\n') {
        r.push(f);
        out.push(r);
        r = [];
        f = '';
        any = false;
      } else if (c === '\r') {
        // skip, handle \r\n
        if (text[i + 1] === '\n') continue;
        r.push(f);
        out.push(r);
        r = [];
        f = '';
        any = false;
      } else {
        f += c;
        any = true;
      }
    }
  }
  // push last
  if (f !== '' || any || r.length > 0) {
    r.push(f);
    out.push(r);
  }
  // Trim trailing empty rows
  while (out.length && out[out.length - 1].every(c => String(c).trim() === '')) out.pop();
  // Normalize row lengths
  const maxCols = out.reduce((m, r) => Math.max(m, r.length), 0);
  return out.map(r => {
    const rr = r.slice();
    while (rr.length < maxCols) rr.push('');
    return rr.map(c => String(c).trim());
  });
}

export function normalizeHeader(h) {
  return String(h || '').replace(/^\uFEFF/, '').trim().toLowerCase()
    .replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

const SYNONYMS = {
  holdings: {
    scrip: ['scrip', 'symbol', 'script', 'ticker', 'stock', 'company', 'name', 'security'],
    qty: ['current balance', 'quantity', 'units', 'balance', 'qty', 'shares', 'holding', 'current qty', 'current units', 'net balance'],
    prevClose: ['previous closing price', 'previous close', 'prev close', 'prev closing', 'prev closing price', 'last close', 'closing price', 'prev close price'],
    ltp: ['last transaction price', 'last traded price', 'ltp', 'last price', 'market price', 'current price', 'price', 'closing', 'last traded'],
  },
  wacc: {
    scrip: ['scrip', 'symbol', 'script', 'ticker', 'stock', 'company', 'name', 'security'],
    qty: ['quantity', 'units', 'balance', 'qty', 'shares', 'holding', 'total units', 'current balance'],
    waccRate: ['wacc', 'wacc rate', 'average cost', 'avg cost', 'rate', 'cost per unit', 'wacc per unit', 'wacc unit', 'average cost per unit', 'rate per unit'],
    totalCost: ['total cost', 'cost', 'invested', 'total', 'total investment', 'cost amount', 'total amount', 'amount'],
  },
};

function scoreHeader(norm, candidates) {
  // exact match best, then contains
  for (const c of candidates) {
    if (norm === c) return 3;
  }
  for (const c of candidates) {
    if (norm.includes(c) || c.includes(norm)) return 2;
  }
  return 0;
}

export function detectColumns(headers, kind) {
  const norms = headers.map(normalizeHeader);
  const syn = SYNONYMS[kind];
  const mapping = {};
  const used = new Set();
  // For each field, pick best unused header
  const fields = Object.keys(syn);
  // sort fields by specificity? do scrip first
  const order = kind === 'holdings' ? ['scrip', 'qty', 'ltp', 'prevClose'] : ['scrip', 'qty', 'waccRate', 'totalCost'];
  for (const field of order) {
    let bestIdx = -1;
    let bestScore = 0;
    norms.forEach((nh, idx) => {
      if (used.has(idx)) return;
      const sc = scoreHeader(nh, syn[field]);
      if (sc > bestScore) { bestScore = sc; bestIdx = idx; }
    });
    if (bestIdx >= 0 && bestScore > 0) {
      mapping[field] = bestIdx;
      used.add(bestIdx);
    } else {
      mapping[field] = -1;
    }
  }
  return mapping;
}

export function isRequiredDetected(mapping, kind) {
  if (kind === 'holdings') return mapping.scrip >= 0 && mapping.qty >= 0;
  return mapping.scrip >= 0;
}

export function cleanNumber(v) {
  if (v == null) return NaN;
  let s = String(v).trim();
  if (s === '') return NaN;
  // remove Rs. prefixes and currency symbols
  s = s.replace(/^(rs\.?|nrs\.?|npr\.?|रु\.?)\s*/i, '');
  s = s.replace(/[₹$€£]/g, '');
  // remove thousands separators: handle "1,234.50"
  // Remove commas that are thousands separators: keep last decimal point
  // Strategy: remove all commas, then parse
  s = s.replace(/,/g, '');
  s = s.trim();
  if (s === '' || s.toLowerCase() === 'nan' || s === '-' || s === '—') return NaN;
  const n = Number(s);
  return isNaN(n) ? NaN : n;
}

export function normalizeScrip(s) {
  return String(s || '').trim().toUpperCase().replace(/\s+/g, '');
}

export function rowsToObjects(rows) {
  if (!rows || rows.length < 2) return { headers: rows && rows[0] ? rows[0] : [], data: [] };
  const headers = rows[0];
  const data = rows.slice(1).filter(r => r.some(c => String(c).trim() !== ''));
  return { headers, data };
}

export function filterFooterRows(data, scripCol) {
  // Remove rows where scrip cell looks like total/footer
  const footerWords = ['total', 'grand total', 'sum', 'footer', 'page', 'printed'];
  return data.filter(r => {
    const v = String(r[scripCol] || '').trim().toLowerCase();
    if (v === '') return false;
    if (footerWords.some(w => v === w || v.startsWith(w + ' ') || v.endsWith(' total'))) return false;
    // remove rows where scrip contains only non-alphanumeric (likely blank/separator)
    if (!/[a-z0-9]/i.test(v)) return false;
    return true;
  });
}
