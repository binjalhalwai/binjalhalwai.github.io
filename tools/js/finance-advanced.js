/* finance-advanced.js — portfolio tracker, investment goal planner, IPO return
   and inflation-adjusted return. Nepal-oriented, but every rate is an input:
   nothing here claims to be live market data or official tax advice. */

import { h, status, makeCanvas, downloadBlob } from './core.js';
import { tabbed, copyText, fld, toCsv } from './shared.js';
import { num, round, drawChart } from './shared3.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const row = (...kids) => h('div', { class: 'row' }, ...kids);

/** Nepali digit grouping: 12,34,567.89 */
export function npr(n, d = 2) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return 'Rs ' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
}

const input = (value, attrs = {}) => h('input', { type: 'number', value: String(value), step: 'any', ...attrs });
const readNum = el => {
  const v = Number(el.value);
  return Number.isFinite(v) ? v : 0;
};

/* ================================================================ portfolio */

const STORAGE_KEY = 'wt3_portfolio';

function buildPortfolio(pane) {
  const note = msg();
  let holdings = [];

  const body = h('tbody');
  const totals = h('div', { class: 'stats' });
  const canvas = h('canvas', { 'data-h': '300', 'aria-label': 'Allocation chart' });
  const tableHost = h('div');

  const addRow = (h0 = {}) => {
    const tr = h('tr');
    const cells = [
      h('input', { type: 'text', value: h0.symbol || '', placeholder: 'NABIL', 'aria-label': 'Symbol' }),
      input(h0.qty ?? '', { min: '0', 'aria-label': 'Quantity' }),
      input(h0.cost ?? '', { min: '0', 'aria-label': 'Average cost' }),
      input(h0.price ?? '', { min: '0', 'aria-label': 'Current price' }),
    ];
    const invested = h('td', { class: 'n' });
    const value = h('td', { class: 'n' });
    const pl = h('td', { class: 'n' });
    const del = h('button', { type: 'button', class: 'btn gh sm', title: 'Remove this holding' }, '✕');
    const holding = { symbol: '', qty: 0, cost: 0, price: 0 };
    holdings.push(holding);
    const sync = () => {
      holding.symbol = cells[0].value.trim().toUpperCase();
      holding.qty = readNum(cells[1]);
      holding.cost = readNum(cells[2]);
      holding.price = readNum(cells[3]);
      const inv = holding.qty * holding.cost;
      const val = holding.qty * holding.price;
      invested.textContent = inv ? num(inv) : '—';
      value.textContent = val ? num(val) : '—';
      const diff = val - inv;
      pl.textContent = inv ? (diff >= 0 ? '+' : '') + num(diff) : '—';
      pl.className = 'n ' + (inv ? (diff >= 0 ? 'up' : 'down') : '');
      refresh();
    };
    cells.forEach(c => c.addEventListener('input', sync));
    del.addEventListener('click', () => {
      const i = holdings.indexOf(holding);
      if (i >= 0) holdings.splice(i, 1);
      tr.remove();
      refresh();
    });
    tr.append(h('td', {}, cells[0]), h('td', {}, cells[1]), h('td', {}, cells[2]), h('td', {}, cells[3]), invested, value, pl, h('td', {}, del));
    body.append(tr);
    holding.sync = sync;
    sync();
  };

  const active = () => holdings.filter(x => x.symbol && (x.qty || x.cost || x.price));

  const refresh = () => {
    const list = active();
    const inv = list.reduce((a, x) => a + x.qty * x.cost, 0);
    const val = list.reduce((a, x) => a + x.qty * x.price, 0);
    const pl = val - inv;
    totals.innerHTML = '';
    totals.append(
      h('div', { class: 'stat' }, h('b', {}, npr(inv, 0)), h('small', {}, 'Invested')),
      h('div', { class: 'stat' }, h('b', {}, npr(val, 0)), h('small', {}, 'Current value')),
      h('div', { class: 'stat' }, h('b', { class: pl >= 0 ? 'up' : 'down' }, (pl >= 0 ? '+' : '') + npr(pl, 0).replace('Rs ', 'Rs ')), h('small', {}, 'Unrealised P/L')),
      h('div', { class: 'stat' }, h('b', {}, inv ? (pl / inv * 100).toFixed(2) + '%' : '—'), h('small', {}, 'Return')),
    );
    tableHost.innerHTML = '';
    if (list.length) {
      const tbodyEl = h('tbody');
      list.forEach(x => {
        const i2 = x.qty * x.cost, v = x.qty * x.price;
        tbodyEl.append(h('tr', {},
          h('td', {}, x.symbol), h('td', { class: 'n' }, num(x.qty, 0)), h('td', { class: 'n' }, num(x.cost)),
          h('td', { class: 'n' }, num(x.price)), h('td', { class: 'n' }, num(i2)), h('td', { class: 'n' }, num(v)),
          h('td', { class: 'n ' + (v - i2 >= 0 ? 'up' : 'down') }, num(v - i2)),
          h('td', { class: 'n' }, val ? (v / val * 100).toFixed(1) + '%' : '—')));
      });
      const wide = h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
        h('thead', {}, h('tr', {}, ['Symbol', 'Qty', 'Avg cost', 'Price', 'Invested', 'Value', 'P/L', 'Weight'].map(x => h('th', {}, x)))),
        tbodyEl));
      tableHost.append(h('h4', { style: { marginTop: '16px' } }, 'Allocation'), wide);
      if (val > 0) {
        drawChart(canvas, {
          type: 'pie',
          labels: list.map(x => x.symbol),
          series: [{ name: 'Value', values: list.map(x => x.qty * x.price) }],
          title: 'Portfolio allocation by current value',
        });
        tableHost.append(canvas);
      } else {
        tableHost.append(h('p', { class: 'hint' }, 'Enter current prices to see allocation.'));
      }
    } else {
      tableHost.append(h('p', { class: 'hint' }, 'Add a holding to see totals and allocation.'));
    }
  };

  const save = () => {
    const list = active().map(x => ({ symbol: x.symbol, qty: x.qty, cost: x.cost, price: x.price }));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      status(note, `Saved ${list.length} holdings in this browser only.`, 'ok');
    } catch (e) { status(note, 'This browser blocked local storage, so nothing was saved.', 'err'); }
  };

  const load = () => {
    try {
      const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (!Array.isArray(list) || !list.length) { status(note, 'No saved portfolio in this browser.', 'wa'); return; }
      body.innerHTML = '';
      holdings = [];
      list.forEach(addRow);
      status(note, `Restored ${list.length} holdings from this browser.`, 'ok');
    } catch (e) { status(note, 'Could not read the saved portfolio.', 'err'); }
  };

  const exportCsv = () => {
    const list = active();
    if (!list.length) { status(note, 'Nothing to export yet.', 'wa'); return; }
    const rows = list.map(x => [x.symbol, x.qty, x.cost, x.price, x.qty * x.cost, x.qty * x.price, x.qty * (x.price - x.cost)]);
    downloadBlob(new Blob([toCsv([['Symbol', 'Qty', 'Avg cost', 'Price', 'Invested', 'Value', 'P/L'], ...rows])], { type: 'text/csv' }), 'portfolio.csv');
    status(note, 'Exported portfolio.csv.', 'ok');
  };

  pane.append(
    panel(
      h('h3', {}, 'NEPSE portfolio tracker'),
      h('p', { class: 'hint' }, 'Enter your own quantities, average costs and latest prices. Prices are inputs, not live quotes. All totals are after nothing — no fees or tax are applied.'),
      h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
        h('thead', {}, h('tr', {}, ['Symbol', 'Quantity', 'Avg cost (Rs)', 'Current price (Rs)', 'Invested', 'Value', 'P/L', ''].map(x => h('th', {}, x)))),
        body)),
      row(
        h('button', { type: 'button', class: 'btn gh', onclick: () => addRow() }, '+ Add holding'),
        h('button', { type: 'button', class: 'btn', onclick: refresh }, 'Recalculate'),
        h('button', { type: 'button', class: 'btn gh', onclick: save }, 'Save in this browser'),
        h('button', { type: 'button', class: 'btn gh', onclick: load }, 'Restore saved'),
        h('button', { type: 'button', class: 'btn gh', onclick: exportCsv }, 'Export CSV'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { if (!active().length) return; body.innerHTML = ''; holdings = []; refresh(); status(note, 'Cleared the table. The saved copy is untouched until you save again.', 'ok'); } }, 'Clear table'),
      ),
      note,
    ),
    totals,
    tableHost,
    h('div', { class: 'callout' }, h('b', {}, 'Privacy:'), ' the table lives in this page only. “Save in this browser” stores it under the key wt3_portfolio in local storage; nothing is ever uploaded, and no price is fetched.'),
  );

  addRow({ symbol: 'NABIL', qty: 100, cost: 520, price: 610 });
  addRow({ symbol: 'NICA', qty: 50, cost: 780, price: 745 });
  addRow();
}

