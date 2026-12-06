/* text-diff.js — compare two texts line by line, with word-level highlighting.
   A trimmed LCS diff is used (common prefix/suffix removed first) so ordinary
   documents of a few thousand lines stay fast in a single browser tab. */

import { h, status, num, downloadText, readTextFile, debounce, fmtBytes } from './core.js';

const MAX_CHARS = 400000;
const MAX_LINES = 6000;
const DP_LIMIT = 4e6;                 // cells for the LCS table

export function render(root) {
  let a = '', b = '';
  let result = null;                  // { ops, stats }

  /* ---------------------------------------------------------------- inputs */

  const taA = h('textarea', { placeholder: 'Paste the ORIGINAL text…', 'aria-label': 'Original text', spellcheck: 'false', style: { minHeight: '170px' } });
  const taB = h('textarea', { placeholder: 'Paste the REVISED text…', 'aria-label': 'Revised text', spellcheck: 'false', style: { minHeight: '170px' } });
  const fileA = h('input', { type: 'file', accept: '.txt,.md,.csv,text/plain', hidden: true });
  const fileB = h('input', { type: 'file', accept: '.txt,.md,.csv,text/plain', hidden: true });

  const optCase = h('input', { type: 'checkbox' });
  const optSpace = h('input', { type: 'checkbox' });
  const optBlank = h('input', { type: 'checkbox' });

  const msg = h('p', { class: 'msg', hidden: true, role: 'status', 'aria-live': 'polite' });
  const diffOut = h('div');
  const statsBox = h('div', { hidden: true });
  const summary = h('p', { class: 'count', role: 'status', 'aria-live': 'polite' });

  /* ---------------------------------------------------------------- layout */

  root.append(
    h('div', { class: 'split',
      style: {} },
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '1. Original version'),
          h('div', { class: 'row', style: { marginBottom: '8px' } },
            h('button', { type: 'button', class: 'btn gh sm', onclick: () => fileA.click() }, 'Open .txt'),
            h('button', { type: 'button', class: 'btn gh sm', onclick: () => { taA.value = ''; taB.value = ''; run(true); } }, 'Clear both'),
          ),
          taA, fileA,
        ),
        h('div', { class: 'panel' },
          h('h2', {}, '2. Revised version'),
          h('div', { class: 'row', style: { marginBottom: '8px' } },
            h('button', { type: 'button', class: 'btn gh sm', onclick: () => fileB.click() }, 'Open .txt'),
            h('button', { type: 'button', class: 'btn gh sm', onclick: loadSample }, 'Load sample'),
          ),
          taB, fileB,
        ),
        h('div', { class: 'panel' },
          h('h2', {}, '3. Options'),
          h('label', { class: 'check' }, optCase, h('span', {}, 'Ignore capitalisation')),
          h('label', { class: 'check' }, optSpace, h('span', {}, 'Ignore extra spaces')),
          h('label', { class: 'check' }, optBlank, h('span', {}, 'Ignore blank lines')),
          h('p', { class: 'hint' }, 'Comparison runs as you type. Nothing is uploaded.'),
        ),
      ),
      h('div', {},
        h('div', { class: 'panel' },
          h('h2', {}, '4. Differences'),
          summary, statsBox, msg,
          diffOut,
          h('div', { class: 'row', style: { marginTop: '12px' } },
            h('button', { type: 'button', class: 'btn', onclick: saveHtml }, 'Download HTML report'),
            h('button', { type: 'button', class: 'btn gh', onclick: saveDiff }, 'Download .diff'),
          ),
        ),
      ),
    ),
  );

  fileA.addEventListener('change', () => loadFile(fileA, taA));
  fileB.addEventListener('change', () => loadFile(fileB, taB));

  async function loadFile(input, target) {
    const f = input.files && input.files[0];
    input.value = '';
    if (!f) return;
    try {
      target.value = await readTextFile(f, MAX_CHARS * 2);
      run(true);
    } catch (e) { status(msg, e.message || String(e), 'err'); }
  }

  function loadSample() {
    taA.value = `Invoice #1042\nClient: Asha Sharma\nDue date: 12 Dec 2026\n\nItems\n1. Design work — 4 hours — NPR 8,000\n2. Hosting — 1 year — NPR 6,500\n\nTotal: NPR 14,500\nPayment terms: 15 days`;
    taB.value = `Invoice #1042\nClient: Asha Sharma\nDue date: 19 Dec 2026\n\nItems\n1. Design work — 6 hours — NPR 12,000\n2. Hosting — 1 year — NPR 6,500\n3. Support retainer — NPR 3,000\n\nTotal: NPR 21,500\nPayment terms: 15 days\nNote: please quote the invoice number with the transfer.`;
    run(true);
  }

  /* ---------------------------------------------------------------- diff core */

  const keyOf = line => {
    let s = line;
    if (optSpace.checked) s = s.replace(/[ \t]+/g, ' ').trim();
    if (optCase.checked) s = s.toLowerCase();
    return s;
  };

  function splitLines(text) {
    return String(text).replace(/\r\n?/g, '\n').split('\n');
  }

  function lcsOps(A, B) {
    /* returns [{t:'ctx'|'del'|'add', text, aIdx?, bIdx?}] using keys in A/B */
    const n = A.length, m = B.length;
    if (!n) return B.map(x => ({ t: 'add', text: x.text, b: x.n }));
    if (!m) return A.map(x => ({ t: 'del', text: x.text, a: x.n }));
    if (n * m > DP_LIMIT) {
      /* Too big for a full table: keep it honest and simple. */
      return A.map(x => ({ t: 'del', text: x.text, a: x.n }))
        .concat(B.map(x => ({ t: 'add', text: x.text, b: x.n })));
    }
    const w = m + 1;
    const dp = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = A[i].k === B[j].k
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    const ops = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i].k === B[j].k) { ops.push({ t: 'ctx', text: A[i].text, a: A[i].n, b: B[j].n }); i++; j++; }
      else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { ops.push({ t: 'del', text: A[i].text, a: A[i].n }); i++; }
      else { ops.push({ t: 'add', text: B[j].text, b: B[j].n }); j++; }
    }
    while (i < n) { ops.push({ t: 'del', text: A[i].text, a: A[i].n }); i++; }
    while (j < m) { ops.push({ t: 'add', text: B[j].text, b: B[j].n }); j++; }
    return ops;
  }

  /* word-level detail for a replaced block */
  function tokenize(line) {
    return String(line).match(/\s+|[\w\u0900-\u097F]+|[^\s\w]/g) || [];
  }

  function wordDiff(oldLine, newLine) {
    const A = tokenize(oldLine), B = tokenize(newLine);
    if (A.length * B.length > 40000) {
      return { oldHtml: esc(oldLine), newHtml: esc(newLine) };
    }
    const n = A.length, m = B.length, w = m + 1;
    const dp = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * w + j] = A[i] === B[j] ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
      }
    }
    const del = [], add = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { del.push(esc(A[i])); add.push(esc(B[j])); i++; j++; }
      else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) { del.push('<del>' + esc(A[i]) + '</del>'); i++; }
      else { add.push('<ins>' + esc(B[j]) + '</ins>'); j++; }
    }
    while (i < n) del.push('<del>' + esc(A[i++]) + '</del>');
    while (j < m) add.push('<ins>' + esc(B[j++]) + '</ins>');
    return { oldHtml: del.join(''), newHtml: add.join('') };
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  /* ---------------------------------------------------------------- run */

  function run(notify) {
    a = taA.value; b = taB.value;
    statsBox.hidden = true;
    if (!a.trim() && !b.trim()) {
      result = null;
      diffOut.innerHTML = '';
      summary.textContent = 'Paste two versions to compare.';
      if (notify) status(msg, 'Add the original and the revised text first.', 'wa');
      return;
    }
    if (a.length > MAX_CHARS || b.length > MAX_CHARS) {
      status(msg, `Each text is limited to ${num(MAX_CHARS, 0)} characters.`, 'err');
      return;
    }
    status(msg, '', 'plain');

    let linesA = splitLines(a).map((text, i) => ({ text, n: i + 1, k: keyOf(text) }));
    let linesB = splitLines(b).map((text, i) => ({ text, n: i + 1, k: keyOf(text) }));
    if (optBlank.checked) {
      linesA = linesA.filter(x => x.k.trim() !== '');
      linesB = linesB.filter(x => x.k.trim() !== '');
    }
    if (linesA.length > MAX_LINES || linesB.length > MAX_LINES) {
      status(msg, `Each text is limited to ${num(MAX_LINES, 0)} lines.`, 'err');
      return;
    }

    /* trim equal head and tail before the LCS to keep it quick */
    let start = 0;
    while (start < linesA.length && start < linesB.length && linesA[start].k === linesB[start].k) start++;
    let endA = linesA.length, endB = linesB.length;
    while (endA > start && endB > start && linesA[endA - 1].k === linesB[endB - 1].k) { endA--; endB--; }

    const head = linesA.slice(0, start).map(x => ({ t: 'ctx', text: x.text, a: x.n, b: x.n }));
    const mid = lcsOps(linesA.slice(start, endA), linesB.slice(start, endB));
    const tail = linesA.slice(endA).map((x, i) => ({ t: 'ctx', text: x.text, a: x.n, b: linesB[endB + i].n }));
    const ops = head.concat(mid, tail);

    const stats = { added: 0, removed: 0, same: 0 };
    ops.forEach(o => { if (o.t === 'add') stats.added++; else if (o.t === 'del') stats.removed++; else stats.same++; });
    result = { ops, stats };
    renderDiff();
    if (notify) status(msg, '', 'plain');
  }

  /* ---------------------------------------------------------------- render */

  function pairBlocks(ops) {
    /* consecutive del/add runs become one block so words can be highlighted */
    const out = [];
    for (let i = 0; i < ops.length;) {
      if (ops[i].t === 'ctx') { out.push({ kind: 'ctx', op: ops[i] }); i++; continue; }
      const dels = [], adds = [];
      while (i < ops.length && ops[i].t === 'del') dels.push(ops[i++]);
      while (i < ops.length && ops[i].t === 'add') adds.push(ops[i++]);
      out.push({ kind: 'change', dels, adds });
    }
    return out;
  }

  function renderDiff() {
    diffOut.innerHTML = '';
    if (!result) return;
    const { ops, stats } = result;

    summary.textContent = stats.added + stats.removed === 0
      ? 'The two versions are identical under the current options.'
      : `${num(stats.added, 0)} line(s) added · ${num(stats.removed, 0)} removed · ${num(stats.same, 0)} unchanged`;
    statsBox.hidden = false;
    statsBox.innerHTML = '';
    statsBox.append(h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', {}, num(stats.added, 0)), h('small', {}, 'Added')),
      h('div', { class: 'stat' }, h('b', {}, num(stats.removed, 0)), h('small', {}, 'Removed')),
      h('div', { class: 'stat' }, h('b', {}, num(stats.same, 0)), h('small', {}, 'Unchanged')),
    ));

    const table = h('table', {}, h('tbody', {}));
    const tbody = table.querySelector('tbody');
    pairBlocks(ops).forEach(block => {
      if (block.kind === 'ctx') {
        tbody.append(row('ctx', block.op.a, block.op.b, el(block.op.text), ''));
        return;
      }
      const pairs = Math.max(block.dels.length, block.adds.length);
      for (let k = 0; k < pairs; k++) {
        const d = block.dels[k], ad = block.adds[k];
        if (d && ad) {
          const w = wordDiff(d.text, ad.text);
          tbody.append(row('del', d.a, '', w.oldHtml, '−'));
          tbody.append(row('add', '', ad.b, w.newHtml, '+'));
        } else if (d) {
          tbody.append(row('del', d.a, '', el(d.text), '−'));
        } else {
          tbody.append(row('add', '', ad.b, el(ad.text), '+'));
        }
      }
    });

    if (!ops.length) {
      diffOut.append(h('p', { class: 'hint' }, 'Both versions are empty after the current options.'));
      return;
    }
    diffOut.append(h('div', { class: 'diff' }, table));
  }

  function el(text) { return esc(text) || '&nbsp;'; }

  function row(kind, oldN, newN, html, sign) {
    return h('tr', { class: kind },
      h('td', { class: 'ln' }, oldN != null ? String(oldN) : ''),
      h('td', { class: 'ln' }, newN != null ? String(newN) : ''),
      h('td', { class: 'sg' }, sign || ' '),
      h('td', { class: 'tx', html: html }),
    );
  }

  /* ---------------------------------------------------------------- exports */

  function saveDiff() {
    if (!result) return status(msg, 'Compare two texts first.', 'wa');
    const ops = result.ops;
    const lines = ['--- original', '+++ revised'];
    const CONTEXT = 3;

    /* indices of every changed line, grouped so nearby changes share a hunk */
    const changed = [];
    ops.forEach((o, i) => { if (o.t !== 'ctx') changed.push(i); });
    if (!changed.length) {
      return status(msg, 'The two versions are identical, so there is nothing to put in a .diff file.', 'wa');
    }
    const groups = [];
    let gs = changed[0], ge = changed[0];
    for (let k = 1; k < changed.length; k++) {
      if (changed[k] - ge <= CONTEXT * 2) { ge = changed[k]; }
      else { groups.push([gs, ge]); gs = changed[k]; ge = changed[k]; }
    }
    groups.push([gs, ge]);

    /* line numbers before the first op */
    const aBefore = new Array(ops.length).fill(0);
    const bBefore = new Array(ops.length).fill(0);
    let aN = 0, bN = 0;
    ops.forEach((o, i) => {
      aBefore[i] = aN;
      bBefore[i] = bN;
      if (o.t !== 'add') aN++;
      if (o.t !== 'del') bN++;
    });

    groups.forEach(([start, end]) => {
      const from = Math.max(0, start - CONTEXT);
      const to = Math.min(ops.length - 1, end + CONTEXT);
      const slice = ops.slice(from, to + 1);
      const aStart = aBefore[from] + 1;
      const bStart = bBefore[from] + 1;
      const aLen = slice.filter(o => o.t !== 'add').length;
      const bLen = slice.filter(o => o.t !== 'del').length;
      lines.push(`@@ -${aStart},${aLen} +${bStart},${bLen} @@`);
      slice.forEach(o => lines.push((o.t === 'add' ? '+' : o.t === 'del' ? '-' : ' ') + o.text));
    });

    downloadText(lines.join('\n'), 'text-comparison.diff', 'text/plain;charset=utf-8');
    status(msg, 'Unified .diff downloaded — it opens in any diff or code tool.', 'ok');
  }

  function saveHtml() {
    if (!result) return status(msg, 'Compare two texts first.', 'wa');
    const rows = pairBlocks(result.ops).map(block => {
      if (block.kind === 'ctx') return '<tr class="ctx"><td class="ln">' + block.op.a + '</td><td class="ln">' + block.op.b + '</td><td class="sg"> </td><td class="tx">' + (el(block.op.text)) + '</td></tr>';
      let html = '';
      const pairs = Math.max(block.dels.length, block.adds.length);
      for (let k = 0; k < pairs; k++) {
        const d = block.dels[k], ad = block.adds[k];
        if (d && ad) {
          const w = wordDiff(d.text, ad.text);
          html += '<tr class="del"><td class="ln">' + d.a + '</td><td class="ln"></td><td class="sg">−</td><td class="tx">' + w.oldHtml + '</td></tr>';
          html += '<tr class="add"><td class="ln"></td><td class="ln">' + ad.b + '</td><td class="sg">+</td><td class="tx">' + w.newHtml + '</td></tr>';
        } else if (d) {
          html += '<tr class="del"><td class="ln">' + d.a + '</td><td class="ln"></td><td class="sg">−</td><td class="tx">' + el(d.text) + '</td></tr>';
        } else {
          html += '<tr class="add"><td class="ln"></td><td class="ln">' + ad.b + '</td><td class="sg">+</td><td class="tx">' + el(ad.text) + '</td></tr>';
        }
      }
      return html;
    }).join('\n');

    const s = result.stats;
    const doc = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Text comparison</title>
<style>
body{font:13px/1.5 "Segoe UI",system-ui,sans-serif;margin:24px;color:#111;background:#fff}
h1{font-size:19px;margin:0 0 4px}p.meta{color:#555;margin:0 0 16px;font-size:12px}
table{width:100%;border-collapse:collapse;font-family:Consolas,monospace;font-size:12px}
td{padding:2px 8px;vertical-align:top;white-space:pre-wrap;word-break:break-word;border-bottom:1px solid #eee}
td.ln{width:1%;min-width:38px;text-align:right;color:#777;background:#f7f7f7;user-select:none}
td.sg{width:1%;color:#888}
tr.add td.tx{background:#e9f8ec}tr.del td.tx{background:#fdeaea}
tr.add td.sg{color:#127a2c}tr.del td.sg{color:#b02020}
ins{background:#b9efc6;text-decoration:none}del{background:#f8c9c9;text-decoration:none}
</style></head><body>
<h1>Text comparison</h1>
<p class="meta">${new Date().toLocaleString()} · ${s.added} added · ${s.removed} removed · ${s.same} unchanged. Generated locally in the browser.</p>
<table><tbody>${rows}</tbody></table>
</body></html>`;
    downloadText(doc, 'text-comparison.html', 'text/html;charset=utf-8');
    status(msg, `HTML report downloaded (${fmtBytes(doc.length)}). It opens in any browser and prints cleanly.`, 'ok');
  }

  const live = debounce(() => run(false), 260);
  taA.addEventListener('input', live);
  taB.addEventListener('input', live);
  [optCase, optSpace, optBlank].forEach(el => el.addEventListener('change', () => run(true)));

  summary.textContent = 'Paste two versions to compare.';
  window.scrollTo(0, 0);

  return () => { /* no timers outside the debounce */ };
}
