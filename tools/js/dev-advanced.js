/* dev-advanced.js — regex tester, SQL/XML formatters, cron builder and an
   offline HTTP-status / MIME reference. No network, no dependencies. */

import { h, status } from './core.js';
import { tabbed, copyText, fld, escapeHtml } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const area = (ph, rows = 8) => h('textarea', { rows, placeholder: ph, spellcheck: 'false' });
const actions = (...kids) => h('div', { class: 'row' }, ...kids);

/* ================================================================ regex */

const PRESETS = [
  ['Email', '[\\w.+-]+@[\\w-]+\\.[\\w.-]+'],
  ['URL', 'https?:\\/\\/[^\\s"\'<>]+'],
  ['IPv4', '\\b(?:\\d{1,3}\\.){3}\\d{1,3}\\b'],
  ['Date (YYYY-MM-DD)', '\\b\\d{4}-\\d{2}-\\d{2}\\b'],
  ['Nepali phone', '\\b(?:\\+977[- ]?)?9[78]\\d{8}\\b'],
  ['HTML tag', '<\\/?[a-z][^>]*>'],
  ['Duplicate word', '\\b(\\w+)\\s+\\1\\b'],
  ['Trailing spaces', '[ \\t]+$'],
];

function buildRegex(pane) {
  const note = msg();
  const pattern = h('input', { type: 'text', value: '\\b(\\w+)@(\\w+)\\.com\\b', spellcheck: 'false', 'aria-label': 'Regular expression' });
  const text = area('Paste the text to search…', 9);
  const flagsBox = h('div', { class: 'row wrap' });
  const flagState = { g: true, i: true, m: false, s: false, u: false };
  Object.keys(flagState).forEach(f => {
    const cb = h('input', { type: 'checkbox', checked: flagState[f], id: 'flag-' + f });
    cb.addEventListener('change', () => { flagState[f] = cb.checked; run(); });
    flagsBox.append(h('label', { class: 'check', for: 'flag-' + f }, cb, h('span', {}, f)));
  });
  const hl = h('div', { class: 'regexView', 'aria-live': 'polite' });
  const list = h('div');
  const countLine = h('p', { class: 'hint' });
  const replaceWith = h('input', { type: 'text', placeholder: 'Replacement — $1, $2 … allowed' });
  const replaced = area('Replaced text appears here…', 5);

  const build = () => {
    const f = Object.keys(flagState).filter(k => flagState[k]).join('');
    try { return { re: new RegExp(pattern.value, f.includes('g') ? f : f + 'g'), displayFlags: f }; }
    catch (e) { status(note, 'Invalid pattern: ' + e.message, 'err'); return null; }
  };

  const run = () => {
    status(note, '', 'plain');
    const built = build();
    if (!built) { hl.textContent = ''; list.innerHTML = ''; countLine.textContent = ''; return; }
    const { re } = built;
    const src = text.value;
    let matches = [], m, guard = 0;
    if (src) {
      while ((m = re.exec(src)) !== null && guard++ < 5000) {
        matches.push({ index: m.index, text: m[0], groups: m.slice(1), named: m.groups || null });
        if (!re.global) break;
        if (m[0] === '') re.lastIndex++;
      }
    }
    countLine.textContent = `${matches.length} match${matches.length === 1 ? '' : 'es'}${matches.length >= 5000 ? ' (stopped at 5000)' : ''}`;

    // highlight
    hl.innerHTML = '';
    if (!src) hl.append(h('span', { class: 'hint' }, 'Test text appears here with matches highlighted.'));
    else {
      let at = 0;
      matches.forEach((mt, i) => {
        if (mt.index > at) hl.append(document.createTextNode(src.slice(at, mt.index)));
        hl.append(h('mark', { title: 'Match ' + (i + 1) }, mt.text || '(empty)'));
        at = mt.index + mt.text.length;
        if (mt.text === '') at++;
      });
      hl.append(document.createTextNode(src.slice(at)));
    }

    list.innerHTML = '';
    if (matches.length) {
      const rows = matches.slice(0, 100).map((mt, i) => [
        i + 1, mt.index, JSON.stringify(mt.text),
        mt.groups.length ? mt.groups.map(g => g ?? 'undefined').join(' | ') : '—',
      ]);
      const t = h('table', { class: 'dataTable' },
        h('thead', {}, h('tr', {}, ['#', 'Index', 'Match', 'Capture groups'].map(x => h('th', {}, x)))),
        h('tbody', {}, rows.map(r => h('tr', {}, r.map(c => h('td', {}, String(c)))))),
      );
      list.append(h('div', { class: 'tablewrap' }, t));
      if (matches.length > 100) list.append(h('p', { class: 'hint' }, 'Showing the first 100 matches.'));
    }

    replaced.value = src && built.displayFlags.includes('g')
      ? src.replace(new RegExp(pattern.value, built.displayFlags), replaceWith.value)
      : (src ? src.replace(new RegExp(pattern.value, built.displayFlags.replace('g', '')), replaceWith.value) : '');
  };

  PRESETS.forEach(([name, p]) => pane.append()); // no-op, keeps preset list below compact

  const presetSel = h('select', { 'aria-label': 'Pattern presets' },
    h('option', { value: '' }, 'Load a common pattern…'),
    ...PRESETS.map(([n, p], i) => h('option', { value: String(i) }, n)));
  presetSel.addEventListener('change', () => {
    if (presetSel.value === '') return;
    pattern.value = PRESETS[Number(presetSel.value)][1];
    run();
  });

  pattern.addEventListener('input', run);
  text.addEventListener('input', run);
  replaceWith.addEventListener('input', run);

  pane.append(
    panel(
      h('h3', {}, 'Regular expression tester'),
      fld('Pattern', pattern, 'JavaScript syntax. Groups are shown as $1, $2 in the replacement.'),
      presetSel,
      h('div', { class: 'field' }, h('span', { class: 'lbl' }, 'Flags'), flagsBox),
      fld('Test text', text),
      note,
      countLine,
    ),
    panel(h('h3', {}, 'Highlighted result'), hl),
    panel(h('h3', {}, 'Matches'), list),
    panel(h('h3', {}, 'Replace preview'), fld('Replace with', replaceWith), replaced,
      actions(h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(replaced.value)) status(note, 'Replaced text copied.', 'ok'); } }, 'Copy replaced text'))),
    h('p', { class: 'hint' }, 'Everything runs locally. Catastrophic backtracking can freeze the tab for very large inputs — keep test text under a few hundred KB.'),
  );
  run();
}