/* ================================================================ goal */

function buildGoal(pane) {
  const note = msg();
  const target = input(5000000, { min: '0' });
  const years = input(10, { min: '0.5', step: '0.5' });
  const rate = input(12, { min: '-50', step: '0.1' });
  const have = input(0, { min: '0' });
  const inflation = input(6, { min: '0', step: '0.1' });
  const realToggle = h('input', { type: 'checkbox' });
  const out = h('div');
  const tbody = h('tbody');

  const calc = () => {
    const F = Math.max(0, readNum(target));
    const n = Math.max(0.08, readNum(years));
    const annual = readNum(rate) / 100;
    const monthly = Math.pow(1 + annual, 1 / 12) - 1;
    const P = Math.max(0, readNum(have));
    const months = Math.round(n * 12);
    const growthOfHave = P * Math.pow(1 + monthly, months);
    const need = Math.max(0, F - growthOfHave);
    const factor = monthly === 0 ? months : (Math.pow(1 + monthly, months) - 1) / monthly;
    const sip = factor ? need / factor : 0;
    const invested = sip * months + P;
    const gain = F - invested;
    const infl = readNum(inflation) / 100;
    const realFactor = Math.pow(1 + infl, n);
    const realTarget = F / realFactor;
    const realValue = F / realFactor;

    out.innerHTML = '';
    out.append(
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, npr(sip, 0) + ' / month'), h('small', {}, 'Required monthly investment')),
        h('div', { class: 'stat' }, h('b', {}, npr(invested, 0)), h('small', {}, 'Total you put in')),
        h('div', { class: 'stat' }, h('b', {}, npr(gain, 0)), h('small', {}, 'Growth needed')),
        h('div', { class: 'stat' }, h('b', {}, realToggle.checked ? npr(realTarget, 0) : '—'), h('small', {}, 'Target in today’s money')),
      ),
      h('p', { class: 'hint' }, realToggle.checked
        ? `At ${num(readNum(inflation), 1)}% inflation, ${npr(F, 0)} in ${num(n, 1)} years buys what ${npr(realValue, 0)} buys today.`
        : 'Tick “show in today’s money” to see what the target is worth after inflation.'),
    );

    // year-by-year schedule (max 40 rows)
    tbody.innerHTML = '';
    let bal = P, paid = P;
    const step = Math.max(1, Math.ceil(months / 40));
    for (let m = 1; m <= months; m++) {
      bal = bal * (1 + monthly) + sip;
      paid += sip;
      if (m % step === 0 || m === months) {
        tbody.append(h('tr', {},
          h('td', {}, (m / 12).toFixed(1)), h('td', { class: 'n' }, npr(paid, 0)),
          h('td', { class: 'n' }, npr(bal, 0)), h('td', { class: 'n' }, npr(bal - paid, 0))));
      }
    }
  };

  [target, years, rate, have, inflation].forEach(el => el.addEventListener('input', calc));
  realToggle.addEventListener('change', calc);

  pane.append(
    panel(
      h('h3', {}, 'Investment goal planner'),
      h('div', { class: 'grid3' },
        fld('Target amount (Rs)', target),
        fld('Years', years),
        fld('Expected return (% a year)', rate, 'Use a realistic long-run assumption, not a guarantee'),
      ),
      h('div', { class: 'grid3' },
        fld('Already invested (Rs)', have),
        fld('Inflation (% a year)', inflation),
        h('div', { class: 'field' }, h('label', { class: 'check' }, realToggle, h('span', {}, 'Show target in today’s money'))),
      ),
      note,
    ),
    out,
    panel(h('h3', {}, 'Year-by-year projection'), h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
      h('thead', {}, h('tr', {}, ['Year', 'Invested', 'Projected value', 'Growth'].map(x => h('th', {}, x)))),
      tbody))),
    h('details', { class: 'formula' }, h('summary', {}, 'Formula used'),
      h('p', {}, 'Monthly rate i = (1 + annual)^(1/12) − 1. Required monthly amount = (Target − Present × (1+i)^n) ÷ (((1+i)^n − 1) ÷ i), where n is months. Real target = Target ÷ (1 + inflation)^years.')),
    h('p', { class: 'hint' }, 'Assumes contributions at the end of each month and a constant return. Real markets do not compound smoothly; treat this as a planning estimate, not a promise.'),
  );
  calc();
}

