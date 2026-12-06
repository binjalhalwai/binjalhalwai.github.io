/* text-studio.js — six everyday text jobs in one tabbed app.
   Everything runs locally; no text is ever sent anywhere. */

import { h, status, downloadText, debounce } from './core.js';
import { tabbed, copyText, fld, parseDelimited, toCsv, escapeHtml } from './shared.js';

/* ------------------------------------------------------------- helpers */

const PAIRS = [['analyze', 'Analyze'], ['case', 'Case & slug'], ['replace', 'Find & replace'],
  ['lines', 'Lines'], ['lorem', 'Lorem ipsum'], ['extract', 'Extract data']];

function panel(...kids) { return h('div', { class: 'panel' }, ...kids); }
function area(placeholder, value = '', rows = 10, readonly = false) {
  return h('textarea', { rows, placeholder, spellcheck: 'false', readonly }, value);
}
function msg() { return h('p', { class: 'msg', hidden: true }); }
function stat(b, small) { return h('div', { class: 'stat' }, h('b', {}, b), h('small', {}, small)); }
function actions(...kids) { return h('div', { class: 'row' }, ...kids); }

/* ------------------------------------------------------------- analyze */

const STOP = new Set(('a about above after again against all am an and any are as at be because been before being below between both but by can did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with you your yours yourself yourselves').split(' '));

function analyzeText(text) {
  const t = String(text || '').trim();
  const words = t ? t.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)) : [];
  const sentences = t ? (t.match(/[^.!?…\n]+[.!?…]+/g) || [t]).map(s => s.trim()).filter(Boolean) : [];
  const paragraphs = t ? t.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean) : [];
  const lines = t ? t.split('\n') : [];
  const chars = String(text || '').length;
  const charsNoSpace = String(text || '').replace(/\s/g, '').length;
  const syll = w => {
    const clean = w.toLowerCase().replace(/[^a-z]/g, '');
    if (!clean) return 0;
    const groups = clean.match(/[aeiouy]+/g);
    let n = groups ? groups.length : 1;
    if (clean.endsWith('e') && n > 1 && !/[aeiouy]e$/.test(clean)) n--;
    return Math.max(1, n);
  };
  const totalSyl = words.reduce((a, w) => a + syll(w), 0);
  const wps = sentences.length ? words.length / sentences.length : 0;
  const spw = words.length ? totalSyl / words.length : 0;
  const flesch = words.length && sentences.length ? 206.835 - 1.015 * wps - 84.6 * spw : null;
  const grade = words.length && sentences.length ? 0.39 * wps + 11.8 * spw - 15.59 : null;
  const freq = new Map();
  for (const w of words) {
    const k = w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (k.length < 3 || STOP.has(k) || /^\d+$/.test(k)) continue;
    freq.set(k, (freq.get(k) || 0) + 1);
  }
  const keywords = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12);
  const longSentences = sentences.filter(s => s.split(/\s+/).length > 25).length;
  const longest = words.reduce((a, w) => w.length > a.length ? w : a, '');
  const unique = new Set(words.map(w => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''))).size;
  const minutes = words.length / 200;
  return {
    words: words.length, chars, charsNoSpace, sentences: sentences.length, paragraphs: paragraphs.length,
    lines: lines.length, unique, totalSyl, wps, spw, flesch, grade, keywords, longSentences,
    longest, minutes, speaking: words.length / 130,
  };
}

function readingLabel(f) {
  if (f == null) return '—';
  if (f >= 80) return 'Very easy';
  if (f >= 70) return 'Easy';
  if (f >= 60) return 'Plain English';
  if (f >= 50) return 'Fairly difficult';
  if (f >= 30) return 'Difficult';
  return 'Very difficult';
}

