/* shared3.js — round-3 engine: spreadsheets, DOCX, tables, charts and statistics.
   Everything runs in the page. The only dependency is the JSZip already in
   vendor/, loaded on demand through core.js. */

import { h, ensureJSZip, downloadBlob, makeCanvas, fmtBytes } from './core.js';
import { parseDelimited, detectDelimiter, toCsv } from './shared.js';

/* ================================================================ numbers */

export const num = (v, d = 2) => (v == null || Number.isNaN(v))
  ? '—'
  : Number(v).toLocaleString('en-US', { maximumFractionDigits: d });

export function round(n, d = 2) {
  const f = Math.pow(10, d);
  return Math.round((Number(n) + Number.EPSILON) * f) / f;
}

/* ================================================================ types */

const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$|^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/;
const BOOL_RE = /^(true|false|yes|no)$/i;

/** Infer a column type from its values: number | date | boolean | text | empty. */
export function detectType(values) {
  const vals = values.filter(v => v !== '' && v != null);
  if (!vals.length) return 'empty';
  let nums = 0, dates = 0, bools = 0;
  for (const v of vals) {
    if (v instanceof Date) { dates++; continue; }
    const s = String(v).trim();
    if (s !== '' && !Number.isNaN(Number(s)) && !/^0\d{5,}$/.test(s)) nums++;
    else if (DATE_RE.test(s)) dates++;
    else if (BOOL_RE.test(s)) bools++;
  }
  const n = vals.length;
  if (dates / n >= 0.7) return 'date';
  if (nums / n >= 0.85) return 'number';
  if (bools / n >= 0.9) return 'boolean';
  return 'text';
}

export function coerce(value, type) {
  if (value == null || value === '') return null;
  if (type === 'number') {
    const cleaned = String(value).replace(/[,\s]/g, '').replace(/[^\d.eE+-]/g, '');
    const n = Number(cleaned);
    return Number.isNaN(n) ? null : n;
  }
  if (type === 'boolean') return /^(true|yes)$/i.test(String(value));
  if (type === 'date') {
    const d = new Date(String(value));
    return Number.isNaN(d.getTime()) ? String(value) : d;
  }
  return String(value);
}

export const fmtCell = (v, type) => {
  if (v == null || v === '') return '';
  if (type === 'number') return num(v, 4);
  if (type === 'date' && v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v);
};

/* ================================================================ statistics */

export function stats(values) {
  const nums = values
    .map(v => (v === '' || v == null ? NaN : Number(v)))
    .filter(v => Number.isFinite(v));
  const n = nums.length;
  const missing = values.length - n;
  if (!n) return { n: 0, missing, sum: null, mean: null, median: null, min: null, max: null, sd: null, q1: null, q3: null, iqr: null };
  const sorted = [...nums].sort((a, b) => a - b);
  const sum = nums.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const median = quantile(sorted, 0.5);
  const sd = n > 1 ? Math.sqrt(nums.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const q1 = quantile(sorted, 0.25), q3 = quantile(sorted, 0.75);
  return { n, missing, sum, mean, median, min: sorted[0], max: sorted[n - 1], sd, q1, q3, iqr: q3 - q1, sorted };
}

export function quantile(sorted, p) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos), rest = pos - base;
  return sorted[base + 1] !== undefined
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

export function pearson(xs, ys) {
  const pairs = xs.map((x, i) => [Number(x), Number(ys[i])])
    .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  const n = pairs.length;
  if (n < 3) return null;
  const mx = pairs.reduce((a, p) => a + p[0], 0) / n;
  const my = pairs.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  if (!sxx || !syy) return null;
  return sxy / Math.sqrt(sxx * syy);
}

/* ================================================================ delimited input */

