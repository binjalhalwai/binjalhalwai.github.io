/* app.js — tool registry, searchable directory and hash router.
   Each app is a separate ES module loaded only when it is opened, so the
   directory stays light and one broken tool cannot stop the others.
   Phase-1 tools are unchanged; phase-2 apps are added beside them. */

import { h, $, status } from './core.js';

const ICONS = {
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 17 4.5-4.5 3 3 2.5-2.5L20 18"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v3M14 20h3M20 20h.5"/>',
  csv: '<path d="M4 4h16v16H4z"/><path d="M4 9h16M4 15h16M9 4v16M15 4v16"/>',
  annotate: '<path d="M4 20 3 15l9.5-9.5a2.1 2.1 0 0 1 3 3L6 18z"/><path d="M14 5h7M18 2v6"/>',
  signature: '<path d="M3 17c3 0 4-9 6.5-9S11 17 14 17c2 0 3-4 4-4 1.2 0 1.5 3 3 3"/><path d="M3 21h18"/>',
  board: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/><path d="M7 12c2-4 4 3 6-1s3 1 4-1"/>',
  diff: '<path d="M6 3v12a3 3 0 0 0 3 3h9"/><path d="m15 15 3 3-3 3"/><path d="M18 3v8a3 3 0 0 1-3 3H6"/><path d="m9 9-3 3 3 3"/>',
  text: '<path d="M4 6h16M4 10h16M4 14h11M4 18h7"/>',
  code: '<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="M9 12h6M9 16h6"/>',
  design: '<circle cx="12" cy="12" r="9"/><circle cx="9" cy="9" r="1.3"/><circle cx="15" cy="9" r="1.3"/><circle cx="9.5" cy="15" r="1.3"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/><path d="M12 14v3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  invoice: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 .5l2-2a4 4 0 0 0-5.6-5.6l-1 1"/><path d="M14 11a4 4 0 0 0-6-.5l-2 2A4 4 0 0 0 11.6 18l1-1"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16M15 4v16"/>',
  sheet: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16M15 4v16"/><path d="m7 15 2-3 2 2 3-4"/>',
  chart: '<path d="M4 20V4M4 20h16"/><rect x="7" y="12" width="3" height="6"/><rect x="12" y="8" width="3" height="10"/><rect x="17" y="5" width="3" height="13"/>',
  regex: '<path d="M4 7h4M4 12h4M4 17h4"/><circle cx="14" cy="7" r="2"/><circle cx="18" cy="12" r="2"/><circle cx="13" cy="17" r="2"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  wallet: '<path d="M3 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 7V6a2 2 0 0 1 2-2h11"/><circle cx="16" cy="13" r="1.4"/>',
  task: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="m8 12 2.5 2.5L16 9"/>',
  grad: '<path d="M2 8l10-4 10 4-10 4z"/><path d="M6 10v5c0 1.5 3 3 6 3s6-1.5 6-3v-5"/><path d="M22 8v6"/>',
  image2: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 15h5l2-3 3 4 2-2 3 3"/><circle cx="9" cy="8" r="1.4"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v18H6a2 2 0 0 1-2-2z"/><path d="M4 17h15"/>',
};

const MODULES = {
  'text-studio': () => import('./text-studio.js'),
  'dev-toolbox': () => import('./dev-toolbox.js'),
  'document-toolkit': () => import('./document-toolkit.js'),
  'image-extras': () => import('./image-extras.js'),
  'design-studio': () => import('./design-studio.js'),
  'password-generator': () => import('./password-generator.js'),
  'utm-builder': () => import('./utm-builder.js'),
  'focus-timer': () => import('./focus-timer.js'),
  'invoice-builder': () => import('./invoice-builder.js'),
  'spreadsheet': () => import('./spreadsheet.js'),
  'dev-advanced': () => import('./dev-advanced.js'),
  'finance-advanced': () => import('./finance-advanced.js'),
  'image-advanced': () => import('./image-advanced.js'),
  'web-seo': () => import('./web-seo.js'),
  'productivity': () => import('./productivity.js'),
  'education': () => import('./education.js'),
  'docx': () => import('./docx.js'),
};

/** Build a directory entry for one function inside a tabbed app. */
const sub = (app, tab, name, cat, icon, tagline, desc, keywords, tags) => ({
  id: `${app}--${tab}`, app, tab, route: `#/${app}/${tab}`, name, cat, icon,
  tagline, desc, keywords, tags, load: MODULES[app],
});