/* ================================================================ SQL */

const SQL_KEYWORDS = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET',
  'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'CROSS JOIN', 'JOIN', 'ON', 'UNION ALL', 'UNION',
  'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'CREATE TABLE', 'ALTER TABLE', 'DROP TABLE',
  'WITH', 'AS', 'AND', 'OR', 'NOT', 'IN', 'IS NULL', 'IS NOT NULL', 'BETWEEN', 'LIKE', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'DISTINCT', 'ASC', 'DESC', 'NULL', 'DEFAULT', 'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES', 'INDEX', 'VIEW',
  'IF EXISTS', 'RETURNING', 'OVER', 'PARTITION BY', 'EXCEPT', 'INTERSECT', 'INNER', 'LEFT', 'RIGHT', 'FULL'];

function formatSql(src) {
  let s = String(src).replace(/\r\n?/g, '\n');
  // protect strings and comments
  const stash = [];
  const keep = t => { stash.push(t); return `\u0001${stash.length - 1}\u0001`; };
  s = s.replace(/--[^\n]*/g, m => keep(m));
  s = s.replace(/\/\*[\s\S]*?\*\//g, m => keep(m));
  s = s.replace(/'(?:''|[^'])*'/g, m => keep(m));
  s = s.replace(/"(?:""|[^"])*"/g, m => keep(m));

  s = s.replace(/\s+/g, ' ').trim();
  const sorted = [...SQL_KEYWORDS].sort((a, b) => b.length - a.length);
  for (const kw of sorted) {
    s = s.replace(new RegExp(`\\b${kw.replace(/ /g, '\\s+')}\\b`, 'gi'), kw);
  }
  // line breaks before major clauses
  const breaks = ['SELECT', 'FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET', 'UNION ALL', 'UNION',
    'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL JOIN', 'CROSS JOIN', 'JOIN', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET',
    'DELETE FROM', 'CREATE TABLE', 'ALTER TABLE', 'DROP TABLE', 'WITH'];
  breaks.forEach(kw => {
    s = s.replace(new RegExp(`\\s*\\b${kw.replace(/ /g, '\\s+')}\\b`, 'g'), '\n' + kw);
  });
  s = s.replace(/\bAND\b/g, '\n  AND').replace(/\bOR\b/g, '\n  OR');
  s = s.replace(/,\s*/g, ',\n  ');
  s = s.split('\n').map(line => line.trimEnd()).filter((l, i, arr) => l !== '' || (i > 0 && arr[i - 1] !== '')).join('\n');
  s = s.replace(/\n{2,}/g, '\n').trim();
  s = s.replace(/\u0001(\d+)\u0001/g, (m, n) => stash[+n]);
  return s;
}

