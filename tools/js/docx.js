/* docx.js — read .docx files and write Markdown out as a real .docx.
   The existing PDF Tools “Word to PDF” page only gives advice, so these are
   new capabilities rather than a second converter. */

import { h, status, dropzone, downloadBlob, downloadText, readTextFile, fmtBytes } from './core.js';
import { tabbed, copyText, fld } from './shared.js';
import { readDocx, writeDocx } from './shared3.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const row = (...kids) => h('div', { class: 'row wrap' }, ...kids);

/* ================================================================ extract */

function buildExtract(pane) {
  const note = msg();
  const summary = h('div', { class: 'stats' });
  const out = h('textarea', { rows: 16, readonly: true, spellcheck: 'false', placeholder: 'Text from the document appears here…' });
  const tablesHost = h('div');
  let doc = null;

  const show = () => {
    if (!doc) return;
    summary.innerHTML = '';
    summary.append(
      h('div', { class: 'stat' }, h('b', {}, String(doc.words.toLocaleString())), h('small', {}, 'Words')),
      h('div', { class: 'stat' }, h('b', {}, String(doc.paragraphs.length.toLocaleString())), h('small', {}, 'Paragraphs')),
      h('div', { class: 'stat' }, h('b', {}, String(doc.tables.length)), h('small', {}, 'Tables')),
      h('div', { class: 'stat' }, h('b', {}, String(doc.paragraphs.filter(p => p.heading).length)), h('small', {}, 'Headings')),
      h('div', { class: 'stat' }, h('b', {}, doc.chars.toLocaleString()), h('small', {}, 'Characters')),
    );
    out.value = doc.text;
    tablesHost.innerHTML = '';
    doc.tables.forEach((t, i) => {
      tablesHost.append(
        h('h4', {}, `Table ${i + 1} — ${t.length} rows × ${t[0]?.length || 0} columns`),
        h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
          h('tbody', {}, t.slice(0, 50).map(r => h('tr', {}, r.map(c => h('td', {}, c))))))),
      );
    });
    status(note, `Read ${doc.paragraphs.length} paragraphs and ${doc.tables.length} tables locally.`, 'ok');
  };

  const toMarkdown = () => {
    if (!doc) return '';
    return doc.paragraphs.map(p => {
      const t = p.text.trim();
      if (!t) return '';
      if (p.heading) return '#'.repeat(Math.min(6, p.heading)) + ' ' + t;
      return t;
    }).join('\n\n').replace(/\n{3,}/g, '\n\n');
  };

  pane.append(
    panel(
      h('h3', {}, 'DOCX text extractor'),
      dropzone({
        label: 'Choose a .docx file',
        hint: '.docx only · read on this device · formatting is not preserved',
        accept: '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        onFiles: async files => {
          try {
            status(note, 'Opening…', 'info');
            doc = await readDocx(files[0]);
            if (!doc.text.trim() && !doc.tables.length) { status(note, 'That document appears to be empty.', 'wa'); return; }
            show();
          } catch (e) { status(note, e.message || 'That file could not be read.', 'err'); }
        },
      }),
      note,
      h('p', { class: 'hint' }, 'Word stores text in word/document.xml. This reads paragraphs, headings, tables, tabs and line breaks — not images, headers/footers, footnotes, comments or exact fonts. Old .doc and .odt files must be saved as .docx first.'),
    ),
    summary,
    h('div', { class: 'grid2' },
      panel(h('h3', {}, 'Extracted text'), out,
        row(
          h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(out.value)) status(note, 'Copied.', 'ok'); } }, 'Copy'),
          h('button', { type: 'button', class: 'btn gh', onclick: () => { if (!doc) return; downloadText(out.value, 'document.txt'); } }, 'Download .txt'),
          h('button', { type: 'button', class: 'btn gh', onclick: () => { if (!doc) return; downloadText(toMarkdown(), 'document.md', 'text/markdown'); } }, 'Download .md'),
        )),
      panel(h('h3', {}, 'Tables'), tablesHost),
    ),
  );
}

/* ================================================================ markdown -> docx */

const SAMPLE = `# Project update

A short **summary** of the work, with *emphasis* and \`inline code\`.

## What changed

- Added the new dashboard
- Fixed the export bug
- Rewrote the onboarding copy

1. Review the draft
2. Send it to the client
3. Publish

> A quote from the client, kept short.

| Item | Owner | Status |
| --- | --- | --- |
| Design | Sita | Done |
| Build | Binjal | In progress |

\`\`\`
npm run build
\`\`\`

Read the [full notes](https://example.com/notes) for details.`;

function buildWriter(pane) {
  const note = msg();
  const input = h('textarea', { rows: 16, spellcheck: 'false', class: 'mono' });
  input.value = SAMPLE;
  const title = h('input', { type: 'text', value: 'Project update' });
  const info = h('p', { class: 'hint' });

  const generate = async () => {
    if (!input.value.trim()) { status(note, 'Write or paste some Markdown first.', 'wa'); return; }
    try {
      status(note, 'Building the .docx…', 'info');
      const blob = await writeDocx(input.value, title.value);
      info.textContent = `Generated ${fmtBytes(blob.size)} .docx with headings, lists, bold/italic, tables and code blocks.`;
      status(note, 'Ready. Download it and open it in Word, Google Docs or LibreOffice.', 'ok');
      downloadBlob(blob, (title.value.trim() || 'document').replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() + '.docx');
    } catch (e) {
      status(note, 'Could not build the document: ' + (e.message || e), 'err');
    }
  };

  pane.append(
    panel(
      h('h3', {}, 'Markdown → DOCX'),
      fld('Document title', title),
      fld('Markdown', input, 'Headings, bold, italic, code, lists, quotes and pipe tables'),
      row(
        h('button', { type: 'button', class: 'btn', onclick: generate }, 'Create .docx'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; status(note, '', 'plain'); info.textContent = ''; } }, 'Clear'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = SAMPLE; } }, 'Load example'),
      ),
      note,
      info,
    ),
    h('details', { class: 'formula' }, h('summary', {}, 'What the DOCX contains — and what it does not'),
      h('p', {}, 'The file is a real Office Open XML package: document.xml, styles, numbering and core properties. Headings map to Word Heading 1–4, bullets and numbers to real Word lists, pipe tables to a bordered table, and inline **bold**, *italic* and `code` to formatted runs.'),
      h('p', {}, 'It does not do page layout, images, footnotes, columns, custom fonts or a table of contents. For a pixel-perfect Word file, edit the downloaded document in Word.')),
    h('p', { class: 'hint' }, 'Everything is assembled in this page with the ZIP library already used by the PDF tools — there is no upload and no server.'),
  );
}

/* ================================================================ app */

export function render(host, ctx = {}) {
  tabbed(host, [
    { key: 'extract', label: 'DOCX extractor', build: buildExtract },
    { key: 'write', label: 'Markdown → DOCX', build: buildWriter },
  ], ctx.tab, { app: 'docx', label: 'Document sections' });
}