const TOOLS = [
  /* ------------------------------------------------ text */
  sub('text-studio', 'analyze', 'Text Analyzer', 'Text', ICONS.text,
    'Word count, reading time, keywords and a readability score.',
    'Paste any text to get words, characters, sentences, paragraphs, unique words, reading and speaking time, the most repeated keywords and a Flesch readability score with long-sentence warnings. Copy the summary or download a report.',
    'word count character counter reading time readability flesch grade keywords sentences paragraphs speaking time essay', ['Word count', 'Readability', 'Keywords']),
  sub('text-studio', 'case', 'Case & Slug Converter', 'Text', ICONS.text,
    'UPPERCASE, Title Case, camelCase, snake_case, kebab-case and URL slugs.',
    'Convert selected text between eleven formats at once: upper, lower, title, sentence, camelCase, PascalCase, snake_case, kebab-case, CONSTANT_CASE, dot.case and a clean URL slug that strips accents and punctuation.',
    'uppercase lowercase title case sentence camel snake kebab constant slug url seo convert naming', ['11 formats', 'URL slug', 'Copy']),
  sub('text-studio', 'replace', 'Find & Replace', 'Text', ICONS.text,
    'Replace text with regex, whole-word and case options — see every match first.',
    'Search and replace inside any text with a plain string or a regular expression. Toggle case sensitivity and whole words, preview the match count and each hit with its context and capture groups before you copy or download the result.',
    'find replace regex regular expression search substitute match whole word capture groups', ['Regex', 'Match preview', 'Groups']),
  sub('text-studio', 'lines', 'Line Tools', 'Text', ICONS.text,
    'Deduplicate, sort, shuffle, trim, number and prefix lines.',
    'Clean up any list: trim spaces, remove empty lines, remove duplicates ignoring case, sort A→Z or by length, reverse, shuffle, number the lines or add a prefix — with a live count of what changed.',
    'dedupe duplicates sort lines list clean trim shuffle number prefix remove empty', ['Deduplicate', 'Sort', 'Shuffle']),
  sub('text-studio', 'lorem', 'Lorem Ipsum Generator', 'Text', ICONS.text,
    'Placeholder paragraphs, sentences or words for mockups.',
    'Generate placeholder text as paragraphs, sentences or single words, with optional <p> tags and a classic “Lorem ipsum” opening. Choose how much you need and copy it straight into a design.',
    'lorem ipsum placeholder dummy text mockup paragraphs sentences design filler', ['Paragraphs', '<p> tags', 'Copy']),
  sub('text-studio', 'extract', 'Data Extractor', 'Text', ICONS.text,
    'Pull emails, links, phone numbers, dates and amounts out of any text.',
    'Paste an email, a page of text or open a .txt file to collect every email address, URL, phone number, date, money amount, hashtag and @mention. Duplicates are removed, each type can be copied separately and everything exports to CSV.',
    'extract emails phone numbers links urls dates amounts scrape parse text csv mentions hashtags', ['Emails', 'Links', 'CSV export']),

  /* ------------------------------------------------ documents (new) */
  sub('document-toolkit', 'text-to-pdf', 'Text to PDF', 'Documents', ICONS.doc,
    'Turn plain text into a paginated PDF with margins and page numbers.',
    'Paste text or open a .txt file, choose A4 or Letter, font, size, line height and margins, then download a real PDF with wrapped lines and page numbers. Built in the browser — no upload, no account.',
    'text to pdf txt pdf generator convert document pages margins print a4 letter', ['A4/Letter', 'Page numbers', 'Offline']),
  sub('document-toolkit', 'markdown', 'Markdown Editor', 'Documents', ICONS.doc,
    'Write Markdown with a live preview and export clean HTML.',
    'A Markdown editor with a live, sanitised preview: headings, lists, tables, quotes, code blocks, links and images. Download the source as .md or a standalone, styled .html file — or copy the generated HTML.',
    'markdown editor preview md html converter readme tables code export', ['Live preview', 'Tables', 'HTML export']),
  sub('document-toolkit', 'table', 'Markdown Table Builder', 'Data', ICONS.table,
    'Turn CSV or TSV rows into an aligned Markdown table.',
    'Paste comma, tab or pipe separated rows and get a neatly padded Markdown table with per-column alignment for GitHub, docs and README files. Copy it or download table.md.',
    'markdown table csv tsv convert github readme alignment pipe generate', ['Alignment', 'CSV → MD', 'Padded']),

  /* ------------------------------------------------ data (phase 1) */
  {
    id: 'csv-cleaner', app: 'csv-cleaner', route: '#/csv-cleaner', name: 'CSV Data Cleaner', cat: 'Data', icon: ICONS.csv,
    tagline: 'Trim spaces, drop empty rows and remove duplicates — with a preview.',
    desc: 'Paste or open a CSV file, clean it with quoted-field-safe parsing, review every change in a preview table with counts, then download the cleaned CSV. Nothing leaves the browser.',
    keywords: 'csv cleaner clean dedupe deduplicate duplicates empty rows trim spaces spreadsheet excel data preview download',
    tags: ['Deduplicate', 'Trim', 'Preview'], load: () => import('./csv-cleaner.js'),
  },

  /* ------------------------------------------------ developer */
  sub('dev-toolbox', 'json', 'JSON Formatter', 'Developer', ICONS.code,
    'Format, minify, validate and inspect JSON with error positions.',
    'Paste an API response or config file to format it with 2 spaces, 4 spaces or tabs, minify it, sort keys and see key count, depth and size. Invalid JSON is reported with the exact line and column.',
    'json formatter beautify minify validate pretty print sort keys api response config', ['Format', 'Minify', 'Line/column errors']),
  sub('dev-toolbox', 'base64', 'Base64 Encoder', 'Developer', ICONS.code,
    'Encode text or files to Base64 and decode it back, UTF-8 safe.',
    'Convert text to Base64 and back without breaking Nepali or emoji, switch to the URL-safe alphabet, or turn a file (up to 5 MB) into a data URL for embedding.',
    'base64 encode decode data url utf8 file image embed url safe', ['UTF-8 safe', 'Data URL', 'URL-safe']),
  sub('dev-toolbox', 'url', 'URL Parser & Encoder', 'Developer', ICONS.link,
    'Break a URL into its parts, read query parameters and strip trackers.',
    'Parse any URL into protocol, host, path and every query parameter, encode or decode components, and remove utm_, fbclid, gclid and other tracking parameters in one click.',
    'url parser query string params encode decode percent tracking utm strip link', ['Query params', 'Tracking strip', 'Encode']),
  sub('dev-toolbox', 'html', 'HTML Entity Encoder', 'Developer', ICONS.code,
    'Escape or decode HTML entities and strip tags to plain text.',
    'Escape <, >, & and quotes for safe display, decode &amp;-style entities back to characters, or strip every tag and keep only the readable text.',
    'html entities escape unescape encode decode strip tags text', ['Escape', 'Decode', 'Strip tags']),
  sub('dev-toolbox', 'hash', 'Hash & Checksum', 'Developer', ICONS.lock,
    'SHA-1, SHA-256, SHA-384 and SHA-512 for text or files.',
    'Generate a SHA hash of any text or file up to 100 MB in hex and Base64, then paste the published checksum to confirm it matches before you install or share the download.',
    'sha256 sha1 sha512 checksum hash verify file integrity download md5', ['SHA-2', 'File hashing', 'Compare']),
  sub('dev-toolbox', 'jwt', 'JWT Decoder', 'Developer', ICONS.lock,
    'Read a JWT header and payload, with expiry warnings.',
    'Decode the header and claims of any JSON Web Token, see issued, expiry and not-before times with an expired warning, and read the signature — which is never verified, so a valid token is not proven genuine.',
    'jwt json web token decode header payload claims expiry bearer auth', ['Header', 'Claims', 'Expiry']),
  sub('dev-toolbox', 'uuid', 'UUID Generator', 'Developer', ICONS.code,
    'UUID v4 values and random tokens from the browser CSPRNG.',
    'Generate up to 200 UUID v4 identifiers at once, with optional uppercase and no hyphens, or cryptographically random hex tokens from 8 to 128 characters for API keys and test data.',
    'uuid guid v4 generator random token id unique crypto', ['UUID v4', 'Bulk', 'CSPRNG']),
  sub('dev-toolbox', 'timestamp', 'Unix Timestamp Converter', 'Developer', ICONS.clock,
    'Convert Unix seconds or milliseconds to dates — and back.',
    'See the current Unix time and convert any timestamp to ISO 8601, local time and a relative label, or pick a local date and time to get its Unix value. Seconds and milliseconds are detected automatically.',
    'unix timestamp epoch convert iso 8601 date time milliseconds seconds timezone', ['Seconds & ms', 'ISO 8601', 'Local time']),

  /* ------------------------------------------------ images */
  {
    id: 'image-toolkit', app: 'image-toolkit', route: '#/image-toolkit', name: 'Image Toolkit', cat: 'Images', icon: ICONS.image,
    tagline: 'Convert, compress, resize, crop, batch-process and inspect images.',
    desc: 'Six image jobs in one place: PNG/JPG/WebP conversion, quality compression with a real before/after size, exact pixel or percentage resizing, a drag-to-crop box, batch conversion to a ZIP, and a full file readout.',
    keywords: 'image photo png jpg jpeg webp convert converter compress compression optimise optimize resize resizer crop cropper batch metadata dimensions size',
    tags: ['Convert', 'Compress', 'Resize'], load: () => import('./image-toolkit.js'),
  },
  sub('image-extras', 'favicon', 'Favicon & Icon Pack', 'Images', ICONS.image,
    'Every favicon size, a real .ico, a manifest and the link tags.',
    'Turn one image into a complete icon set: 16, 32, 48, 64, 128, 180, 192 and 512 px PNGs, a multi-size favicon.ico, an Apple touch icon, site.webmanifest and the HTML link tags — all in one ZIP.',
    'favicon ico icon generator apple touch icon manifest png sizes website logo', ['ICO writer', '8 sizes', 'Manifest']),
  sub('image-extras', 'watermark', 'Watermark Images', 'Images', ICONS.image,
    'Stamp text watermarks across one image or a whole batch.',
    'Add a text watermark with a choice of position or tiling, size, opacity, rotation, colour and outline, then download a single image or up to twenty at once as a ZIP.',
    'watermark batch images text logo copyright protect photos stamp', ['Batch', '9 positions', 'Tiling']),
  sub('image-extras', 'blur', 'Privacy Blur & Redact', 'Images', ICONS.lock,
    'Blur or black out faces, numbers and addresses before sharing.',
    'Paint over anything private with a real blur brush or solid black boxes, undo mistakes, and export a flattened PNG where the hidden detail is gone from the pixels — not just covered by an overlay.',
    'blur redact censor screenshot privacy hide face address receipt pixelate', ['Blur brush', 'Black box', 'Flattened']),
  sub('image-extras', 'palette', 'Colour Palette Extractor', 'Images', ICONS.design,
    'Pull the dominant colours out of any image as hex codes.',
    'Read up to eight distinct colours from a photo, logo or screenshot with their share of the image, then copy the hex list, CSS variables or a palette.json file.',
    'color palette extractor image hex dominant colours css variables design', ['8 colours', 'CSS variables', 'JSON']),
  {
    id: 'screenshot-annotator', app: 'screenshot-annotator', route: '#/screenshot-annotator', name: 'Screenshot Annotator', cat: 'Images', icon: ICONS.annotate,
    tagline: 'Arrows, boxes, numbered markers and text on any screenshot.',
    desc: 'Mark up a screenshot for a bug report or a handover: arrows, rectangles, ellipses, numbered markers, text notes and freehand pen, with undo and redo. Export a PNG or JPG at full resolution.',
    keywords: 'screenshot annotate annotation arrows boxes numbers markers text notes bug report image markup',
    tags: ['Arrows', 'Boxes', 'Numbers'], load: () => import('./annotator.js'),
  },

  /* ------------------------------------------------ design */
  sub('design-studio', 'color', 'Colour Converter', 'Design', ICONS.design,
    'HEX, RGB and HSL with tints, shades and harmonies.',
    'Convert any colour between HEX, RGB and HSL, copy it as a CSS variable, and generate six tints, six shades and five harmony colours — click any swatch to copy its hex.',
    'color converter hex rgb hsl palette tints shades complementary triadic design', ['HEX/RGB/HSL', 'Tints & shades', 'Harmonies']),
  sub('design-studio', 'gradient', 'CSS Gradient Generator', 'Design', ICONS.design,
    'Linear or radial gradients with the CSS ready to copy.',
    'Build a linear or radial gradient with two or three colour stops and any angle, watch it update live, and copy the finished CSS rule.',
    'gradient css generator linear radial background design colours', ['2 or 3 stops', 'Angle', 'CSS']),
  sub('design-studio', 'contrast', 'Contrast Checker', 'Design', ICONS.design,
    'WCAG AA and AAA contrast ratios, with a one-click fix.',
    'Measure the contrast between text and background against WCAG AA and AAA for normal and large text, see a live sample, and let the fix button adjust lightness until the pair passes.',
    'contrast wcag accessibility aa aaa ratio color text background a11y', ['WCAG AA/AAA', 'Live sample', 'Auto-fix']),
  sub('design-studio', 'type', 'Type Scale Generator', 'Design', ICONS.design,
    'A modular font scale with rem values and CSS variables.',
    'Pick a base size and a ratio to generate a consistent h1–small scale, preview it in a system, serif or mono face, and copy the CSS custom properties.',
    'typography type scale font size rem modular scale css headings design', ['6 levels', 'rem values', 'CSS']),

  /* ------------------------------------------------ business */
  sub('invoice-builder', 'main', 'Invoice Builder', 'Business', ICONS.invoice,
    'A printable invoice with live totals, tax and discount.',
    'Fill in your business, client and line items to get a clean invoice with tax, discount and totals in eight currencies. Print or save as PDF from the browser, or download a standalone HTML invoice.',
    'invoice bill receipt quotation tax discount business freelance print pdf billing', ['Print/PDF', 'Tax & discount', '8 currencies']),
  sub('utm-builder', 'main', 'UTM Link Builder', 'Business', ICONS.link,
    'Campaign links with correct, consistent UTM parameters.',
    'Build trackable campaign links with source, medium, campaign, term and content, using presets for Facebook, newsletter, Google Ads and WhatsApp. It validates the destination and shows the final tagged URL.',
    'utm campaign link builder tracking analytics marketing social newsletter google ads', ['Presets', 'Validation', 'Copy link']),

  /* ------------------------------------------------ utilities */
  {
    id: 'qr-studio', app: 'qr-studio', route: '#/qr-studio', name: 'QR Code Studio', cat: 'Utilities', icon: ICONS.qr,
    tagline: 'Make URL, text, contact and Wi-Fi QR codes — and scan them back.',
    desc: 'Build a QR code for a link, plain text, a contact card or a Wi-Fi network. Choose size, colours and error correction, download as PNG or SVG, then check any code with the built-in scanner.',
    keywords: 'qr code qrcode generator scan scanner url link wifi wi-fi vcard contact svg png share',
    tags: ['URL', 'Text', 'Wi-Fi'], load: () => import('./qr-studio.js'),
  },
  sub('password-generator', 'main', 'Password Generator', 'Utilities', ICONS.lock,
    'Strong passwords, passphrases and PINs — never sent anywhere.',
    'Generate passwords with your choice of character sets, memorable multi-word passphrases or numeric PINs using the browser’s cryptographic random source, with an entropy estimate and crack-time explanation.',
    'password generator passphrase strong random secure pin entropy crypto', ['CSPRNG', 'Passphrases', 'Entropy']),
  sub('focus-timer', 'main', 'Focus Timer', 'Utilities', ICONS.clock,
    'A Pomodoro timer with breaks, rounds and a chime.',
    'Run 25-minute focus rounds with short and long breaks, adjustable durations and a progress ring. The countdown uses real time so it stays accurate in a background tab, and the page title shows what is left.',
    'pomodoro focus timer productivity study break countdown work sessions', ['Pomodoro', 'Rounds', 'Chime']),

  /* ------------------------------------------------ creative & documents (phase 1) */
  {
    id: 'whiteboard', app: 'whiteboard', route: '#/whiteboard', name: 'Whiteboard', cat: 'Creative', icon: ICONS.board,
    tagline: 'A quick canvas for sketching, explaining and exporting a PNG.',
    desc: 'Sketch an idea or a workflow on a full-width canvas with several colours, four pen sizes, an eraser, undo and redo. Export the board as a transparent or white-background PNG.',
    keywords: 'whiteboard draw sketch canvas pen eraser colours export png diagram ideas',
    tags: ['Draw', 'Eraser', 'Export PNG'], load: () => import('./whiteboard.js'),
  },
  {
    id: 'text-difference-checker', app: 'text-difference-checker', route: '#/text-difference-checker', name: 'Text Difference Checker', cat: 'Documents', icon: ICONS.diff,
    tagline: 'Compare two versions line by line and see every change.',
    desc: 'Paste an original and a revised text to see added, removed and changed lines with word-level highlighting, change totals, a unified diff and a saved HTML comparison report.',
    keywords: 'text diff difference compare comparison changed lines additions removals versions document revision',
    tags: ['Line diff', 'Word diff', 'HTML report'], load: () => import('./text-diff.js'),
  },
  {
    id: 'signature-maker', app: 'signature-maker', route: '#/signature-maker', name: 'Signature Maker', cat: 'Documents', icon: ICONS.signature,
    tagline: 'Draw a signature with mouse, pen or finger and save a transparent PNG.',
    desc: 'Draw on a smooth canvas with adjustable pen thickness and ink colour, undo mistakes, then download a cropped, transparent PNG that drops cleanly onto documents and forms.',
    keywords: 'signature sign draw esign e-sign png transparent handwriting pen touch',
    tags: ['Draw', 'Thickness', 'Transparent PNG'], load: () => import('./signature.js'),
  },

  /* ================================================= round 3 — spreadsheets */
  sub('spreadsheet', 'viewer', 'Spreadsheet Viewer', 'Spreadsheets', ICONS.sheet,
    'Open CSV, XLSX or JSON and read it as a sortable table.',
    'Load a CSV, TSV, Excel workbook or JSON file and browse it as a real table: sort any column, filter every cell, page through large files, switch worksheets and export the result as CSV, XLSX or JSON. Type detection runs on each column.',
    'excel xlsx csv viewer spreadsheet open sort filter table workbook json import preview', ['XLSX', 'Sort & filter', 'Export']),
  sub('spreadsheet', 'stats', 'Column Statistics', 'Spreadsheets', ICONS.chart,
    'Missing values, distinct counts and full numeric summaries.',
    'See the type, count, missing values and distinct values for every column, plus min, max, mean, median, standard deviation and quartiles for numeric columns, and a correlation matrix across them.',
    'statistics spreadsheet mean median standard deviation quartiles correlation missing values summary excel', ['Mean/median', 'Std dev', 'Correlation']),
  sub('spreadsheet', 'pivot', 'Pivot Table Builder', 'Spreadsheets', ICONS.sheet,
    'Group rows, split by a second column and aggregate the values.',
    'Build a pivot-style summary without Excel: choose a group column, optionally split the columns by another field, then sum, average, count, min, max or count distinct values — with totals and a CSV/XLSX export.',
    'pivot table group by sum average count excel summary crosstab aggregate', ['Group by', '6 aggregations', 'Totals']),
  sub('spreadsheet', 'charts', 'Spreadsheet Charts', 'Spreadsheets', ICONS.chart,
    'Bar, line, area, pie and scatter charts from your data.',
    'Pick a category column and one or more numeric columns to draw a bar, line, area, pie or scatter chart, then download the chart as a PNG or inspect the plotted values in a table.',
    'chart graph spreadsheet bar line pie scatter visualise csv excel png', ['5 chart types', 'PNG export', 'Multi-series']),
  sub('spreadsheet', 'convert', 'CSV ⇄ JSON Converter', 'Spreadsheets', ICONS.code,
    'Convert CSV, TSV and JSON both ways, plus Markdown tables.',
    'Paste CSV, TSV or JSON and convert it to any of the others: an array of objects, delimited text or a Markdown table. The upload in the Viewer tab is not required.',
    'csv json convert tsv markdown table transform data', ['CSV→JSON', 'JSON→CSV', 'Markdown']),
  sub('spreadsheet', 'validate', 'Data Validation Checker', 'Spreadsheets', ICONS.task,
    'Find missing values, duplicates, stray spaces and type errors.',
    'Scan a loaded spreadsheet for empty headings, missing values, text inside numeric columns, leading or trailing spaces, repeated values and fully duplicated rows. Fix spaces and duplicates in place, and download the findings as CSV.',
    'validate data quality duplicates missing values spreadsheet excel clean check', ['Duplicates', 'Missing values', 'Fix in place']),

  /* ================================================= round 3 — developer */
  sub('dev-advanced', 'regex', 'Regex Tester', 'Developer', ICONS.regex,
    'Test a pattern as you type, with highlighted matches and groups.',
    'Write or paste a regular expression, toggle the g/i/m/s/u flags, and see every match highlighted in your test text with its index and capture groups. A replacement preview supports $1, $2 and named groups, and eight common patterns are one click away.',
    'regex regular expression tester match groups flags replace highlight javascript', ['Live highlight', 'Groups', 'Replace preview']),
  sub('dev-advanced', 'sql', 'SQL Formatter', 'Developer', ICONS.code,
    'Format long SQL queries into readable clauses, or minify them.',
    'Paste a query and get keywords uppercased, one clause per line and conditions indented — SELECT, JOINs, WHERE, GROUP BY, ORDER BY, CTEs and INSERT/UPDATE/DELETE. Strings, comments and quoted identifiers are preserved; Minify collapses it back to one line.',
    'sql formatter beautify minify query select join mysql postgres sqlite', ['Format', 'Minify', 'Strings safe']),
  sub('dev-advanced', 'xml', 'XML Formatter', 'Developer', ICONS.code,
    'Validate, indent or minify XML with real parser errors.',
    'Check that XML is well-formed with the browser’s parser, indent it by nesting depth, or minify it to a single line. Errors from mismatched tags or bad characters are shown before anything is changed.',
    'xml formatter validator pretty print minify indent parse well-formed', ['Validate', 'Indent', 'Minify']),
  sub('dev-advanced', 'cron', 'Cron Builder', 'Developer', ICONS.clock,
    'Build a five-field cron schedule and see the next five runs.',
    'Set minute, hour, day, month and weekday with ranges, steps and lists, read the schedule in plain English, and preview the next five run times. Seven presets cover the usual jobs.',
    'cron crontab schedule builder expression next runs server job', ['5 fields', 'Next runs', 'Presets']),
  sub('dev-advanced', 'reference', 'HTTP & MIME Reference', 'Developer', ICONS.book,
    'Search status codes and MIME types offline.',
    'A searchable reference of 31 HTTP status codes with when to use each, and 40 MIME types with their file extensions — including the ones people constantly look up, like 422, 429, 503 and application/ld+json.',
    'http status code mime type content-type reference 404 500 422 429 lookup', ['31 codes', '40 MIME types', 'Offline']),

  /* ================================================= round 3 — finance */
  sub('finance-advanced', 'portfolio', 'Portfolio Tracker', 'Finance', ICONS.wallet,
    'Track holdings, cost, current value and allocation — privately.',
    'Enter your own symbols, quantities, average costs and latest prices to see invested amount, current value, unrealised profit or loss, return percentage, weight of each holding and an allocation chart. Nothing is fetched, and saving to this browser is opt-in.',
    'portfolio tracker nepse shares holdings profit loss allocation investment average cost', ['No live data', 'Allocation chart', 'CSV export']),
  sub('finance-advanced', 'goal', 'Investment Goal Planner', 'Finance', ICONS.chart,
    'How much to invest monthly to reach a target amount.',
    'Enter a target, a time horizon and an expected return to get the monthly amount needed, with any lump sum you already hold taken into account. Includes an inflation-adjusted target and a year-by-year projection.',
    'goal planner monthly investment sip target corpus retirement savings projection', ['Reverse SIP', 'Inflation', 'Projection']),
  sub('finance-advanced', 'ipo', 'IPO Return Calculator', 'Finance', ICONS.wallet,
    'Work out profit and return after an IPO allotment.',
    'Enter the issue price, units applied, units allotted and the listing or selling price to see the cost of the units you actually received, the capital blocked while applying, selling charges, net profit and return on allotted and applied capital.',
    'ipo allotment return nepse listing gain shares apply issue price profit', ['Allotment ratio', 'Net profit', 'NPR']),
  sub('finance-advanced', 'real', 'Inflation-Adjusted Return', 'Finance', ICONS.chart,
    'What a return is really worth after inflation.',
    'Compare a nominal return with inflation to see the real annual return, the future value in today’s money and how much purchasing power is lost — and the nominal rate needed just to stand still.',
    'inflation real return fisher purchasing power nominal interest investment', ['Real return', 'Fisher formula', 'NPR']),

  /* ================================================= round 3 — images */
  sub('image-advanced', 'compare', 'Image Comparison', 'Images', ICONS.image2,
    'Compare two images with a slider and a pixel-difference score.',
    'Load a before and an after image and drag a slider to reveal each one. A sampled pixel comparison reports how much of the picture actually changed, and both dimensions and file sizes are shown side by side.',
    'image compare comparison before after slider diff pixel difference screenshot', ['Slider', 'Diff score', 'Sizes']),
  sub('image-advanced', 'contact', 'Contact Sheet Maker', 'Images', ICONS.image2,
    'Turn a folder of images into one labelled grid image.',
    'Choose several images, set the number of columns, cell size, gap and background, and download a single contact sheet with optional file names drawn underneath each thumbnail.',
    'contact sheet grid collage thumbnails batch images overview png', ['Multi-image', 'Labels', 'PNG']),
  sub('image-advanced', 'bg', 'Background Remover', 'Images', ICONS.image2,
    'Remove a flat background colour and keep transparency.',
    'Click the background colour in the preview, tune the tolerance and edge softness, and download a transparent PNG. Built for logos, product shots and scans — it is a colour key, not an AI subject detector.',
    'background remover transparent png remove white background logo product photo colour key', ['Transparent PNG', 'Tolerance', 'Click to sample']),
  sub('image-advanced', 'replace', 'Colour Replacer', 'Images', ICONS.design,
    'Swap one colour for another while keeping folds and shading.',
    'Sample a colour, choose a replacement and adjust the tolerance. With shading on, the recoloured area keeps its brightness pattern so fabric folds and edges survive instead of turning into a flat block.',
    'replace colour recolor image logo change hue clothes product photo', ['Sample colour', 'Keep shading', 'PNG']),
  sub('image-advanced', 'perspective', 'Perspective Correction', 'Images', ICONS.image2,
    'Straighten a photographed page, sign or whiteboard.',
    'Drag four handles onto the corners of the subject and the tool maps that quadrilateral onto a rectangle with a projective transform, with bilinear sampling and your chosen output size.',
    'perspective correction keystone straighten document photo scan four point transform', ['4 handles', 'Projective', 'PNG']),
  sub('image-advanced', 'clean', 'Metadata Cleaner', 'Images', ICONS.lock,
    'Strip EXIF, GPS and camera data before sharing a photo.',
    'Re-encodes the image through a canvas so EXIF, GPS coordinates, camera model and software tags are gone, then reports the before and after file size and whether metadata markers remain.',
    'exif remove metadata gps privacy photo camera strip clean share', ['EXIF/GPS', 'Before/after', 'JPEG/PNG/WebP']),
  sub('image-advanced', 'aspect', 'Aspect Ratio & DPI', 'Images', ICONS.chart,
    'Simplify a ratio, find the nearest standard and plan print size.',
    'Enter pixel dimensions to get the simplified ratio, the closest standard ratio, megapixels and the printable size at any DPI — or work out how many pixels a given print size needs.',
    'aspect ratio calculator dpi print size pixels cm inches megapixels resize', ['Simplified ratio', 'Print size', 'DPI']),

  /* ================================================= round 3 — seo */
  sub('web-seo', 'robots', 'robots.txt Generator', 'SEO', ICONS.globe,
    'Allow, block and point crawlers at your sitemap.',
    'Build a robots.txt with allowed and disallowed paths, an optional crawl delay and a sitemap line, plus a one-click block for AI training crawlers. Copy or download the file.',
    'robots txt generator crawler allow disallow sitemap crawl delay seo', ['Allow/Disallow', 'Sitemap line', 'AI bots']),
  sub('web-seo', 'sitemap', 'XML Sitemap Generator', 'SEO', ICONS.globe,
    'Turn a list of pages into a valid sitemap.xml.',
    'Paste your paths, set an optional last-modified date, change frequency and priority, and download a valid sitemap.xml with duplicates removed and the 50,000-URL limit flagged.',
    'sitemap xml generator urlset seo pages lastmod priority changefreq', ['Valid XML', 'Duplicates removed', 'Download']),
  sub('web-seo', 'meta', 'Meta & Social Preview', 'SEO', ICONS.globe,
    'Check titles, descriptions, Open Graph and Twitter cards.',
    'Paste a page’s HTML to see how it would appear in a Google result and in a social card, with length warnings for the title and description and a checklist for canonical, Open Graph, Twitter, robots and H1 tags. Nothing is fetched.',
    'meta tags seo preview open graph twitter card title description canonical serp social share', ['Google preview', 'OG card', 'No fetching']),
  sub('web-seo', 'schema', 'Schema Markup Generator', 'SEO', ICONS.code,
    'JSON-LD for articles, products, businesses, FAQs and more.',
    'Fill in a short form to generate valid JSON-LD for Article, Product, LocalBusiness, Organization, FAQPage, BreadcrumbList or Event, with required fields enforced and the script tag ready to paste.',
    'schema structured data json-ld generator article product faq local business seo rich results', ['7 types', 'Required fields', 'JSON-LD']),

  /* ================================================= round 3 — productivity */
  sub('productivity', 'kanban', 'Kanban Board', 'Productivity', ICONS.task,
    'Drag cards across To do, In progress and Done.',
    'A three-column board with draggable cards, edit and delete, plus arrow buttons for touch screens. Export or import the board as JSON; changes are saved in this browser only.',
    'kanban board tasks todo doing done project drag drop productivity', ['Drag & drop', 'JSON export', 'Local only']),
  sub('productivity', 'habits', 'Habit Tracker', 'Productivity', ICONS.task,
    'Tick habits for the last seven days and watch your streak.',
    'Add habits and tick each day you complete them. The table shows a seven-day view, the current streak and a weekly completion count, saved in this browser.',
    'habit tracker streak daily weekly routine productivity check', ['7-day view', 'Streaks', 'Local only']),
  sub('productivity', 'planner', 'Day Planner', 'Productivity', ICONS.clock,
    'Plan a day in half-hour slots and export or print it.',
    'Fill half-hour slots from 06:00 to 22:00 for any date, with the current slot highlighted. Export the day as Markdown or print it, and keep a separate plan for every date.',
    'day planner schedule time blocking hourly agenda print productivity', ['Half-hour slots', 'Per date', 'Print']),
  sub('productivity', 'decision', 'Decision Matrix', 'Productivity', ICONS.task,
    'Score options against weighted criteria and rank them.',
    'List the options and the criteria with weights, score each option out of ten, and get a weighted ranking with bars and the best option per criterion — so the trade-off is explicit.',
    'decision matrix weighted scoring options criteria compare choose prioritise', ['Weights', 'Ranking', 'Scores']),

  /* ================================================= round 3 — education */
  sub('education', 'calc', 'Scientific Calculator', 'Education', ICONS.chart,
    'Trig, logs, powers, factorial and memory — with history.',
    'A keyboard-friendly scientific calculator with sin/cos/tan in degrees or radians, inverse trig, log, ln, roots, powers, factorial, percentages, π, e and a running history. Expressions are parsed properly, without eval().',
    'scientific calculator trigonometry logarithms powers factorial sine cosine tangent math', ['DEG/RAD', 'History', 'No eval']),
  sub('education', 'percent', 'Percentage Calculator', 'Education', ICONS.chart,
    'Six percentage questions answered in one place.',
    'Find X% of Y, what percent X is of Y, percentage change, add or subtract a percentage, or reverse a percentage — with the formula explained under each result.',
    'percentage calculator percent change increase decrease discount reverse math', ['6 modes', 'Change %', 'Explained']),
  sub('education', 'gpa', 'GPA / CGPA Calculator', 'Education', ICONS.grad,
    'Weighted GPA from course credits and letter grades.',
    'Add courses with credits and grades to get a credit-weighted GPA or CGPA on the common Nepali 4.0 letter scale, with total credits, grade points and the grade table shown.',
    'gpa cgpa calculator credits grades percentage nepal university result', ['Credit weighted', 'Grade table', 'Nepali scale']),
  sub('education', 'cite', 'Citation Formatter', 'Education', ICONS.book,
    'APA 7, MLA 9 and Chicago references for books and web pages.',
    'Fill in author, year, title, publisher or journal, volume/pages and URL to get a formatted reference and in-text citation in APA 7, MLA 9 or Chicago style.',
    'citation formatter apa mla chicago reference bibliography essay research', ['APA 7', 'MLA 9', 'Chicago']),
  sub('education', 'cards', 'Flashcard Trainer', 'Education', ICONS.book,
    'Make a deck, study it shuffled and track what you know.',
    'Add cards or import a “front, back” list, then study the deck shuffled: flip each card, mark what you knew and get a first-pass score. Cards are saved in this browser and export to CSV.',
    'flashcards study revision memorize deck quiz learning exam', ['Shuffle', 'Flip', 'CSV export']),

  /* ================================================= round 3 — documents */
  sub('docx', 'extract', 'DOCX Text Extractor', 'Documents', ICONS.doc,
    'Read the text and tables out of a Word .docx file.',
    'Open a .docx and get its paragraphs, headings and tables as plain text, with word and paragraph counts. Copy it or download as .txt or Markdown — the file is opened in the page, never uploaded.',
    'docx word extract text document convert read paragraphs tables copy', ['Paragraphs', 'Tables', '.txt/.md']),
  sub('docx', 'write', 'Markdown to DOCX', 'Documents', ICONS.doc,
    'Turn Markdown into a real Word document.',
    'Paste Markdown and download a genuine .docx with Word headings, real bullet and numbered lists, bold and italic runs, code blocks, quotes and bordered tables. Built with the ZIP library already bundled for the PDF tools.',
    'markdown docx word convert document export headings tables lists', ['Real .docx', 'Tables', 'Offline']),
];

