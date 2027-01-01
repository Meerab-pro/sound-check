// Wiring. The decisions are in audiometry.js, the sound is in tones.js, the
// room watching is in room.js, the picture is in scene.js. This file only
// moves between screens and draws.

import {
  EARS, MODES, ALL_FREQUENCIES, ANCHOR_HZ, newRun, nextTrial, record, assess,
  headline, bandFor, asText, MAX_ESTIMATOR_GAP,
} from './audiometry.js';
import {
  Tones, supported, TONE_SECONDS, ANSWER_WINDOW_SECONDS,
  LONG_ANSWER_WINDOW_SECONDS,
} from './tones.js';
import { RoomNoise, available as micAvailable, describe as describeNoise } from './room.js';
import { startScene } from './scene.js';

const $ = sel => document.querySelector(sel);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A real run takes minutes, which is far too slow to test a hundred times.
// With ?selftest in the address the timings shrink and a stand-in listener can
// answer in place of a finger. Without that flag none of this exists, so there
// is nothing for a curious visitor to read.
const SELFTEST = new URLSearchParams(location.search).has('selftest');

const scene = startScene($('#scene'));
const tones = new Tones();
const room = new RoomNoise();

let state = null;
let headphones = true;
let mode = 'screening';
let answerWindow = ANSWER_WINDOW_SECONDS;
let useMic = false;
let awaiting = false;
let pressed = false;
let cancelled = false;
let sideAttempts = 0;

function timing() {
  return SELFTEST
    ? { gap: 8, spread: 8, tone: 0.02, answer: 30 }
    : { gap: 500, spread: 1200, tone: TONE_SECONDS, answer: answerWindow * 1000 };
}

/* ---------- screens ---------- */

const steps = ['headphones', 'sides', 'volume', 'practice', 'ready', 'test',
  'result', 'nosound'];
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

/* ---------- answering ---------- */

function onPress() {
  if (!awaiting) return;
  pressed = true;
  const b = $('#respond');
  if (b) {
    b.classList.add('hit');
    setTimeout(() => b.classList.remove('hit'), 160);
  }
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
  const T = timing();

  // In a self-test a stand-in listener answers instead of a finger. The button
  // and the space bar are checked separately, at full speed, on the practice
  // tone.
  if (SELFTEST && typeof window.__hears === 'function') {
    window.__trial = trial;
    await sleep(2);
    return {
      heard: trial.kind === 'tone'
        ? !!window.__hears(trial.hz, trial.att, trial.ear)
        : !!window.__pressAtSilence,
      noisy: !!window.__noisy,
    };
  }

  pressed = false;
  awaiting = true;
  await sleep(T.gap + Math.random() * T.spread);
  if (cancelled) return { heard: false, noisy: false };

  // Anything pressed before the tone starts is thrown away. The gap is there
  // to stop a rhythm forming, and a press inside it is a guess, not a hearing.
  pressed = false;
  let noisy = useMic && room.watching ? room.noisyNow() : false;

  if (trial.kind === 'tone') {
    await tones.play(trial.hz, trial.att, trial.ear, T.tone);
  } else {
    // A silent turn takes exactly as long as a real one, and the picture
    // behaves exactly the same way, so nothing on screen gives it away.
    await sleep(T.tone * 1000);
  }
  if (useMic && room.watching && room.noisyNow()) noisy = true;
  if (cancelled) return { heard: false, noisy };

  await sleep(T.answer);
  awaiting = false;
  if (SELFTEST) window.__trial = null;
  return { heard: pressed, noisy };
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
    show('sides');
    sideAttempts = 0;
    playSideCheck();
  });
}

/* ---------- 2. which side is which ---------- */

// The side the check tone is played into. Always the right channel, before
// any swap is applied, so the answer is the test.
function playSideCheck() {
  $('#sides-hint').textContent = 'Playing…';
  tones.swapped = false;
  scene.setTone(ANCHOR_HZ, 16);
  tones.play(ANCHOR_HZ, 16, 'right', 1.1).then(() => {
    $('#sides-hint').textContent = 'Played. Take your time.';
    scene.idle();
  });
}

