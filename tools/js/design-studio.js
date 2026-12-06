/* design-studio.js — colour conversion, CSS gradients, WCAG contrast and a
   modular type scale. Pure CSS output, no images required. */

import { h, status } from './core.js';
import { tabbed, copyText, fld, parseColor, rgbToHex, rgbToHsl, hslToRgb, mixColors,
  contrastRatio, relativeLuminance, clamp01 } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });
const actions = (...kids) => h('div', { class: 'row' }, ...kids);

/* ------------------------------------------------------------- colour */

function buildColor(pane) {
  const note = msg();
  const picker = h('input', { type: 'color', value: '#a3b565', 'aria-label': 'Colour picker' });
  const hex = h('input', { type: 'text', value: '#a3b565', spellcheck: 'false', 'aria-label': 'Hex value' });
  const big = h('div', { class: 'colorBig' });
  const values = h('div', { class: 'colorValues' });
  const tints = h('div', { class: 'rampRow' });
  const shades = h('div', { class: 'rampRow' });
  const harmony = h('div', { class: 'rampRow' });

  let current = { r: 163, g: 181, b: 101 };

  const chip = (color, label) => {
    const c = rgbToHex(color.r, color.g, color.b);
    return h('button', {
      type: 'button', class: 'rampChip', title: `Copy ${c}`,
      style: { background: c }, 'aria-label': `${label} ${c}`,
      onclick: async () => {
        const ok = await copyText(c);
        status(note, ok ? `${c} copied.` : 'Copy failed.', ok ? 'ok' : 'err');
      },
    }, h('span', {}, c));
  };

  const draw = () => {
    const c = current;
    const hx = rgbToHex(c.r, c.g, c.b);
    const hsl = rgbToHsl(c.r, c.g, c.b);
    big.style.background = hx;
    values.innerHTML = '';
    const rows = [
      ['HEX', hx.toUpperCase()],
      ['RGB', `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`],
      ['HSL', `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`],
      ['CSS variable', `--brand: ${hx};`],
    ];
    rows.forEach(([k, v]) => {
      values.append(h('div', { class: 'colorValue' },
        h('small', {}, k), h('code', { class: 'mono' }, v),
        h('button', { type: 'button', class: 'btn sm gh', onclick: async () => {
          const ok = await copyText(v); status(note, ok ? `${k} copied.` : 'Copy failed.', ok ? 'ok' : 'err');
        } }, 'Copy')));
    });

    tints.innerHTML = ''; shades.innerHTML = ''; harmony.innerHTML = '';
    [10, 25, 40, 55, 70, 85].forEach(p => tints.append(chip(mixColors(c, { r: 255, g: 255, b: 255 }, p / 100), `Tint ${p}%`)));
    [10, 25, 40, 55, 70, 85].forEach(p => shades.append(chip(mixColors(c, { r: 0, g: 0, b: 0 }, p / 100), `Shade ${p}%`)));
    [['Complementary', (hsl.h + 180) % 360], ['Analogous −30°', (hsl.h + 330) % 360], ['Analogous +30°', (hsl.h + 30) % 360],
      ['Triadic +120°', (hsl.h + 120) % 360], ['Triadic +240°', (hsl.h + 240) % 360]]
      .forEach(([label, hue]) => harmony.append(chip(hslToRgb(hue, hsl.s / 100, hsl.l / 100), label)));

    status(note, `Contrast with white ${contrastRatio(c, { r: 255, g: 255, b: 255 }).toFixed(2)}:1 · with black ${contrastRatio(c, { r: 0, g: 0, b: 0 }).toFixed(2)}:1.`, 'info');
  };

  const apply = value => {
    const c = parseColor(value);
    if (!c) { status(note, 'Enter a hex value such as #a3b565, or an rgb()/hsl() colour.', 'err'); return; }
    current = c;
    const hx = rgbToHex(c.r, c.g, c.b);
    hex.value = hx;
    picker.value = hx.slice(0, 7);
    draw();
  };

  picker.addEventListener('input', () => apply(picker.value));
  hex.addEventListener('change', () => apply(hex.value));
  hex.addEventListener('keydown', e => { if (e.key === 'Enter') apply(hex.value); });

  pane.append(
    panel(
      h('div', { class: 'row' }, fld('Pick a colour', picker), fld('or type one', hex)),
      big, values, note,
    ),
    panel(h('h3', {}, 'Tints'), tints),
    panel(h('h3', {}, 'Shades'), shades),
    panel(h('h3', {}, 'Harmonies'), harmony),
  );
  draw();
}

