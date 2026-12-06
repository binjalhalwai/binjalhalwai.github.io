/* education.js — scientific calculator, percentage tools, GPA/CGPA, citation
   formatter and a flashcard trainer. All local, all offline. */

import { h, status, downloadText } from './core.js';
import { tabbed, copyText, fld } from './shared.js';
import { num, round } from './shared3.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const row = (...kids) => h('div', { class: 'row wrap' }, ...kids);
const input = (value, attrs = {}) => h('input', { type: 'number', value: String(value), step: 'any', ...attrs });
const readNum = el => { const v = Number(el.value); return Number.isFinite(v) ? v : 0; };

/* ================================================================ calculator */

/** Tokenise + recursive-descent evaluate. No eval(), no Function(). */
export function evaluateExpression(src, { degrees = true } = {}) {
  const s = String(src).replace(/,/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-').replace(/π/g, 'pi');
  let i = 0;
  const peek = () => s[i];
  const skip = () => { while (/\s/.test(s[i] || '')) i++; };
  const eat = ch => { skip(); if (s[i] === ch) { i++; return true; } return false; };

  const toRad = x => (degrees ? (x * Math.PI) / 180 : x);
  const fromRad = x => (degrees ? (x * 180) / Math.PI : x);
  const FN = {
    sin: x => Math.sin(toRad(x)), cos: x => Math.cos(toRad(x)), tan: x => Math.tan(toRad(x)),
    asin: x => fromRad(Math.asin(x)), acos: x => fromRad(Math.acos(x)), atan: x => fromRad(Math.atan(x)),
    log: x => Math.log10(x), ln: x => Math.log(x), sqrt: x => Math.sqrt(x),
    abs: Math.abs, exp: Math.exp, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  };

  function primary() {
    skip();
    if (eat('(')) {
      const v = expr();
      if (!eat(')')) throw new Error('Missing )');
      return postfix(v);
    }
    if (eat('-')) return -primary();
    if (eat('+')) return primary();
    if (/[a-z]/i.test(peek() || '')) {
      let name = '';
      while (/[a-z]/i.test(s[i] || '')) name += s[i++];
      const lower = name.toLowerCase();
      if (lower === 'pi') return Math.PI;
      if (lower === 'e') return Math.E;
      if (lower === 'ans') return lastAnswer;
      if (!FN[lower]) throw new Error('Unknown name: ' + name);
      if (!eat('(')) throw new Error('Expected ( after ' + name);
      const v = expr();
      if (!eat(')')) throw new Error('Missing ) after ' + name);
      return postfix(FN[lower](v));
    }
    const m = /^\d*\.?\d+(?:e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) throw new Error('Expected a number');
    i += m[0].length;
    return postfix(Number(m[0]));
  }
  function postfix(v) {
    for (;;) {
      skip();
      if (eat('!')) {
        if (v < 0 || !Number.isInteger(v) || v > 170) throw new Error('Factorial needs a whole number 0–170');
        let f = 1; for (let k = 2; k <= v; k++) f *= k; v = f;
      } else if (eat('%')) v = v / 100;
      else return v;
    }
  }
  function power() {
    const base = primary();
    skip();
    if (eat('^')) return Math.pow(base, power());
    return base;
  }
  function term() {
    let v = power();
    for (;;) {
      skip();
      if (eat('*')) v *= power();
      else if (eat('/')) {
        const d = power();
        if (d === 0) throw new Error('Division by zero');
        v /= d;
      } else return v;
    }
  }
  function expr() {
    let v = term();
    for (;;) {
      skip();
      if (eat('+')) v += term();
      else if (eat('-')) v -= term();
      else return v;
    }
  }

  let lastAnswer = 0;
  const value = expr();
  skip();
  if (i < s.length) throw new Error('Unexpected “' + s.slice(i) + '”');
  if (!Number.isFinite(value)) throw new Error('The result is not a finite number');
  lastAnswer = value;
  return value;
}

function buildCalc(pane) {
  const note = msg();
  const display = h('input', { type: 'text', class: 'calcDisplay', value: '0', 'aria-label': 'Expression', spellcheck: 'false' });
  const result = h('div', { class: 'calcResult', 'aria-live': 'polite' }, '0');
  const history = h('ol', { class: 'calcHistory' });
  const degBtn = h('button', { type: 'button', class: 'btn gh sm' }, 'DEG');
  let degrees = true;
  let memory = 0;

  const press = key => {
    if (key === 'C') display.value = '';
    else if (key === '⌫') display.value = display.value.slice(0, -1);
    else if (key === '=') return compute();
    else display.value += key;
    display.focus();
  };

  const compute = () => {
    if (!display.value.trim()) return;
    try {
      const v = evaluateExpression(display.value, { degrees });
      result.textContent = String(round(v, 10));
      history.prepend(h('li', {}, h('span', {}, display.value), h('b', {}, '= ' + round(v, 10))));
      while (history.children.length > 12) history.lastChild.remove();
      status(note, '', 'plain');
    } catch (e) {
      result.textContent = 'Error';
      status(note, e.message, 'err');
    }
  };

  display.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); compute(); } });

  const KEYS = [
    ['C', '⌫', '(', ')', '÷'],
    ['7', '8', '9', '×', '^'],
    ['4', '5', '6', '−', '%'],
    ['1', '2', '3', '+', '!'],
    ['0', '.', 'π', 'e', '='],
  ];
  const grid = h('div', { class: 'calcPad' });
  KEYS.forEach(r => r.forEach(k => {
    grid.append(h('button', {
      type: 'button', class: 'calcKey' + (k === '=' ? ' eq' : '') + (/^[0-9.]$/.test(k) ? '' : ' fn'),
      onclick: () => press(k === '÷' ? '/' : k === '×' ? '*' : k === '−' ? '-' : k),
    }, k));
  }));

  const fnRow = h('div', { class: 'row wrap' });
  ['sin(', 'cos(', 'tan(', 'log(', 'ln(', 'sqrt(', 'abs('].forEach(fn => {
    fnRow.append(h('button', { type: 'button', class: 'btn gh sm', onclick: () => press(fn) }, fn.replace('(', '')));
  });

  pane.append(
    panel(
      h('h3', {}, 'Scientific calculator'),
      display,
      result,
      row(grid, h('div', { class: 'calcSide' },
        degBtn,
        h('button', { type: 'button', class: 'btn gh sm', onclick: () => { display.value = String(result.textContent === 'Error' ? '0' : result.textContent); } }, 'Ans'),
        h('button', { type: 'button', class: 'btn gh sm', onclick: () => { memory = Number(result.textContent) || 0; status(note, 'Stored in memory: ' + memory, 'ok'); } }, 'M+'),
        h('button', { type: 'button', class: 'btn gh sm', onclick: () => press(String(memory)) }, 'MR'),
      )),
      fnRow,
      note,
      h('p', { class: 'hint' }, 'Type an expression or use the keys. Supports + − × ÷ ^, parentheses, %, factorial (!), sin/cos/tan (with DEG/RAD), asin/acos/atan, log, ln, √, abs, π and e. No eval() is used.'),
    ),
    panel(h('h3', {}, 'History'), history),
  );
  degBtn.addEventListener('click', () => { degrees = !degrees; degBtn.textContent = degrees ? 'DEG' : 'RAD'; compute(); });
  compute();
}

