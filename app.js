// Wiring. The decisions are in audiometry.js, the sound is in tones.js, the
// picture is in scene.js. This file only moves between screens and draws.

import {
  FREQUENCIES, ANCHOR_HZ, newRun, nextTrial, record, assess, headline, bandFor,
} from './audiometry.js';
import { Tones, supported, TONE_SECONDS, ANSWER_WINDOW_SECONDS } from './tones.js';
import { startScene } from './scene.js';

const $ = sel => document.querySelector(sel);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A real run takes about four minutes, which is far too slow to test a
// hundred times. With ?selftest in the address the timings shrink and the
// trial about to be played is published on `window`, so an automated check can
// answer it the way a person with a known threshold would. Without that flag
// none of this exists, so there is nothing for a curious visitor to read.
const SELFTEST = new URLSearchParams(location.search).has('selftest');
const TIMING = SELFTEST
  ? { gap: 10, spread: 10, tone: 0.02, answer: 40 }
  : { gap: 500, spread: 1200, tone: TONE_SECONDS, answer: ANSWER_WINDOW_SECONDS * 1000 };

const steps = ['headphones', 'volume', 'practice', 'test', 'result', 'nosound'];
let firstPaint = true;
function show(name) {
  for (const s of steps) {
    const el = document.getElementById('step-' + s);
    if (el) el.hidden = (s !== name);
  }
  // Moving focus to the new heading is what lets a screen reader follow the
  // step change — but not on the very first paint, which would drag the page
  // past the hero before anyone has pressed anything.
  if (firstPaint) { firstPaint = false; return; }
  const head = document.querySelector('#step-' + name + ' h2');
  if (head) {
    head.setAttribute('tabindex', '-1');
    head.focus({ preventScroll: true });
  }
}

const scene = startScene($('#scene'));
const tones = new Tones();

let state = null;
let headphones = true;
let awaiting = false;
let pressed = false;
let cancelled = false;

/* ---------- answering ---------- */

function onPress() {
  if (!awaiting) return;
  pressed = true;
  $('#respond')?.classList.add('hit');
  setTimeout(() => $('#respond')?.classList.remove('hit'), 160);
}

$('#respond').addEventListener('click', onPress);
document.addEventListener('keydown', e => {
  if (!awaiting) return;
  if (e.code === 'Space' || e.key === ' ' || e.key === 'Enter') {
    // Only swallow the key while a tone window is open, so the space bar still
    // scrolls the page the rest of the time.
    e.preventDefault();
    onPress();
  }
});

/** Open a window, play whatever we were told to, and report what came back. */
async function presentAndWait(trial) {
  // In a self-test a stand-in listener answers instead of a finger, so a whole
  // run takes a second. The button and the space bar are checked separately,
  // at full speed, on the practice tone.
  if (SELFTEST && typeof window.__hears === 'function') {
    window.__trial = trial;
    await sleep(2);
    return trial.kind === 'tone' ? !!window.__hears(trial.hz, trial.att) : !!window.__pressAtSilence;
  }

  pressed = false;
  awaiting = true;
  // The gap before the tone is random, or the rhythm itself would tell you
  // when to press.
  await sleep(TIMING.gap + Math.random() * TIMING.spread);
  if (cancelled) return false;
  // Anything pressed before the tone starts is thrown away. The gap is there
  // to stop a rhythm forming, and a press inside it is a guess, not a hearing.
  pressed = false;
  if (trial.kind === 'tone') {
    await tones.play(trial.hz, trial.att, TIMING.tone);
  } else {
    // A silent turn takes exactly as long as a real one, and the picture
    // behaves exactly the same way, so nothing on screen gives it away.
    await sleep(TIMING.tone * 1000);
  }
  if (cancelled) return false;
  await sleep(TIMING.answer);
  awaiting = false;
  if (SELFTEST) window.__trial = null;
  return pressed;
}

/* ---------- 1. headphones ---------- */

for (const b of document.querySelectorAll('[data-headphones]')) {
  b.addEventListener('click', async () => {
    headphones = b.dataset.headphones === 'yes';
    if (!headphones) {
      renderResult(assess(newRun(), { headphones: false }));
      return;
    }
    const ok = await tones.start();
    if (!ok || !supported()) { show('nosound'); return; }
    show('volume');
  });
}

/* ---------- 2. volume ---------- */

