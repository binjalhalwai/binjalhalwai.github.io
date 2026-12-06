/* utm-builder.js — build campaign links with consistent UTM parameters. */

import { h, status } from './core.js';
import { copyText, fld, escapeHtml } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });

export function render(root) {
  const note = msg();
  const base = h('input', { type: 'text', placeholder: 'https://binjalhalwai.github.io/page' });
  const fields = {
    utm_source: h('input', { type: 'text', placeholder: 'facebook' }),
    utm_medium: h('input', { type: 'text', placeholder: 'social' }),
    utm_campaign: h('input', { type: 'text', placeholder: 'monsoon-sale' }),
    utm_term: h('input', { type: 'text', placeholder: 'running shoes' }),
    utm_content: h('input', { type: 'text', placeholder: 'blue-button' }),
  };
  const out = h('input', { type: 'text', readonly: true, placeholder: 'The tagged link appears here' });
  const table = h('div');
  const lenInfo = h('p', { class: 'hint' });

  const build = () => {
    const raw = base.value.trim();
    if (!raw) { out.value = ''; table.innerHTML = ''; lenInfo.textContent = ''; return; }
    let url;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw);
    } catch (e) {
      status(note, 'That base URL is not valid. Use something like https://example.com/page.', 'err');
      out.value = ''; table.innerHTML = '';
      return;
    }
    if (!url.hostname.includes('.')) { status(note, 'That base URL has no real domain.', 'err'); return; }
    const existing = [...url.searchParams.keys()].filter(k => k.toLowerCase().startsWith('utm_'));
    Object.entries(fields).forEach(([key, el]) => {
      const v = el.value.trim();
      if (v) url.searchParams.set(key, v);
      else url.searchParams.delete(key);
    });
    out.value = url.toString();
    lenInfo.textContent = `${out.value.length.toLocaleString()} characters${out.value.length > 2000 ? ' — over 2000 characters can break in some chat apps' : ''}.`;

    table.innerHTML = '';
    const rows = [...url.searchParams.entries()].filter(([k]) => k.toLowerCase().startsWith('utm_'));
    const t = h('table', { class: 'tbl' });
    t.append(h('tr', {}, h('th', {}, 'Parameter'), h('th', {}, 'Value')));
    if (rows.length) rows.forEach(([k, v]) => t.append(h('tr', {}, h('td', { class: 'mono' }, k), h('td', {}, v))));
    else t.append(h('tr', {}, h('td', { colspan: '2', class: 'hint' }, 'No UTM parameters yet.')));
    table.append(t);
    if (existing.length) table.append(h('p', { class: 'hint' }, `The base URL already had ${existing.join(', ')}; the values above replaced them.`));
    status(note, rows.length ? `Link ready with ${rows.length} campaign parameter${rows.length === 1 ? '' : 's'}.` : 'Add at least a source and medium for a useful campaign link.', rows.length ? 'ok' : 'info');
  };

  Object.values(fields).forEach(el => el.addEventListener('input', build));
  base.addEventListener('input', build);

  const presets = [
    ['Facebook post', { utm_source: 'facebook', utm_medium: 'social', utm_campaign: 'post' }],
    ['Newsletter', { utm_source: 'newsletter', utm_medium: 'email', utm_campaign: 'weekly' }],
    ['Google Ads', { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'search' }],
    ['WhatsApp', { utm_source: 'whatsapp', utm_medium: 'social', utm_campaign: 'share' }],
  ];
  const presetRow = h('div', { class: 'chips' });
  presets.forEach(([label, values]) => presetRow.append(h('button', {
    type: 'button', class: 'chip',
    onclick: () => {
      Object.entries(values).forEach(([k, v]) => { if (fields[k]) fields[k].value = v; });
      if (!base.value.trim()) base.focus();
      build();
    },
  }, label)));

  root.append(
    panel(
      h('label', { for: 'utmBase' }, 'Destination URL'), base,
      h('div', { class: 'chips' }, h('span', { class: 'hint' }, 'Quick presets:'), presetRow),
      h('div', { class: 'row wrap' },
        fld('Source (utm_source)', fields.utm_source), fld('Medium (utm_medium)', fields.utm_medium)),
      h('div', { class: 'row wrap' },
        fld('Campaign (utm_campaign)', fields.utm_campaign), fld('Term (utm_term)', fields.utm_term),
        fld('Content (utm_content)', fields.utm_content)),
      h('label', { for: 'utmOut' }, 'Tagged link'), out, lenInfo,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          if (!out.value) { status(note, 'Fill in the destination first.', 'wa'); return; }
          status(note, (await copyText(out.value)) ? 'Tagged link copied.' : 'Copy failed.', 'ok');
        } }, 'Copy link'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          if (!out.value) { status(note, 'Nothing to open yet.', 'wa'); return; }
          window.open(out.value, '_blank', 'noopener,noreferrer');
        } }, 'Open in new tab'),
      ),
      note,
    ),
    panel(h('h2', {}, 'Parameters'), table,
      h('p', { class: 'hint' }, 'Use lowercase values and keep source/medium consistent — analytics tools treat “Facebook” and “facebook” as different sources.')),
  );
  base.id = 'utmBase'; out.id = 'utmOut';
  build();
  return () => {};
}