/* ================================================================ IPO */

function buildIpo(pane) {
  const note = msg();
  const issue = input(100);
  const applied = input(10, { min: '1' });
  const allotted = input(10, { min: '0' });
  const listing = input(140);
  const sell = input(0, { min: '0' });
  const fees = input(0.4, { step: '0.01', min: '0' });
  const out = h('div');

  const calc = () => {
    const price = Math.max(0, readNum(issue));
    const lots = Math.max(0, readNum(applied));
    const got = Math.max(0, readNum(allotted));
    const list = Math.max(0, readNum(listing));
    const exit = Math.max(0, readNum(sell)) || list;
    const pct = Math.max(0, readNum(fees)) / 100;
    const cost = got * price;
    const appliedCost = lots * price;
    if (!cost) { out.innerHTML = ''; status(note, 'Enter the issue price and at least one allotted unit.', 'wa'); return; }
    status(note, '', 'plain');
    const sellCost = exit * got;
    const charge = sellCost * pct;
    const net = sellCost - charge - cost;
    const roi = net / cost * 100;
    const gainPerUnit = exit - price;
    out.innerHTML = '';
    out.append(
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, npr(cost, 0)), h('small', {}, 'Cost of allotted units')),
        h('div', { class: 'stat' }, h('b', {}, npr(appliedCost, 0)), h('small', {}, 'Capital blocked while applying')),
        h('div', { class: 'stat' }, h('b', { class: net >= 0 ? 'up' : 'down' }, (net >= 0 ? '+' : '') + npr(net, 0)), h('small', {}, 'Net profit after charges')),
        h('div', { class: 'stat' }, h('b', {}, roi.toFixed(2) + '%'), h('small', {}, 'Return on allotted cost')),
        h('div', { class: 'stat' }, h('b', {}, npr(gainPerUnit, 0)), h('small', {}, 'Gain per unit')),
      ),
      h('p', { class: 'hint' }, `Allotment ratio: ${lots ? ((got / (lots || 1)) * 100).toFixed(1) : '0'}% of applied units · exit price ${npr(exit)} · selling charges ${num(pct * 100, 2)}%.`),
      h('p', { class: 'hint' }, 'Return on application capital (if you count the whole blocked amount): ' +
        (appliedCost ? ((net / appliedCost) * 100).toFixed(2) + '%' : '—') + '.'),
    );
  };

  [issue, applied, allotted, listing, sell, fees].forEach(el => el.addEventListener('input', calc));

  pane.append(
    panel(
      h('h3', {}, 'IPO allotment return'),
      h('div', { class: 'grid3' },
        fld('Issue price (Rs)', issue),
        fld('Units applied', applied),
        fld('Units allotted', allotted),
      ),
      h('div', { class: 'grid3' },
        fld('Listing / selling price (Rs)', listing),
        fld('Actual exit price (Rs, 0 = listing)', sell),
        fld('Selling charges (%)', fees, 'Broker commission and SEBON fee on the sale; 0 to ignore'),
      ),
      note,
    ),
    out,
    h('p', { class: 'hint' }, 'This is arithmetic on the numbers you enter. It does not predict allotment, listing price or returns, and it is not investment advice.'),
  );
  calc();
}