/* ================================================================ percentage */

function buildPercent(pane) {
  const note = msg();
  const mode = h('select', { 'aria-label': 'Percentage mode' },
    h('option', { value: 'of' }, 'What is X% of Y?'),
    h('option', { value: 'is' }, 'X is what percent of Y?'),
    h('option', { value: 'change' }, 'Percentage change from X to Y'),
    h('option', { value: 'add' }, 'Add X% to Y'),
    h('option', { value: 'sub' }, 'Subtract X% from Y'),
    h('option', { value: 'reverse' }, 'Y is X% of what number?'));
  const a = input(15);
  const b = input(2500);
  const labelA = h('span', {});
  const labelB = h('span', {});
  const out = h('div', { class: 'stats' });
  const explain = h('p', { class: 'hint' });

  const calc = () => {
    const x = readNum(a), y = readNum(b), m = mode.value;
    let value, text;
    if (m === 'of') { value = (x / 100) * y; text = `${x}% of ${num(y)} = ${num(value, 4)}`; }
    else if (m === 'is') { value = y ? (x / y) * 100 : NaN; text = `${num(x)} is ${num(value, 2)}% of ${num(y)}`; }
    else if (m === 'change') { value = x ? ((y - x) / Math.abs(x)) * 100 : NaN; text = `From ${num(x)} to ${num(y)} is a ${value >= 0 ? 'rise' : 'fall'} of ${num(Math.abs(value), 2)}%`; }
    else if (m === 'add') { value = y * (1 + x / 100); text = `${num(y)} plus ${x}% = ${num(value, 2)}`; }
    else if (m === 'sub') { value = y * (1 - x / 100); text = `${num(y)} minus ${x}% = ${num(value, 2)}`; }
    else { value = x ? (y / x) * 100 : NaN; text = `${num(y)} is ${x}% of ${num(value, 2)}`; }
    out.innerHTML = '';
    out.append(
      h('div', { class: 'stat' }, h('b', {}, Number.isFinite(value) ? num(value, 2) : '—'), h('small', {}, 'Result')),
      h('div', { class: 'stat' }, h('b', {}, num(y - x, 2)), h('small', {}, 'Difference Y − X')),
      h('div', { class: 'stat' }, h('b', {}, x ? ((y / x) * 100).toFixed(0) + '%' : '—'), h('small', {}, 'Y as % of X')),
    );
    explain.textContent = text + (Number.isFinite(value) ? '' : ' (check that the divisor is not zero).');
  };
  [mode, a, b].forEach(el => el.addEventListener('input', calc));

  pane.append(
    panel(
      h('h3', {}, 'Percentage calculator'),
      fld('Mode', mode),
      h('div', { class: 'grid2' },
        h('div', { class: 'field' }, h('label', {}, labelA), a),
        h('div', { class: 'field' }, h('label', {}, labelB), b)),
      note,
      out,
      explain,
    ),
    h('p', { class: 'hint' }, 'Handles the awkward cases too: percentage change uses the absolute starting value, so a fall from −20 to −10 reads as a 50% improvement rather than a −50% result.'),
  );
  const syncLabels = () => {
    const m = mode.value;
    labelA.textContent = m === 'of' || m === 'add' || m === 'sub' || m === 'reverse' ? 'Percentage (X)' : 'First number (X)';
    labelB.textContent = m === 'reverse' ? 'Result (Y)' : m === 'change' ? 'New value (Y)' : 'Second number (Y)';
  };
  mode.addEventListener('input', syncLabels);
  syncLabels();
  calc();
}

