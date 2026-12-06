/* web-seo.js — robots.txt, sitemap.xml, meta/social preview and JSON-LD
   schema. Static output only: nothing is fetched from the site being described. */

import { h, status, downloadText } from './core.js';
import { tabbed, copyText, fld, escapeHtml } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const row = (...kids) => h('div', { class: 'row wrap' }, ...kids);
const area = (ph, rows = 7) => h('textarea', { rows, placeholder: ph, spellcheck: 'false', class: 'mono' });

/* ================================================================ robots */

const AI_BOTS = ['GPTBot', 'CCBot', 'ClaudeBot', 'Google-Extended', 'PerplexityBot', 'Bytespider', 'Amazonbot'];

function buildRobots(pane) {
  const note = msg();
  const sitemap = h('input', { type: 'url', placeholder: 'https://example.com/sitemap.xml' });
  const disallow = area('/admin/\n/private/\n/search?', 5);
  const allow = area('/public/', 3);
  const delay = h('input', { type: 'number', min: '0', step: '0.5', placeholder: 'e.g. 1' });
  const blockAi = h('input', { type: 'checkbox' });
  const out = area('', 12);

  const build = () => {
    const lines = ['# Generated with Binjal Hub Work Tools', 'User-agent: *'];
    const allowLines = allow.value.split('\n').map(s => s.trim()).filter(Boolean);
    const disallowLines = disallow.value.split('\n').map(s => s.trim()).filter(Boolean);
    allowLines.forEach(p => lines.push('Allow: ' + p));
    disallowLines.forEach(p => lines.push('Disallow: ' + p));
    if (!disallowLines.length && !allowLines.length) lines.push('Disallow:');
    if (delay.value && Number(delay.value) > 0) lines.push('Crawl-delay: ' + delay.value);
    if (blockAi.checked) {
      lines.push('', '# AI crawlers (optional)');
      AI_BOTS.forEach(b => lines.push(`User-agent: ${b}`, 'Disallow: /', ''));
    }
    if (sitemap.value.trim()) lines.push('', 'Sitemap: ' + sitemap.value.trim());
    out.value = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
    status(note, `Generated ${out.value.split('\n').length} lines. Put this at the site root as robots.txt.`, 'ok');
  };
  [sitemap, disallow, allow, delay, blockAi].forEach(el => el.addEventListener('input', build));
  build();

  pane.append(
    panel(
      h('h3', {}, 'robots.txt generator'),
      fld('Sitemap URL', sitemap, 'Absolute URL, including https://'),
      h('div', { class: 'grid2' },
        fld('Disallow these paths', disallow, 'One path per line. “/” alone blocks the whole site.'),
        fld('Allow these paths', allow, 'Exceptions inside a blocked folder')),
      row(fld('Crawl delay (seconds)', delay), h('label', { class: 'check' }, blockAi, h('span', {}, 'Block AI training crawlers')),
        h('button', { type: 'button', class: 'btn', onclick: build }, 'Generate')),
      note,
    ),
    panel(h('h3', {}, 'robots.txt'), out,
      row(
        h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(out.value)) status(note, 'Copied.', 'ok'); } }, 'Copy'),
        h('button', { type: 'button', class: 'btn', onclick: () => downloadText(out.value, 'robots.txt', 'text/plain') }, 'Download robots.txt'),
      )),
    h('p', { class: 'hint' }, 'robots.txt is a request, not security: it stops polite crawlers, not scrapers or attackers. Never use it to hide private pages — use authentication.'),
  );
}

/* ================================================================ sitemap */