function buildAnalyze(pane) {
  const input = area('Paste or type your text here. The analysis updates as you type — nothing leaves this page.', '', 11);
  const stats = h('div', { class: 'stats' });
  const read = h('div', { class: 'readout' });
  const keys = h('div', { class: 'chips' });
  const note = msg();
  const live = h('input', { type: 'checkbox', checked: true });
  let last = analyzeText('');

  const draw = () => {
    const a = analyzeText(input.value);
    last = a;
    stats.innerHTML = '';
    const items = [
      [a.words.toLocaleString(), 'Words'], [a.chars.toLocaleString(), 'Characters'],
      [a.charsNoSpace.toLocaleString(), 'No spaces'], [a.sentences.toLocaleString(), 'Sentences'],
      [a.paragraphs.toLocaleString(), 'Paragraphs'], [a.lines.toLocaleString(), 'Lines'],
      [a.unique.toLocaleString(), 'Unique words'], [a.words ? a.minutes.toFixed(1) + ' min' : '—', 'Reading'],
    ];
    items.forEach(([b, s]) => stats.append(stat(b, s)));
    read.innerHTML = '';
    if (!a.words) {
      read.append(h('p', { class: 'muted' }, 'Paste some text to see readability, keywords and timing.'));
    } else {
      const rows = [
        ['Flesch reading ease', a.flesch == null ? '—' : `${a.flesch.toFixed(1)} · ${readingLabel(a.flesch)}`],
        ['Estimated grade level', a.grade == null ? '—' : `Grade ${Math.max(1, Math.round(a.grade))}`],
        ['Average sentence', `${a.wps.toFixed(1)} words`],
        ['Average word', `${(a.charsNoSpace / Math.max(1, a.words)).toFixed(1)} characters`],
        ['Longest word', a.longest ? `${escapeHtml(a.longest)} (${a.longest.length})` : '—'],
        ['Speaking time', `${a.speaking < 1 ? '<1' : a.speaking.toFixed(1)} min at 130 wpm`],
        ['Long sentences (25+ words)', a.longSentences ? `<b class="warnText">${a.longSentences}</b>` : '0'],
      ];
      const table = h('table', { class: 'tbl' });
      rows.forEach(([k, v]) => table.append(h('tr', {}, h('th', {}, k), h('td', { html: String(v) }))));
      read.append(table);
    }
    keys.innerHTML = '';
    if (a.keywords.length) {
      a.keywords.forEach(([w, n]) => keys.append(h('span', { class: 'tag' }, `${w} ×${n}`)));
    } else {
      keys.append(h('span', { class: 'hint' }, 'No repeated keywords yet.'));
    }
  };

  const run = debounce(draw, 120);
  input.addEventListener('input', () => { if (live.checked) run(); else status(note, 'Text changed — press Analyze.', 'info'); });
  input.addEventListener('change', () => { if (live.checked) draw(); });

  const summary = () => {
    const a = last;
    return [
      'Text analysis', '',
      `Words: ${a.words}`, `Characters: ${a.chars} (${a.charsNoSpace} without spaces)`,
      `Sentences: ${a.sentences}`, `Paragraphs: ${a.paragraphs}`, `Lines: ${a.lines}`,
      `Unique words: ${a.unique}`, `Reading time: ${a.minutes.toFixed(1)} min`, `Speaking time: ${a.speaking.toFixed(1)} min`,
      `Flesch reading ease: ${a.flesch == null ? '—' : a.flesch.toFixed(1) + ' (' + readingLabel(a.flesch) + ')'}`,
      `Grade level: ${a.grade == null ? '—' : Math.round(a.grade)}`, `Long sentences: ${a.longSentences}`,
      '', 'Top keywords: ' + (a.keywords.map(([w, n]) => `${w} (${n})`).join(', ') || '—'),
    ].join('\n');
  };

  pane.append(
    panel(
      h('div', { class: 'row between' },
        h('label', { class: 'check' }, live, h('span', {}, 'Update as I type')),
        h('button', { type: 'button', class: 'btn sm', onclick: () => { draw(); status(note, 'Analysis updated.', 'ok'); } }, 'Analyze now'),
      ),
      input,
      stats,
      note,
    ),
    panel(h('h2', {}, 'Readability'), read),
    panel(h('h2', {}, 'Top keywords'), keys),
    actions(
      h('button', { type: 'button', class: 'btn', onclick: async () => {
        const ok = await copyText(summary());
        status(note, ok ? 'Summary copied to the clipboard.' : 'Copy failed — select the text and copy manually.', ok ? 'ok' : 'err');
      } }, 'Copy summary'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => { downloadText(summary(), 'text-analysis.txt'); status(note, 'Report downloaded.', 'ok'); } }, 'Download report'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; draw(); status(note, '', 'plain'); } }, 'Clear'),
    ),
  );
  draw();
}

/* ------------------------------------------------------------- case */

const wordParts = s => String(s)
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim().split(/\s+/).filter(Boolean);

