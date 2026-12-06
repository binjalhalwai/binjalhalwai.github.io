/* document-toolkit.js — text PDF, Markdown preview and Markdown tables. */

import { h, status, downloadText, downloadBlob, fmtBytes, safeName, debounce } from './core.js';
import { tabbed, copyText, fld, markdownToHtml, parseDelimited, detectDelimiter, textToPdf } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const area = (placeholder, rows = 10, readonly = false) =>
  h('textarea', { rows, placeholder, spellcheck: 'false', readonly }, '');
const actions = (...kids) => h('div', { class: 'row' }, ...kids);

/* ------------------------------------------------------------- text → pdf */

const SAMPLE = `Work notes

A short document made in the browser. Line breaks are kept, long lines wrap to the page width, and every page gets a page number.

1. Type or paste your text on the left.
2. Pick a page size, margin and font.
3. Download the PDF. Nothing is uploaded anywhere.

The PDF uses the standard PDF fonts, so it stays small and opens in every reader.`;

function buildTextPdf(pane) {
  const note = msg();
  const text = area('Paste the text for your PDF…', 13);
  text.value = SAMPLE;
  const title = h('input', { type: 'text', placeholder: 'Document title (optional)', maxlength: '160' });
  const pageSize = h('select', {}, h('option', { value: 'a4' }, 'A4 (210 × 297 mm)'), h('option', { value: 'letter' }, 'US Letter'));
  const font = h('select', {},
    h('option', { value: 'helvetica' }, 'Helvetica / Arial'), h('option', { value: 'times' }, 'Times'),
    h('option', { value: 'courier' }, 'Courier'));
  const fontSize = h('input', { type: 'number', min: '7', max: '28', value: '11' });
  const lineHeight = h('input', { type: 'number', min: '1', max: '2.5', step: '0.05', value: '1.45' });
  const margin = h('input', { type: 'number', min: '24', max: '120', value: '56' });
  const numbers = h('input', { type: 'checkbox', checked: true });
  const info = h('div', { class: 'stats' });
  const warn = h('p', { class: 'msg wa', hidden: true });

  const fileInput = h('input', { type: 'file', accept: '.txt,.md,text/plain', hidden: true });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) { status(note, 'Text files over 4 MB are too large for this tool.', 'err'); return; }
    text.value = await f.text();
    title.value = f.name.replace(/\.[^.]+$/, '').slice(0, 160);
    update();
    status(note, `Loaded ${f.name}.`, 'ok');
    fileInput.value = '';
  });

  const nonLatin = () => {
    let n = 0;
    for (const ch of text.value) { const c = ch.codePointAt(0); if (c > 255 || (c > 126 && c < 160)) n++; }
    return n;
  };

  const update = () => {
    const chars = text.value.length;
    const words = text.value.trim() ? text.value.trim().split(/\s+/).length : 0;
    info.innerHTML = '';
    info.append(
      h('div', { class: 'stat' }, h('b', {}, words.toLocaleString()), h('small', {}, 'Words')),
      h('div', { class: 'stat' }, h('b', {}, chars.toLocaleString()), h('small', {}, 'Characters')),
      h('div', { class: 'stat' }, h('b', {}, String(text.value.split('\n').length)), h('small', {}, 'Lines')),
    );
    const bad = nonLatin();
    warn.hidden = !bad;
    if (bad) warn.textContent = `${bad.toLocaleString()} character${bad === 1 ? '' : 's'} (Nepali, Devanagari, emoji or other non-Latin script) cannot be drawn with the standard PDF fonts and will appear as “?”. Use the browser’s Print → Save as PDF for those documents.`;
  };
  text.addEventListener('input', debounce(update, 200));
  update();

  const generate = () => {
    if (!text.value.trim()) { status(note, 'Add some text first.', 'wa'); text.focus(); return; }
    try {
      const res = textToPdf({
        text: text.value, pageSize: pageSize.value, margin: +margin.value, fontSize: +fontSize.value,
        lineHeight: +lineHeight.value, font: font.value, title: title.value.trim(), pageNumbers: numbers.checked,
      });
      const blob = new Blob([res.bytes], { type: 'application/pdf' });
      downloadBlob(blob, safeName(title.value.trim() || 'document', 'pdf'));
      status(note, `PDF ready · ${res.pages} page${res.pages === 1 ? '' : 's'} · ${fmtBytes(blob.size)}${res.replaced ? ` · ${res.replaced} characters replaced` : ''}.`, 'ok');
    } catch (e) {
      console.error(e);
      status(note, 'Could not build the PDF: ' + (e.message || e), 'err');
    }
  };

  pane.append(
    panel(
      h('div', { class: 'row between' },
        h('p', { class: 'hint' }, 'Text stays in this tab. The PDF is generated in the browser.'),
        h('button', { type: 'button', class: 'btn sm gh', onclick: () => fileInput.click() }, 'Open .txt file'),
      ),
      fileInput,
      text,
      info,
      warn,
    ),
    panel(
      h('h2', {}, 'Layout'),
      h('div', { class: 'row' }, fld('Page size', pageSize), fld('Font', font)),
      h('div', { class: 'row' }, fld('Font size (pt)', fontSize), fld('Line height', lineHeight), fld('Margin (pt)', margin)),
      h('div', { class: 'row' },
        fld('Title', title),
        h('label', { class: 'check' }, numbers, h('span', {}, 'Page numbers'))),
      actions(h('button', { type: 'button', class: 'btn', onclick: generate }, 'Generate & download PDF')),
      note,
    ),
  );
}