const CATS = ['All', 'Text', 'Documents', 'Data', 'Spreadsheets', 'Developer', 'Design', 'Images', 'Finance', 'Business', 'Productivity', 'Education', 'SEO', 'Utilities', 'Creative'];
const app = $('#app');
let cleanup = null;
let routeToken = 0;
let lastCard = null;      // the card that was clicked, so focus can return to it

/* ------------------------------------------------------------- directory */

function renderDirectory() {
  document.title = 'Work Tools — Binjal Hub';
  let query = '';
  let cat = 'All';

  const input = h('input', {
    type: 'search', id: 'toolSearch', placeholder: `Search ${TOOLS.length} tools — excel, regex, pdf, colour, portfolio…`,
    'aria-label': 'Search tools', autocomplete: 'off',
  });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter by category' });
  const grid = h('div', { class: 'cards' });
  const count = h('p', { class: 'count', role: 'status', 'aria-live': 'polite' });
  const none = h('p', { class: 'empty', hidden: true },
    'No tool matches that search. Try “pdf”, “json”, “colour”, “password” or clear the box.');

  const chipButtons = CATS.map(c => {
    const b = h('button', { type: 'button', class: 'chip' + (c === 'All' ? ' on' : ''), 'aria-pressed': c === 'All' ? 'true' : 'false' }, c);
    b.addEventListener('click', () => {
      cat = c;
      chipButtons.forEach(x => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-pressed', x === b ? 'true' : 'false');
      });
      apply();
    });
    chips.append(b);
    return b;
  });

  TOOLS.forEach(t => {
    const card = h('a', {
      class: 'card', href: t.route, 'data-cat': t.cat,
      'data-q': (t.name + ' ' + t.tagline + ' ' + t.desc + ' ' + t.keywords + ' ' + t.tags.join(' ')).toLowerCase(),
    },
      h('span', { class: 'ico', html: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${t.icon}</svg>` }),
      h('h2', {}, t.name),
      h('p', {}, t.tagline),
      h('span', { class: 'tags' }, t.tags.slice(0, 3).map(x => h('span', { class: 'tag' }, x))),
    );
    grid.append(card);
  });

  grid.addEventListener('click', e => { lastCard = e.target.closest ? e.target.closest('.card') : null; });

  function apply() {
    const q = query.toLowerCase().trim();
    const words = q ? q.split(/\s+/) : [];
    let shown = 0;
    Array.from(grid.children).forEach(card => {
      const okCat = cat === 'All' || card.dataset.cat === cat;
      const okQ = words.every(w => card.dataset.q.includes(w));
      card.hidden = !(okCat && okQ);
      if (!card.hidden) shown++;
    });
    none.hidden = shown > 0;
    count.textContent = shown === TOOLS.length
      ? `${TOOLS.length} tools · everything runs on your device`
      : `${shown} of ${TOOLS.length} tools`;
  }
  input.addEventListener('input', () => { query = input.value; apply(); });

  app.append(
    h('section', { class: 'hero' },
      h('h1', {}, 'Small jobs, ', h('span', {}, 'done in the browser.')),
      h('p', {}, `${TOOLS.length} practical tools for text, documents, images, design and data. Files are read on this device only — nothing is uploaded, and there is no account, install, API key or file-size paywall.`),
    ),
    h('div', { class: 'toolbar' },
      h('div', { class: 'searchbox' },
        h('span', { html: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' }),
        input,
      ),
    ),
    chips,
    count,
    grid,
    none,
  );
  apply();
}

/* ------------------------------------------------------------- tool panel
   The directory stays on the page the whole time. A tool opens in a full-screen
   panel above it, so the search box, the chosen category and the scroll position
   are exactly as the visitor left them when the panel is closed.
   Every card is still a real link to #/app/tab, so deep links, "open in new tab",
   the browser Back button and shared URLs keep working. */

const DIR_TITLE = 'Work Tools — Binjal Hub';
let panel = null, panelTitle = null, panelDesc = null, panelBody = null, panelScroll = null, panelName = null;
let canGoBack = false;   // true once an in-page click/back-forward opened the panel (so Close can use history.back)

function buildPanel() {
  if (panel) return;
  panelTitle = h('h1', { id: 'tpTitle' });
  panelDesc = h('p');
  panelBody = h('div', { class: 'tpbody' });
  panelName = h('span', { class: 'tpname', 'aria-hidden': 'true' });
  panelScroll = h('div', { class: 'tpscroll' },
    h('div', { class: 'tpin' },
      h('header', { class: 'toolhead' }, panelTitle, panelDesc),
      panelBody));
  panel = h('div', { id: 'toolPanel', class: 'tpanel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tpTitle', hidden: true },
    h('div', { class: 'tpbar' },
      h('button', { type: 'button', class: 'btn gh sm tpback', onclick: closeTool }, '← All tools'),
      panelName,
      h('button', { type: 'button', class: 'btn sm tpclose', 'aria-label': 'Close tool and return to all tools', onclick: closeTool }, '✕ Close')),
    panelScroll);
  document.body.append(panel);
}

/* Everything behind the panel is made inert, so Tab and screen readers stay inside it. */
function setBehind(open) {
  document.querySelectorAll('main, .top, footer').forEach(el => {
    if (open) el.setAttribute('inert', ''); else el.removeAttribute('inert');
  });
  document.documentElement.classList.toggle('tool-open', open);
}

function teardownTool() {
  if (typeof cleanup === 'function') { try { cleanup(); } catch (e) { console.error(e); } }
  cleanup = null;
  if (panelBody) panelBody.innerHTML = '';
}

function hidePanel() {
  teardownTool();
  if (panel) panel.hidden = true;
  setBehind(false);
  document.title = DIR_TITLE;          // after cleanup, because some tools rewrite the title
  const card = lastCard;
  lastCard = null;
  if (card && document.contains(card)) { try { card.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
}

function closeTool() {
  if (canGoBack) { canGoBack = false; history.back(); return; }   // the hashchange handler hides the panel
  try { history.replaceState(null, '', location.pathname + location.search + '#/'); } catch (e) { location.hash = '#/'; }
  route(false);
}

async function renderTool(tool, tab, token) {
  document.title = `${tool.name} — Binjal Hub Work Tools`;
  panelTitle.textContent = tool.name;
  panelName.textContent = tool.name;
  panelDesc.textContent = tool.desc;
  try {
    const mod = await tool.load();
    if (token !== routeToken) return;   // a newer route took over while this module loaded
    const result = mod.render(panelBody, { tab });
    if (typeof result === 'function') cleanup = result;
  } catch (e) {
    console.error(e);
    panelBody.append(h('p', { class: 'msg err' }, 'This tool could not start: ' + (e && e.message ? e.message : e) +
      '. Please reload the page; if it keeps failing, check that every file in the tools folder was uploaded.'));
  }
}

function renderMissing(id) {
  document.title = 'Tool not found — Binjal Hub Work Tools';
  panelTitle.textContent = 'That tool is not here';
  panelName.textContent = '';
  panelDesc.textContent = `No tool named “${id}”. It may have moved — the directory lists everything that exists.`;
}

/* ------------------------------------------------------------- router */

function route(viaNav) {
  const parts = decodeURIComponent((location.hash || '').replace(/^#\/?/, '')).trim().split('/').filter(Boolean);
  if (!parts.length) {                      // directory
    routeToken++;
    canGoBack = false;
    if (panel && !panel.hidden) hidePanel();
    return;
  }
  const [appId, tab] = parts;
  const tool = (tab && TOOLS.find(t => t.app === appId && t.tab === tab))
    || TOOLS.find(t => t.app === appId)
    || TOOLS.find(t => t.id === appId);
  buildPanel();
  const wasOpen = !panel.hidden;
  teardownTool();
  const token = ++routeToken;
  panel.hidden = false;
  setBehind(true);
  panelScroll.scrollTop = 0;
  if (viaNav) canGoBack = true;
  if (tool) renderTool(tool, tab, token); else renderMissing(parts.join('/'));
  if (!wasOpen) { const c = panel.querySelector('.tpclose'); if (c) c.focus({ preventScroll: true }); }
}

/* Esc closes the panel, unless the visitor is typing or a dialog (e.g. "Add text") is open. */
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !panel || panel.hidden || e.defaultPrevented) return;
  if (document.querySelector('body > .modal')) return;
  const t = e.target;
  if (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')) return;
  closeTool();
});

/* Keep the page heading and title in step with the tab strip, so a shared
   #/app/tab link always names the function the visitor is looking at. */
document.addEventListener('worktools:tab', e => {
  const { app: appId, tab } = e.detail || {};
  const entry = TOOLS.find(t => t.app === appId && t.tab === tab);
  if (!entry) return;
  const h1 = document.querySelector('.toolhead h1');
  const desc = document.querySelector('.toolhead p');
  const bar = document.querySelector('.tpname');
  if (h1) h1.textContent = entry.name;
  if (desc) desc.textContent = entry.desc;
  if (bar) bar.textContent = entry.name;
  document.title = `${entry.name} — Binjal Hub Work Tools`;
});

renderDirectory();
window.addEventListener('hashchange', () => route(true));
route(false);

/* Theme toggle: same storage key as the rest of the site. */
const themeBtn = $('#themeBtn');
if (themeBtn) {
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('aiph_theme', next); } catch (e) {}
    themeBtn.setAttribute('aria-pressed', next === 'dark' ? 'true' : 'false');
  });
  themeBtn.setAttribute('aria-pressed', document.documentElement.getAttribute('data-theme') === 'dark' ? 'true' : 'false');
}

/* Small public surface used by the smoke tests and by pages that want to
   deep-link into a tool. */
window.WorkTools = {
  tools: TOOLS.map(t => ({ id: t.id, app: t.app, tab: t.tab, name: t.name, cat: t.cat, route: t.route, tags: t.tags })),
  route, status,
};
