/* invoice-builder.js — a printable invoice with live totals.
   Data lives only in this page; use Print → Save as PDF to keep a copy. */

import { h, status } from './core.js';
import { fld, copyText } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);

const CURRENCIES = [['NPR', 'NPR — Nepali rupee'], ['USD', 'USD — US dollar'], ['EUR', 'EUR — Euro'],
  ['GBP', 'GBP — Pound'], ['INR', 'INR — Indian rupee'], ['AED', 'AED — Dirham'],
  ['AUD', 'AUD — Australian dollar'], ['CAD', 'CAD — Canadian dollar']];

const today = () => new Date().toISOString().slice(0, 10);
const plusDays = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

export function render(root) {
  const note = h('p', { class: 'msg', hidden: true });
  const fromName = h('input', { type: 'text', value: 'Your Business Name' });
  const fromInfo = h('textarea', { rows: '3' }, 'Kathmandu, Nepal\n+977 98XXXXXXXX\nhello@example.com');
  const toName = h('input', { type: 'text', value: 'Client Name' });
  const toInfo = h('textarea', { rows: '3' }, 'Client address\nclient@example.com');
  const number = h('input', { type: 'text', value: 'INV-0001' });
  const issued = h('input', { type: 'date', value: today() });
  const due = h('input', { type: 'date', value: plusDays(7) });
  const currency = h('select', {}, CURRENCIES.map(([code, label]) => h('option', { value: code }, label)));
  const taxRate = h('input', { type: 'number', min: '0', max: '100', step: '0.01', value: '13' });
  const discountRate = h('input', { type: 'number', min: '0', max: '100', step: '0.01', value: '0' });
  const notes = h('textarea', { rows: '2' }, 'Thank you for your business.');
  const terms = h('textarea', { rows: '2' }, 'Payment due within 7 days.');

  const itemsBody = h('tbody');
  const preview = h('div', { class: 'invSheet', id: 'invPrint' });

  const money = value => {
    try {
      return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.value, maximumFractionDigits: 2 }).format(value);
    } catch (e) { return `${currency.value} ${value.toFixed(2)}`; }
  };

  const rows = () => Array.from(itemsBody.querySelectorAll('tr')).map(tr => ({
    desc: tr.querySelector('[data-desc]').value,
    qty: parseFloat(tr.querySelector('[data-qty]').value) || 0,
    rate: parseFloat(tr.querySelector('[data-rate]').value) || 0,
  }));

  const totals = () => {
    const list = rows();
    const subtotal = list.reduce((sum, r) => sum + r.qty * r.rate, 0);
    const discount = subtotal * ((parseFloat(discountRate.value) || 0) / 100);
    const taxable = subtotal - discount;
    const tax = taxable * ((parseFloat(taxRate.value) || 0) / 100);
    return { list, subtotal, discount, taxable, tax, total: taxable + tax };
  };

  const addRow = (desc = '', qty = 1, rate = 0) => {
    const tr = h('tr', {},
      h('td', {}, h('input', { type: 'text', value: desc, placeholder: 'Item or service', 'data-desc': '', 'aria-label': 'Item description' })),
      h('td', { class: 'num' }, h('input', { type: 'number', min: '0', step: 'any', value: String(qty), 'data-qty': '', 'aria-label': 'Quantity' })),
      h('td', { class: 'num' }, h('input', { type: 'number', min: '0', step: 'any', value: String(rate), 'data-rate': '', 'aria-label': 'Rate' })),
      h('td', { class: 'num lineTotal' }, '—'),
      h('td', {}, h('button', { type: 'button', class: 'btn sm gh', 'aria-label': 'Remove this item', onclick: () => {
        if (itemsBody.children.length <= 1) { status(note, 'An invoice needs at least one line.', 'wa'); return; }
        tr.remove(); update();
      } }, '×')),
    );
    itemsBody.append(tr);
  };

  const update = () => {
    const t = totals();
    rows().forEach((r, i) => {
      const cell = itemsBody.children[i].querySelector('.lineTotal');
      if (cell) cell.textContent = money(r.qty * r.rate);
    });

    preview.innerHTML = '';
    const head = h('div', { class: 'invHead' },
      h('div', {},
        h('h2', {}, fromName.value || 'Your business'),
        h('p', { class: 'invMuted' }, fromInfo.value),
      ),
      h('div', { class: 'invHeadRight' },
        h('h1', {}, 'INVOICE'),
        h('p', { class: 'mono' }, number.value || 'INV-0001'),
        h('p', { class: 'invMuted' }, `Issued ${issued.value || '—'}`),
        h('p', { class: 'invMuted' }, `Due ${due.value || '—'}`),
      ),
    );

    const billTo = h('div', { class: 'invBillTo' },
      h('h3', {}, 'Bill to'),
      h('b', {}, toName.value || 'Client'),
      h('p', { class: 'invMuted' }, toInfo.value),
    );

    const table = h('table', { class: 'invTable' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Description'), h('th', { class: 'num' }, 'Qty'), h('th', { class: 'num' }, 'Rate'), h('th', { class: 'num' }, 'Amount'))),
      h('tbody', {}, ...t.list.map(r => h('tr', {},
        h('td', {}, r.desc || '—'),
        h('td', { class: 'num' }, String(r.qty)),
        h('td', { class: 'num' }, money(r.rate)),
        h('td', { class: 'num' }, money(r.qty * r.rate))))),
    );

    const sums = h('div', { class: 'invTotals' },
      h('div', {}, h('span', {}, 'Subtotal'), h('b', {}, money(t.subtotal))),
      t.discount > 0 ? h('div', {}, h('span', {}, `Discount (${discountRate.value}%)`), h('b', {}, '−' + money(t.discount))) : null,
      h('div', {}, h('span', {}, `Tax (${taxRate.value}%)`), h('b', {}, money(t.tax))),
      h('div', { class: 'invGrand' }, h('span', {}, 'Total'), h('b', {}, money(t.total))),
    );

    const foot = h('div', { class: 'invFoot' },
      notes.value ? h('div', {}, h('h3', {}, 'Notes'), h('p', { class: 'invMuted' }, notes.value)) : null,
      terms.value ? h('div', {}, h('h3', {}, 'Terms'), h('p', { class: 'invMuted' }, terms.value)) : null,
    );

    preview.append(head, billTo, table, sums, foot);
    document.title = `${number.value || 'Invoice'} — Binjal Hub Work Tools`;
  };

  itemsBody.addEventListener('input', update);
  [fromName, fromInfo, toName, toInfo, number, issued, due, taxRate, discountRate, notes, terms]
    .forEach(el => el.addEventListener('input', update));
  currency.addEventListener('change', update);

  const exportHtml = () => {
    const style = `
body{font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1b1d17;background:#f4f5ef;margin:0;padding:24px}
.invSheet{max-width:760px;margin:0 auto;background:#fff;padding:40px;box-sizing:border-box}
.invHead{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #1b1d17;padding-bottom:16px}
.invHead h1{margin:0;font-size:26px;letter-spacing:.12em}
.invHead h2{margin:0 0 6px}
.invHeadRight{text-align:right}
.invMuted{color:#5c6152;white-space:pre-line;margin:4px 0}
.invBillTo{margin:24px 0}
.invTable{width:100%;border-collapse:collapse;margin:8px 0 16px}
.invTable th,.invTable td{padding:9px 8px;border-bottom:1px solid #e3e5da;text-align:left}
.invTable .num{text-align:right}
.invTotals{margin-left:auto;max-width:300px}
.invTotals>div{display:flex;justify-content:space-between;padding:5px 0}
.invGrand{border-top:2px solid #1b1d17;margin-top:6px;padding-top:8px;font-size:18px}
.invFoot{display:flex;gap:32px;margin-top:28px;border-top:1px solid #e3e5da;padding-top:16px}`;
    const html = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<title>${number.value || 'Invoice'}</title>\n<style>${style}</style>\n</head>\n<body>\n${preview.outerHTML}\n</body>\n</html>\n`;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `${(number.value || 'invoice').replace(/[^\w-]+/g, '-')}.html` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    status(note, 'Downloaded a standalone HTML invoice — open it and print to PDF.', 'ok');
  };

  root.append(
    h('div', { class: 'panel invForm' },
      h('h2', {}, 'Business'),
      h('div', { class: 'row' }, fld('From', fromName), fld('Invoice number', number)),
      h('div', { class: 'row' }, fld('Your address and contact', fromInfo)),
      h('h2', {}, 'Client'),
      h('div', { class: 'row' }, fld('Bill to', toName), fld('Client address and contact', toInfo)),
      h('h2', {}, 'Dates and currency'),
      h('div', { class: 'row wrap' }, fld('Issued', issued), fld('Due', due), fld('Currency', currency),
        fld('Tax %', taxRate), fld('Discount %', discountRate)),
      h('h2', {}, 'Items'),
      h('div', { class: 'scroll' },
        h('table', { class: 'tbl invItems' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Description'), h('th', { class: 'num' }, 'Qty'), h('th', { class: 'num' }, 'Rate'), h('th', { class: 'num' }, 'Amount'), h('th', {}, ''))),
          itemsBody)),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn gh sm', onclick: () => { addRow(); update(); } }, '+ Add item')),
      h('h2', {}, 'Notes'),
      h('div', { class: 'row' }, fld('Notes', notes), fld('Terms', terms)),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: () => window.print() }, 'Print / Save as PDF'),
        h('button', { type: 'button', class: 'btn gh', onclick: exportHtml }, 'Download HTML'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => {
          const ok = await copyText(preview.innerText);
          status(note, ok ? 'Invoice text copied.' : 'Copy failed.', ok ? 'ok' : 'err');
        } }, 'Copy text'),
      ),
      note,
    ),
    h('div', { class: 'panel invPreviewPanel' },
      h('div', { class: 'row between no-print' },
        h('h2', {}, 'Preview'),
        h('span', { class: 'hint' }, 'This is exactly what prints.')),
      preview,
    ),
  );

  addRow('Design work', 1, 15000);
  addRow('Hosting (1 year)', 1, 4500);
  update();
  return () => { document.title = 'Invoice Builder — Binjal Hub Work Tools'; };
}