/* ------------------------------------------------------------- markdown */

const MD_SAMPLE = `# Project notes

A **Markdown** editor with a live preview. Everything is rendered locally.

## What works

- Headings, **bold**, *italic* and ~~strikethrough~~
- Lists, quotes and \`inline code\`
- Links such as [example](https://example.com)
- Tables:

| Item | Qty | Price |
|:-----|:---:|------:|
| Notebook | 2 | 250 |
| Pen | 10 | 20 |

> Nothing you type leaves the browser.

\`\`\`js
const total = 2 * 250 + 10 * 20;
\`\`\`
`;

const wrapSelection = (ta, before, after = '') => {
  const start = ta.selectionStart, end = ta.selectionEnd;
  const value = ta.value;
  const selected = value.slice(start, end) || 'text';
  ta.value = value.slice(0, start) + before + selected + after + value.slice(end);
  ta.focus();
  ta.setSelectionRange(start + before.length, start + before.length + selected.length);
  ta.dispatchEvent(new Event('input'));
};

const prefixLines = (ta, prefix) => {
  const start = ta.selectionStart, end = ta.selectionEnd;
  const value = ta.value;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const block = value.slice(lineStart, end || start);
  const next = block.split('\n').map(l => prefix + l).join('\n');
  ta.value = value.slice(0, lineStart) + next + value.slice(end || start);
  ta.focus();
  ta.dispatchEvent(new Event('input'));
};

const HTML_STYLE = `:root{color-scheme:light dark}
body{max-width:46rem;margin:2.5rem auto;padding:0 1.1rem;font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1b1d17;background:#fff}
h1,h2,h3{line-height:1.25;margin:1.8em 0 .5em}
h1{font-size:2rem;border-bottom:1px solid #e3e5da;padding-bottom:.3em}
code{background:#f2f4ea;padding:.15em .35em;border-radius:4px;font-size:.9em}
pre{background:#f2f4ea;padding:1rem;border-radius:8px;overflow:auto}
pre code{background:none;padding:0}
blockquote{margin:1.2em 0;padding:.4em 1em;border-left:3px solid #a3b565;color:#4b5040}
table{border-collapse:collapse;width:100%;margin:1.2em 0}
th,td{border:1px solid #dfe1d6;padding:.5em .7em;text-align:left}
th{background:#f6f7f0}
img{max-width:100%}
hr{border:none;border-top:1px solid #e3e5da;margin:2em 0}
a{color:#4d6b2a}`;

