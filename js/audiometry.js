// Sound Check — every measurement decision lives here. No user interface, no
// sound, no browser. That way all of it can be tested.
//
// THE UNIT WE WORK IN
// A real hearing test reports decibels of hearing level (dB HL). A web page
// cannot know dB HL: it has no idea how loud your headphones actually are.
// So we work in "attenuation" (att) — how many decibels quieter than the
// loudest tone this page can produce. att = 0 is the loudest we can go, and a
// bigger number means a quieter tone. A high threshold means you heard a very
// quiet tone, which is good hearing. We never print these as dB HL.
//
// TWO ESTIMATORS
// Every threshold is worked out twice, from the same answers, by two methods
// that share no assumptions: the clinical up-and-down ladder, and a Bayesian
// model of the listener. If they disagree, we say so instead of picking one.

export const EARS = ['right', 'left'];

export const MODES = {
  screening: { label: 'Screening', freqs: [1000, 2000, 4000] },
  full: { label: 'Full', freqs: [1000, 2000, 4000, 8000, 500, 3000, 6000] },
};
export const ALL_FREQUENCIES = [500, 1000, 2000, 3000, 4000, 6000, 8000];
export const ANCHOR_HZ = 1000;

export const MIN_ATT = 0;          // loudest tone we will ever play
export const MAX_ATT = 70;         // quietest tone we can reliably produce
export const START_ATT = 30;
export const DOWN_STEP = 10;       // heard it  -> 10 dB quieter
export const UP_STEP = 5;          // missed it -> 5 dB louder

// The clinical rule (modified Hughson–Westlake): a threshold is the quietest
// level the person answered at on at least two ascending presentations.
export const NEEDED_ASCENDING_HITS = 2;
export const MAX_PRESENTATIONS = 24;   // per ear and frequency, then we give up

// Silent trials catch people who press the button out of habit.
export const CATCH_TRIAL_EVERY = 6;
export const MIN_CATCH_TRIALS = 3;
export const MAX_FALSE_POSITIVE_RATE = 1 / 3;

// How far apart the two estimators may land before we stop trusting either.
export const MAX_ESTIMATOR_GAP = 12;

// How different the two ears must be before it is worth saying out loud.
export const ASYMMETRY_STRONG = 20;   // at any one frequency
export const ASYMMETRY_BROAD = 15;    // at two or more frequencies

// Share of trials that may be disturbed by room noise before we say so.
export const MAX_NOISY_SHARE = 0.2;

// ---------------------------------------------------------------------------
// The Bayesian listener model (a ZEST estimator, after Watson & Pelli's QUEST)
//
// We keep a probability distribution over the person's threshold, across every
// level we could play. After each answer we reweight it by how likely that
// answer was, given each candidate threshold. The distribution narrows as the
// evidence comes in, and its width is an honest statement of how sure we are.
// ---------------------------------------------------------------------------

export const GRID = (() => {
  const g = [];
  for (let a = MIN_ATT; a <= MAX_ATT; a++) g.push(a);
  return g;
})();

const SLOPE = 2.2;     // dB; how sharply hearing goes from never to always
const GUESS = 0.02;    // answers given when nothing was audible
const LAPSE = 0.02;    // tones missed although they were audible

/** Chance this person answers a tone at `att`, if their threshold is `theta`. */
export function pHear(att, theta) {
  return GUESS + (1 - GUESS - LAPSE) / (1 + Math.exp(-(theta - att) / SLOPE));
}

/** A starting belief: centred on `seed`, wide enough not to force the answer. */
export function newPosterior(seed = START_ATT, sd = 18) {
  const p = GRID.map(a => Math.exp(-0.5 * ((a - seed) / sd) ** 2));
  return normalise(p);
}

function normalise(p) {
  let sum = 0;
  for (const v of p) sum += v;
  if (!(sum > 0)) return GRID.map(() => 1 / GRID.length);
  return p.map(v => v / sum);
}

export function updatePosterior(post, att, heard) {
  return normalise(post.map((w, i) => {
    const like = pHear(att, GRID[i]);
    return w * (heard ? like : 1 - like);
  }));
}

export function posteriorMean(post) {
  let m = 0;
  for (let i = 0; i < GRID.length; i++) m += GRID[i] * post[i];
  return m;
}