const CASES = {
  upper: { label: 'UPPERCASE', fn: s => s.toUpperCase() },
  lower: { label: 'lowercase', fn: s => s.toLowerCase() },
  title: { label: 'Title Case', fn: s => s.replace(/\p{L}[\p{L}'’]*/gu, w => w[0].toUpperCase() + w.slice(1).toLowerCase()) },
  sentence: {
    label: 'Sentence case', fn: s => s.toLowerCase().replace(/(^\s*\p{L})|([.!?…]\s+\p{L})/gu, m => m.toUpperCase()),
  },
  camel: { label: 'camelCase', fn: s => wordParts(s).map((w, i) => i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()).join('') },
  pascal: { label: 'PascalCase', fn: s => wordParts(s).map(w => w[0].toUpperCase() + w.slice(1).toLowerCase()).join('') },
  snake: { label: 'snake_case', fn: s => wordParts(s).map(w => w.toLowerCase()).join('_') },
  kebab: { label: 'kebab-case', fn: s => wordParts(s).map(w => w.toLowerCase()).join('-') },
  constant: { label: 'CONSTANT_CASE', fn: s => wordParts(s).map(w => w.toUpperCase()).join('_') },
  dot: { label: 'dot.case', fn: s => wordParts(s).map(w => w.toLowerCase()).join('.') },
  slug: {
    label: 'URL slug', fn: s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120),
  },
};

function buildCase(pane) {
  const input = area('Type or paste text to convert…', '', 8);
  const output = area('The converted text appears here.', '', 8, true);
  const note = msg();
  const grid = h('div', { class: 'caseGrid' });
  Object.entries(CASES).forEach(([key, item]) => {
    grid.append(h('button', {
      type: 'button', class: 'btn gh sm', 'data-case': key,
      onclick: () => {
        if (!input.value.trim()) { status(note, 'Type something first.', 'wa'); input.focus(); return; }
        output.value = item.fn(input.value);
        status(note, `${item.label} applied · ${output.value.length.toLocaleString()} characters`, 'ok');
        output.focus();
        output.select();
      },
    }, item.label));
  });
  pane.append(
    panel(h('label', { for: 'caseIn' }, 'Input'), input, grid, note),
    panel(h('label', { for: 'caseOut' }, 'Output'), output, actions(
      h('button', { type: 'button', class: 'btn', onclick: async () => {
        if (!output.value) { status(note, 'Nothing to copy yet — pick a format above.', 'wa'); return; }
        status(note, (await copyText(output.value)) ? 'Converted text copied.' : 'Copy failed.', 'ok');
      } }, 'Copy output'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => {
        if (!output.value) { status(note, 'Nothing to download yet.', 'wa'); return; }
        downloadText(output.value, 'converted-text.txt'); status(note, 'Downloaded converted-text.txt.', 'ok');
      } }, 'Download .txt'),
    )),
  );
  input.id = 'caseIn'; output.id = 'caseOut';
}

/* ------------------------------------------------------------- find & replace */

function buildReplace(pane) {
  const input = area('Paste the text you want to search…', '', 9);
  const find = h('input', { type: 'text', placeholder: 'Find', 'aria-label': 'Find' });
  const repl = h('input', { type: 'text', placeholder: 'Replace with (leave empty to delete)', 'aria-label': 'Replace with' });
  const useRegex = h('input', { type: 'checkbox' });
  const caseSensitive = h('input', { type: 'checkbox' });
  const wholeWord = h('input', { type: 'checkbox' });
  const output = area('Result appears here.', '', 9, true);
  const note = msg();
  const summary = h('p', { class: 'hint' });
  const matches = h('div', { class: 'matchList scroll' });

  const buildRe = () => {
    let src = find.value;
    if (!src) return null;
    if (!useRegex.checked) src = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (wholeWord.checked) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
    try { return new RegExp(src, 'g' + (caseSensitive.checked ? '' : 'i') + (useRegex.checked ? 'u' : '')); }
    catch (e) { return new Error(e.message); }
  };

  const compute = () => {
    const text = input.value;
    if (!find.value) { summary.textContent = ''; matches.innerHTML = ''; output.value = ''; return; }
    const re = buildRe();
    if (re instanceof Error) {
      status(note, 'Invalid pattern: ' + re.message, 'err');
      summary.textContent = ''; matches.innerHTML = ''; return;
    }
    status(note, '', 'plain');
    let count = 0;
    const list = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      count++;
      if (list.length < 60) list.push({ index: m.index, text: m[0], groups: m.slice(1) });
      if (m[0] === '') re.lastIndex++;
      if (count > 5000) break;
    }
    summary.textContent = count
      ? `${count.toLocaleString()} match${count === 1 ? '' : 'es'} found${count > 60 ? ' · first 60 shown' : ''}.`
      : 'No matches with these options.';
    matches.innerHTML = '';
    list.forEach((hit, i) => {
      const before = text.slice(Math.max(0, hit.index - 28), hit.index);
      const after = text.slice(hit.index + hit.text.length, hit.index + hit.text.length + 28);
      matches.append(h('div', { class: 'matchRow' },
        h('span', { class: 'idx' }, '#' + (i + 1)),
        h('span', { class: 'ctx' }, before, h('mark', {}, hit.text || '(empty)'), after),
        hit.groups.length ? h('span', { class: 'grp mono' }, hit.groups.map((g, gi) => `$${gi + 1}=${g ?? ''}`).join(' ')) : null,
      ));
    });
    output.value = count ? text.replace(re, repl.value.replace(/\$(\d)/g, '$$$1')) : text;
  };

  const runDebounced = debounce(compute, 180);
  [find, repl].forEach(el => el.addEventListener('input', runDebounced));
  [useRegex, caseSensitive, wholeWord].forEach(el => el.addEventListener('change', compute));
  input.addEventListener('input', runDebounced);

  pane.append(
    panel(
      h('div', { class: 'row' }, fld('Find', find), fld('Replace with', repl)),
      h('div', { class: 'row' },
        h('label', { class: 'check' }, useRegex, h('span', {}, 'Regular expression')),
        h('label', { class: 'check' }, caseSensitive, h('span', {}, 'Match case')),
        h('label', { class: 'check' }, wholeWord, h('span', {}, 'Whole words')),
      ),
      summary,
      matches,
      note,
    ),
    panel(h('label', { for: 'repIn' }, 'Text'), input),
    panel(h('label', { for: 'repOut' }, 'Result'), output, actions(
      h('button', { type: 'button', class: 'btn', onclick: () => {
        if (!output.value) { status(note, 'Nothing to copy yet.', 'wa'); return; }
        compute();
        if (!find.value) { status(note, 'Enter something to find first.', 'wa'); return; }
        output.value = input.value.replace(buildRe(), repl.value.replace(/\$(\d)/g, '$$$1'));
        status(note, 'Replaced in the result box — review it, then copy or download.', 'ok');
      } }, 'Replace all'),
      h('button', { type: 'button', class: 'btn gh', onclick: async () => {
        if (!output.value) { status(note, 'Nothing to copy yet.', 'wa'); return; }
        status(note, (await copyText(output.value)) ? 'Result copied.' : 'Copy failed.', 'ok');
      } }, 'Copy result'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => {
        if (!output.value) { status(note, 'Nothing to download yet.', 'wa'); return; }
        downloadText(output.value, 'replaced-text.txt'); status(note, 'Downloaded replaced-text.txt.', 'ok');
      } }, 'Download'),
    )),
  );
  input.id = 'repIn'; output.id = 'repOut';
  compute();
}