/* ================================================================ GPA */

const GRADES = [
  ['A+', 4.0, '90–100'], ['A', 3.7, '80–89'], ['B+', 3.3, '70–79'], ['B', 3.0, '60–69'],
  ['C+', 2.7, '50–59'], ['C', 2.3, '40–49'], ['D+', 2.0, '35–39'], ['D', 1.7, '30–34'], ['F', 0.0, 'below 30'],
];

function buildGpa(pane) {
  const note = msg();
  const tbody = h('tbody');
  const out = h('div', { class: 'stats' });
  const scaleNote = h('p', { class: 'hint' });
  const rows = [];

  const addRow = (credit = 3, grade = 'A') => {
    const tr = h('tr');
    const name = h('input', { type: 'text', placeholder: 'Course (optional)', 'aria-label': 'Course name' });
    const cr = input(credit, { min: '0', step: '0.5', 'aria-label': 'Credits' });
    const gr = h('select', { 'aria-label': 'Grade' }, ...GRADES.map(([g]) => h('option', { value: g, selected: g === grade }, g)));
    const pts = h('td', { class: 'n' });
    const del = h('button', { type: 'button', class: 'btn gh sm', onclick: () => { tr.remove(); const i = rows.findIndex(r => r.tr === tr); if (i >= 0) rows.splice(i, 1); calc(); } }, '✕');
    const entry = { tr, cr, gr, pts };
    rows.push(entry);
    const sync = () => { entry.pts.textContent = (readNum(cr) * gradePoint(gr.value)).toFixed(2); calc(); };
    cr.addEventListener('input', sync);
    gr.addEventListener('change', sync);
    tr.append(h('td', {}, name), h('td', {}, cr), h('td', {}, gr), pts, h('td', {}, del));
    tbody.append(tr);
    sync();
  };

  const gradePoint = g => (GRADES.find(x => x[0] === g) || GRADES[GRADES.length - 1])[1];

  const calc = () => {
    const credits = rows.reduce((a, r) => a + readNum(r.cr), 0);
    const points = rows.reduce((a, r) => a + readNum(r.cr) * gradePoint(r.gr.value), 0);
    const gpa = credits ? points / credits : 0;
    out.innerHTML = '';
    out.append(
      h('div', { class: 'stat' }, h('b', {}, gpa.toFixed(2)), h('small', {}, 'GPA / CGPA')),
      h('div', { class: 'stat' }, h('b', {}, String(credits)), h('small', {}, 'Total credits')),
      h('div', { class: 'stat' }, h('b', {}, points.toFixed(1)), h('small', {}, 'Grade points')),
      h('div', { class: 'stat' }, h('b', {}, gpa >= 3.6 ? 'First class with distinction' : gpa >= 3.2 ? 'First class' : gpa >= 2.4 ? 'Second class' : gpa > 0 ? 'Pass / needs improvement' : '—'), h('small', {}, 'Common label')),
    );
    scaleNote.textContent = `Using the common Nepali 4.0 letter scale: A+ 4.0, A 3.7, B+ 3.3, B 3.0, C+ 2.7, C 2.3, D+ 2.0, D 1.7, F 0. Your university may weight grades differently — check its handbook before quoting this number.`;
    status(note, '', 'plain');
  };

  pane.append(
    panel(
      h('h3', {}, 'GPA / CGPA calculator'),
      h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
        h('thead', {}, h('tr', {}, ['Course', 'Credits', 'Grade', 'Points', ''].map(x => h('th', {}, x)))), tbody)),
      row(
        h('button', { type: 'button', class: 'btn gh', onclick: () => addRow() }, '+ Add course'),
        h('button', { type: 'button', class: 'btn', onclick: calc }, 'Calculate'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          while (tbody.firstChild) tbody.firstChild.remove();
          rows.length = 0;
          addRow(3, 'A'); addRow(3, 'B+'); addRow(4, 'A');
        } }, 'Reset example'),
      ),
      note,
      out,
      scaleNote,
    ),
    h('details', { class: 'formula' }, h('summary', {}, 'Grade scale used'),
      h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
        h('thead', {}, h('tr', {}, ['Grade', 'Points', 'Typical percentage'].map(x => h('th', {}, x)))),
        h('tbody', {}, GRADES.map(([g, p, r]) => h('tr', {}, h('td', {}, g), h('td', { class: 'n' }, p.toFixed(1)), h('td', {}, r))))))),
  );
  addRow(3, 'A'); addRow(3, 'B+'); addRow(4, 'A');
}