function minifySql(src) {
  const stash = [];
  const keep = t => { stash.push(t); return `\u0001${stash.length - 1}\u0001`; };
  let s = String(src).replace(/\r\n?/g, '\n');
  s = s.replace(/--[^\n]*/g, m => keep(m)).replace(/\/\*[\s\S]*?\*\//g, m => keep(m));
  s = s.replace(/'(?:''|[^'])*'/g, m => keep(m));
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/\u0001(\d+)\u0001/g, (m, n) => stash[+n]);
  return s;
}

function buildSql(pane) {
  const note = msg();
  const input = area('SELECT id, name, total FROM orders WHERE total > 100 AND status = \'paid\' ORDER BY total DESC;', 10);
  const out = h('textarea', { rows: 14, readonly: true, spellcheck: 'false', class: 'mono' });
  const dialectNote = h('p', { class: 'hint' });

  const doFormat = () => {
    if (!input.value.trim()) { status(note, 'Paste a query first.', 'wa'); return; }
    out.value = formatSql(input.value);
    status(note, 'Formatted locally. Check JOIN conditions and CASE blocks: this is a readability formatter, not a parser.', 'ok');
    dialectNote.textContent = `${input.value.split('\n').length} line(s) in → ${out.value.split('\n').length} line(s) out.`;
  };

  pane.append(
    panel(
      h('h3', {}, 'SQL formatter'),
      fld('Query', input, 'SELECT, JOIN, WHERE, GROUP BY, ORDER BY, HAVING, INSERT/UPDATE/DELETE and CTEs'),
      actions(
        h('button', { type: 'button', class: 'btn', onclick: doFormat }, 'Format'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { out.value = minifySql(input.value); status(note, 'Minified to one line.', 'ok'); } }, 'Minify'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(out.value)) status(note, 'Copied.', 'ok'); } }, 'Copy'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; out.value = ''; status(note, '', 'plain'); } }, 'Clear'),
      ),
      note,
    ),
    panel(h('h3', {}, 'Result'), out, dialectNote),
    h('p', { class: 'hint' }, 'Strings, quoted identifiers and comments are preserved. The formatter uppercases keywords and breaks lines before clauses; it does not validate SQL against a database.'),
  );
  doFormat();
}

/* ================================================================ XML */

