/* focus-timer.js — a Pomodoro timer that keeps working while the tab is open.
   The countdown uses wall-clock time, so a throttled background tab does not drift. */

import { h, status } from './core.js';
import { fld } from './shared.js';

const panel = (...kids) => h('div', { class: 'panel' }, ...kids);

export function render(root) {
  const note = h('p', { class: 'msg', hidden: true });
  const focusMin = h('input', { type: 'number', min: '1', max: '90', value: '25' });
  const shortMin = h('input', { type: 'number', min: '1', max: '30', value: '5' });
  const longMin = h('input', { type: 'number', min: '1', max: '60', value: '15' });
  const rounds = h('input', { type: 'number', min: '1', max: '12', value: '4' });
  const soundOn = h('input', { type: 'checkbox', checked: true });

  const modeLabel = h('p', { class: 'timerMode' }, 'Focus');
  const clock = h('div', { class: 'timerClock', role: 'timer', 'aria-live': 'polite' }, '25:00');
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  ring.setAttribute('viewBox', '0 0 120 120');
  ring.setAttribute('class', 'timerRing');
  ring.setAttribute('aria-hidden', 'true');
  ring.innerHTML = '<circle cx="60" cy="60" r="52" class="ringBg"/><circle cx="60" cy="60" r="52" class="ringFg" transform="rotate(-90 60 60)"/>';
  const ringFg = ring.querySelector('.ringFg');
  const roundInfo = h('p', { class: 'hint' }, 'Round 1 of 4');
  const startBtn = h('button', { type: 'button', class: 'btn' }, 'Start');
  const resetBtn = h('button', { type: 'button', class: 'btn gh' }, 'Reset');
  const skipBtn = h('button', { type: 'button', class: 'btn gh' }, 'Skip');

  const steps = [
    { key: 'focus', label: 'Focus', minutes: () => +focusMin.value },
    { key: 'short', label: 'Short break', minutes: () => +shortMin.value },
    { key: 'long', label: 'Long break', minutes: () => +longMin.value },
  ];
  let stepIndex = 0;
  let remaining = steps[0].minutes() * 60 * 1000;
  let endAt = 0;
  let ticking = false;
  let round = 1;
  let audio = null;

  const total = () => steps[stepIndex].minutes() * 60 * 1000;

  const unlockAudio = () => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audio = audio || new Ctx();
      if (audio.state === 'suspended') audio.resume();
    } catch (e) { /* audio is optional */ }
  };

  const beep = () => {
    if (!soundOn.checked) return;
    try {
      unlockAudio();
      if (!audio) return;
      [0, 0.22, 0.44].forEach((offset, i) => {
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = 'sine';
        osc.frequency.value = i === 2 ? 1046 : 784;
        gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.22, audio.currentTime + offset + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.2);
        osc.connect(gain).connect(audio.destination);
        osc.start(audio.currentTime + offset);
        osc.stop(audio.currentTime + offset + 0.22);
      });
    } catch (e) { /* audio is a nicety, never a failure */ }
  };

  const paint = () => {
    const ms = ticking ? Math.max(0, endAt - Date.now()) : remaining;
    const secs = Math.ceil(ms / 1000);
    clock.textContent = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
    const frac = total() ? Math.min(1, ms / total()) : 0;
    const circumference = 2 * Math.PI * 52;
    ringFg.style.strokeDasharray = String(circumference);
    ringFg.style.strokeDashoffset = String(circumference * (1 - frac));
    modeLabel.textContent = steps[stepIndex].label;
    roundInfo.textContent = `Round ${round} of ${rounds.value} · ${steps[stepIndex].key === 'focus' ? 'work' : 'rest'}`;
    document.title = ticking ? `${clock.textContent} · ${steps[stepIndex].label}` : 'Focus timer — Binjal Hub Work Tools';
    startBtn.textContent = ticking ? 'Pause' : (ms < total() ? 'Resume' : 'Start');
    ringFg.classList.toggle('break', steps[stepIndex].key !== 'focus');
  };

  const setStep = (index, message) => {
    stepIndex = index;
    remaining = total();
    ticking = false;
    endAt = 0;
    if (message) status(note, message, 'ok');
    paint();
  };

  const advance = () => {
    beep();
    if (steps[stepIndex].key === 'focus') {
      if (round >= +rounds.value) {
        setStep(2, `Focus round ${round} finished — take a long break.`);
        round = 1;
      } else {
        setStep(1, `Focus round ${round} finished — take a short break.`);
        round += 1;
      }
    } else {
      setStep(0, steps[stepIndex].key === 'long' ? 'Break over — starting a fresh set.' : 'Break over — back to focus.');
    }
    paint();
  };

  let interval = 0;
  const tick = () => {
    if (!ticking) return;
    if (Date.now() >= endAt) { remaining = 0; advance(); return; }
    paint();
  };

  startBtn.addEventListener('click', () => {
    ticking = !ticking;
    if (ticking) {
      endAt = Date.now() + remaining;
      interval = interval || setInterval(tick, 250);
      status(note, `${steps[stepIndex].label} running — ${Math.ceil(remaining / 60000)} minute${Math.ceil(remaining / 60000) === 1 ? '' : 's'}.`, 'info');
      unlockAudio();   // a real user gesture is the only moment browsers allow this
    } else {
      remaining = Math.max(0, endAt - Date.now());
      status(note, 'Paused.', 'info');
    }
    paint();
  });

  resetBtn.addEventListener('click', () => {
    ticking = false; round = 1;
    setStep(0, 'Timer reset.');
  });

  skipBtn.addEventListener('click', () => {
    beep();
    if (steps[stepIndex].key === 'focus') {
      if (round >= +rounds.value) { setStep(2, 'Skipped to the long break.'); round = 1; }
      else { setStep(1, 'Skipped to a short break.'); round += 1; }
    } else setStep(0, 'Skipped to focus.');
  });

  [focusMin, shortMin, longMin].forEach(el => el.addEventListener('change', () => {
    if (!ticking) { remaining = total(); paint(); }
  }));

  const key = e => {
    if (e.key === ' ' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      startBtn.click();
    }
  };
  document.addEventListener('keydown', key);

  root.append(
    panel(
      h('div', { class: 'timerWrap' },
        h('div', { class: 'timerDial' }, ring, h('div', { class: 'timerInner' }, modeLabel, clock, roundInfo)),
      ),
      h('div', { class: 'row timerActions' }, startBtn, resetBtn, skipBtn),
      note,
      h('p', { class: 'hint' }, 'Space starts or pauses. The timer counts real time, so it stays correct if the tab sleeps.'),
    ),
    panel(
      h('h2', {}, 'Settings'),
      h('div', { class: 'row wrap' },
        fld('Focus (minutes)', focusMin), fld('Short break', shortMin), fld('Long break', longMin), fld('Rounds per set', rounds)),
      h('label', { class: 'check' }, soundOn, h('span', {}, 'Chime when a phase ends')),
      h('p', { class: 'hint' }, 'Settings apply to the next phase. Nothing is stored; closing the page ends the timer.'),
    ),
  );
  paint();
  return () => {
    clearInterval(interval);
    document.removeEventListener('keydown', key);
    document.title = 'Focus timer — Binjal Hub Work Tools';
    if (audio && audio.close) { try { audio.close(); } catch (e) {} }
  };
}