let holding = false;
let heldSince = 0;
$('#hold-toggle').addEventListener('click', () => {
  holding = !holding;
  $('#hold-toggle').setAttribute('aria-pressed', String(holding));
  $('#hold-toggle').textContent = holding ? 'Stop the tone' : 'Play the tone';
  if (holding) {
    tones.hold(ANCHOR_HZ, 40);
    scene.setTone(ANCHOR_HZ, 40);
    heldSince = Date.now();
    setTimeout(() => { if (holding) $('#volume-done').disabled = false; }, 3000);
  } else {
    tones.stop();
    scene.idle();
  }
});

$('#volume-done').addEventListener('click', () => {
  holding = false;
  tones.stop();
  scene.idle();
  $('#hold-toggle').textContent = 'Play the tone';
  $('#hold-toggle').setAttribute('aria-pressed', 'false');
  show('practice');
});

/* ---------- 3. practice ---------- */

$('#practice-play').addEventListener('click', async () => {
  $('#practice-play').disabled = true;
  $('#practice-result').textContent = 'Listen…';
  scene.setTone(ANCHOR_HZ, 10);
  const heard = await presentAndWait({ kind: 'tone', hz: ANCHOR_HZ, att: 10 });
  scene.idle();
  $('#practice-play').disabled = false;
  if (heard) {
    $('#practice-result').textContent = 'That is all there is to it. The real tones get much fainter than that one.';
    $('#practice-done').hidden = false;
    $('#practice-done').focus();
  } else {
    $('#practice-result').textContent = 'Nothing came back. Turn your volume up a step and try the practice tone again — this one is meant to be easy.';
  }
});

$('#practice-done').addEventListener('click', () => {
  show('test');
  runTest();
});

/* ---------- 4. the test ---------- */

$('#abandon').addEventListener('click', () => {
  cancelled = true;
  awaiting = false;
  tones.stop();
  scene.idle();
  show('headphones');
});

function paintProgress() {
  // Deliberately coarse: one step per frequency, not per tone. A bar that
  // moved on every real tone and stood still on the silent ones would quietly
  // tell you which turns were which.
  const done = Math.min(state.i, state.freqs.length);
  $('#bar-fill').style.width = (done / state.freqs.length * 100) + '%';
  $('#bar-label').textContent = state.done
    ? 'Done'
    : `Tone ${done + 1} of ${state.freqs.length}`;
}

async function runTest() {
  cancelled = false;
  state = newRun(FREQUENCIES);
  paintProgress();
  while (!state.done && !cancelled) {
    const trial = nextTrial(state);
    if (trial.kind === 'done') break;
    // Same picture for a tone and for silence, at a fixed loudness, so the
    // rings never reveal the answer.
    scene.setTone(trial.kind === 'tone' ? trial.hz : state.freqs[state.i], 35);
    const heard = await presentAndWait(trial);
    if (cancelled) return;
    state = record(state, heard);
    paintProgress();
  }
  scene.idle();
  if (!cancelled) renderResult(assess(state, { headphones }));
}

/* ---------- 5. the answer ---------- */

function refusalCard(r) {
  return `<div class="card warnish">
    <h3>${r.says}</h3>
    <p>${r.because}</p>
    ${r.instead ? `<p><strong>${r.instead}</strong></p>` : ''}
  </div>`;
}

function chart(rel, notes) {
  const order = [...FREQUENCIES].sort((a, b) => a - b);
  const W = 520, H = 300, L = 54, R = 18, T = 26, B = 52;
  const x = i => L + i * (W - L - R) / (order.length - 1);
  const lo = -45, hi = 15;                       // rel range, dB
  const y = v => T + (hi - v) * (H - T - B) / (hi - lo);

  let grid = '';
  for (let v = hi; v >= lo; v -= 15) {
    grid += `<line x1="${L}" y1="${y(v)}" x2="${W - R}" y2="${y(v)}" class="g"/>`
      + `<text x="${L - 8}" y="${y(v) + 4}" class="ytick">${v > 0 ? '+' : ''}${v}</text>`;
  }

  let path = '', dots = '', ticks = '';
  order.forEach((hz, i) => {
    const v = rel[hz];
    ticks += `<text x="${x(i)}" y="${H - 28}" class="xtick">${hz >= 1000 ? (hz / 1000) + 'k' : hz}</text>`;
    if (v === undefined) return;
    const cy = y(Math.max(lo, Math.min(hi, v)));
    path += (path ? ' L' : 'M') + `${x(i)},${cy}`;
    const capped = notes[hz] === 'at-our-quietest';
    dots += `<circle cx="${x(i)}" cy="${cy}" r="${capped ? 7 : 6}" class="${capped ? 'dot capped' : 'dot'}"/>`;
  });

  return `<figure class="chartwrap">
    <svg viewBox="0 0 ${W} ${H}" role="img"
         aria-label="Your hearing compared with your own 1 kilohertz result. The table below gives the same numbers.">
      ${grid}
      <line x1="${L}" y1="${y(0)}" x2="${W - R}" y2="${y(0)}" class="zero"/>
      <path d="${path}" class="line"/>
      ${dots}
      ${ticks}
      <text x="${L}" y="${H - 8}" class="axis">frequency</text>
      <text x="${L - 46}" y="${T - 10}" class="axis">better</text>
    </svg>
    <figcaption>Zero is your own 1 kHz result. Above the line you heard quieter tones than you did at 1 kHz; below it you needed them louder.</figcaption>
  </figure>`;
}

