/* password-generator.js — passwords, passphrases and PINs from the browser's
   cryptographic random source. Nothing is stored, logged or sent. */

import { h, status, downloadText } from './core.js';
import { copyText, fld, randInt, pick, entropyBits } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);
const msg = () => h('p', { class: 'msg', hidden: true });

const SETS = {
  lower: 'abcdefghijklmnopqrstuvwxyz',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  digits: '0123456789',
  symbols: '!#$%&*+-=?@^_~',
};
const AMBIGUOUS = /[Il1O0o`|'"]/g;

const WORDS = ('acorn amber anchor apple arrow atlas autumn badge bamboo basket beacon berry birch biscuit blanket blossom bolt bottle branch brave bread brick bridge bright brook bubble bucket butter cabin cactus camel candle candy canvas canyon carbon carpet castle cedar chalk cheese cherry chess chief citrus cliff cloud clover coast coffee comet copper coral cotton crane crater cream crimson crystal daisy dawn delta desert diamond dome donkey dragon drift eagle earth ember falcon feather fern field finch fire flame flint flower forest fossil fountain fox frost galaxy garden garlic gecko ginger glacier glass globe gold grain grape grass gravel green grove guitar harbor hazel heron hill honey horizon horse island ivory jackal jade jasmine jelly jewel jigsaw jungle kettle kite koala ladder lagoon lamp lantern leaf lemon lens lilac lily linen lizard lobster lotus lunar magnet mango maple marble meadow melon meteor mint mirror mist monkey moon moss mountain mouse nectar needle nickel night noble north nutmeg oak ocean olive onyx orange orbit orchid otter owl oyster paddle panda paper parrot peach pearl pebble pelican pepper petal piano pigeon pine planet plum pond poppy prairie prism pumpkin quartz quill rabbit radish raven reed ribbon rice river robin rocket rose ruby sail salmon sand sapphire satin scale school shell shore silk silver sky slate snow sparrow spice spring spruce star steam steel stone storm sugar summit sunset swan sweet syrup teak teal tent thistle thunder tiger timber toffee topaz torch trail tulip turtle valley vanilla velvet violet walnut wave wheat willow window winter wolf yarrow zebra zephyr zinc').split(' ');

const STRENGTH = bits => {
  if (bits < 40) return { label: 'Weak', tone: 'bad', pct: Math.max(8, bits / 80 * 100) };
  if (bits < 60) return { label: 'Fair', tone: 'wa', pct: bits / 80 * 100 };
  if (bits < 80) return { label: 'Strong', tone: 'ok', pct: bits / 80 * 100 };
  return { label: 'Very strong', tone: 'ok', pct: 100 };
};

const humanTime = bits => {
  const seconds = Math.pow(2, bits) / 2 / 1e10;   // 10 billion guesses per second
  if (seconds < 1) return 'instantly';
  const units = [[31557600, 'years'], [86400, 'days'], [3600, 'hours'], [60, 'minutes'], [1, 'seconds']];
  for (const [size, name] of units) {
    if (seconds >= size) {
      const n = seconds / size;
      if (name === 'years' && n > 1e6) return 'longer than the universe has existed';
      return `${n < 10 ? n.toFixed(1) : Math.round(n).toLocaleString()} ${name}`;
    }
  }
  return 'instantly';
};

function buildPassword(pane) {
  const note = msg();
  const mode = h('select', { 'aria-label': 'Type' },
    h('option', { value: 'password' }, 'Random password'),
    h('option', { value: 'passphrase' }, 'Passphrase'),
    h('option', { value: 'pin' }, 'Numeric PIN'));
  const length = h('input', { type: 'range', min: '6', max: '64', value: '16' });
  const lengthOut = h('output', { class: 'mono' }, '16');
  const words = h('input', { type: 'range', min: '3', max: '10', value: '6' });
  const wordsOut = h('output', { class: 'mono' }, '6');
  const count = h('input', { type: 'number', min: '1', max: '20', value: '5' });
  const opts = {
    lower: h('input', { type: 'checkbox', checked: true }),
    upper: h('input', { type: 'checkbox', checked: true }),
    digits: h('input', { type: 'checkbox', checked: true }),
    symbols: h('input', { type: 'checkbox', checked: true }),
  };
  const noAmbiguous = h('input', { type: 'checkbox', checked: true });
  const capWords = h('input', { type: 'checkbox', checked: true });
  const sep = h('select', {}, h('option', { value: '-' }, 'Hyphen -'), h('option', { value: '.' }, 'Dot .'),
    h('option', { value: ' ' }, 'Space'), h('option', { value: '_' }, 'Underscore _'), h('option', { value: '' }, 'None'));
  const addNumber = h('input', { type: 'checkbox', checked: true });
  const out = h('textarea', { rows: '9', readonly: true, spellcheck: 'false', class: 'mono passwordOut' });
  const meter = h('div', { class: 'meter' }, h('span', {}));
  const strength = h('p', { class: 'strength' });
  const pwRow = h('div', { class: 'panel' });
  const phraseRow = h('div', { class: 'panel' });
  const pinRow = h('div', { class: 'panel' });

  const passwordModeRows = h('div', {},
    h('div', { class: 'row' }, fld('Length', length), h('span', { class: 'hint' }, lengthOut)),
    h('div', { class: 'row wrap' },
      h('label', { class: 'check' }, opts.lower, h('span', {}, 'a-z')),
      h('label', { class: 'check' }, opts.upper, h('span', {}, 'A-Z')),
      h('label', { class: 'check' }, opts.digits, h('span', {}, '0-9')),
      h('label', { class: 'check' }, opts.symbols, h('span', {}, '!@#$')),
      h('label', { class: 'check' }, noAmbiguous, h('span', {}, 'Avoid look-alikes (I l 1 O 0)')),
    ));

  const generateOne = () => {
    if (mode.value === 'pin') {
      const n = Math.max(4, Math.min(12, Math.round(+length.value / 2) + 2));
      return Array.from({ length: n }, () => randInt(10)).join('');
    }
    if (mode.value === 'passphrase') {
      const n = +words.value;
      const chosen = Array.from({ length: n }, () => pick(WORDS));
      const parts = chosen.map(w => capWords.checked ? w[0].toUpperCase() + w.slice(1) : w);
      let phrase = parts.join(sep.value);
      if (addNumber.checked) phrase += sep.value + randInt(90) + 10;
      return phrase;
    }
    const active = Object.entries(opts).filter(([k, el]) => el.checked).map(([k]) => SETS[k]);
    if (!active.length) return '';
    const alphabet = active.join('').replace(noAmbiguous.checked ? AMBIGUOUS : /$^/, '');
    const n = +length.value;
    const chars = Array.from({ length: n }, () => alphabet[randInt(alphabet.length)]);
    // guarantee at least one character from every selected set
    active.forEach((set, i) => {
      const clean = set.replace(noAmbiguous.checked ? AMBIGUOUS : /$^/, '');
      if (clean) chars[i] = clean[randInt(clean.length)];
    });
    for (let i = chars.length - 1; i > 0; i--) { const j = randInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
    return chars.join('');
  };

  const bitsFor = sample => {
    if (mode.value === 'pin') return entropyBits(sample.length, 10);
    if (mode.value === 'passphrase') return entropyBits(+words.value, WORDS.length) + (addNumber.checked ? 6.5 : 0);
    const alphabet = Object.entries(opts).filter(([, el]) => el.checked)
      .reduce((n, [k]) => n + (SETS[k].replace(noAmbiguous.checked ? AMBIGUOUS : /$^/, '').length), 0);
    return entropyBits(+length.value, alphabet || 1);
  };

  const generate = () => {
    const n = Math.max(1, Math.min(20, parseInt(count.value, 10) || 1));
    const list = Array.from({ length: n }, generateOne).filter(Boolean);
    if (!list.length) { status(note, 'Select at least one character type.', 'wa'); return; }
    out.value = list.join('\n');
    const bits = bitsFor(list[0]);
    const s = STRENGTH(bits);
    meter.firstChild.style.width = Math.min(100, s.pct) + '%';
    meter.className = 'meter ' + s.tone;
    strength.innerHTML = `<b>${s.label}</b> · about ${Math.round(bits)} bits of entropy · a machine guessing 10 billion times a second would need ${humanTime(bits)}.`;
    status(note, `${list.length} ${mode.value === 'passphrase' ? 'passphrase' : mode.value === 'pin' ? 'PIN' : 'password'}${list.length === 1 ? '' : 's'} generated with the browser’s CSPRNG.`, 'ok');
  };

  const syncMode = () => {
    passwordModeRows.hidden = mode.value !== 'password';
    phraseRow.hidden = mode.value !== 'passphrase';
    pinRow.hidden = mode.value !== 'pin';
    generate();
  };

  mode.addEventListener('change', syncMode);
  [length, words].forEach(el => el.addEventListener('input', () => {
    lengthOut.value = length.value; lengthOut.textContent = length.value;
    wordsOut.value = words.value; wordsOut.textContent = words.value;
  }));
  [length, words, count, sep, capWords, addNumber, noAmbiguous, ...Object.values(opts)]
    .forEach(el => el.addEventListener('change', generate));
  length.addEventListener('change', generate);
  words.addEventListener('change', generate);
  count.addEventListener('change', generate);

  pwRow.append(passwordModeRows);
  phraseRow.append(
    h('div', { class: 'row' }, fld('Words', words), h('span', { class: 'hint' }, wordsOut)),
    h('div', { class: 'row' },
      fld('Separator', sep),
      h('label', { class: 'check' }, capWords, h('span', {}, 'Capitalise words')),
      h('label', { class: 'check' }, addNumber, h('span', {}, 'Add a number'))),
    h('p', { class: 'hint' }, `${WORDS.length} common words · 6 words ≈ 42 bits, 8 words ≈ 56 bits.`),
  );
  pinRow.append(h('p', { class: 'hint' }, 'A PIN is short by design — use it only for a device lock, never for an account password.'));

  pane.append(
    panel(
      h('div', { class: 'row' }, fld('What to generate', mode), fld('How many', count)),
      pwRow, phraseRow, pinRow,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: generate }, 'Generate again')),
      note,
    ),
    panel(
      h('h2', {}, 'Result'),
      out, meter, strength,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: async () => {
          const ok = await copyText(out.value);
          status(note, ok ? 'Copied to the clipboard.' : 'Copy failed — select the text and copy it.', ok ? 'ok' : 'err');
        } }, 'Copy all'),
        h('button', { type: 'button', class: 'btn gh', onclick: () => {
          downloadText(out.value, 'passwords.txt'); status(note, 'Downloaded passwords.txt — delete it after use.', 'ok');
        } }, 'Download .txt'),
      ),
      h('p', { class: 'hint' }, 'Generated in this page and never transmitted. Save passwords in a password manager, not in a text file.'),
    ),
  );
  syncMode();
}

export function render(root) {
  buildPassword(root);
  return () => {};
}