/* ------------------------------------------------------------- lines */

function buildLines(pane) {
  const input = area('One item per line — names, emails, URLs, anything…', '', 11);
  const stats = h('div', { class: 'stats' });
  const note = msg();
  const ignoreCase = h('input', { type: 'checkbox', checked: true });
  const prefix = h('input', { type: 'text', placeholder: 'Prefix (optional)', 'aria-label': 'Prefix' });

  const linesOf = () => input.value.split(/\r?\n/);
  const setLines = (arr, what) => {
    input.value = arr.join('\n');
    report(what);
  };
  const report = what => {
    const src = linesOf().length;
    const out = input.value ? linesOf().filter(l => l.trim()).length : 0;
    stats.innerHTML = '';
    stats.append(stat(src.toLocaleString(), 'Lines in'), stat(out.toLocaleString(), 'Lines now'),
      stat((input.value.length).toLocaleString(), 'Characters'));
    if (what) status(note, what, 'ok');
  };

  const ops = [
    ['Trim spaces', () => setLines(linesOf().map(l => l.trim().replace(/[ \t]{2,}/g, ' ')), 'Trimmed leading, trailing and repeated spaces.')],
    ['Remove empty', () => setLines(linesOf().filter(l => l.trim()), 'Removed blank lines.')],
    ['Remove duplicates', () => {
      const seen = new Set();
      setLines(linesOf().filter(l => {
        const k = ignoreCase.checked ? l.trim().toLowerCase() : l.trim();
        if (!k || seen.has(k)) return false;
        seen.add(k); return true;
      }), 'Removed duplicate lines' + (ignoreCase.checked ? ' (ignoring case).' : '.'));
    }],
    ['Sort A→Z', () => setLines([...linesOf()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: ignoreCase.checked ? 'base' : 'variant' })), 'Sorted A→Z.')],
    ['Sort Z→A', () => setLines([...linesOf()].sort((a, b) => b.localeCompare(a, undefined, { sensitivity: ignoreCase.checked ? 'base' : 'variant' })), 'Sorted Z→A.')],
    ['Sort by length', () => setLines([...linesOf()].sort((a, b) => a.length - b.length || a.localeCompare(b)), 'Sorted shortest first.')],
    ['Reverse order', () => setLines([...linesOf()].reverse(), 'Reversed the order.')],
    ['Shuffle', () => {
      const a = linesOf();
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      setLines(a, 'Shuffled.');
    }],
    ['Number lines', () => setLines(linesOf().map((l, i) => `${i + 1}. ${l}`), 'Added line numbers.')],
    ['Add prefix', () => {
      if (!prefix.value) { status(note, 'Type a prefix first.', 'wa'); prefix.focus(); return; }
      setLines(linesOf().map(l => l ? prefix.value + l : l), `Added the prefix “${prefix.value}”.`);
    }],
  ];

  const grid = h('div', { class: 'caseGrid' });
  ops.forEach(([label, fn]) => grid.append(h('button', { type: 'button', class: 'btn gh sm', onclick: fn }, label)));

  pane.append(
    panel(
      h('div', { class: 'row' },
        fld('Prefix', prefix),
        h('label', { class: 'check' }, ignoreCase, h('span', {}, 'Ignore case when comparing')),
      ),
      grid,
      input,
      stats,
      note,
    ),
    actions(
      h('button', { type: 'button', class: 'btn', onclick: async () => {
        if (!input.value) { status(note, 'Nothing to copy.', 'wa'); return; }
        status(note, (await copyText(input.value)) ? 'Lines copied.' : 'Copy failed.', 'ok');
      } }, 'Copy lines'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => {
        if (!input.value) { status(note, 'Nothing to download.', 'wa'); return; }
        downloadText(input.value, 'lines.txt'); status(note, 'Downloaded lines.txt.', 'ok');
      } }, 'Download .txt'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; report(''); status(note, '', 'plain'); } }, 'Clear'),
    ),
  );
  input.addEventListener('input', debounce(() => report(''), 200));
  report('');
}