export function posteriorSD(post) {
  const m = posteriorMean(post);
  let v = 0;
  for (let i = 0; i < GRID.length; i++) v += ((GRID[i] - m) ** 2) * post[i];
  return Math.sqrt(v);
}

// ---------------------------------------------------------------------------
// Which speech sounds live where. This is the reason the shape of a hearing
// curve matters at all: lose the top and you lose the consonants that tell
// "fifteen" from "fifty".
// ---------------------------------------------------------------------------

export const SPEECH_BANDS = [
  { hz: 500, label: 'low', sounds: 'vowels like oo and ah, and m, n, ng',
    loss: 'voices sound thin, but you still catch most words' },
  { hz: 1000, label: 'low-middle', sounds: 'vowels, and b, d, g',
    loss: 'speech starts to sound muffled' },
  { hz: 2000, label: 'middle', sounds: 'l, r, and the joins between sounds',
    loss: 'words run into each other' },
  { hz: 3000, label: 'upper-middle', sounds: 'k and t, and the start of s',
    loss: 'hard consonants start to drop out' },
  { hz: 4000, label: 'high', sounds: 'k, t, p, ch',
    loss: 'hard sounds disappear, so names get misheard' },
  { hz: 6000, label: 'very high', sounds: 'f, th, and the hiss in s and sh',
    loss: 'the ends of words go first' },
  { hz: 8000, label: 'highest', sounds: 's, f, th, sh',
    loss: 'you hear that someone spoke but not which word — "fifteen" and "fifty" sound the same' },
];

export function bandFor(hz) {
  return SPEECH_BANDS.find(b => b.hz === Number(hz)) || null;
}

/** The one thing this page will never tell you, no matter what. */
export const DECIBEL_REFUSAL = {
  code: 'cannot-give-decibels',
  says: 'This page cannot tell you your hearing in decibels.',
  because: 'Real decibels need headphones measured against a reference and a sound-treated room. A web page knows neither. Any site that gives you a decibel number is guessing.',
  instead: 'What a browser can honestly measure is the shape: which parts of the range each ear hears worst, and whether the two ears match.',
};

export const key = (ear, hz) => `${ear}:${hz}`;

// ---------------------------------------------------------------------------
// Running a test
// ---------------------------------------------------------------------------

/** Every ear-and-frequency block, in the order they are tested. */
export function blocksFor(freqs) {
  const out = [];
  for (const ear of EARS) for (const hz of freqs) out.push({ ear, hz });
  return out;
}

export function newRun(opts = {}) {
  const mode = opts.mode || 'screening';
  const freqs = opts.freqs || (MODES[mode] ? MODES[mode].freqs : MODES.screening.freqs);
  const blocks = blocksFor(freqs);
  return {
    mode,
    freqs: freqs.slice(),
    blocks,
    b: 0,
    att: START_ATT,
    post: newPosterior(START_ATT),
    lastWasMiss: false,
    sinceCatch: 0,
    trials: [],      // { ear, hz, att, ascending, heard, noisy }
    catches: [],     // { heard }
    results: {},     // "ear:hz" -> { staircase, zest, sd, note }
    failed: {},      // "ear:hz" -> reason
    done: blocks.length === 0,
  };
}

const clone = s => ({
  ...s,
  trials: s.trials.slice(),
  catches: s.catches.slice(),
  results: { ...s.results },
  failed: { ...s.failed },
  post: s.post.slice(),
});

/** What to present next: 'tone', 'catch' (silence) or 'done'. */
export function nextTrial(state) {
  if (state.done) return { kind: 'done' };
  const block = state.blocks[state.b];
  if (state.sinceCatch >= CATCH_TRIAL_EVERY) {
    return { kind: 'catch', ear: block.ear, hz: block.hz };
  }
  return { kind: 'tone', ear: block.ear, hz: block.hz, att: state.att };
}

/** How far through the run we are, 0 to 1. */
export function progress(state) {
  if (state.done) return 1;
  const per = 1 / state.blocks.length;
  const block = state.blocks[state.b];
  const shown = state.trials.filter(t => t.ear === block.ear && t.hz === block.hz).length;
  // Count presentations, never the level: the level zigzags by design and a
  // bar driven by it would run backwards.
  return Math.min(0.99, state.b * per + Math.min(1, shown / 10) * per);
}