function buildMarkdown(pane) {
  const note = msg();
  const input = area('Write Markdown here…', 16);
  input.value = MD_SAMPLE;
  const preview = h('div', { class: 'md-body' });
  const htmlOut = h('textarea', { rows: '8', readonly: true, spellcheck: 'false', hidden: true, 'aria-label': 'Generated HTML' });
  const showHtml = h('input', { type: 'checkbox' });

  const render = () => { preview.innerHTML = markdownToHtml(input.value); htmlOut.value = preview.innerHTML; };
  input.addEventListener('input', debounce(render, 150));
  showHtml.addEventListener('change', () => { htmlOut.hidden = !showHtml.checked; });
  render();

  const tool = (label, title, fn) => h('button', { type: 'button', class: 'btn gh sm', title, onclick: fn }, label);

  pane.append(
    panel(
      h('div', { class: 'row between' },
        h('div', { class: 'row' },
          tool('B', 'Bold', () => wrapSelection(input, '**', '**')),
          tool('I', 'Italic', () => wrapSelection(input, '*', '*')),
          tool('H2', 'Heading', () => prefixLines(input, '## ')),
          tool('•', 'Bullet list', () => prefixLines(input, '- ')),
          tool('1.', 'Numbered list', () => prefixLines(input, '1. ')),
          tool('</>', 'Code block', () => wrapSelection(input, '\n```\n', '\n```\n')),
          tool('Link', 'Link', () => wrapSelection(input, '[', '](https://)')),
        ),
        h('label', { class: 'check' }, showHtml, h('span', {}, 'Show HTML')),
      ),
      note,
    ),
    h('div', { class: 'split md-split' },
      panel(h('label', { for: 'mdIn' }, 'Markdown'), input,
        actions(
          h('button', { type: 'button', class: 'btn gh', onclick: () => {
            downloadText(input.value, 'notes.md', 'text/markdown;charset=utf-8'); status(note, 'Downloaded notes.md.', 'ok');
          } }, 'Download .md'),
          h('button', { type: 'button', class: 'btn gh', onclick: async () => {
            status(note, (await copyText(input.value)) ? 'Markdown copied.' : 'Copy failed.', 'ok');
          } }, 'Copy Markdown'),
        )),
      panel(h('label', {}, 'Preview'), preview,
        actions(
          h('button', { type: 'button', class: 'btn', onclick: () => {
            const html = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>${(input.value.match(/^#\s+(.+)$/m) || [, 'Document'])[1].replace(/[<>]/g, '')}</title>\n<style>${HTML_STYLE}</style>\n</head>\n<body>\n${markdownToHtml(input.value)}\n</body>\n</html>\n`;
            downloadText(html, 'document.html', 'text/html;charset=utf-8');
            status(note, 'Downloaded a standalone document.html.', 'ok');
          } }, 'Download HTML'),
          h('button', { type: 'button', class: 'btn gh', onclick: async () => {
            status(note, (await copyText(preview.innerHTML)) ? 'HTML copied.' : 'Copy failed.', 'ok');
          } }, 'Copy HTML'),
        )),
    ),
    panel(h('h3', {}, 'Generated HTML'), htmlOut),
  );
  input.id = 'mdIn';
}

/* ------------------------------------------------------------- md table */

function buildTable(pane) {
  const note = msg();
  const src = area('Paste CSV, TSV or pipe-separated data — the first row becomes the header.', 8);
  src.value = 'Name,Role,City\nAsha,Designer,Pokhara\nBikash,Developer,Kathmandu\nSita,Analyst,Biratnagar';
  const out = area('', 10, true);
  const header = h('input', { type: 'checkbox', checked: true });
  const alignRow = h('div', { class: 'row alignRow' });
  let aligns = [];

  const build = () => {
    const raw = src.value.trim();
    if (!raw) { out.value = ''; alignRow.innerHTML = ''; status(note, 'Paste some rows first.', 'wa'); return; }
    const delim = raw.includes('\t') ? '\t' : raw.includes('|') && !raw.includes(',') ? '|' : detectDelimiter(raw);
    const rows = parseDelimited(raw, delim).filter(r => r.some(c => String(c).trim() !== ''));
    if (!rows.length) { out.value = ''; status(note, 'No rows found.', 'wa'); return; }
    const cols = Math.max(...rows.map(r => r.length));
    while (aligns.length < cols) aligns.push('left');
    aligns = aligns.slice(0, cols);

    const cell = v => String(v ?? '').trim().replace(/\|/g, '\\|').replace(/\n/g, ' ');
    const widths = Array.from({ length: cols }, (_, c) => Math.max(3, ...rows.map(r => cell(r[c]).length)));
    const pad = (v, c) => {
      const s = cell(v);
      if (aligns[c] === 'right') return s.padStart(widths[c]);
      if (aligns[c] === 'center') return s.padStart(Math.floor((widths[c] + s.length) / 2)).padEnd(widths[c]);
      return s.padEnd(widths[c]);
    };
    const line = r => '| ' + Array.from({ length: cols }, (_, c) => pad(r[c], c)).join(' | ') + ' |';
    const sep = '| ' + aligns.map((a, c) => {
      const w = Math.max(3, widths[c]);
      if (a === 'center') return ':' + '-'.repeat(Math.max(1, w - 2)) + ':';
      if (a === 'right') return '-'.repeat(Math.max(2, w - 1)) + ':';
      return '-'.repeat(w);
    }).join(' | ') + ' |';

    const body = header.checked ? rows.slice(1) : rows;
    out.value = [line(rows[0]), sep, ...body.map(line)].join('\n');
    status(note, `${body.length} data row${body.length === 1 ? '' : 's'} · ${cols} column${cols === 1 ? '' : 's'}.`, 'ok');

    alignRow.innerHTML = '';
    Array.from({ length: cols }, (_, c) => {
      const sel = h('select', { 'aria-label': `Alignment for column ${c + 1}` },
        h('option', { value: 'left' }, 'Left'), h('option', { value: 'center' }, 'Center'), h('option', { value: 'right' }, 'Right'));
      sel.value = aligns[c];
      sel.addEventListener('change', () => { aligns[c] = sel.value; build(); });
      return h('div', { class: 'field' }, h('label', {}, `Col ${c + 1}`), sel);
    }).forEach(n => alignRow.append(n));
  };

  src.addEventListener('input', debounce(build, 200));
  header.addEventListener('change', build);

  pane.append(
    panel(h('label', { for: 'mdTableIn' }, 'Data'), src, h('div', { class: 'row' },
      h('label', { class: 'check' }, header, h('span', {}, 'First row is the header')), note)),
    panel(h('h3', {}, 'Column alignment'), alignRow),
    panel(h('label', { for: 'mdTableOut' }, 'Markdown table'), out, actions(
      h('button', { type: 'button', class: 'btn', onclick: async () => {
        if (!out.value) build();
        status(note, (await copyText(out.value)) ? 'Markdown table copied.' : 'Copy failed.', 'ok');
      } }, 'Copy table'),
      h('button', { type: 'button', class: 'btn gh', onclick: () => {
        if (!out.value) build();
        downloadText(out.value, 'table.md', 'text/markdown;charset=utf-8');
        status(note, 'Downloaded table.md.', 'ok');
      } }, 'Download .md'),
    )),
  );
  src.id = 'mdTableIn'; out.id = 'mdTableOut';
  build();
}

/* ------------------------------------------------------------- render */

export function render(root, opts = {}) {
  tabbed(root, [
    { key: 'text-to-pdf', label: 'Text → PDF', build: buildTextPdf },
    { key: 'markdown', label: 'Markdown', build: buildMarkdown },
    { key: 'table', label: 'Markdown table', build: buildTable },
  ], opts.tab, { app: 'document-toolkit', label: 'Document tools' });
  return () => {};
}
