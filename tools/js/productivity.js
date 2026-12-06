/* productivity.js — Kanban board, habit tracker, day planner and a weighted
   decision matrix. Boards are saved in this browser only (localStorage),
   never uploaded; every tab has an explicit clear button. */

import { h, status, downloadText, askText } from './core.js';
import { tabbed, fld } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const row = (...kids) => h('div', { class: 'row wrap' }, ...kids);

const load = (key, fallback) => {
  try {
    const raw = localStorage.getItem('wt3_' + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
};
const save = (key, value) => {
  try { localStorage.setItem('wt3_' + key, JSON.stringify(value)); return true; }
  catch (e) { return false; }
};
const uid = () => Math.random().toString(36).slice(2, 9);
const todayISO = () => new Date().toISOString().slice(0, 10);

/* ================================================================ kanban */

const COLUMNS = [['todo', 'To do'], ['doing', 'In progress'], ['done', 'Done']];

function buildKanban(pane) {
  const note = msg();
  const board = h('div', { class: 'kanban' });
  let cards = load('kanban', [
    { id: uid(), text: 'Draft the client proposal', col: 'todo' },
    { id: uid(), text: 'Review the NEPSE calculator formulas', col: 'doing' },
  ]);
  const persist = () => { if (!save('kanban', cards)) status(note, 'This browser blocked local storage — changes are not saved.', 'wa'); };

  const draw = () => {
    board.innerHTML = '';
    COLUMNS.forEach(([key, label]) => {
      const list = h('div', { class: 'kcol', 'data-col': key });
      const head = h('div', { class: 'khead' }, h('b', {}, label), h('span', { class: 'kcount' }, String(cards.filter(c => c.col === key).length)));
      const body = h('div', { class: 'kbody' });
      cards.filter(c => c.col === key).forEach(card => {
        const el = h('div', { class: 'kcard', draggable: 'true', 'data-id': card.id },
          h('span', { class: 'ktext' }, card.text),
          h('div', { class: 'kacts' },
            key !== 'todo' ? h('button', { type: 'button', class: 'btn gh sm', title: 'Move left', onclick: () => move(card.id, -1) }, '←') : null,
            key !== 'done' ? h('button', { type: 'button', class: 'btn gh sm', title: 'Move right', onclick: () => move(card.id, 1) }, '→') : null,
            h('button', { type: 'button', class: 'btn gh sm', title: 'Edit card', onclick: async () => {
              const v = await askText({ title: 'Edit card', label: 'Card text', value: card.text, ok: 'Save' });
              if (v != null && v.trim()) { card.text = v.trim(); persist(); draw(); }
            } }, '✎'),
            h('button', { type: 'button', class: 'btn gh sm', title: 'Delete card', onclick: () => { cards = cards.filter(c => c.id !== card.id); persist(); draw(); } }, '✕'),
          ));
        el.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', card.id); e.dataTransfer.effectAllowed = 'move'; el.classList.add('dragging'); });
        el.addEventListener('dragend', () => el.classList.remove('dragging'));
        body.append(el);
      });
      body.addEventListener('dragover', e => { e.preventDefault(); body.classList.add('over'); });
      body.addEventListener('dragleave', () => body.classList.remove('over'));
      body.addEventListener('drop', e => {
        e.preventDefault(); body.classList.remove('over');
        const id = e.dataTransfer.getData('text/plain');
        const card = cards.find(c => c.id === id);
        if (card) { card.col = key; persist(); draw(); }
      });
      const add = h('button', { type: 'button', class: 'btn gh sm kadd', onclick: async () => {
        const v = await askText({ title: 'New card', label: 'What needs doing?', placeholder: 'e.g. Call the accountant', ok: 'Add card' });
        if (v != null && v.trim()) { cards.push({ id: uid(), text: v.trim(), col: key }); persist(); draw(); }
      } }, '+ Add card');
      list.append(head, body, add);
      board.append(list);
    });
  };

  const move = (id, dir) => {
    const card = cards.find(c => c.id === id);
    if (!card) return;
    const idx = COLUMNS.findIndex(([k]) => k === card.col);
    const next = Math.max(0, Math.min(COLUMNS.length - 1, idx + dir));
    card.col = COLUMNS[next][0];
    persist(); draw();
  };

  pane.append(
    panel(
      h('h3', {}, 'Kanban board'),
      h('p', { class: 'hint' }, 'Drag cards between columns, or use the arrow buttons on touch screens. Three fixed columns keep the board simple; every change is saved in this browser.'),
      row(
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          downloadText(JSON.stringify(cards, null, 2), 'kanban.json', 'application/json');
        } }, 'Export JSON'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => {
          const v = await askText({ title: 'Import board', label: 'Paste the exported JSON', placeholder: '[{"text":"…","col":"todo"}]', ok: 'Import' });
          if (!v) return;
          try {
            const list = JSON.parse(v);
            if (!Array.isArray(list)) throw new Error('Expected a JSON array.');
            cards = list.filter(c => c && c.text).map(c => ({ id: uid(), text: String(c.text), col: COLUMNS.some(([k]) => k === c.col) ? c.col : 'todo' }));
            persist(); draw();
            status(note, `Imported ${cards.length} cards.`, 'ok');
          } catch (e) { status(note, 'Could not import: ' + e.message, 'err'); }
        } }, 'Import JSON'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          if (!confirm('Clear every card on this board?')) return;
          cards = []; persist(); draw();
        } }, 'Clear board'),
      ),
      note,
    ),
    board,
  );
  draw();
}