/* ================================================================ citation */

function buildCitation(pane) {
  const note = msg();
  const type = h('select', { 'aria-label': 'Source type' },
    h('option', { value: 'book' }, 'Book'), h('option', { value: 'web' }, 'Web page'),
    h('option', { value: 'journal' }, 'Journal article'));
  const authors = h('input', { type: 'text', placeholder: 'Binjal Halwai, Sita Sharma', 'aria-label': 'Authors' });
  const year = h('input', { type: 'text', placeholder: '2025', 'aria-label': 'Year' });
  const title = h('input', { type: 'text', placeholder: 'Title of the work', 'aria-label': 'Title' });
  const container = h('input', { type: 'text', placeholder: 'Publisher, site name or journal', 'aria-label': 'Container' });
  const extra = h('input', { type: 'text', placeholder: 'Volume(issue), pages — or URL', 'aria-label': 'Volume, pages or URL' });
  const accessed = h('input', { type: 'date', 'aria-label': 'Accessed date' });
  const style = h('select', { 'aria-label': 'Citation style' },
    h('option', { value: 'apa' }, 'APA 7'), h('option', { value: 'mla' }, 'MLA 9'), h('option', { value: 'chicago' }, 'Chicago (notes–bibliography)'));
  const out = h('div', { class: 'citeOut' });
  const inText = h('p', { class: 'hint' });

  const authorList = raw => raw.split(/\s*;\s*|\s+and\s+|\n/).map(s => s.trim()).filter(Boolean);

  const build = () => {
    const people = authorList(authors.value);
    const y = year.value.trim() || 'n.d.';
    const t = title.value.trim() || 'Untitled';
    const c = container.value.trim();
    const e = extra.value.trim();
    const acc = accessed.value ? new Date(accessed.value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const s = style.value;
    let text = '', short = '';

    const apaNames = people.map(p => {
      const parts = p.split(/\s+/);
      const last = parts.pop();
      const initials = parts.map(x => x[0] ? x[0] + '.' : '').join(' ');
      return last + (initials ? ', ' + initials : '');
    }).join(', & ') || 'Author';

    if (s === 'apa') {
      if (type.value === 'book') text = `${apaNames} (${y}). *${t}*. ${c || 'Publisher'}.`;
      else if (type.value === 'web') text = `${apaNames} (${y}). *${t}*. ${c || 'Website'}. ${e ? e + ' ' : ''}${acc ? 'Retrieved ' + acc + ', from ' : ''}${e || ''}`.replace(/\s+/g, ' ').trim();
      else text = `${apaNames} (${y}). ${t}. *${c || 'Journal'}*${e ? ', ' + e : ''}.`;
      short = `(${people[0] ? people[0].split(/\s+/).pop() : 'Author'}, ${y})`;
    } else if (s === 'mla') {
      const first = people[0] ? people[0] : 'Author';
      const rest = people.slice(1).length ? ', et al.' : '';
      if (type.value === 'book') text = `${first}${rest}. *${t}*. ${c || 'Publisher'}, ${y}.`;
      else if (type.value === 'web') text = `${first}${rest}. “${t}.” *${c || 'Website'}*, ${y}, ${e}.${acc ? ' Accessed ' + acc + '.' : ''}`;
      else text = `${first}${rest}. “${t}.” *${c || 'Journal'}*${e ? ', ' + e : ''}, ${y}.`;
      short = `(${first.split(/\s+/).pop()}${rest ? ' et al.' : ''})`;
    } else {
      const first = people[0] ? people[0].split(/\s+/).reverse().join(', ') : 'Author';
      const rest = people.slice(1).map(p => p.split(/\s+/).reverse().join(', ')).join('; ');
      const names = rest ? `${first}; ${rest}` : first;
      if (type.value === 'book') text = `${names}. *${t}*. ${c || 'Publisher'}, ${y}.`;
      else if (type.value === 'web') text = `${names}. “${t}.” *${c || 'Website'}*, ${y}. ${e}${acc ? '. Accessed ' + acc : ''}.`;
      else text = `${names}. “${t}.” *${c || 'Journal'}*${e ? ' ' + e : ''} (${y}).`;
      short = `${first.split(',')[0]} ${y}`;
    }
    out.innerHTML = '';
    const safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');
    out.append(h('p', { class: 'citeText', html: safe }));
    inText.textContent = 'In-text: ' + short;
    status(note, 'Check the details against your institution’s guide — styles differ on page ranges, access dates and DOI formatting.', 'info');
  };
  [type, authors, year, title, container, extra, accessed, style].forEach(el => el.addEventListener('input', build));

  pane.append(
    panel(
      h('h3', {}, 'Citation formatter'),
      h('div', { class: 'grid3' }, fld('Source type', type), fld('Style', style), fld('Year', year)),
      fld('Authors', authors, 'Separate with semicolons: Sita Sharma; Binjal Halwai'),
      fld('Title', title),
      fld('Publisher / website / journal', container),
      h('div', { class: 'grid3' }, fld('Volume, issue, pages or URL', extra), fld('Accessed (web sources)', accessed)),
      note,
    ),
    panel(h('h3', {}, 'Reference'), out, inText,
      row(h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(out.textContent)) status(note, 'Citation copied.', 'ok'); } }, 'Copy citation'))),
    h('p', { class: 'hint' }, 'APA 7, MLA 9 and Chicago bibliography formats for books, web pages and journal articles. It cannot fetch a DOI or verify author order — paste the details exactly as they appear on the source.'),
  );
  authors.value = 'Binjal Halwai';
  year.value = String(new Date().getFullYear() - 1);
  title.value = 'Nepal Stock Market Handbook';
  container.value = 'Binjal Hub';
  build();
}