function formatXml(src) {
  const doc = new DOMParser().parseFromString(src, 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error(err.textContent.replace(/\s+/g, ' ').slice(0, 220));
  const compact = src.replace(/>\s+</g, '><').trim();
  const tokens = compact.replace(/(>)(<)/g, '$1\n$2').split('\n');
  let depth = 0;
  const out = [];
  for (const token of tokens) {
    const t = token.trim();
    if (!t) continue;
    const isClose = /^<\//.test(t);
    const isDecl = /^<\?/.test(t) || /^<!/.test(t);
    const isSelf = /\/>$/.test(t) || isDecl;
    const isOpen = /^<[^/!?]/.test(t) && !isSelf;
    if (isClose) depth = Math.max(0, depth - 1);
    out.push('  '.repeat(depth) + t);
    if (isOpen) depth++;
  }
  return out.join('\n');
}

function minifyXml(src) {
  const doc = new DOMParser().parseFromString(src, 'application/xml');
  if (doc.getElementsByTagName('parsererror')[0]) throw new Error('The XML is not well-formed.');
  return src.replace(/>\s+</g, '><').replace(/\s{2,}/g, ' ').trim();
}

function buildXml(pane) {
  const note = msg();
  const input = area('<?xml version="1.0"?>\n<catalog><book id="1"><title>Example</title></book></catalog>', 10);
  const out = h('textarea', { rows: 14, readonly: true, spellcheck: 'false', class: 'mono' });
  const info = h('p', { class: 'hint' });

  const run = mode => {
    if (!input.value.trim()) { status(note, 'Paste XML first.', 'wa'); return; }
    try {
      out.value = mode === 'min' ? minifyXml(input.value) : formatXml(input.value);
      const doc = new DOMParser().parseFromString(input.value, 'application/xml');
      const root = doc.documentElement;
      const count = doc.getElementsByTagName('*').length;
      info.textContent = `Well-formed XML · root <${root.nodeName}> · ${count} elements · ${out.value.split('\n').length} lines out`;
      status(note, mode === 'min' ? 'Minified.' : 'Formatted.', 'ok');
    } catch (e) {
      status(note, 'Invalid XML: ' + e.message, 'err');
      out.value = '';
      info.textContent = '';
    }
  };

  pane.append(
    panel(
      h('h3', {}, 'XML formatter & validator'),
      fld('XML', input),
      actions(
        h('button', { type: 'button', class: 'btn', onclick: () => run('fmt') }, 'Format'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => run('min') }, 'Minify'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(out.value)) status(note, 'Copied.', 'ok'); } }, 'Copy'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; out.value = ''; info.textContent = ''; status(note, '', 'plain'); } }, 'Clear'),
      ),
      note,
    ),
    panel(h('h3', {}, 'Result'), out, info),
    h('p', { class: 'hint' }, 'Parsed with the browser’s own XML parser, so mismatched tags, bad characters and malformed attributes are reported before anything is formatted.'),
  );
  run('fmt');
}

/* ================================================================ cron */

const CRON_DEFAULTS = ['*/15', '*', '*', '*', '*'];

function cronField(value, min, max) {
  // returns a Set of allowed values; throws on nonsense
  const out = new Set();
  for (const part of String(value).split(',')) {
    if (!part) continue;
    const [range, stepRaw] = part.split('/');
    const step = stepRaw ? Number(stepRaw) : 1;
    if (!Number.isInteger(step) || step < 1) throw new Error('Step must be a positive number: ' + part);
    let lo = min, hi = max;
    if (range !== '*') {
      const [a, b] = range.split('-');
      lo = Number(a);
      hi = b === undefined ? (stepRaw ? max : lo) : Number(b);
      if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) {
        throw new Error(`Out of range (${min}–${max}): ${part}`);
      }
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  if (!out.size) throw new Error('Empty field: ' + value);
  return out;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function describeCron(parts) {
  const [mi, ho, dom, mo, dow] = parts;
  const bits = [];
  if (mi === '0' && ho === '*') bits.push('every hour');
  else if (mi.startsWith('*/')) bits.push(`every ${mi.slice(2)} minutes`);
  else if (ho === '*') bits.push(`at minute ${mi} of every hour`);
  else bits.push(`at ${String(ho).padStart(2, '0')}:${String(mi).padStart(2, '0')}`);

  if (dom === '*' && mo === '*' && dow === '*') bits.push('every day');
  else {
    if (mo !== '*') {
      const m = Number(mo);
      bits.push(Number.isInteger(m) && m >= 1 && m <= 12 ? 'in ' + MONTH_NAMES[m - 1] : `in month ${mo}`);
    }
    if (dom !== '*') bits.push(`on day ${dom} of the month`);
    if (dow !== '*') {
      const d = Number(dow);
      bits.push(Number.isInteger(d) && d >= 0 && d <= 6 ? 'on ' + DAY_NAMES[d] : `on weekday ${dow}`);
    }
    if (bits.length === 1) bits.push('every day');
  }
  return bits.join(', ');
}

function nextRuns(parts, count = 5) {
  const [mi, ho, dom, mo, dow] = parts;
  const minutes = cronField(mi, 0, 59);
  const hours = cronField(ho, 0, 23);
  const doms = cronField(dom, 1, 31);
  const months = cronField(mo, 1, 12);
  const dows = cronField(dow, 0, 6);
  const out = [];
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const end = new Date(d.getTime() + 1000 * 60 * 60 * 24 * 800);
  while (d < end && out.length < count) {
    if (!months.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1); d.setHours(0, 0, 0, 0); continue;
    }
    const domOk = doms.has(d.getDate());
    const dowOk = dows.has(d.getDay());
    const dayOk = (dom === '*' || dow === '*') ? (domOk && dowOk) : (domOk || dowOk);
    if (!dayOk) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); continue; }
    if (!hours.has(d.getHours())) { d.setHours(d.getHours() + 1, 0, 0, 0); continue; }
    if (!minutes.has(d.getMinutes())) { d.setMinutes(d.getMinutes() + 1, 0, 0); continue; }
    out.push(new Date(d));
    d.setMinutes(d.getMinutes() + 1);
  }
  return out;
}