function staircaseThreshold(trials, ear, hz) {
  const byLevel = new Map();
  for (const t of trials) {
    if (t.ear !== ear || t.hz !== hz || !t.ascending) continue;
    const at = byLevel.get(t.att) || { shown: 0, heard: 0 };
    at.shown += 1;
    if (t.heard) at.heard += 1;
    byLevel.set(t.att, at);
  }
  let best = null;
  for (const [att, at] of byLevel) {
    if (at.heard >= NEEDED_ASCENDING_HITS && (best === null || att > best)) best = att;
  }
  return best;
}

/** Where to start the next block: near whatever we have already learnt. */
function seedFor(state, block) {
  const sameEarPrev = state.blocks
    .slice(0, state.b)
    .reverse()
    .find(p => p.ear === block.ear && state.results[key(p.ear, p.hz)]);
  const otherEarSame = state.results[key(block.ear === 'right' ? 'left' : 'right', block.hz)];
  const from = otherEarSame
    || (sameEarPrev ? state.results[key(sameEarPrev.ear, sameEarPrev.hz)] : null);
  if (!from) return START_ATT;
  return Math.max(MIN_ATT + 5, Math.min(MAX_ATT - 5, Math.round(from.staircase ?? from.zest)));
}

/** Record an answer to the trial `nextTrial` just handed out. */
export function record(state, heard, opts = {}) {
  const s = clone(state);
  const trial = nextTrial(s);
  if (trial.kind === 'done') return s;

  if (trial.kind === 'catch') {
    s.catches = s.catches.concat({ heard: !!heard });
    s.sinceCatch = 0;
    return s;
  }

  const { ear, hz, att } = trial;
  s.trials = s.trials.concat({
    ear, hz, att, ascending: s.lastWasMiss, heard: !!heard, noisy: !!opts.noisy,
  });
  s.sinceCatch += 1;

  // Both estimators see exactly the same answer.
  s.post = updatePosterior(s.post, att, !!heard);

  if (heard) {
    s.att = att + DOWN_STEP;
    s.lastWasMiss = false;
  } else {
    s.att = att - UP_STEP;
    s.lastWasMiss = true;
  }

  const shown = s.trials.filter(t => t.ear === ear && t.hz === hz).length;
  const ladder = staircaseThreshold(s.trials, ear, hz);
  const k = key(ear, hz);

  let settled = false;
  if (ladder !== null) {
    s.results[k] = {
      staircase: ladder,
      zest: posteriorMean(s.post),
      sd: posteriorSD(s.post),
    };
    settled = true;
  } else if (s.att > MAX_ATT) {
    // They heard the quietest tone we can make. Their hearing here is better
    // than this page can measure, which is worth saying plainly.
    s.results[k] = {
      staircase: MAX_ATT, zest: posteriorMean(s.post), sd: posteriorSD(s.post),
      note: 'at-our-quietest',
    };
    settled = true;
  } else if (s.att < MIN_ATT) {
    s.failed[k] = 'louder-than-we-can-play';
    settled = true;
  } else if (shown >= MAX_PRESENTATIONS) {
    s.failed[k] = 'no-steady-answer';
    settled = true;
  }

  if (settled) {
    // The two estimators must land in the same place, or neither is trusted.
    const r = s.results[k];
    if (r && r.note !== 'at-our-quietest'
        && Math.abs(r.staircase - r.zest) > MAX_ESTIMATOR_GAP) {
      delete s.results[k];
      s.failed[k] = 'estimators-disagree';
    }
    s.b += 1;
    if (s.b >= s.blocks.length) {
      s.done = true;
    } else {
      s.att = seedFor(s, s.blocks[s.b]);
      s.post = newPosterior(s.att);
      s.lastWasMiss = false;
    }
  }
  return s;
}

// ---------------------------------------------------------------------------
// Reading the result
// ---------------------------------------------------------------------------

export function falsePositiveRate(state) {
  if (!state.catches.length) return 0;
  return state.catches.filter(c => c.heard).length / state.catches.length;
}

export function noisyShare(state) {
  if (!state.trials.length) return 0;
  return state.trials.filter(t => t.noisy).length / state.trials.length;
}

/** Thresholds as a plain { right: {hz: att}, left: {hz: att} }. */
export function thresholds(state) {
  const out = { right: {}, left: {} };
  for (const ear of EARS) {
    for (const hz of state.freqs) {
      const r = state.results[key(ear, hz)];
      if (r) out[ear][hz] = r.staircase;
    }
  }
  return out;
}