function buildSitemap(pane) {
  const note = msg();
  const base = h('input', { type: 'url', value: 'https://binjalhalwai.github.io/', 'aria-label': 'Site root' });
  const paths = area('/', 6);
  paths.value = '/\n/tools/\n/pdf-editor/\n/ai-photoshop.html';
  const changefreq = h('select', { 'aria-label': 'Change frequency' },
    ['', 'always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never'].map(v => h('option', { value: v }, v || '(omit)')));
  const priority = h('input', { type: 'number', min: '0', max: '1', step: '0.1', placeholder: '0.8' });
  const lastmod = h('input', { type: 'date' });
  const out = area('', 12);
  const stats = h('p', { class: 'hint' });

  const build = () => {
    const root = base.value.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^/\s]+/.test(root)) { status(note, 'Enter the full site URL, including https://', 'err'); out.value = ''; stats.textContent = ''; return; }
    const urls = paths.value.split('\n').map(p => p.trim()).filter(Boolean).map(p => {
      if (/^https?:\/\//i.test(p)) return p;
      return root + (p.startsWith('/') ? p : '/' + p);
    });
    const unique = [...new Set(urls)];
    const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const rows = unique.map(u => {
      const bits = [`<loc>${esc(u)}</loc>`];
      if (lastmod.value) bits.push(`<lastmod>${lastmod.value}</lastmod>`);
      if (changefreq.value) bits.push(`<changefreq>${changefreq.value}</changefreq>`);
      if (priority.value) bits.push(`<priority>${Number(priority.value).toFixed(1)}</priority>`);
      return `  <url>${bits.join('')}</url>`;
    });
    out.value = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rows.join('\n') + '\n</urlset>\n';
    stats.textContent = `${unique.length} URL${unique.length === 1 ? '' : 's'} · ${out.value.length.toLocaleString()} characters` +
      (unique.length > 50000 ? ' · over the 50,000-URL limit: split into several sitemaps.' : '');
    status(note, 'Sitemap generated. Upload it to the site root and list it in robots.txt.', 'ok');
  };
  [base, paths, changefreq, priority, lastmod].forEach(el => el.addEventListener('input', build));
  build();

  pane.append(
    panel(
      h('h3', {}, 'XML sitemap generator'),
      fld('Site root', base),
      fld('Pages', paths, 'One path or full URL per line. Duplicates are removed.'),
      h('div', { class: 'grid3' }, fld('Change frequency', changefreq), fld('Priority (0–1)', priority), fld('Last modified', lastmod)),
      row(h('button', { type: 'button', class: 'btn', onclick: build }, 'Generate sitemap'), note),
      stats,
    ),
    panel(h('h3', {}, 'sitemap.xml'), out,
      row(h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(out.value)) status(note, 'Copied.', 'ok'); } }, 'Copy'),
        h('button', { type: 'button', class: 'btn', onclick: () => downloadText(out.value, 'sitemap.xml', 'application/xml') }, 'Download sitemap.xml'))),
    h('p', { class: 'hint' }, 'Only include pages you want indexed. A sitemap does not guarantee indexing, and it cannot be used to force-crawl a site that blocks crawlers in robots.txt.'),
  );
}

/* ================================================================ meta */

function extractMeta(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const meta = {};
  doc.querySelectorAll('meta').forEach(m => {
    const key = (m.getAttribute('property') || m.getAttribute('name') || '').toLowerCase();
    if (key) meta[key] = m.getAttribute('content') || '';
  });
  const link = {};
  doc.querySelectorAll('link[rel]').forEach(l => { link[l.getAttribute('rel').toLowerCase()] = l.getAttribute('href') || ''; });
  const title = (doc.querySelector('title')?.textContent || meta['og:title'] || '').trim();
  const h1 = (doc.querySelector('h1')?.textContent || '').trim();
  return { meta, link, title, h1 };
}