/** Guess and parse a delimited text file. Returns { headers, rows, delimiter }. */
export function parseTable(text) {
  const delimiter = detectDelimiter(text);
  const all = parseDelimited(text, delimiter).filter(r => r.some(c => String(c).trim() !== ''));
  if (!all.length) throw new Error('That file has no rows.');
  const width = Math.max(...all.map(r => r.length));
  const headers = all[0].map((c, i) => String(c).trim() || `Column ${i + 1}`);
  while (headers.length < width) headers.push(`Column ${headers.length + 1}`);
  const rows = all.slice(1).map(r => {
    const out = r.slice(0, width);
    while (out.length < width) out.push('');
    return out;
  });
  return { headers, rows, delimiter };
}

/** Read CSV/TSV/JSON/XLSX into { headers, rows, sheetNames? }. */
export async function readDataFile(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) {
    const wb = await readWorkbook(file);
    const first = wb.sheets[0];
    if (!first) throw new Error('That workbook has no sheets.');
    return { headers: first.headers, rows: first.rows, sheetNames: wb.sheets.map(s => s.name), sheet: first.name };
  }
  if (name.endsWith('.json')) {
    const text = await file.text();
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('That file is not valid JSON: ' + e.message); }
    const list = Array.isArray(data) ? data : (Array.isArray(data.rows) ? data.rows : null);
    if (!list || !list.length) throw new Error('JSON must be an array of objects (or {"rows": [...]}) to become a table.');
    const headers = [...new Set(list.flatMap(o => Object.keys(o || {})))];
    return { headers, rows: list.map(o => headers.map(k => o?.[k] ?? '')) };
  }
  if (!/\.(csv|tsv|txt)$/.test(name)) throw new Error('Choose a .csv, .tsv, .xlsx or .json file.');
  const text = await file.text();
  if (!text.trim()) throw new Error('That file is empty.');
  return parseTable(text);
}

/* ================================================================ XLSX reader */

const xmlDoc = text => new DOMParser().parseFromString(text, 'application/xml');
const textOf = el => Array.from(el.getElementsByTagName('t')).map(t => t.textContent).join('');