/* ------------------------------------------------------------- gradient */

const grad = state => {
  const stops = state.mid
    ? `${state.a} 0%, ${state.b} 50%, ${state.c} 100%`
    : `${state.a} 0%, ${state.c} 100%`;
  return state.type === 'linear'
    ? `linear-gradient(${state.angle}deg, ${stops})`
    : `radial-gradient(circle at 50% 50%, ${stops})`;
};

function buildGradient(pane) {
  const note = msg();
  const a = h('input', { type: 'color', value: '#a3b565' });
  const c = h('input', { type: 'color', value: '#14170b' });
  const b = h('input', { type: 'color', value: '#f2f4ea' });
  const midOn = h('input', { type: 'checkbox' });
  const angle = h('input', { type: 'range', min: '0', max: '360', value: '135' });
  const angleText = h('output', { class: 'mono' }, '135°');
  const type = h('select', {}, h('option', { value: 'linear' }, 'Linear'), h('option', { value: 'radial' }, 'Radial'));
  const stage = h('div', { class: 'gradStage' });
  const out = h('textarea', { rows: '4', readonly: true, spellcheck: 'false', class: 'mono' });
  const midRow = h('div', { class: 'row', hidden: true }, fld('Middle colour', b));

  const css = () => {
    const state = { a: a.value, b: b.value, c: c.value, mid: midOn.checked, angle: +angle.value, type: type.value };
    const g = grad(state);
    stage.style.background = g;
    out.value = `.gradient {\n  background: ${g};\n}`;
  };

  [a, b, c, angle, type].forEach(el => el.addEventListener('input', css));
  midOn.addEventListener('change', () => { midRow.hidden = !midOn.checked; css(); });
  angle.addEventListener('input', () => { angleText.value = angle.value + '°'; angleText.textContent = angle.value + '°'; });

  pane.append(
    panel(
      h('div', { class: 'row' }, fld('Start', a), fld('End', c), fld('Type', type)),
      midRow,
      h('label', { class: 'check' }, midOn, h('span', {}, 'Add a middle stop')),
      h('div', { class: 'row' }, fld('Angle', angle), h('span', { class: 'hint' }, angleText)),
      stage,
    ),
    panel(h('h3', {}, 'CSS'), out, actions(
      h('button', { type: 'button', class: 'btn', onclick: async () => {
        const ok = await copyText(out.value);
        status(note, ok ? 'CSS copied.' : 'Copy failed.', ok ? 'ok' : 'err');
      } }, 'Copy CSS'),
      h('button', { type: 'button', class: 'btn gh', onclick: async () => {
        const value = grad({ a: a.value, b: b.value, c: c.value, mid: midOn.checked, angle: +angle.value, type: type.value });
        const ok = await copyText(value);
        status(note, ok ? 'Gradient value copied.' : 'Copy failed.', ok ? 'ok' : 'err');
      } }, 'Copy gradient value'),
    ), note),
  );
  css();
}

/* ------------------------------------------------------------- contrast */

const rate = (ratio, large) => {
  const aa = large ? 3 : 4.5;
  const aaa = large ? 4.5 : 7;
  return { aa: ratio >= aa, aaa: ratio >= aaa };
};