/**
 * The anchor is the better ear's 1 kHz result. Both ears are then reported
 * against that one number, so a difference between the ears stays visible —
 * normalising each ear to itself would hide the very thing worth finding.
 */
export function anchorFor(th) {
  const vals = EARS.map(e => th[e][ANCHOR_HZ]).filter(v => v !== undefined);
  if (!vals.length) return null;
  return Math.max(...vals);
}

export function relativeShape(th, anchor) {
  const rel = { right: {}, left: {} };
  for (const ear of EARS) {
    for (const hz of Object.keys(th[ear])) rel[ear][hz] = th[ear][hz] - anchor;
  }
  return rel;
}

/** Where the two ears differ, and by how much. */
export function earGap(th) {
  const per = {};
  let strong = 0, broad = 0, worst = null;
  for (const hz of ALL_FREQUENCIES) {
    const r = th.right[hz], l = th.left[hz];
    if (r === undefined || l === undefined) continue;
    const d = r - l;                 // positive = the right ear heard quieter
    per[hz] = d;
    if (Math.abs(d) >= ASYMMETRY_STRONG) strong += 1;
    if (Math.abs(d) >= ASYMMETRY_BROAD) broad += 1;
    if (worst === null || Math.abs(d) > Math.abs(per[worst])) worst = hz;
  }
  const flagged = strong >= 1 || broad >= 2;
  return {
    per,
    worst,
    flagged,
    better: worst === null ? null : (per[worst] > 0 ? 'right' : 'left'),
    size: worst === null ? 0 : Math.abs(per[worst]),
  };
}

export function weakestBand(relEar) {
  let worst = null;
  for (const hz of Object.keys(relEar)) {
    const n = Number(hz);
    if (worst === null || relEar[n] < relEar[worst]) worst = n;
  }
  return worst;
}

/**
 * Patterns worth naming because they are textbook, not guesses.
 * 'notch': 4 kHz worse than both its neighbours — the shape loud noise leaves.
 * 'high-frequency': the curve falls away as frequency rises.
 */
export function pattern(relEar) {
  const at = hz => relEar[hz];
  const below = (a, b) => a !== undefined && b !== undefined && a <= b - 10;
  const upper = at(6000) !== undefined ? 6000 : 8000;
  if (at(4000) !== undefined && below(at(4000), at(2000)) && below(at(4000), at(upper))) {
    return 'notch';
  }
  if (at(8000) !== undefined && at(500) !== undefined && at(8000) <= at(500) - 15) return 'high-frequency';
  if (at(8000) !== undefined && at(8000) <= -15) return 'high-frequency';
  if (at(4000) !== undefined && at(1000) !== undefined && at(4000) <= at(1000) - 15) return 'high-frequency';
  return 'even';
}