/* ================================================================ habits */

function lastDays(n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    out.push(d);
  }
  return out;
}

function buildHabits(pane) {
  const note = msg();
  const host = h('div');
  const days = lastDays(7);
  let habits = load('habits', [
    { id: uid(), name: 'Walk 30 minutes', days: {} },
    { id: uid(), name: 'Read 10 pages', days: {} },
  ]);
  const persist = () => { if (!save('habits', habits)) status(note, 'Local storage is blocked; ticks are not saved.', 'wa'); };

  const streak = habit => {
    let n = 0;
    const d = new Date();
    for (;;) {
      const key = d.toISOString().slice(0, 10);
      if (habit.days[key]) { n++; d.setDate(d.getDate() - 1); }
      else if (key === todayISO()) { d.setDate(d.getDate() - 1); } // today not done yet doesn't break the streak
      else break;
    }
    return n;
  };

  const draw = () => {
    host.innerHTML = '';
    const table = h('table', { class: 'dataTable habitTable' });
    const thead = h('thead', {}, h('tr', {},
      h('th', {}, 'Habit'),
      ...days.map(d => h('th', { class: 'center', title: d.toDateString() },
        d.toLocaleDateString(undefined, { weekday: 'short' }), h('small', {}, String(d.getDate())))),
      h('th', {}, 'Streak'), h('th', {}, '7-day'), h('th', {}, '')));
    const tbody = h('tbody');
    habits.forEach(habit => {
      const tr = h('tr');
      const done = days.filter(d => habit.days[d.toISOString().slice(0, 10)]).length;
      tr.append(h('td', {}, habit.name));
      days.forEach(d => {
        const key = d.toISOString().slice(0, 10);
        const cb = h('input', { type: 'checkbox', checked: !!habit.days[key], 'aria-label': habit.name + ' on ' + key });
        cb.addEventListener('change', () => {
          if (cb.checked) habit.days[key] = true; else delete habit.days[key];
          persist(); draw();
        });
        tr.append(h('td', { class: 'center' }, cb));
      });
      tr.append(
        h('td', { class: 'n' }, String(streak(habit))),
        h('td', { class: 'n' }, `${done}/7`),
        h('td', {}, h('button', { type: 'button', class: 'btn gh sm', onclick: () => { habits = habits.filter(x => x.id !== habit.id); persist(); draw(); } }, '✕')),
      );
      tbody.append(tr);
    });
    table.append(thead, tbody);
    host.append(h('div', { class: 'tablewrap' }, table));
    if (!habits.length) host.append(h('p', { class: 'hint' }, 'No habits yet — add one below.'));
  };

  const add = h('input', { type: 'text', placeholder: 'New habit, e.g. “Practise Nepali for 15 minutes”', 'aria-label': 'New habit' });
  const addBtn = h('button', { type: 'button', class: 'btn', onclick: () => {
    const v = add.value.trim();
    if (!v) return;
    habits.push({ id: uid(), name: v, days: {} });
    add.value = ''; persist(); draw();
  } }, 'Add habit');

  pane.append(
    panel(
      h('h3', {}, 'Habit tracker'),
      h('p', { class: 'hint' }, 'Tick each day you complete the habit. The streak counts back from today; missing today does not break it until tomorrow. The last seven days are shown.'),
      row(add, addBtn),
      note,
    ),
    host,
    h('p', { class: 'hint' }, 'Saved in this browser only (localStorage key wt3_habits). Clearing site data removes it.'),
  );
  draw();
}