function buildMeta(pane) {
  const note = msg();
  const input = area('<!doctype html><html><head><title>…</title><meta name="description" content="…"></head>…', 8);
  input.value = '<title>Binjal Hub — NEPSE news, calculators and free tools</title>\n' +
    '<meta name="description" content="Nepal stock market news, a screener, financial calculators and 70+ free browser tools.">\n' +
    '<meta property="og:title" content="Binjal Hub">\n' +
    '<meta property="og:description" content="NEPSE news, calculators and free tools.">\n' +
    '<link rel="canonical" href="https://binjalhalwai.github.io/">';
  const out = h('div');

  const check = () => {
    out.innerHTML = '';
    if (!input.value.trim()) { status(note, 'Paste the <head> of a page (or the whole HTML).', 'wa'); return; }
    const { meta, link, title, h1 } = extractMeta(input.value);
    const desc = meta.description || meta['og:description'] || '';
    const issues = [];
    if (!title) issues.push(['Title', 'Missing', 'Every page needs a unique <title>.']);
    else if (title.length < 15) issues.push(['Title', 'Too short', `${title.length} characters — aim for 30–60.`]);
    else if (title.length > 60) issues.push(['Title', 'Too long', `${title.length} characters — Google truncates around 60.`]);
    if (!desc) issues.push(['Description', 'Missing', 'Add a meta description; Google may write its own otherwise.']);
    else if (desc.length > 160) issues.push(['Description', 'Too long', `${desc.length} characters — aim under 160.`]);
    else if (desc.length < 50) issues.push(['Description', 'Short', `${desc.length} characters — 50–160 reads best.`]);
    if (!link.canonical) issues.push(['Canonical', 'Missing', 'Add <link rel="canonical"> to avoid duplicate-URL dilution.']);
    if (!meta['og:title'] || !meta['og:description']) issues.push(['Open Graph', 'Incomplete', 'og:title and og:description control link previews on Facebook, WhatsApp and LinkedIn.']);
    if (!meta['og:image']) issues.push(['Open Graph', 'No image', 'og:image makes shared links show a picture (1200×630 recommended).']);
    if (!meta['twitter:card'] && !meta['twitter:title']) issues.push(['Twitter/X', 'Missing', 'Add twitter:card (summary_large_image) and twitter:title.']);
    if (meta['robots'] && /noindex/i.test(meta['robots'])) issues.push(['Robots', 'Noindex', 'This page asks search engines not to index it.']);
    if (!h1) issues.push(['H1', 'Missing', 'Add one clear H1 that matches the page topic.']);

    const esc = escapeHtml;
    const og = {
      title: meta['og:title'] || title,
      desc: meta['og:description'] || desc,
      image: meta['og:image'] || '',
      site: meta['og:site_name'] || '',
      url: meta['og:url'] || link.canonical || '',
    };

    out.append(
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('b', {}, String(title.length)), h('small', {}, 'Title characters')),
        h('div', { class: 'stat' }, h('b', {}, String(desc.length)), h('small', {}, 'Description characters')),
        h('div', { class: 'stat' }, h('b', {}, String(Object.keys(meta).length)), h('small', {}, 'Meta tags')),
        h('div', { class: 'stat' }, h('b', {}, String(issues.length)), h('small', {}, 'Issues'))),

      h('h3', {}, 'Google-style result'),
      h('div', { class: 'serp' },
        h('span', { class: 'serpUrl' }, og.url || 'https://example.com › page'),
        h('span', { class: 'serpTitle' }, title || '(no title)'),
        h('span', { class: 'serpDesc' }, desc || '(no description — search engines will invent one)')),

      h('h3', {}, 'Social card preview'),
      h('div', { class: 'ogCard' },
        og.image ? h('img', { src: og.image, alt: 'Open Graph image preview', referrerpolicy: 'no-referrer', onerror: e => { e.target.replaceWith(h('div', { class: 'ogImageFallback' }, 'Image could not load here (it may block hotlinking) — the URL is still in your tags.')); } })
          : h('div', { class: 'ogImageFallback' }, 'No og:image'),
        h('div', { class: 'ogBody' },
          h('small', {}, (og.url ? new URL(og.url, 'https://example.com').hostname : 'example.com').toUpperCase()),
          h('b', {}, og.title || '(no og:title)'),
          h('p', {}, og.desc || '(no og:description)'))),

      h('h3', {}, 'Findings'),
      issues.length
        ? h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
          h('thead', {}, h('tr', {}, ['Area', 'Issue', 'Fix'].map(x => h('th', {}, x)))),
          h('tbody', {}, issues.map(([a, b, c]) => h('tr', {}, h('td', {}, a), h('td', {}, b), h('td', {}, c))))))
        : h('p', { class: 'msg ok' }, 'No common problems found in the tags you pasted.'),
      h('details', { style: { marginTop: '14px' } }, h('summary', {}, 'All tags found'),
        h('div', { class: 'tablewrap' }, h('table', { class: 'dataTable' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Value'))),
          h('tbody', {}, Object.entries(meta).sort().map(([k, v]) => h('tr', {}, h('td', { class: 'mono' }, k), h('td', {}, v))))))),
    );
    status(note, 'Analysed locally. No page was fetched, so this reflects exactly the HTML you pasted.', 'ok');
  };

  pane.append(
    panel(
      h('h3', {}, 'Meta tag & social preview analyser'),
      fld('Paste the page HTML', input, 'The <head> is enough; a full page also lets the H1 be checked'),
      row(h('button', { type: 'button', class: 'btn', onclick: check }, 'Analyse'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => { input.value = ''; out.innerHTML = ''; status(note, '', 'plain'); } }, 'Clear')),
      note,
    ),
    out,
    h('p', { class: 'hint' }, 'No URL fetching: this tool never contacts the site. Paste the source (View Source → copy) so private or staging pages stay private. An og:image is shown only if the browser can load it directly.'),
  );
}