/** The whole answer, or an honest refusal. Never a diagnosis. */
export function assess(state, opts = {}) {
  const { headphones = true } = opts;

  if (!headphones) {
    return { ok: false, code: 'no-headphones',
      says: 'This needs headphones.',
      because: 'Through speakers the room shapes the sound and both ears hear the same thing, so there is no way to tell one ear from the other. The answer you would get back would be the room\u2019s, not yours.',
      refusal: DECIBEL_REFUSAL };
  }

  const fpr = falsePositiveRate(state);
  if (state.catches.length >= MIN_CATCH_TRIALS && fpr > MAX_FALSE_POSITIVE_RATE) {
    return { ok: false, code: 'pressed-at-silence',
      says: 'The answers can\u2019t be trusted.',
      because: `Some of the trials played nothing at all, and you answered on ${Math.round(fpr * 100)}% of them. That means the test was measuring your button finger, not your ears.`,
      instead: 'Run it again and only answer when you are sure you heard a tone. A faint one counts; a guess does not.',
      refusal: DECIBEL_REFUSAL };
  }

  const th = thresholds(state);
  const anchor = anchorFor(th);
  if (anchor === null) {
    return { ok: false, code: 'no-anchor',
      says: 'No result.',
      because: 'The 1 kHz tone is the one everything else is compared against, and neither ear settled on it. Without it there is nothing to compare.',
      refusal: DECIBEL_REFUSAL };
  }

  const measured = EARS.reduce((n, e) => n + Object.keys(th[e]).length, 0);
  if (measured < 4) {
    return { ok: false, code: 'not-enough',
      says: 'Not enough of the test finished.',
      because: `Only ${measured} of ${state.blocks.length} tones gave a steady answer. A shape needs more than that.`,
      refusal: DECIBEL_REFUSAL };
  }

  const rel = relativeShape(th, anchor);
  const gap = earGap(th);
  const perEar = {};
  for (const ear of EARS) {
    const r = rel[ear];
    const hzs = Object.keys(r).map(Number);
    if (!hzs.length) { perEar[ear] = null; continue; }
    const spread = Math.max(...hzs.map(h => r[h])) - Math.min(...hzs.map(h => r[h]));
    const weakest = weakestBand(r);
    perEar[ear] = {
      weakest, band: bandFor(weakest), shape: pattern(r), spread, flat: spread < 10,
    };
  }

  const disagreed = Object.keys(state.failed)
    .filter(k => state.failed[k] === 'estimators-disagree');

  return {
    ok: true,
    mode: state.mode,
    freqs: state.freqs.slice(),
    thresholds: th,
    results: state.results,
    failed: state.failed,
    disagreed,
    anchor,
    rel,
    gap,
    perEar,
    flat: EARS.every(e => !perEar[e] || perEar[e].flat) && !gap.flagged,
    falsePositiveRate: fpr,
    catches: state.catches.length,
    presentations: state.trials.length,
    noisyShare: noisyShare(state),
    noisy: noisyShare(state) > MAX_NOISY_SHARE,
    refusal: DECIBEL_REFUSAL,
  };
}

/** One plain sentence for the top of the result card. */
export function headline(result) {
  if (!result.ok) return result.says;
  if (result.gap.flagged) return 'Your two ears did not measure the same.';
  if (result.flat) return 'Your hearing is even, and the two ears match.';
  const ear = result.perEar.right && !result.perEar.right.flat ? 'right' : 'left';
  const band = result.perEar[ear] && result.perEar[ear].band;
  if (!band) return 'Your hearing is even, and the two ears match.';
  return `You heard the ${band.label} tones worst.`;
}

/** A plain-text copy of the result, for the person to keep or take to a clinic. */
export function asText(result, when = new Date()) {
  const lines = [];
  lines.push('SOUND CHECK — hearing screening');
  lines.push(when.toISOString().slice(0, 16).replace('T', ' '));
  lines.push('');
  lines.push('THIS IS NOT A DECIBEL MEASUREMENT.');
  lines.push(DECIBEL_REFUSAL.because);
  lines.push('');
  if (!result.ok) {
    lines.push('RESULT: ' + result.says);
    lines.push(result.because);
    return lines.join('\n') + '\n';
  }
  lines.push('RESULT: ' + headline(result));
  lines.push('');
  lines.push('Every number below is decibels relative to the better ear at 1 kHz.');
  lines.push('A lower number means that tone had to be louder to be heard.');
  lines.push('');
  lines.push('  Tone      Right     Left      Gap');
  for (const hz of ALL_FREQUENCIES) {
    if (!result.freqs.includes(hz)) continue;
    const r = result.rel.right[hz], l = result.rel.left[hz];
    const f = v => (v === undefined ? '  —  ' : (v > 0 ? '+' : '') + v).toString().padStart(6);
    const d = (r !== undefined && l !== undefined) ? String(r - l).padStart(6) : '     —';
    lines.push(`  ${String(hz + ' Hz').padEnd(9)}${f(r)}${f(l)}${d}`);
  }
  lines.push('');
  lines.push(`Tones played: ${result.presentations}. Silent trials: ${result.catches}, answered on ${Math.round(result.falsePositiveRate * 100)}%.`);
  lines.push('Each threshold was worked out twice, by a clinical up-and-down ladder and by a Bayesian model, and the two had to agree.');
  if (result.disagreed.length) lines.push(`Thrown out for disagreement: ${result.disagreed.join(', ')}.`);
  if (result.noisy) lines.push(`Room noise rose during ${Math.round(result.noisyShare * 100)}% of the tones.`);
  lines.push('');
  lines.push('This is a screening, not a diagnosis. For a real measurement you need');
  lines.push('an audiologist with a calibrated machine.');
  return lines.join('\n') + '\n';
}