$('#sides-replay').addEventListener('click', playSideCheck);

for (const b of document.querySelectorAll('[data-side]')) {
  b.addEventListener('click', () => {
    const said = b.dataset.side;
    if (said === 'right') {
      tones.swapped = false;
      $('#sides-result').textContent = '';
      show('volume');
      return;
    }
    if (said === 'left') {
      // Their headphones are on the wrong way round. Rather than make them
      // take the headphones off, swap the channels in software and say so.
      tones.swapped = true;
      $('#sides-result').textContent =
        'Your headphones are on the wrong way round. That is fine — the test has swapped the channels to match, so left will be filed as left.';
      setTimeout(() => show('volume'), 2200);
      return;
    }
    sideAttempts += 1;
    if (sideAttempts < 2) {
      $('#sides-result').textContent =
        'Have another go — press play and listen for which side it sits on.';
      playSideCheck();
      return;
    }
    renderResult({
      ok: false, code: 'no-separate-ears',
      says: 'These headphones are not giving each ear its own sound.',
      because: 'The tone was sent to the right channel only, and it did not arrive on one side. That usually means a mono adapter, one dead earpiece, or a Bluetooth speaker pretending to be headphones. Testing one ear at a time is the whole point here, so there is no result worth giving you.',
      instead: 'Try a wired pair, or a different set, and start again.',
      refusal: assess(newRun(), { headphones: false }).refusal,
    });
  });
}

/* ---------- 3. volume ---------- */