/* ================================================================ real return */

function buildReal(pane) {
  const note = msg();
  const amount = input(1000000);
  const nominal = input(12, { step: '0.1' });
  const inflation = input(6, { step: '0.1' });
  const years = input(10, { min: '0', step: '0.5' });
  const out = h('div');

  const calc = () => {
    const P = Math.max(0, readNum(amount));
    const r = readNum(nominal) / 100;
    const i = readNum(inflation) / 100;
    const t = Math.max(0, readNum(years));
    const future = P * Math.pow(1 + r, t);
    const realFactor = Math.pow(1 + i, t);
    const realValue = future / realFactor;
    const realReturn = ((1 + r) / (1 + i) - 1) * 100;
    const needed = ((1 + r) * (1 + i) - 1) * 100;
    const loss = future - realValue;
    out.innerHTML = '';
    out.append(
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, npr(future, 0)), h('small', {}, 'Nominal value')),
        h('div', { class: 'stat' }, h('b', {}, npr(realValue, 0)), h('small', {}, 'Value in today’s money')),
        h('div', { class: 'stat' }, h('b', { class: realReturn >= 0 ? 'up' : 'down' }, realReturn.toFixed(2) + '%'), h('small', {}, 'Real annual return')),
        h('div', { class: 'stat' }, h('b', {}, npr(loss, 0)), h('small', {}, 'Eaten by inflation')),
      ),
      h('p', { class: 'hint' }, `To keep up with ${num(readNum(inflation), 1)}% inflation you need about ${needed.toFixed(2)}% nominal return. At ${num(readNum(nominal), 1)}% you are ${realReturn >= 0 ? 'ahead of' : 'behind'} inflation.`),
    );
  };
  [amount, nominal, inflation, years].forEach(el => el.addEventListener('input', calc));

  pane.append(
    panel(
      h('h3', {}, 'Inflation-adjusted return'),
      h('div', { class: 'grid3' }, fld('Amount invested (Rs)', amount), fld('Nominal return (% a year)', nominal), fld('Inflation (% a year)', inflation)),
      fld('Years', years),
      note,
    ),
    out,
    h('details', { class: 'formula' }, h('summary', {}, 'Formula used'),
      h('p', {}, 'Real return = (1 + nominal) ÷ (1 + inflation) − 1. Real value = Amount × (1 + nominal)^years ÷ (1 + inflation)^years. This is the Fisher relationship, not a simple subtraction.')),
  );
  calc();
}

/* ================================================================ app */

export function render(host, ctx = {}) {
  tabbed(host, [
    { key: 'portfolio', label: 'Portfolio', build: buildPortfolio },
    { key: 'goal', label: 'Goal planner', build: buildGoal },
    { key: 'ipo', label: 'IPO return', build: buildIpo },
    { key: 'real', label: 'Real return', build: buildReal },
  ], ctx.tab, { app: 'finance-advanced', label: 'Finance sections' });
}