function buildContrast(pane) {
  const note = msg();
  const fg = h('input', { type: 'color', value: '#4b5040' });
  const bg = h('input', { type: 'color', value: '#f6f7f0' });
  const fgHex = h('input', { type: 'text', value: '#4b5040', spellcheck: 'false' });
  const bgHex = h('input', { type: 'text', value: '#f6f7f0', spellcheck: 'false' });
  const ratio = h('div', { class: 'ratioBig' });
  const badges = h('div', { class: 'badges' });
  const sample = h('div', { class: 'contrastSample' });
  const noteBox = h('p', { class: 'hint' });

  const draw = () => {
    const c1 = parseColor(fg.value) || { r: 0, g: 0, b: 0 };
    const c2 = parseColor(bg.value) || { r: 255, g: 255, b: 255 };
    const r = contrastRatio(c1, c2);
    ratio.innerHTML = '';
    ratio.append(h('b', {}, r.toFixed(2) + ':1'), h('small', {}, r >= 7 ? 'Excellent' : r >= 4.5 ? 'Good for body text' : r >= 3 ? 'Large text only' : 'Too low'));
    const normal = rate(r, false), large = rate(r, true);
    badges.innerHTML = '';
    const badge = (label, ok) => h('span', { class: 'badge ' + (ok ? 'ok' : 'bad') }, `${ok ? '✓' : '✗'} ${label}`);
    badges.append(
      badge('AA normal text', normal.aa), badge('AAA normal text', normal.aaa),
      badge('AA large text', large.aa), badge('AAA large text', large.aaa),
    );
    sample.style.color = fg.value;
    sample.style.background = bg.value;
    fgHex.value = fg.value;
    bgHex.value = bg.value;
    noteBox.textContent = normal.aa
      ? 'This pair passes WCAG AA for normal text. AAA needs 7:1.'
      : `Needs ${(4.5 - r).toFixed(2)} more contrast for AA body text. Use the fix button to adjust the text colour.`;
  };

  const fix = () => {
    const base = parseColor(fg.value);
    const back = parseColor(bg.value);
    if (!base || !back) return;
    const hsl = rgbToHsl(base.r, base.g, base.b);
    const darker = relativeLuminance(back) > 0.4;
    for (let step = 1; step <= 100; step++) {
      const l = clamp01((hsl.l + (darker ? -step : step)) / 100);
      if ((darker && l < 0) || (!darker && l > 1)) break;
      const candidate = hslToRgb(hsl.h, hsl.s / 100, l);
      if (contrastRatio(candidate, back) >= 4.5) {
        fg.value = rgbToHex(candidate.r, candidate.g, candidate.b).slice(0, 7);
        draw();
        status(note, `Adjusted lightness to ${Math.round(l * 100)}% — the pair now passes AA for normal text.`, 'ok');
        return;
      }
    }
    status(note, 'Could not reach 4.5:1 by changing only the text lightness. Try a different background.', 'wa');
  };

  [fg, bg].forEach(el => el.addEventListener('input', draw));
  [fgHex, bgHex].forEach(el => {
    el.addEventListener('change', () => {
      const c = parseColor(el.value);
      if (!c) { status(note, 'Invalid colour value.', 'err'); return; }
      const hx = rgbToHex(c.r, c.g, c.b).slice(0, 7);
      if (el === fgHex) fg.value = hx; else bg.value = hx;
      draw();
    });
  });

  pane.append(
    panel(
      h('div', { class: 'row' }, fld('Text colour', fg), fld('Background', bg)),
      h('div', { class: 'row' },
        fld('Text hex', fgHex), fld('Background hex', bgHex),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          const t = fg.value; fg.value = bg.value; bg.value = t; draw();
        } }, 'Swap')),
      ratio, badges,
      h('div', { class: 'contrastSample', style: { color: fg.value, background: bg.value } },
        h('b', {}, 'Large heading sample'), h('p', {}, 'Body text sample — 16px regular. WCAG AA needs 4.5:1 for text this size, and 3:1 for text at 24px or 19px bold.')),
      noteBox, note,
      actions(
        h('button', { type: 'button', class: 'btn', onclick: fix }, 'Fix to pass AA'),
        h('button', { type: 'button', class: 'btn gh', onclick: async () => {
          const ok = await copyText(sample.style.color);
          status(note, ok ? 'Text colour copied.' : 'Copy failed.', ok ? 'ok' : 'err');
        } }, 'Copy text colour'),
      ),
    ),
    panel(h('h3', {}, 'Passing pairs'), h('p', { class: 'hint' }, 'The darkest text on the lightest background and vice versa always pass. Use the fix button rather than guessing.')),
  );
  draw();
}