let holding = false;
$('#hold-toggle').addEventListener('click', () => {
  holding = !holding;
  $('#hold-toggle').setAttribute('aria-pressed', String(holding));
  $('#hold-toggle').textContent = holding ? 'Stop the tone' : 'Play the tone';
  if (holding) {
    tones.hold(ANCHOR_HZ, 40, 'both');
    scene.setTone(ANCHOR_HZ, 40);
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

/* ---------- 4. practice ---------- */

$('#practice-play').addEventListener('click', async () => {
  $('#practice-play').disabled = true;
  $('#practice-result').textContent = 'Listen…';
  scene.setTone(ANCHOR_HZ, 10);
  const { heard } = await presentAndWait({ kind: 'tone', hz: ANCHOR_HZ, att: 10, ear: 'both' });
  scene.idle();
  $('#practice-play').disabled = false;
  if (heard) {
    $('#practice-result').textContent = 'That is all there is to it. The real tones get much fainter than that one, and they come to one ear at a time.';
    $('#practice-done').hidden = false;
    $('#practice-done').focus();
  } else {
    $('#practice-result').textContent = 'Nothing came back. Turn your volume up a step and try the practice tone again — this one is meant to be easy.';
  }
});

$('#practice-done').addEventListener('click', () => show('ready'));

/* ---------- 5. how it should run ---------- */

function pickOne(group, el) {
  for (const b of group) b.classList.toggle('is-on', b === el);
}

const modeButtons = [...document.querySelectorAll('[data-mode]')];
for (const b of modeButtons) {
  b.addEventListener('click', () => {
    mode = b.dataset.mode;
    pickOne(modeButtons, b);
    $('#mode-hint').textContent = mode === 'full'
      ? 'About 7 minutes. 500 Hz to 8 kHz, including 3 and 6 kHz, where a noise notch shows up.'
      : 'About 3 minutes. 1, 2 and 4 kHz, the range speech sits in.';
  });
}

const windowButtons = [...document.querySelectorAll('[data-window]')];
for (const b of windowButtons) {
  b.addEventListener('click', () => {
    answerWindow = b.dataset.window === 'long'
      ? LONG_ANSWER_WINDOW_SECONDS : ANSWER_WINDOW_SECONDS;
    pickOne(windowButtons, b);
  });
}

const micButtons = [$('#mic-on'), $('#mic-off')];
$('#mic-off').addEventListener('click', () => {
  useMic = false;
  room.stop();
  pickOne(micButtons, $('#mic-off'));
  $('#mic-hint').textContent = 'With the microphone on, the page notices if your room gets louder part-way through and tells you which tones were affected. The sound never leaves your device and nothing is recorded.';
});
$('#mic-on').addEventListener('click', async () => {
  if (!micAvailable()) {
    $('#mic-hint').textContent = 'This browser will not give a page the microphone, so the room check is not available here.';
    return;
  }
  $('#mic-hint').textContent = 'Asking for the microphone…';
  const ok = await room.start();
  if (!ok) {
    useMic = false;
    pickOne(micButtons, $('#mic-off'));
    $('#mic-hint').textContent = 'The microphone was not given. That is fine — the test runs without it, and simply will not be able to tell you if the room got louder.';
    return;
  }
  useMic = true;
  pickOne(micButtons, $('#mic-on'));
  $('#mic-hint').textContent = 'Listening for a few seconds to learn how quiet your room is. Stay quiet…';
  const base = await room.measureBaseline();
  $('#mic-hint').textContent = `Baseline taken (${base.toFixed(0)} dB below full scale on this microphone — a number that means nothing on its own, which is exactly why it is only ever compared with itself).`;
});

$('#go').addEventListener('click', () => {
  show('test');
  runTest();
});

/* ---------- 6. the test ---------- */

$('#abandon').addEventListener('click', () => {
  cancelled = true;
  awaiting = false;
  tones.stop();
  scene.idle();
  show('headphones');
});

function paintProgress() {
  // Deliberately coarse: one step per ear-and-tone, not per presentation. A
  // bar that moved on every real tone and stood still on the silent ones
  // would quietly tell you which turns were which.
  const done = Math.min(state.b, state.blocks.length);
  $('#bar-fill').style.width = (done / state.blocks.length * 100) + '%';
  if (state.done) {
    $('#bar-label').textContent = 'Done';
    return;
  }
  const block = state.blocks[state.b];
  $('#bar-label').textContent =
    `${block.ear === 'right' ? 'Right' : 'Left'} ear — tone ${done + 1} of ${state.blocks.length}`;
  $('#test-head').textContent =
    block.ear === 'right' ? 'Listening — right ear' : 'Listening — left ear';
}

async function runTest() {
  cancelled = false;
  state = newRun({ mode });
  paintProgress();
  while (!state.done && !cancelled) {
    const trial = nextTrial(state);
    if (trial.kind === 'done') break;
    // The same picture for a tone and for silence, at a fixed loudness, so the
    // rings never reveal the answer.
    scene.setTone(trial.hz, 35);
    const { heard, noisy } = await presentAndWait(trial);
    if (cancelled) return;
    state = record(state, heard, { noisy });
    paintProgress();
  }
  scene.idle();
  if (useMic) room.stop();
  if (!cancelled) renderResult(assess(state, { headphones }));
}

/* ---------- 7. the answer ---------- */

let lastResult = null;

function refusalCard(r) {
  return `<div class="card warnish">
    <h3>${r.says}</h3>
    <p>${r.because}</p>
    ${r.instead ? `<p><strong>${r.instead}</strong></p>` : ''}
  </div>`;
}

function chart(result) {
  const order = ALL_FREQUENCIES.filter(hz => result.freqs.includes(hz));
  const W = 560, H = 320, L = 56, R = 18, T = 30, B = 62;
  const x = i => L + i * (W - L - R) / Math.max(1, order.length - 1);
  const lo = -45, hi = 15;
  const y = v => T + (hi - v) * (H - T - B) / (hi - lo);

  let grid = '';
  for (let v = hi; v >= lo; v -= 15) {
    grid += `<line x1="${L}" y1="${y(v)}" x2="${W - R}" y2="${y(v)}" class="g"/>`
      + `<text x="${L - 8}" y="${y(v) + 4}" class="ytick">${v > 0 ? '+' : ''}${v}</text>`;
  }

  let lines = '', dots = '', ticks = '';
  order.forEach((hz, i) => {
    ticks += `<text x="${x(i)}" y="${H - 34}" class="xtick">${hz >= 1000 ? (hz / 1000) + 'k' : hz}</text>`;
  });
  for (const ear of EARS) {
    let path = '';
    order.forEach((hz, i) => {
      const v = result.rel[ear][hz];
      if (v === undefined) return;
      const cy = y(Math.max(lo, Math.min(hi, v)));
      path += (path ? ' L' : 'M') + `${x(i)},${cy}`;
      dots += ear === 'right'
        ? `<circle cx="${x(i)}" cy="${cy}" r="6" class="dot right"/>`
        : `<path d="M${x(i) - 6},${cy - 6} L${x(i) + 6},${cy + 6} M${x(i) + 6},${cy - 6} L${x(i) - 6},${cy + 6}" class="dot left"/>`;
    });
    if (path) lines += `<path d="${path}" class="line ${ear}"/>`;
  }

  return `<figure class="chartwrap">
    <svg viewBox="0 0 ${W} ${H}" role="img"
         aria-label="Both ears compared with your better ear at 1 kilohertz. The table below gives the same numbers.">
      ${grid}
      <line x1="${L}" y1="${y(0)}" x2="${W - R}" y2="${y(0)}" class="zero"/>
      ${lines}${dots}${ticks}
      <text x="${L}" y="${H - 10}" class="axis">frequency</text>
      <text x="${L - 48}" y="${T - 12}" class="axis">better</text>
    </svg>
    <figcaption>
      <span class="keyitem"><span class="swatch right"></span>Right ear (circles)</span>
      <span class="keyitem"><span class="swatch left"></span>Left ear (crosses)</span>
      <br>Zero is your better ear at 1 kHz. Below the line, that tone had to be louder before you heard it. Audiologists use circles for right and crosses for left too.
    </figcaption>
  </figure>`;
}

function table(result) {
  const order = ALL_FREQUENCIES.filter(hz => result.freqs.includes(hz));
  const show = (ear, hz) => {
    const v = result.rel[ear][hz];
    if (v !== undefined) {
      const note = result.results[`${ear}:${hz}`];
      const capped = note && note.note === 'at-our-quietest';
      return `${v > 0 ? '+' : ''}${v}${capped ? ' *' : ''}`;
    }
    const why = result.failed[`${ear}:${hz}`];
    if (why === 'louder-than-we-can-play') return 'too quiet for us';
    if (why === 'estimators-disagree') return 'thrown out';
    if (why === 'no-steady-answer') return 'no steady answer';
    return '—';
  };
  const rows = order.map(hz => {
    const r = result.rel.right[hz], l = result.rel.left[hz];
    const gap = (r !== undefined && l !== undefined)
      ? `${Math.abs(r - l)} dB${Math.abs(r - l) >= 15 ? ' ⚠' : ''}` : '—';
    const band = bandFor(hz);
    return `<tr><th scope="row">${hz} Hz</th><td>${show('right', hz)}</td><td>${show('left', hz)}</td><td>${gap}</td><td>${band ? band.sounds : ''}</td></tr>`;
  }).join('');
  const anyCapped = order.some(hz => EARS.some(e => {
    const n = result.results[`${e}:${hz}`];
    return n && n.note === 'at-our-quietest';
  }));
  return `<table class="data">
    <caption>Every tone, both ears, and the speech sounds that live there. Numbers are decibels against your better ear at 1 kHz.${anyCapped ? ' A star means your hearing there was better than this page can measure.' : ''}</caption>
    <thead><tr><th scope="col">Tone</th><th scope="col">Right</th><th scope="col">Left</th><th scope="col">Gap</th><th scope="col">Sounds here</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function asymmetryCard(result) {
  if (!result.gap.flagged) {
    return `<div class="card">
      <h3>Your two ears matched</h3>
      <p>Nothing stood out between one ear and the other. That matters: a loss in one ear only is the finding a screening most wants to catch, and it is the one a test that plays to both ears at once can never see.</p>
    </div>`;
  }
  const worse = result.gap.better === 'right' ? 'left' : 'right';
  return `<div class="card warnish">
    <h3>Your ears did not match</h3>
    <p>At ${result.gap.worst} Hz your ${worse} ear needed the tone about <strong>${result.gap.size} dB</strong> louder than your ${result.gap.better} ear did. A difference of that size between ears is the one thing on this page worth taking to a doctor, because one-sided hearing loss can have causes worth finding early — and most of them are treatable.</p>
    <p><strong>This is not a diagnosis, and a screening in a browser can be wrong. Get it checked properly rather than worried about.</strong></p>
  </div>`;
}

function describeEar(label, e) {
  if (e.flat) {
    return `<p class="plain"><strong>${label}.</strong> Even across everything we tested.</p>`;
  }
  const pretty = e.weakest >= 1000 ? `${e.weakest / 1000} kHz` : `${e.weakest} Hz`;
  const shapeLine = e.shape === 'notch'
    ? ' The dip sits at 4 kHz and recovers above it, which is the shape loud noise tends to leave behind. It is a shape, not a cause, and this page cannot tell you which.'
    : e.shape === 'high-frequency'
      ? ' The curve falls away towards the top, the most common shape there is — and the one that costs the most, because consonants live up there.'
      : '';
  return `<p class="plain"><strong>${label}.</strong> Weakest around ${pretty}, where ${e.band.sounds} sit. When that range goes soft, ${e.band.loss}.${shapeLine}</p>`;
}

function meaning(result) {
  const r = result.perEar.right, l = result.perEar.left;
  if (!r && !l) return '<p class="plain">Not enough measured to describe a shape.</p>';
  // When the two ears came out the same there is one thing to say, not the
  // same paragraph printed twice.
  const same = r && l && r.flat === l.flat && r.weakest === l.weakest
    && r.shape === l.shape;
  if (same) return describeEar('Both ears', r);
  return [
    r ? describeEar('Right ear', r) : '',
    l ? describeEar('Left ear', l) : '',
  ].join('');
}

function renderResult(r) {
  lastResult = r;
  $('#result-head').textContent = headline(r);
  const body = $('#result-body');
  $('#save').hidden = false;

  if (!r.ok) {
    body.innerHTML = refusalCard(r) + refusalCard(r.refusal);
    show('result');
    return;
  }

  const thrown = r.disagreed.length
    ? `<p>${r.disagreed.length} ${r.disagreed.length === 1 ? 'tone was' : 'tones were'} thrown out because the two methods landed more than ${MAX_ESTIMATOR_GAP} dB apart. A number neither method will stand behind is worth less than a gap in the table.</p>`
    : '<p>On every tone, the two agreed.</p>';

  body.innerHTML = `
    ${asymmetryCard(r)}
    ${meaning(r)}
    ${chart(r)}
    ${table(r)}
    <div class="card">
      <h3>Worked out twice</h3>
      <p>Every threshold here was calculated two ways from the same answers: the clinical up-and-down ladder, and a Bayesian model that keeps a probability distribution over where your threshold could be and narrows it with each answer. They share no assumptions, so agreeing is evidence and disagreeing is a warning.</p>
      ${thrown}
    </div>
    <div class="card">
      <h3>What this result is made of</h3>
      <p>${r.presentations} tones played across both ears. ${r.catches} of the turns were silent, and you answered ${Math.round(r.falsePositiveRate * 100)}% of those. Thresholds were only accepted where you answered twice at the same level while the tones were getting louder.</p>
      ${useMic ? `<p>${describeNoise(r.noisyShare)}</p>` : '<p>The microphone was off, so the page cannot tell you whether your room stayed quiet. It did not guess.</p>'}
    </div>
    ${refusalCard(r.refusal)}
    <div class="card">
      <h3>What to do with it</h3>
      <p>If both ears look even and match each other, there is nothing here to act on. If one range sits well below the rest, if the two ears differ, or if you already find yourself asking people to repeat themselves in noise, the next step is a hearing test on a calibrated machine — free through most public health services.</p>
    </div>
    <p class="micro">Nothing here was uploaded and nothing was stored. <strong>Save this result</strong> writes a plain text file straight to your device, which you can take to a clinic.</p>
  `;
  show('result');
}

$('#save').addEventListener('click', () => {
  if (!lastResult) return;
  const blob = new Blob([asText(lastResult)], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'sound-check.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

$('#again').addEventListener('click', () => {
  sideAttempts = 0;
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