/* ------------------------------------------------------------- lorem */

const LOREM = ('lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum').split(' ');
const SENTENCE_STARTS = ['Lorem ipsum dolor sit amet, consectetur adipiscing elit.', 'Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.', 'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris.', 'Duis aute irure dolor in reprehenderit in voluptate velit esse.', 'Excepteur sint occaecat cupidatat non proident, sunt in culpa.'];

function buildLorem(pane) {
  const kind = h('select', { 'aria-label': 'What to generate' },
    h('option', { value: 'paragraphs' }, 'Paragraphs'), h('option', { value: 'sentences' }, 'Sentences'), h('option', { value: 'words' }, 'Words'));
  const count = h('input', { type: 'number', min: '1', max: '50', value: '3', 'aria-label': 'How many' });
  const classic = h('input', { type: 'checkbox', checked: true });
  const wrap = h('input', { type: 'checkbox' });
  const output = area('', '', 11, true);
  const note = msg();

  const sentence = () => {
    const n = 6 + Math.floor(Math.random() * 9);
    const words = Array.from({ length: n }, () => LOREM[Math.floor(Math.random() * LOREM.length)]);
    const s = words.join(' ');
    return s[0].toUpperCase() + s.slice(1) + (Math.random() < 0.15 ? '?' : '.');
  };

  const generate = () => {
    const n = Math.max(1, Math.min(50, parseInt(count.value, 10) || 1));
    let out = '';
    if (kind.value === 'words') {
      out = Array.from({ length: n }, () => LOREM[Math.floor(Math.random() * LOREM.length)]).join(' ');
      if (classic.checked) out = 'lorem ipsum ' + out.replace(/^lorem ipsum /i, '');
    } else if (kind.value === 'sentences') {
      const s = Array.from({ length: n }, sentence);
      if (classic.checked) s[0] = SENTENCE_STARTS[0];
      out = s.join(' ');
    } else {
      out = Array.from({ length: n }, () => {
        const k = 3 + Math.floor(Math.random() * 4);
        return Array.from({ length: k }, sentence).join(' ');
      }).join('\n\n');
      if (classic.checked) out = SENTENCE_STARTS[0] + ' ' + out.replace(/^[^\n]*/, m => m.replace(/^[^.?!]*[.?!]\s*/, ''));
    }
    if (wrap.checked && kind.value === 'paragraphs') {
      out = out.split('\n\n').map(p => `<p>${p}</p>`).join('\n');
    }
    output.value = out.trim();
    status(note, `Generated ${output.value.split(/\s+/).filter(Boolean).length.toLocaleString()} words.`, 'ok');
  };

  pane.append(panel(
    h('div', { class: 'row' }, fld('Generate', kind), fld('How many', count)),
    h('div', { class: 'row' },
      h('label', { class: 'check' }, classic, h('span', {}, 'Start with “Lorem ipsum…”')),
      h('label', { class: 'check' }, wrap, h('span', {}, 'Wrap paragraphs in <p> tags')),
    ),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: generate }, 'Generate')),
    note,
  ), panel(h('label', { for: 'loremOut' }, 'Output'), output, actions(
    h('button', { type: 'button', class: 'btn', onclick: async () => {
      if (!output.value) generate();
      status(note, (await copyText(output.value)) ? 'Placeholder text copied.' : 'Copy failed.', 'ok');
    } }, 'Copy'),
    h('button', { type: 'button', class: 'btn gh', onclick: () => {
      if (!output.value) generate();
      downloadText(output.value, 'lorem-ipsum.txt'); status(note, 'Downloaded lorem-ipsum.txt.', 'ok');
    } }, 'Download'),
  )));
  output.id = 'loremOut';
  generate();
}