/* ================================================================ planner */

function buildPlanner(pane) {
  const note = msg();
  const dateInput = h('input', { type: 'date', value: todayISO(), 'aria-label': 'Plan date' });
  const host = h('div');
  let plans = load('planner', {});
  const persist = () => { if (!save('planner', plans)) status(note, 'Local storage is blocked; the plan is not saved.', 'wa'); };

  const draw = () => {
    host.innerHTML = '';
    const date = dateInput.value || todayISO();
    const day = plans[date] || (plans[date] = {});
    const table = h('table', { class: 'dataTable plannerTable' });
    const tbody = h('tbody');
    for (let hour = 6; hour <= 22; hour++) {
      for (const half of [0, 30]) {
        const key = `${String(hour).padStart(2, '0')}:${half ? '30' : '00'}`;
        const inp = h('input', { type: 'text', value: day[key] || '', placeholder: '', 'aria-label': 'Plan for ' + key });
        inp.addEventListener('input', () => { day[key] = inp.value; persist(); });
        const isNow = date === todayISO() && new Date().getHours() === hour && (new Date().getMinutes() >= half && new Date().getMinutes() < half + 30);
        tbody.append(h('tr', { class: isNow ? 'nowRow' : '' },
          h('td', { class: 'n timeCol' }, key), h('td', {}, inp)));
      }
    }
    table.append(tbody);
    host.append(table);
  };

  dateInput.addEventListener('change', draw);

  pane.append(
    panel(
      h('h3', {}, 'Day planner'),
      row(fld('Date', dateInput),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          const date = dateInput.value || todayISO();
          const day = plans[date] || {};
          const lines = Object.entries(day).filter(([, v]) => v && v.trim()).sort().map(([k, v]) => `${k}  ${v}`);
          downloadText(`# Plan for ${date}\n\n` + (lines.length ? lines.join('\n') : '(nothing planned)'), `plan-${date}.md`, 'text/markdown');
        } }, 'Export day'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { window.print(); } }, 'Print'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          if (!confirm('Clear this day?')) return;
          plans[dateInput.value || todayISO()] = {};
          persist(); draw();
        } }, 'Clear day')),
      note,
      h('p', { class: 'hint' }, 'Half-hour slots from 06:00 to 22:00. The current slot is highlighted. Saved per date in this browser.'),
    ),
    host,
  );
  draw();
}

/* ================================================================ decision matrix */