/* ------------------------------------------------------------- type */

function buildType(pane) {
  const note = msg();
  const base = h('input', { type: 'number', min: '12', max: '24', value: '16' });
  const ratioSel = h('select', {},
    h('option', { value: '1.125' }, '1.125 · minor second'), h('option', { value: '1.2' }, '1.2 · minor third'),
    h('option', { value: '1.25', selected: true }, '1.25 · major third'), h('option', { value: '1.333' }, '1.333 · perfect fourth'),
    h('option', { value: '1.414' }, '1.414 · augmented fourth'), h('option', { value: '1.5' }, '1.5 · perfect fifth'));
  const family = h('select', {},
    h('option', { value: 'system' }, 'System UI'), h('option', { value: 'serif' }, 'Serif'),
    h('option', { value: 'mono' }, 'Monospace'));
  const preview = h('div', { class: 'typePreview' });
  const css = h('textarea', { rows: '12', readonly: true, spellcheck: 'false', class: 'mono' });

  const families = {
    system: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  };

  const draw = () => {
    const b = Math.max(12, Math.min(24, parseInt(base.value, 10) || 16));
    const r = parseFloat(ratioSel.value);
    const levels = [
      ['h1', b * Math.pow(r, 4)], ['h2', b * Math.pow(r, 3)], ['h3', b * Math.pow(r, 2)],
      ['h4', b * r], ['body', b], ['small', b / r],
    ];
    preview.innerHTML = '';
    preview.style.fontFamily = families[family.value];
    levels.forEach(([name, px]) => {
      const rem = px / 16;
      preview.append(h('div', { class: 'typeRow', style: { fontSize: px + 'px', fontFamily: families[family.value] } },
        h('span', { class: 'typeMeta mono' }, `${name} · ${px.toFixed(1)}px · ${rem.toFixed(3)}rem`),
        h('span', {}, name === 'body' ? 'Body text — the size everything else is measured from.' : `${name.toUpperCase()} heading`)));
    });
    css.value = ':root {\n' + levels.map(([name, px]) =>
      `  --text-${name}: ${(px / 16).toFixed(3)}rem; /* ${px.toFixed(1)}px */`).join('\n') +
      `\n  --font-family: ${families[family.value]};\n  --line-height: 1.55;\n}`;
    status(note, `Scale ${r} · base ${b}px · largest ${(b * Math.pow(r, 4)).toFixed(1)}px.`, 'info');
  };

  [base, ratioSel, family].forEach(el => el.addEventListener('input', draw));

  pane.append(
    panel(h('div', { class: 'row' }, fld('Base size (px)', base), fld('Scale ratio', ratioSel), fld('Font family', family)), note),
    panel(h('h3', {}, 'Preview'), preview),
    panel(h('h3', {}, 'CSS custom properties'), css, actions(
      h('button', { type: 'button', class: 'btn', onclick: async () => {
        const ok = await copyText(css.value);
        status(note, ok ? 'Type scale CSS copied.' : 'Copy failed.', ok ? 'ok' : 'err');
      } }, 'Copy CSS'),
    )),
  );
  draw();
}

/* ------------------------------------------------------------- render */

export function render(root, opts = {}) {
  tabbed(root, [
    { key: 'color', label: 'Colour', build: buildColor },
    { key: 'gradient', label: 'Gradient', build: buildGradient },
    { key: 'contrast', label: 'Contrast', build: buildContrast },
    { key: 'type', label: 'Type scale', build: buildType },
  ], opts.tab, { app: 'design-studio', label: 'Design tools' });
  return () => {};
}