/* ------------------------------------------------------------- extract */

const EXTRACTORS = {
  emails: { label: 'Emails', re: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, valid: v => !/\.\./.test(v) },
  urls: { label: 'Links', re: /\b(?:https?:\/\/|www\.)[^\s<>"'”’)\]}]+/giu, valid: v => v.length > 6 },
  phones: {
    label: 'Phone numbers', re: /\+?\d[\d\s().-]{6,}\d/g,
    valid: v => {
      const digits = (v.match(/\d/g) || []).length;
      if (digits < 7 || digits > 15) return false;
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;                    // ISO date
      if (/^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}$/.test(v)) return false;         // dd/mm/yyyy
      if (/^\d{1,3}(,\d{3})+(\.\d{2})?$/.test(v)) return false;            // 1,250.50
      return true;
    },
  },
  dates: { label: 'Dates', re: /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{2,4})\b/giu, valid: () => true },
  amounts: { label: 'Money amounts', re: /(?:Rs\.?|NPR|रू|\$|USD|EUR|€|GBP|£)\s?\d[\d,]*(?:\.\d{1,2})?/giu, valid: () => true },
  hashtags: { label: 'Hashtags', re: /#[\p{L}\p{N}_]{2,}/gu, valid: () => true },
  mentions: { label: '@mentions', re: /(?<![\p{L}\p{N}_.])@[\p{L}\p{N}_]{2,}/gu, valid: () => true },
};

function buildExtract(pane) {
  const input = area('Paste a message, an email, a document or a web page’s text…', '', 9);
  const note = msg();
  const result = h('div', { class: 'extractOut' });
  const unique = h('input', { type: 'checkbox', checked: true });
  const boxes = {};
  const opts = h('div', { class: 'chips' });
  Object.entries(EXTRACTORS).forEach(([key, item]) => {
    boxes[key] = h('input', { type: 'checkbox', checked: true, 'data-x': key });
    opts.append(h('label', { class: 'check chipcheck' }, boxes[key], h('span', {}, item.label)));
  });

  const run = () => {
    const text = input.value;
    if (!text.trim()) { status(note, 'Paste some text first.', 'wa'); result.innerHTML = ''; return; }
    result.innerHTML = '';
    const collected = [];
    let total = 0;
    for (const [key, item] of Object.entries(EXTRACTORS)) {
      if (!boxes[key].checked) continue;
      let found = text.match(item.re) || [];
      found = found.filter(item.valid);
      if (unique.checked) {
        const seen = new Set();
        found = found.filter(v => { const k = v.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
      }
      total += found.length;
      found.forEach(v => collected.push([key, v]));
      const block = h('div', { class: 'extractBlock' },
        h('div', { class: 'row between' },
          h('h3', {}, item.label, ' ', h('span', { class: 'count' }, String(found.length))),
          found.length ? h('button', { type: 'button', class: 'btn sm gh', onclick: async () => {
            const ok = await copyText(found.join('\n'));
            status(note, ok ? `${item.label} copied.` : 'Copy failed.', ok ? 'ok' : 'err');
          } }, 'Copy') : null,
        ),
        found.length
          ? h('div', { class: 'chips' }, found.slice(0, 60).map(v => h('span', { class: 'tag mono' }, v)),
            found.length > 60 ? h('span', { class: 'hint' }, `+${found.length - 60} more in the download`) : null)
          : h('p', { class: 'hint' }, 'None found.'),
      );
      result.append(block);
    }
    status(note, total ? `${total} item${total === 1 ? '' : 's'} found across ${collected.length} rows.` : 'Nothing matched the selected types.', total ? 'ok' : 'info');
  };

  const fileInput = h('input', { type: 'file', accept: '.txt,.csv,.log,.md,text/plain', hidden: true });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > 8 * 1024 * 1024) { status(note, 'That file is over 8 MB. Paste a smaller part of it.', 'err'); return; }
    input.value = await f.text();
    status(note, `Loaded ${f.name}.`, 'ok');
    run();
    fileInput.value = '';
  });

  pane.append(
    panel(
      h('div', { class: 'row between' },
        h('p', { class: 'hint' }, 'Finds emails, links, phone numbers, dates, money amounts, hashtags and mentions.'),
        h('button', { type: 'button', class: 'btn sm gh', onclick: () => fileInput.click() }, 'Open .txt file'),
      ),
      fileInput,
      input,
      opts,
      h('div', { class: 'row' },
        h('label', { class: 'check' }, unique, h('span', {}, 'Remove duplicates')),
        h('button', { type: 'button', class: 'btn', onclick: run }, 'Extract'),
      ),
      note,
    ),
    panel(h('h2', {}, 'Found'), result),
    actions(
      h('button', { type: 'button', class: 'btn gh', onclick: () => {
        const rows = [['type', 'value']];
        for (const [key, item] of Object.entries(EXTRACTORS)) {
          if (!boxes[key].checked) continue;
          let found = (input.value.match(item.re) || []).filter(item.valid);
          if (unique.checked) { const s = new Set(); found = found.filter(v => { const k = v.toLowerCase(); if (s.has(k)) return false; s.add(k); return true; }); }
          found.forEach(v => rows.push([key.replace(/s$/, ''), v]));
        }
        if (rows.length === 1) { status(note, 'Nothing to export yet.', 'wa'); return; }
        downloadText(toCsv(rows), 'extracted-data.csv', 'text/csv;charset=utf-8');
        status(note, `Exported ${rows.length - 1} rows to extracted-data.csv.`, 'ok');
      } }, 'Download CSV'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; result.innerHTML = ''; status(note, '', 'plain'); } }, 'Clear'),
    ),
  );
}

/* ------------------------------------------------------------- render */

export function render(root, opts = {}) {
  tabbed(root, [
    { key: 'analyze', label: 'Analyze', build: buildAnalyze },
    { key: 'case', label: 'Case & slug', build: buildCase },
    { key: 'replace', label: 'Find & replace', build: buildReplace },
    { key: 'lines', label: 'Lines', build: buildLines },
    { key: 'lorem', label: 'Lorem ipsum', build: buildLorem },
    { key: 'extract', label: 'Extract data', build: buildExtract },
  ], opts.tab, { app: 'text-studio', label: 'Text tools' });
  return () => {};
}