function buildCron(pane) {
  const note = msg();
  const fields = [
    ['Minute', 0], ['Hour', 1], ['Day of month', 2], ['Month', 3], ['Day of week', 4],
  ];
  const inputs = fields.map(() => h('input', { type: 'text', spellcheck: 'false', 'aria-label': 'Cron field' }));
  inputs.forEach((inp, i) => { inp.value = CRON_DEFAULTS[i]; });
  const expression = h('input', { type: 'text', readonly: true, class: 'mono', 'aria-label': 'Cron expression' });
  const sentence = h('p', { class: 'cronSentence' });
  const runs = h('ol', { class: 'cronRuns' });

  const update = () => {
    const parts = inputs.map(i => i.value.trim() || '*');
    expression.value = parts.join(' ');
    try {
      const [mi, ho, dom, mo, dow] = parts;
      cronField(mi, 0, 59); cronField(ho, 0, 23); cronField(dom, 1, 31); cronField(mo, 1, 12); cronField(dow, 0, 6);
      sentence.textContent = 'Runs ' + describeCron(parts) + ' (server time zone).';
      runs.innerHTML = '';
      nextRuns(parts, 5).forEach(d => runs.append(h('li', {}, d.toLocaleString(undefined, {
        weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
      }))));
      status(note, '', 'plain');
    } catch (e) {
      sentence.textContent = '';
      runs.innerHTML = '';
      status(note, 'Check the fields: ' + e.message, 'err');
    }
  };
  inputs.forEach(i => i.addEventListener('input', update));

  const presetSel = h('select', { 'aria-label': 'Cron presets' },
    h('option', { value: '' }, 'Common schedules…'),
    h('option', { value: '*/5 * * * *' }, 'Every 5 minutes'),
    h('option', { value: '0 * * * *' }, 'Every hour'),
    h('option', { value: '0 9 * * 1-5' }, 'Weekdays at 09:00'),
    h('option', { value: '30 2 * * *' }, 'Daily at 02:30'),
    h('option', { value: '0 0 1 * *' }, 'First of the month'),
    h('option', { value: '0 9 * * 0' }, 'Sundays at 09:00'),
    h('option', { value: '0 9 1 1 *' }, 'New Year’s Day 09:00'));
  presetSel.addEventListener('change', () => {
    if (!presetSel.value) return;
    presetSel.value.split(' ').forEach((v, i) => { inputs[i].value = v; });
    update();
  });

  pane.append(
    panel(
      h('h3', {}, 'Cron expression builder'),
      presetSel,
      h('div', { class: 'cronGrid' }, ...fields.map(([label], i) => fld(label, inputs[i]))),
      fld('Expression', expression),
      note,
      sentence,
      h('h4', {}, 'Next 5 runs'),
      runs,
      actions(h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(expression.value)) status(note, 'Expression copied.', 'ok'); } }, 'Copy expression')),
    ),
    h('p', { class: 'hint' }, 'Standard five-field cron (minute hour day-of-month month day-of-week). Supports *, ranges (1-5), steps (*/15) and lists (1,15,30). Day-of-month and day-of-week follow the usual OR rule when both are restricted. Times use this computer’s clock as a stand-in for the server.'),
  );
  update();
}