function table(r) {
  const order = [...FREQUENCIES].sort((a, b) => a - b);
  const rows = order.map(hz => {
    const v = r.rel[hz];
    const band = bandFor(hz);
    let val;
    if (v === undefined) val = r.failed[hz] === 'louder-than-we-can-play'
      ? 'louder than this page can play'
      : 'no steady answer';
    else if (r.notes[hz] === 'at-our-quietest') val = 'better than this page can measure';
    else val = `${v > 0 ? '+' : ''}${v} dB vs your 1 kHz`;
    return `<tr><th scope="row">${hz} Hz</th><td>${val}</td><td>${band ? band.sounds : ''}</td></tr>`;
  }).join('');
  return `<table class="data">
    <caption>Every frequency tested, and the speech sounds that live there</caption>
    <thead><tr><th scope="col">Tone</th><th scope="col">Your result</th><th scope="col">Sounds in this range</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function meaning(r) {
  if (r.flat) {
    return `<p class="plain">No part of the range stood out. That is the shape of even hearing across the tones this page can test — which is the most a browser is entitled to say.</p>`;
  }
  const band = r.band;
  const shapeLine = r.shape === 'notch'
    ? `<p class="plain"><strong>The 4 kHz dip.</strong> Your 4 kHz result is well below both 2 kHz and 8 kHz. That particular shape — a dip that recovers above it — is the one loud noise tends to leave behind. It is a shape, not a cause, and this page cannot tell you which.</p>`
    : r.shape === 'high-frequency'
      ? `<p class="plain"><strong>The curve falls away at the top.</strong> High tones needed to be louder than low ones. That is the most common shape there is, and it is also the shape that costs you the most, because consonants live up there.</p>`
      : '';
  const pretty = r.weakest >= 1000 ? `${r.weakest / 1000} kHz` : `${r.weakest} Hz`;
  return `<p class="plain">Your weakest range was around <strong>${pretty}</strong>. The sounds that sit there are <strong>${band.sounds}</strong>. When that range goes soft, ${band.loss}.</p>${shapeLine}`;
}

function renderResult(r) {
  $('#result-head').textContent = headline(r);
  const body = $('#result-body');

  if (!r.ok) {
    body.innerHTML = refusalCard(r) + refusalCard(r.refusal);
    show('result');
    return;
  }

  body.innerHTML = `
    ${meaning(r)}
    ${chart(r.rel, r.notes)}
    ${table(r)}
    <div class="card">
      <h3>What this result is made of</h3>
      <p>${r.presentations} tones played. ${r.catches} of the turns were silent, and you answered ${Math.round(r.falsePositiveRate * 100)}% of those. Thresholds were only accepted where you answered twice at the same level while the tones were getting louder.</p>
    </div>
    ${refusalCard(r.refusal)}
    <div class="card">
      <h3>What to do with it</h3>
      <p>If the shape looks even, there is nothing here to act on. If one range sits well below the rest, or you already find yourself asking people to repeat themselves in noise, the next step is a hearing test on a calibrated machine — free through most public health services, and an audiologist can also check one ear against the other, which this page cannot do at all.</p>
    </div>
    <p class="micro">There is no share button and no save. This result existed only in this tab, and it leaves when you close it.</p>
  `;
  show('result');
}

$('#again').addEventListener('click', () => {
  show('headphones');
});

/* ---------- start ---------- */

if (!supported()) {
  show('nosound');
} else {
  show('headphones');
}

$('#jump').addEventListener('click', async () => {
  // The first tap is the one browsers let us turn the sound on with.
  await tones.start();
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline is a bonus */ });
  });
}