/* ================================================================ flashcards */

function buildCards(pane) {
  const note = msg();
  const deckHost = h('div');
  const studyHost = h('div');
  const front = h('input', { type: 'text', placeholder: 'Front (question)', 'aria-label': 'Card front' });
  const back = h('input', { type: 'text', placeholder: 'Back (answer)', 'aria-label': 'Card back' });
  const importBox = h('textarea', { rows: 4, placeholder: 'One card per line: front, back', 'aria-label': 'Import cards' });
  let deck = [];
  try { deck = JSON.parse(localStorage.getItem('wt3_cards') || '[]'); } catch (e) { deck = []; }
  let session = null;

  const persist = () => { try { localStorage.setItem('wt3_cards', JSON.stringify(deck)); } catch (e) {} };
  const drawDeck = () => {
    deckHost.innerHTML = '';
    if (!deck.length) { deckHost.append(h('p', { class: 'hint' }, 'No cards yet. Add one below or paste a list.')); return; }
    deckHost.append(h('p', { class: 'hint' }, `${deck.length} card${deck.length === 1 ? '' : 's'} saved in this browser.`));
    const t = h('table', { class: 'dataTable' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Front'), h('th', {}, 'Back'), h('th', {}, ''))),
      h('tbody', {}, deck.map((c, i) => h('tr', {},
        h('td', {}, c.front), h('td', {}, c.back),
        h('td', {}, h('button', { type: 'button', class: 'btn gh sm', onclick: () => { deck.splice(i, 1); persist(); drawDeck(); drawStudy(); } }, '✕'))))));
    deckHost.append(h('div', { class: 'tablewrap' }, t));
  };

  const start = (shuffle = true) => {
    if (!deck.length) { status(note, 'Add some cards first.', 'wa'); return; }
    const order = deck.map((_, i) => i);
    if (shuffle) for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    session = { order, at: 0, flipped: false, right: 0, wrong: 0 };
    drawStudy();
  };

  const drawStudy = () => {
    studyHost.innerHTML = '';
    if (!session) { studyHost.append(h('p', { class: 'hint' }, 'Press Start to study this deck.')); return; }
    if (session.at >= session.order.length) {
      studyHost.append(h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, `${session.right}`), h('small', {}, 'Known')),
        h('div', { class: 'stat' }, h('b', {}, `${session.wrong}`), h('small', {}, 'Still learning')),
        h('div', { class: 'stat' }, h('b', {}, `${Math.round(session.right / session.order.length * 100)}%`), h('small', {}, 'First-pass score'))),
        row(h('button', { type: 'button', class: 'btn', onclick: () => start(true) }, 'Study again (shuffled)'),
          h('button', { type: 'button', class: 'btn gh', onclick: () => { session = null; drawStudy(); } }, 'Finish')));
      return;
    }
    const card = deck[session.order[session.at]];
    studyHost.append(
      h('div', { class: 'flashcard', onclick: () => { session.flipped = !session.flipped; drawStudy(); }, role: 'button', tabindex: '0',
        onkeydown: e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); session.flipped = !session.flipped; drawStudy(); } } },
        h('small', {}, `${session.at + 1} / ${session.order.length} · ${session.flipped ? 'answer' : 'question'} (click to flip)`),
        h('b', {}, session.flipped ? card.back : card.front)),
      row(
        h('button', { type: 'button', class: 'btn', onclick: () => { session.right++; session.at++; session.flipped = false; drawStudy(); } }, 'I knew it'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { session.wrong++; session.at++; session.flipped = false; drawStudy(); } }, 'Show again'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { session.flipped = !session.flipped; drawStudy(); } }, 'Flip'),
      ),
    );
  };

  const add = () => {
    if (!front.value.trim() || !back.value.trim()) { status(note, 'Both sides are needed.', 'wa'); return; }
    deck.push({ front: front.value.trim(), back: back.value.trim() });
    front.value = ''; back.value = '';
    persist(); drawDeck(); drawStudy();
    status(note, 'Card added.', 'ok');
  };

  pane.append(
    panel(
      h('h3', {}, 'Flashcards'),
      deckHost,
    ),
    panel(
      h('h3', {}, 'Add cards'),
      h('div', { class: 'grid2' }, fld('Front', front), fld('Back', back)),
      row(h('button', { type: 'button', class: 'btn', onclick: add }, 'Add card'),
        h('button', { type: 'button', class: 'btn gh', onclick: start }, 'Study deck'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          const list = importBox.value.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
            const [f, ...rest] = l.split(',');
            return { front: f.trim(), back: rest.join(',').trim() };
          }).filter(c => c.front && c.back);
          if (!list.length) { status(note, 'No lines like “front, back” found.', 'wa'); return; }
          deck.push(...list); persist(); drawDeck();
          status(note, `Imported ${list.length} cards.`, 'ok');
        } }, 'Import list'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { if (!deck.length) return; downloadText(deck.map(c => `${c.front},${c.back}`).join('\n'), 'flashcards.csv', 'text/csv'); } }, 'Export CSV'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { if (!confirm('Delete every card?')) return; deck = []; session = null; persist(); drawDeck(); drawStudy(); } }, 'Delete deck')),
      fld('Bulk import', importBox),
      note,
    ),
    panel(h('h3', {}, 'Study'), studyHost),
    h('p', { class: 'hint' }, 'Cards are saved in this browser (localStorage key wt3_cards). “Show again” keeps the card in the queue conceptually — this lightweight trainer reports a first-pass score rather than spaced-repetition intervals.'),
  );
  drawDeck();
  drawStudy();
}

/* ================================================================ app */

export function render(host, ctx = {}) {
  tabbed(host, [
    { key: 'calc', label: 'Calculator', build: buildCalc },
    { key: 'percent', label: 'Percentages', build: buildPercent },
    { key: 'gpa', label: 'GPA / CGPA', build: buildGpa },
    { key: 'cite', label: 'Citations', build: buildCitation },
    { key: 'cards', label: 'Flashcards', build: buildCards },
  ], ctx.tab, { app: 'education', label: 'Education sections' });
}