/* ================================================================ schema */

const SCHEMAS = {
  Article: {
    fields: [['headline', 'Headline', 'text'], ['author', 'Author name', 'text'], ['datePublished', 'Published', 'date'], ['dateModified', 'Modified', 'date'], ['image', 'Image URL', 'url'], ['description', 'Description', 'textarea'], ['url', 'Page URL', 'url']],
    build: v => ({ '@context': 'https://schema.org', '@type': 'Article', headline: v.headline, author: { '@type': 'Person', name: v.author }, datePublished: v.datePublished, dateModified: v.dateModified || v.datePublished, image: v.image ? [v.image] : undefined, description: v.description, mainEntityOfPage: v.url }),
    required: ['headline', 'author'],
  },
  Product: {
    fields: [['name', 'Product name', 'text'], ['description', 'Description', 'textarea'], ['image', 'Image URL', 'url'], ['brand', 'Brand', 'text'], ['price', 'Price', 'text'], ['currency', 'Currency', 'text'], ['availability', 'Availability', 'select'], ['url', 'Product URL', 'url']],
    build: v => ({ '@context': 'https://schema.org', '@type': 'Product', name: v.name, description: v.description, image: v.image ? [v.image] : undefined, brand: v.brand ? { '@type': 'Brand', name: v.brand } : undefined, offers: v.price ? { '@type': 'Offer', price: v.price, priceCurrency: v.currency || 'NPR', availability: v.availability || 'https://schema.org/InStock', url: v.url } : undefined }),
    required: ['name'],
  },
  LocalBusiness: {
    fields: [['name', 'Business name', 'text'], ['street', 'Street', 'text'], ['city', 'City', 'text'], ['region', 'Region / province', 'text'], ['postal', 'Postal code', 'text'], ['country', 'Country code', 'text'], ['phone', 'Phone', 'text'], ['url', 'Website', 'url'], ['opening', 'Opening hours', 'text']],
    build: v => ({ '@context': 'https://schema.org', '@type': 'LocalBusiness', name: v.name, address: { '@type': 'PostalAddress', streetAddress: v.street, addressLocality: v.city, addressRegion: v.region, postalCode: v.postal, addressCountry: v.country || 'NP' }, telephone: v.phone, url: v.url, openingHours: v.opening }),
    required: ['name', 'city'],
  },
  Organization: {
    fields: [['name', 'Organisation', 'text'], ['url', 'Website', 'url'], ['logo', 'Logo URL', 'url'], ['description', 'Description', 'textarea'], ['sameAs', 'Profile URLs (one per line)', 'textarea']],
    build: v => ({ '@context': 'https://schema.org', '@type': 'Organization', name: v.name, url: v.url, logo: v.logo, description: v.description, sameAs: (v.sameAs || '').split('\n').map(s => s.trim()).filter(Boolean) }),
    required: ['name'],
  },
  FAQPage: {
    fields: [['q1', 'Question 1', 'text'], ['a1', 'Answer 1', 'textarea'], ['q2', 'Question 2', 'text'], ['a2', 'Answer 2', 'textarea'], ['q3', 'Question 3', 'text'], ['a3', 'Answer 3', 'textarea']],
    build: v => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [1, 2, 3].filter(i => v['q' + i] && v['a' + i]).map(i => ({ '@type': 'Question', name: v['q' + i], acceptedAnswer: { '@type': 'Answer', text: v['a' + i] } })) }),
    required: ['q1', 'a1'],
  },
  BreadcrumbList: {
    fields: [['items', 'Breadcrumbs', 'textarea'], ['urls', 'URLs (one per line, same order)', 'textarea']],
    build: v => {
      const names = (v.items || '').split('\n').map(s => s.trim()).filter(Boolean);
      const urls = (v.urls || '').split('\n').map(s => s.trim()).filter(Boolean);
      return { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: names.map((n, i) => ({ '@type': 'ListItem', position: i + 1, name: n, item: urls[i] })) };
    },
    required: ['items'],
  },
  Event: {
    fields: [['name', 'Event name', 'text'], ['start', 'Starts', 'date'], ['end', 'Ends', 'date'], ['location', 'Venue', 'text'], ['address', 'Address', 'text'], ['url', 'Event URL', 'url'], ['description', 'Description', 'textarea']],
    build: v => ({ '@context': 'https://schema.org', '@type': 'Event', name: v.name, startDate: v.start, endDate: v.end || v.start, eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode', location: { '@type': 'Place', name: v.location, address: v.address }, url: v.url, description: v.description }),
    required: ['name', 'start', 'location'],
  },
};

function buildSchema(pane) {
  const note = msg();
  const typeSel = h('select', { 'aria-label': 'Schema type' }, ...Object.keys(SCHEMAS).map(k => h('option', { value: k }, k)));
  const formHost = h('div');
  const out = area('', 14);
  const values = {};

  const renderForm = () => {
    formHost.innerHTML = '';
    const def = SCHEMAS[typeSel.value];
    def.fields.forEach(([key, label, kind]) => {
      let control;
      if (kind === 'textarea') control = h('textarea', { rows: 3, 'aria-label': label });
      else if (kind === 'select') control = h('select', { 'aria-label': label },
        ['https://schema.org/InStock', 'https://schema.org/OutOfStock', 'https://schema.org/PreOrder'].map(v => h('option', { value: v }, v.split('/').pop())));
      else control = h('input', { type: kind === 'date' ? 'date' : kind === 'url' ? 'url' : 'text', 'aria-label': label });
      control.value = values[key] || '';
      control.addEventListener('input', () => { values[key] = control.value; });
      formHost.append(fld(label + (def.required.includes(key) ? ' *' : ''), control));
    });
  };

  const generate = () => {
    const def = SCHEMAS[typeSel.value];
    const missing = def.required.filter(k => !String(values[k] || '').trim());
    if (missing.length) { status(note, 'Fill the required fields: ' + missing.join(', '), 'wa'); return; }
    const data = def.build(values);
    const clean = obj => {
      if (Array.isArray(obj)) return obj.map(clean).filter(v => v !== undefined);
      if (obj && typeof obj === 'object') {
        const o = {};
        Object.entries(obj).forEach(([k, v]) => {
          if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) return;
          o[k] = clean(v);
        });
        return o;
      }
      return obj;
    };
    const json = JSON.stringify(clean(data), null, 2);
    try { JSON.parse(json); } catch (e) { status(note, 'Generated JSON is invalid: ' + e.message, 'err'); return; }
    out.value = '<script type="application/ld+json">\n' + json + '\n</script>';
    status(note, 'Valid JSON-LD generated. Paste it in the <head> or <body> of the page. Test the live URL with Google’s Rich Results Test.', 'ok');
  };

  typeSel.addEventListener('change', () => { renderForm(); generate(); });
  pane.append(
    panel(
      h('h3', {}, 'Schema markup (JSON-LD) generator'),
      fld('Type', typeSel, 'Covers the types most sites actually use'),
      formHost,
      row(h('button', { type: 'button', class: 'btn', onclick: generate }, 'Generate JSON-LD'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => { if (await copyText(out.value)) status(note, 'Copied.', 'ok'); } }, 'Copy'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => downloadText(out.value, 'schema.jsonld', 'application/ld+json') }, 'Download')),
      note,
    ),
    panel(h('h3', {}, 'Output'), out),
    h('p', { class: 'hint' }, 'Only add markup that matches what is actually on the page. Structured data that describes invisible content can trigger a manual action. This tool does not validate against Google’s live Rich Results service.'),
  );
  renderForm();
  generate();
}

/* ================================================================ app */

export function render(host, ctx = {}) {
  tabbed(host, [
    { key: 'robots', label: 'robots.txt', build: buildRobots },
    { key: 'sitemap', label: 'Sitemap', build: buildSitemap },
    { key: 'meta', label: 'Meta & social', build: buildMeta },
    { key: 'schema', label: 'Schema markup', build: buildSchema },
  ], ctx.tab, { app: 'web-seo', label: 'SEO sections' });
}