/* ================================================================ reference */

const STATUS = [
  [100, 'Continue', 'The server received the headers; send the body.'],
  [101, 'Switching Protocols', 'Protocol change accepted (for example WebSocket upgrade).'],
  [200, 'OK', 'The request succeeded.'],
  [201, 'Created', 'A new resource was created; its URL is in Location.'],
  [202, 'Accepted', 'Queued for processing; not finished yet.'],
  [204, 'No Content', 'Success with an empty body.'],
  [206, 'Partial Content', 'Part of a resource, used for range requests and video seeking.'],
  [301, 'Moved Permanently', 'The resource has a new permanent URL; search engines follow it.'],
  [302, 'Found', 'Temporary redirect.'],
  [303, 'See Other', 'Redirect the browser to another URL with GET.'],
  [304, 'Not Modified', 'The cached copy is still valid.'],
  [307, 'Temporary Redirect', 'Temporary redirect that keeps the method and body.'],
  [308, 'Permanent Redirect', 'Permanent redirect that keeps the method and body.'],
  [400, 'Bad Request', 'Malformed syntax or invalid input.'],
  [401, 'Unauthorized', 'Authentication is missing or invalid (despite the name).'],
  [403, 'Forbidden', 'Authenticated but not allowed.'],
  [404, 'Not Found', 'No resource at that URL.'],
  [405, 'Method Not Allowed', 'The URL exists but not for this HTTP method.'],
  [408, 'Request Timeout', 'The client took too long to send the request.'],
  [409, 'Conflict', 'The request conflicts with the current state (duplicate, edit clash).'],
  [410, 'Gone', 'The resource existed and was deliberately removed.'],
  [413, 'Content Too Large', 'The request body is over the server limit.'],
  [415, 'Unsupported Media Type', 'The Content-Type is not accepted.'],
  [418, 'I’m a teapot', 'An April Fools’ status that is genuinely in the spec.'],
  [422, 'Unprocessable Content', 'Syntax is fine but the values fail validation.'],
  [429, 'Too Many Requests', 'Rate limited; check Retry-After.'],
  [500, 'Internal Server Error', 'The server failed unexpectedly.'],
  [501, 'Not Implemented', 'The server does not support this method or feature.'],
  [502, 'Bad Gateway', 'An upstream server sent an invalid response.'],
  [503, 'Service Unavailable', 'Overloaded or in maintenance; try again later.'],
  [504, 'Gateway Timeout', 'An upstream server did not answer in time.'],
  [507, 'Insufficient Storage', 'The server ran out of space.'],
];