function buildDecision(pane) {
  const note = msg();
  const optionsInput = h('input', { type: 'text', value: 'Option A, Option B, Option C', 'aria-label': 'Options' });
  const criteriaInput = h('textarea', { rows: 4, 'aria-label': 'Criteria' });
  criteriaInput.value = 'Cost, 7\nEase of use, 9\nSpeed, 6\nRisk, 5';
  const host = h('div');
  const results = h('div');

  const parse = () => {
    const options = optionsInput.value.split(',').map(s => s.trim()).filter(Boolean);
    const criteria = criteriaInput.value.split('\n').map(line => {
      const [name, weight] = line.split(',').map(s => s.trim());
      if (!name) return null;
      const w = Number(weight);
      return { name, weight: Number.isFinite(w) && w > 0 ? w : 5 };
    }).filter(Boolean);
    return { options, criteria };
  };

  const ratings = {};
  const draw = () => {
    const { options, criteria } = parse();
    host.innerHTML = '';
    results.innerHTML = '';
    if (!options.length || !criteria.length) {
      host.append(h('p', { class: 'hint' }, 'Add at least one option and one criterion.'));
      return;
    }
    const table = h('table', { class: 'dataTable' });
    table.append(h('thead', {}, h('tr', {},
      h('th', {}, 'Criterion'), h('th', {}, 'Weight'),
      ...options.map(o => h('th', {}, o)), h('th', {}, 'Best'))));
    const tbody = h('tbody');
    const totals = new Array(options.length).fill(0);
    criteria.forEach(c => {
      const tr = h('tr');
      tr.append(h('td', {}, c.name), h('td', { class: 'n' }, String(c.weight)));
      let bestVal = -Infinity, bestIdx = 0;
      options.forEach((o, i) => {
        const key = c.name + '|' + o;
        if (ratings[key] == null) ratings[key] = 5;
        const inp = h('input', { type: 'number', min: '0', max: '10', value: String(ratings[key]), 'aria-label': o + ' score for ' + c.name, style: { width: '64px' } });
        inp.addEventListener('input', () => {
          ratings[key] = Math.max(0, Math.min(10, Number(inp.value) || 0));
          totals[i] = criteria.reduce((a, cc) => a + cc.weight * (ratings[cc.name + '|' + o] ?? 5), 0);
        });
        if (ratings[key] > bestVal) { bestVal = ratings[key]; bestIdx = i; }
        tr.append(h('td', {}, inp));
      });
      tr.append(h('td', {}, options[bestIdx]));
      tbody.append(tr);
      options.forEach((o, i) => { totals[i] += c.weight * (ratings[c.name + '|' + o] ?? 5); });
    });
    table.append(tbody);
    host.append(h('div', { class: 'tablewrap' }, table));

    const ranked = options.map((o, i) => ({ o, score: totals[i] })).sort((a, b) => b.score - a.score);
    const max = ranked[0].score || 1;
    results.append(
      h('h3', { style: { marginTop: '16px' } }, 'Ranking'),
      ...ranked.map((r, i) => h('div', { class: 'scoreRow' },
        h('span', { class: 'rank' }, '#' + (i + 1)),
        h('span', { class: 'scoreName' }, r.o),
        h('span', { class: 'scoreBar' }, h('span', { style: { width: (r.score / max * 100) + '%' } })),
        h('b', { class: 'n' }, r.score.toFixed(0)),
      )),
      h('p', { class: 'hint' }, `Highest possible score: ${criteria.reduce((a, c) => a + c.weight * 10, 0)}. Weights are relative — only their ratios matter.`),
    );
  };

  optionsInput.addEventListener('input', draw);
  criteriaInput.addEventListener('input', draw);

  pane.append(
    panel(
      h('h3', {}, 'Decision matrix'),
      h('p', { class: 'hint' }, 'Score each option 0–10 against each criterion, then weight the criteria. The weighted total makes the trade-off explicit instead of leaving it in your head.'),
      fld('Options', optionsInput, 'Comma-separated'),
      fld('Criteria and weights', criteriaInput, 'One per line: name, weight (1–10)'),
      row(h('button', { type: 'button', class: 'btn', onclick: draw }, 'Build matrix'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { Object.keys(ratings).forEach(k => delete ratings[k]); draw(); } }, 'Reset scores')),
      note,
    ),
    host,
    results,
  );
  draw();
}

/* ================================================================ app */

export function render(host, ctx = {}) {
  tabbed(host, [
    { key: 'kanban', label: 'Kanban', build: buildKanban },
    { key: 'habits', label: 'Habits', build: buildHabits },
    { key: 'planner', label: 'Day planner', build: buildPlanner },
    { key: 'decision', label: 'Decision matrix', build: buildDecision },
  ], ctx.tab, { app: 'productivity', label: 'Productivity sections' });
}