function colIndex(ref) {
  const m = /^([A-Z]+)/.exec(ref || '');
  if (!m) return 0;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Excel serial date -> Date (1900 system, with the 1900 leap bug). */
function serialToDate(serial) {
  const ms = Math.round((serial - 25569) * 86400 * 1000);
  return new Date(ms);
}

/** Read an .xlsx into [{ name, headers, rows }] with type-aware cells. */
export async function readWorkbook(file) {
  const JSZip = await ensureJSZip();
  let zip;
  try { zip = await JSZip.loadAsync(await file.arrayBuffer()); }
  catch (e) { throw new Error('That file is not a readable .xlsx workbook (it may be .xls or damaged).'); }

  const wbXml = await zip.file('xl/workbook.xml')?.async('string');
  if (!wbXml) throw new Error('This workbook has no xl/workbook.xml — it may be an old .xls file. Save it as .xlsx and retry.');
  const wb = xmlDoc(wbXml);

  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string') || '';
  const rels = {};
  if (relsXml) {
    for (const r of xmlDoc(relsXml).getElementsByTagName('Relationship')) {
      rels[r.getAttribute('Id')] = r.getAttribute('Target');
    }
  }

  const shared = [];
  const ssXml = await zip.file('xl/sharedStrings.xml')?.async('string');
  if (ssXml) {
    for (const si of xmlDoc(ssXml).getElementsByTagName('si')) shared.push(textOf(si));
  }

  // cell formats that mean "date"
  const dateStyles = new Set();
  const stylesXml = await zip.file('xl/styles.xml')?.async('string');
  if (stylesXml) {
    const xfs = xmlDoc(stylesXml).getElementsByTagName('cellXfs')[0];
    if (xfs) {
      Array.from(xfs.getElementsByTagName('xf')).forEach((xf, i) => {
        const id = Number(xf.getAttribute('numFmtId'));
        if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) dateStyles.add(i);
      });
    }
  }

  const sheets = [];
  const sheetEls = Array.from(wb.getElementsByTagName('sheet'));
  for (const sh of sheetEls) {
    const rid = sh.getAttribute('r:id') || sh.getAttribute('id');
    let target = rels[rid] || '';
    if (target && !target.startsWith('xl/')) target = 'xl/' + target.replace(/^\/?xl\//, '');
    if (!target || !zip.file(target)) {
      const guess = Object.keys(zip.files).find(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
      target = guess;
    }
    if (!target) continue;
    const xml = await zip.file(target).async('string');
    sheets.push({ name: sh.getAttribute('name') || 'Sheet', ...parseSheet(xmlDoc(xml), shared, dateStyles) });
  }
  if (!sheets.length) throw new Error('No worksheets were found inside that workbook.');
  return { sheets };
}

function parseSheet(doc, shared, dateStyles) {
  const rows = [];
  let width = 0;
  for (const rowEl of doc.getElementsByTagName('row')) {
    const cells = [];
    for (const c of rowEl.getElementsByTagName('c')) {
      const idx = colIndex(c.getAttribute('r'));
      const t = c.getAttribute('t');
      const s = Number(c.getAttribute('s') || -1);
      let value = '';
      if (t === 'inlineStr') value = textOf(c);
      else {
        const v = c.getElementsByTagName('v')[0];
        const raw = v ? v.textContent : '';
        if (t === 's') value = shared[Number(raw)] ?? '';
        else if (t === 'b') value = raw === '1' ? 'true' : 'false';
        else if (raw !== '' && !Number.isNaN(Number(raw))) {
          value = dateStyles.has(s) && Number(raw) > 0 ? serialToDate(Number(raw)) : Number(raw);
        } else value = raw;
      }
      while (cells.length < idx) cells.push('');
      cells[idx] = value;
      width = Math.max(width, cells.length);
    }
    if (cells.length) rows.push(cells);
  }
  const clean = rows.filter(r => r.some(c => c !== '' && c != null));
  if (!clean.length) return { headers: ['Column 1'], rows: [] };
  const headers = clean[0].map((c, i) => String(c ?? '').trim() || `Column ${i + 1}`);
  while (headers.length < width) headers.push(`Column ${headers.length + 1}`);
  const body = clean.slice(1).map(r => {
    const out = r.slice(0, headers.length);
    while (out.length < headers.length) out.push('');
    return out.map(c => (c instanceof Date ? c : c));
  });
  return { headers, rows: body };
}

/* ================================================================ XLSX writer */

const escXml = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function colName(i) {
  let s = '';
  i += 1;
  while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

/** Write rows (first row = headers) as a real .xlsx Blob. */
export async function writeWorkbook(headers, rows, sheetName = 'Sheet1') {
  const JSZip = await ensureJSZip();
  const zip = new JSZip();
  const all = [headers, ...rows];
  const sheetRows = all.map((row, r) => {
    const cells = row.map((v, c) => {
      const ref = colName(c) + (r + 1);
      if (v == null || v === '') return `<c r="${ref}"/>`;
      const value = v instanceof Date ? v.toISOString().slice(0, 10) : v;
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"><v>${value}</v></c>`;
      if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escXml(value)}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');

  const sheet = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="A1:${colName(Math.max(0, headers.length - 1))}${Math.max(1, all.length)}"/>` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<sheetData>${sheetRows}</sheetData></worksheet>`;

  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '</Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>');
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${escXml(sheetName).slice(0, 31)}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '</Relationships>');
  zip.file('xl/worksheets/sheet1.xml', sheet);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    compression: 'DEFLATE',
  });
}

/* ================================================================ DOCX reader */

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const wtag = (doc, name) => Array.from(doc.getElementsByTagNameNS(W, name));
const styleOf = p => {
  const st = p.getElementsByTagNameNS(W, 'pStyle')[0];
  return st ? st.getAttributeNS(W, 'val') || '' : '';
};

/** Extract paragraphs, tables and plain text from a .docx. */
export async function readDocx(file) {
  const JSZip = await ensureJSZip();
  let zip;
  try { zip = await JSZip.loadAsync(await file.arrayBuffer()); } catch (e) { throw new Error('That file is not a readable .docx.'); }
  const xml = await zip.file('word/document.xml')?.async('string');
  if (!xml) throw new Error('This file has no word/document.xml — it may be an old .doc or an .odt. Save it as .docx and retry.');
  const doc = xmlDoc(xml);
  const body = doc.getElementsByTagNameNS(W, 'body')[0];
  const paragraphs = [], tables = [];
  let text = '';

  const readP = p => {
    let s = '';
    for (const node of p.getElementsByTagNameNS(W, '*')) {
      if (node.localName === 't') s += node.textContent;
      else if (node.localName === 'tab') s += '\t';
      else if (node.localName === 'br') s += '\n';
    }
    const style = styleOf(p);
    const heading = /^(Heading|heading|Title|Subtitle)\s*(\d)?/.exec(style);
    return { text: s, style, heading: heading ? Number(heading[2] || 1) : 0 };
  };

  const walk = el => {
    for (const child of Array.from(el.children)) {
      if (child.localName === 'p') {
        const p = readP(child);
        paragraphs.push(p);
        text += (text ? '\n' : '') + p.text;
      } else if (child.localName === 'tbl') {
        const rows = Array.from(child.getElementsByTagNameNS(W, 'tr')).map(tr =>
          Array.from(tr.getElementsByTagNameNS(W, 'tc')).map(tc => {
            const ps = Array.from(tc.getElementsByTagNameNS(W, 'p')).map(readP);
            return ps.map(p => p.text).join('\n').trim();
          }));
        tables.push(rows);
        text += (text ? '\n\n' : '') + rows.map(r => r.join('\t')).join('\n');
      } else if (['sdt', 'sdtContent', 'body'].includes(child.localName)) {
        walk(child);
      }
    }
  };
  walk(body || doc.documentElement);

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return { paragraphs, tables, text, words, chars: text.length };
}

/* ================================================================ DOCX writer */

function inlineRuns(text) {
  // **bold**, *italic*, `code` → Word runs. Escapes XML first.
  let s = escXml(text);
  const parts = [];
  s.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).filter(x => x !== '').forEach(seg => {
    let bold = false, mono = false, italic = false;
    if (/^\*\*[\s\S]+\*\*$/.test(seg)) { bold = true; seg = seg.slice(2, -2); }
    else if (/^`[\s\S]+`$/.test(seg)) { mono = true; seg = seg.slice(1, -1); }
    else if (/^\*[\s\S]+\*$/.test(seg)) { italic = true; seg = seg.slice(1, -1); }
    const props = `${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}${mono ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>' : ''}`;
    parts.push(`<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${seg}</w:t></w:r>`);
  });
  return parts.join('');
}

/** Build a real .docx from Markdown (headings, lists, bold/italic, tables, code). */
export async function writeDocx(markdown, title = '') {
  const JSZip = await ensureJSZip();
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n');
  const body = [];
  let inCode = false, codeBuf = [], listType = '';

  const para = (runs, opts = {}) => {
    const style = opts.style ? `<w:pStyle w:val="${opts.style}"/>` : '';
    const align = opts.align ? `<w:jc w:val="${opts.align}"/>` : '';
    const numPr = opts.list ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${opts.list === 'ol' ? 2 : 1}"/></w:numPr>` : '';
    return `<w:p><w:pPr>${style}${align}${numPr}</w:pPr>${runs}</w:p>`;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (/^```/.test(t)) {
      if (inCode) {
        body.push(para(inlineRuns(codeBuf.join('\n')).replace(/<w:t xml:space="preserve">/g, '<w:t xml:space="preserve">'), { style: 'Code' }));
        codeBuf = []; inCode = false;
      } else inCode = true;
      continue;
    }
    if (inCode) { codeBuf.push(line); continue; }
    if (!t) { listType = ''; continue; }
    const head = /^(#{1,4})\s+(.*)$/.exec(t);
    if (head) {
      listType = '';
      body.push(para(inlineRuns(head[2]), { style: `Heading${head[1].length}` }));
      continue;
    }
    // table: | a | b | followed by |---|---|
    if (t.startsWith('|') && i + 1 < lines.length && /^\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1].trim())) {
      listType = '';
      const split = row => row.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());
      const head2 = split(t);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(split(lines[i])); i++; }
      i--;
      const cell = (txt, bold) => `<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr><w:p>${inlineRuns(txt)}${bold ? '' : ''}</w:p></w:tc>`;
      const borders = '<w:tblBorders><w:top w:val="single" w:sz="4" w:color="BBBBBB"/><w:left w:val="single" w:sz="4" w:color="BBBBBB"/><w:bottom w:val="single" w:sz="4" w:color="BBBBBB"/><w:right w:val="single" w:sz="4" w:color="BBBBBB"/><w:insideH w:val="single" w:sz="4" w:color="DDDDDD"/><w:insideV w:val="single" w:sz="4" w:color="DDDDDD"/></w:tblBorders>';
      body.push(`<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borders}</w:tblPr>` +
        `<w:tr>${head2.map(c => cell(c)).join('')}</w:tr>` +
        rows.map(r => `<w:tr>${head2.map((_, k) => cell(r[k] || '')).join('')}</w:tr>`).join('') + '</w:tbl>');
      body.push('<w:p/>');
      continue;
    }
    const ul = /^[-*+]\s+(.*)$/.exec(t);
    const ol = /^\d+[.)]\s+(.*)$/.exec(t);
    if (ul || ol) {
      const kind = ul ? 'ul' : 'ol';
      listType = kind;
      body.push(para(inlineRuns((ul || ol)[1]), { list: kind }));
      continue;
    }
    const quote = /^>\s?(.*)$/.exec(t);
    if (quote) {
      listType = '';
      body.push(`<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr><w:r><w:rPr><w:i/><w:color w:val="555555"/></w:rPr><w:t xml:space="preserve">${escXml(quote[1])}</w:t></w:r></w:p>`);
      continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) { body.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:color="CCCCCC"/></w:pBdr></w:pPr></w:p>'); continue; }
    listType = '';
    body.push(para(inlineRuns(t)));
  }
  if (inCode && codeBuf.length) body.push(para(inlineRuns(codeBuf.join('\n')), { style: 'Code' }));

  const document = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:document xmlns:w="${W}"><w:body>${body.join('')}` +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>' +
    '</w:body></w:document>';

  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:styles xmlns:w="${W}">` +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="52"/></w:rPr></w:style>' +
    [1, 2, 3, 4].map(n => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="${360 - n * 60}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${44 - n * 6}"/></w:rPr></w:style>`).join('') +
    '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="18"/></w:rPr></w:style>' +
    '<w:style w:type="numbering" w:default="1" w:styleId="NoList"><w:name w:val="No List"/></w:style>' +
    '</w:styles>';

  const numbering = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<w:numbering xmlns:w="${W}">` +
    '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
    '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>';

  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '</Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '</Relationships>');
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
    '</Relationships>');
  zip.file('word/document.xml', document);
  zip.file('word/styles.xml', styles);
  zip.file('word/numbering.xml', numbering);
  zip.file('docProps/core.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
    `<dc:title>${escXml(title || 'Document')}</dc:title><dc:creator>Binjal Hub Work Tools</dc:creator></cp:coreProperties>`);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  });
}

/* ================================================================ table widget */

/**
 * Sortable, filterable, paginated table.
 * opts: { headers, rows, height, pageSize, types, onRowClick }
 * Returns { el, setData, getRows, filter }.
 */
export function makeTable(opts = {}) {
  let headers = opts.headers || [];
  let rows = opts.rows || [];
  let types = opts.types || [];
  let sortCol = -1, sortDir = 1, page = 0, query = '';
  const pageSize = opts.pageSize || 60;

  const bar = h('div', { class: 'tblbar' });
  const filter = h('input', { type: 'search', placeholder: 'Filter rows…', 'aria-label': 'Filter table rows' });
  const info = h('span', { class: 'hint' });
  const table = h('table', { class: 'dataTable' });
  const pager = h('div', { class: 'pager' });
  bar.append(filter, info);

  const view = () => {
    let out = rows.map((r, i) => ({ r, i }));
    if (query) {
      const q = query.toLowerCase();
      out = out.filter(({ r }) => r.some(c => String(c ?? '').toLowerCase().includes(q)));
    }
    if (sortCol >= 0) {
      out = [...out].sort((a, b) => {
        const av = a.r[sortCol], bv = b.r[sortCol];
        const an = Number(av), bn = Number(bv);
        const bothNum = av !== '' && bv !== '' && !Number.isNaN(an) && !Number.isNaN(bn) && types[sortCol] === 'number';
        if (bothNum) return (an - bn) * sortDir;
        return String(av ?? '').localeCompare(String(bv ?? ''), undefined, { numeric: true }) * sortDir;
      });
    }
    return out;
  };

  const render = () => {
    const data = view();
    const pages = Math.max(1, Math.ceil(data.length / pageSize));
    page = Math.min(page, pages - 1);
    const slice = data.slice(page * pageSize, page * pageSize + pageSize);
    table.innerHTML = '';
    const thead = h('thead');
    const tr = h('tr');
    headers.forEach((name, i) => {
      const th = h('th', {
        scope: 'col', tabindex: '0', role: 'button',
        'aria-sort': sortCol === i ? (sortDir === 1 ? 'ascending' : 'descending') : 'none',
        onclick: () => { if (sortCol === i) sortDir = -sortDir; else { sortCol = i; sortDir = 1; } render(); },
        onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click(); } },
      }, name, sortCol === i ? h('span', { 'aria-hidden': 'true' }, sortDir === 1 ? ' ↑' : ' ↓') : '');
      tr.append(th);
    });
    thead.append(tr);
    const tbody = h('tbody');
    slice.forEach(({ r }) => {
      const row = h('tr');
      r.forEach((cell, i) => {
        const td = h('td', { class: types[i] === 'number' ? 'n' : '' }, fmtCell(cell, types[i] || 'text'));
        if (typeof cell === 'string' && cell.length > 80) td.title = cell;
        row.append(td);
      });
      if (opts.onRowClick) { row.classList.add('clickable'); row.addEventListener('click', () => opts.onRowClick(r)); }
      tbody.append(row);
    });
    table.append(thead, tbody);
    info.textContent = `${data.length.toLocaleString()} row${data.length === 1 ? '' : 's'} · ${headers.length} columns` +
      (types.some(t => t === 'number') ? '' : '');
    pager.innerHTML = '';
    if (pages > 1) {
      pager.append(
        h('button', { type: 'button', class: 'btn gh sm', disabled: page === 0, onclick: () => { page--; render(); } }, '← Prev'),
        h('span', { class: 'hint' }, `Page ${page + 1} of ${pages}`),
        h('button', { type: 'button', class: 'btn gh sm', disabled: page >= pages - 1, onclick: () => { page++; render(); } }, 'Next →'),
      );
    }
  };

  filter.addEventListener('input', () => { query = filter.value; page = 0; render(); });
  const wrap = h('div', { class: 'tablewrap', style: opts.height ? { maxHeight: opts.height } : {} }, table);
  const el = h('div', { class: 'tablebox' }, bar, wrap, pager);

  render();

  return {
    el,
    getRows: () => rows,
    getView: view,
    setData(nextHeaders, nextRows, nextTypes) {
      headers = nextHeaders;
      rows = nextRows;
      types = nextTypes || nextRows[0]?.map((_, i) => detectType(nextRows.map(r => r[i]))) || [];
      sortCol = -1; page = 0;
      render();
    },
    setFilter(q) { filter.value = q; query = q; page = 0; render(); },
  };
}

/* ================================================================ charts */

const SERIES_COLORS = ['#a3b565', '#7fa8d6', '#d69a5c', '#c47fa0', '#7fc9b5', '#c9c27f', '#9a8fd6', '#d67f7f'];

/**
 * Draw a chart on a canvas.
 * spec: { type: 'bar'|'line'|'area'|'pie'|'scatter', labels, series:[{name, values}], title, yLabel }
 */
export function drawChart(canvas, spec) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = Math.max(280, canvas.clientWidth || 640);
  const cssH = Math.max(200, Number(canvas.dataset.h || 320));
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.height = cssH + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue('--tx').trim() || '#1c2110';
  const faint = css.getPropertyValue('--mut').trim() || '#6b7355';
  const grid = css.getPropertyValue('--ln').trim() || '#dfe3d0';
  const bg = css.getPropertyValue('--p').trim() || '#ffffff';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cssW, cssH);
  ctx.font = '12px "Segoe UI", system-ui, sans-serif';

  const { type = 'bar', labels = [], series = [], title = '' } = spec;
  if (!series.length || !labels.length) {
    ctx.fillStyle = faint;
    ctx.textAlign = 'center';
    ctx.fillText('Choose columns to chart', cssW / 2, cssH / 2);
    return;
  }

  const padTop = title ? 34 : 16, padBottom = 52, padLeft = 58, padRight = 18;
  if (type === 'pie') { drawPie(ctx, cssW, cssH, labels, series[0], title, ink, faint); return; }

  let values = series.flatMap(s => s.values).filter(v => Number.isFinite(v));
  if (!values.length) values = [0];
  let min = Math.min(0, ...values), max = Math.max(...values);
  if (min === max) max = min + 1;
  const span = max - min;
  const plotW = cssW - padLeft - padRight;
  const plotH = cssH - padTop - padBottom;
  const x0 = padLeft, y0 = padTop + plotH;
  const yFor = v => y0 - ((v - min) / span) * plotH;

  if (title) {
    ctx.fillStyle = ink;
    ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(title, padLeft, 20);
    ctx.font = '12px "Segoe UI", system-ui, sans-serif';
  }

  // y grid + labels
  const ticks = 5;
  ctx.strokeStyle = grid;
  ctx.fillStyle = faint;
  ctx.textAlign = 'right';
  ctx.lineWidth = 1;
  for (let i = 0; i <= ticks; i++) {
    const val = min + (span * i) / ticks;
    const y = yFor(val);
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + plotW, y); ctx.stroke();
    ctx.fillText(compact(val), x0 - 8, y + 4);
  }

  // x labels (thin out when many)
  const step = Math.ceil(labels.length / Math.max(3, Math.floor(plotW / 70)));
  ctx.textAlign = 'center';
  labels.forEach((l, i) => {
    if (i % step) return;
    const x = x0 + (plotW * (i + 0.5)) / labels.length;
    ctx.fillText(shorten(String(l), 12), x, y0 + 18);
  });

  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, padTop, plotW, plotH);
  ctx.clip();

  if (type === 'bar') {
    const groupW = plotW / labels.length;
    const barW = Math.max(2, (groupW * 0.7) / series.length);
    series.forEach((s, si) => {
      ctx.fillStyle = s.color || SERIES_COLORS[si % SERIES_COLORS.length];
      s.values.forEach((v, i) => {
        if (!Number.isFinite(v)) return;
        const x = x0 + groupW * i + (groupW - barW * series.length) / 2 + barW * si;
        const top = yFor(Math.max(0, v));
        const base = yFor(0);
        ctx.fillRect(x, Math.min(top, base), barW - 1, Math.abs(base - top) || 1);
      });
    });
  } else if (type === 'line' || type === 'area') {
    series.forEach((s, si) => {
      const color = s.color || SERIES_COLORS[si % SERIES_COLORS.length];
      const pts = s.values.map((v, i) => [x0 + (plotW * (i + 0.5)) / labels.length, yFor(Number.isFinite(v) ? v : 0)]);
      if (type === 'area') {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], y0);
        pts.forEach(([x, y]) => ctx.lineTo(x, y));
        ctx.lineTo(pts[pts.length - 1][0], y0);
        ctx.closePath();
        ctx.fillStyle = color + '33';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.stroke();
      if (labels.length <= 40) {
        ctx.fillStyle = color;
        pts.forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill(); });
      }
    });
  } else if (type === 'scatter') {
    const xs = series[0]?.values || [];
    const ys = series[1]?.values || [];
    ctx.fillStyle = SERIES_COLORS[0];
    xs.forEach((x, i) => {
      const y = ys[i];
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const px = x0 + ((x - Math.min(...xs)) / (Math.max(...xs) - Math.min(...xs) || 1)) * plotW;
      const py = yFor(y);
      ctx.beginPath(); ctx.arc(px, py, 3.2, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = faint;
    ctx.textAlign = 'center';
    ctx.fillText('x: ' + (series[0]?.name || ''), x0 + plotW / 2, cssH - 8);
  }
  ctx.restore();

  // legend
  if (series.length > 1) {
    let lx = x0;
    series.forEach((s, i) => {
      ctx.fillStyle = s.color || SERIES_COLORS[i % SERIES_COLORS.length];
      ctx.fillRect(lx, cssH - 22, 10, 10);
      ctx.fillStyle = ink;
      ctx.textAlign = 'left';
      ctx.fillText(shorten(s.name, 18), lx + 15, cssH - 13);
      lx += 24 + ctx.measureText(shorten(s.name, 18)).width;
    });
  }
}

function drawPie(ctx, w, h, labels, series, title, ink, faint) {
  const values = series.values.map(v => Math.max(0, Number(v) || 0));
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const cx = w * 0.36, cy = h / 2 + (title ? 8 : 0), r = Math.min(w * 0.3, h * 0.38);
  let angle = -Math.PI / 2;
  values.forEach((v, i) => {
    const slice = (v / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, angle, angle + slice);
    ctx.closePath();
    ctx.fillStyle = SERIES_COLORS[i % SERIES_COLORS.length];
    ctx.fill();
    angle += slice;
  });
  if (title) {
    ctx.fillStyle = ink;
    ctx.font = '600 14px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(title, 16, 22);
    ctx.font = '12px "Segoe UI", system-ui, sans-serif';
  }
  let ly = Math.max(30, cy - (labels.length * 20) / 2);
  labels.forEach((l, i) => {
    ctx.fillStyle = SERIES_COLORS[i % SERIES_COLORS.length];
    ctx.fillRect(w * 0.68, ly - 9, 11, 11);
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    const pct = ((values[i] || 0) / total) * 100;
    ctx.fillText(shorten(String(l), 16), w * 0.68 + 16, ly);
    ctx.fillStyle = faint;
    ctx.fillText(pct.toFixed(1) + '%', w * 0.68 + 16, ly + 13);
    ly += 30;
  });
}

const compact = v => {
  const abs = Math.abs(v);
  if (abs >= 1e9) return (v / 1e9).toFixed(1) + 'B';
  if (abs >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return (v / 1e3).toFixed(abs >= 1e4 ? 0 : 1) + 'k';
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
};

const shorten = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/* ================================================================ export */

/** Download a table as CSV, XLSX or JSON. */
export async function downloadTable(headers, rows, filename, format = 'csv') {
  const base = filename.replace(/\.[^.]+$/, '');
  if (format === 'xlsx') {
    downloadBlob(await writeWorkbook(headers, rows, base.slice(0, 31)), base + '.xlsx');
  } else if (format === 'json') {
    const objs = rows.map(r => Object.fromEntries(headers.map((k, i) => [k, r[i]])));
    downloadBlob(new Blob([JSON.stringify(objs, null, 2)], { type: 'application/json' }), base + '.json');
  } else {
    downloadBlob(new Blob([toCsv([headers, ...rows])], { type: 'text/csv;charset=utf-8' }), base + '.csv');
  }
}

/* ================================================================ image helpers */

/** Draw a source image scaled to fit a box, returning the canvas. */
export function fitCanvas(source, maxW, maxH) {
  const ratio = Math.min(1, maxW / source.width, maxH / source.height);
  const c = makeCanvas(source.width * ratio, source.height * ratio);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

export function describeBytes(n) { return fmtBytes(n); }