const MIME = [
  ['text/plain', 'txt', 'Plain text'],
  ['text/html', 'html', 'HTML page'],
  ['text/css', 'css', 'Stylesheet'],
  ['text/csv', 'csv', 'Comma-separated values'],
  ['text/markdown', 'md', 'Markdown'],
  ['text/javascript', 'js', 'JavaScript (legacy type)'],
  ['application/javascript', 'js', 'JavaScript'],
  ['application/json', 'json', 'JSON data'],
  ['application/xml', 'xml', 'XML'],
  ['application/pdf', 'pdf', 'PDF document'],
  ['application/zip', 'zip', 'ZIP archive'],
  ['application/gzip', 'gz', 'Gzip archive'],
  ['application/wasm', 'wasm', 'WebAssembly module'],
  ['application/ld+json', 'json', 'Structured data (schema.org)'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx', 'Word document'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx', 'Excel workbook'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx', 'PowerPoint deck'],
  ['application/msword', 'doc', 'Legacy Word document'],
  ['application/vnd.ms-excel', 'xls', 'Legacy Excel workbook'],
  ['image/png', 'png', 'PNG image'],
  ['image/jpeg', 'jpg', 'JPEG image'],
  ['image/webp', 'webp', 'WebP image'],
  ['image/avif', 'avif', 'AVIF image'],
  ['image/gif', 'gif', 'GIF image'],
  ['image/svg+xml', 'svg', 'SVG vector image'],
  ['image/x-icon', 'ico', 'Favicon'],
  ['image/bmp', 'bmp', 'Bitmap image'],
  ['image/tiff', 'tif', 'TIFF image'],
  ['audio/mpeg', 'mp3', 'MP3 audio'],
  ['audio/ogg', 'ogg', 'Ogg audio'],
  ['audio/wav', 'wav', 'WAV audio'],
  ['video/mp4', 'mp4', 'MP4 video'],
  ['video/webm', 'webm', 'WebM video'],
  ['video/quicktime', 'mov', 'QuickTime video'],
  ['font/woff2', 'woff2', 'Web font'],
  ['font/ttf', 'ttf', 'TrueType font'],
  ['font/otf', 'otf', 'OpenType font'],
  ['multipart/form-data', '—', 'Form uploads (file inputs)'],
  ['application/x-www-form-urlencoded', '—', 'URL-encoded form post'],
  ['application/octet-stream', 'bin', 'Unknown binary download'],
];

function buildReference(pane) {
  const q = h('input', { type: 'search', placeholder: 'Search 31 status codes and 40 MIME types…', 'aria-label': 'Search reference' });
  const out = h('div');
  const render = () => {
    const needle = q.value.trim().toLowerCase();
    out.innerHTML = '';
    const s = STATUS.filter(r => !needle || (r[0] + ' ' + r[1] + ' ' + r[2]).toLowerCase().includes(needle));
    const m = MIME.filter(r => !needle || r.join(' ').toLowerCase().includes(needle));
    out.append(h('h3', {}, `HTTP status codes (${s.length})`));
    out.append(h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Code'), h('th', {}, 'Name'), h('th', {}, 'When to use it'))),
      h('tbody', {}, s.map(([code, name, why]) => h('tr', {},
        h('td', { class: 'n' }, String(code)), h('td', {}, name), h('td', {}, why)))))));
    out.append(h('h3', { style: { marginTop: '20px' } }, `MIME types (${m.length})`));
    out.append(h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Content-Type'), h('th', {}, 'Extension'), h('th', {}, 'What it is'))),
      h('tbody', {}, m.map(([type, ext, what]) => h('tr', {},
        h('td', { class: 'mono' }, type), h('td', {}, ext), h('td', {}, what)))))));
    if (!s.length && !m.length) out.append(h('p', { class: 'hint' }, 'Nothing matches that search.'));
  };
  q.addEventListener('input', render);

  pane.append(
    panel(
      h('h3', {}, 'HTTP status & MIME reference'),
      fld('Search', q, 'Search by code, name, extension or description'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn gh', onclick: () => { q.value = ''; render(); } }, 'Clear search'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { q.value = '4'; render(); } }, 'Client errors'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { q.value = 'image'; render(); } }, 'Images')),
    ),
    out,
    h('p', { class: 'hint' }, 'Offline reference compiled from the HTTP semantics specification and IANA’s media-type registry. No requests are made to look anything up.'),
  );
  render();
}

/* ================================================================ app */

export function render(host, ctx = {}) {
  tabbed(host, [
    { key: 'regex', label: 'Regex tester', build: buildRegex },
    { key: 'sql', label: 'SQL formatter', build: buildSql },
    { key: 'xml', label: 'XML formatter', build: buildXml },
    { key: 'cron', label: 'Cron builder', build: buildCron },
    { key: 'reference', label: 'HTTP & MIME', build: buildReference },
  ], ctx.tab, { app: 'dev-advanced', label: 'Developer sections' });
}
