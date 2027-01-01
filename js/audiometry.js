// Sound Check — every measurement decision lives here. No user interface, no
// sound, no browser. That way it can all be tested.
//
// THE UNIT WE WORK IN
// A real hearing test reports decibels of hearing level (dB HL). A web page
// cannot know dB HL: it has no idea how loud your headphones actually are.
// So we work in "attenuation" — how many decibels quieter than the loudest
// tone this page can produce. att = 0 is the loudest we can go, and a bigger
// number means a quieter tone. A high threshold att means you heard a very
// quiet tone, which is good hearing. We never print these as dB HL.

export const FREQUENCIES = [1000, 2000, 4000, 8000, 500]; // test order
export const ANCHOR_HZ = 1000;     // everything is reported relative to this

export const MIN_ATT = 0;          // loudest tone we will ever play
export const MAX_ATT = 70;         // quietest tone we can reliably produce
export const START_ATT = 30;
export const DOWN_STEP = 10;       // heard it  -> 10 dB quieter
export const UP_STEP = 5;          // missed it -> 5 dB louder

// The clinical rule (modified Hughson–Westlake): a threshold is the quietest
// level the person answered at on at least two ascending presentations.
export const NEEDED_ASCENDING_HITS = 2;
export const MAX_PRESENTATIONS = 26;   // per frequency, then we give up

// Silent trials catch people who press the button out of habit.
export const CATCH_TRIAL_EVERY = 5;
export const MIN_CATCH_TRIALS = 3;
export const MAX_FALSE_POSITIVE_RATE = 1 / 3;

// Which speech sounds sit in which part of the range. This is the reason the
// shape of a hearing curve matters at all: lose the top and you lose the
// consonants that tell "fifteen" from "fifty".
export const SPEECH_BANDS = [
  { hz: 500, label: 'low', sounds: 'vowels like oo and ah, and m, n, ng',
    loss: 'voices sound thin, but you still catch most words' },
  { hz: 1000, label: 'low-middle', sounds: 'vowels, and b, d, g',
    loss: 'speech starts to sound muffled' },
  { hz: 2000, label: 'middle', sounds: 'l, r, and the joins between sounds',
    loss: 'words run into each other' },
  { hz: 4000, label: 'high', sounds: 'k, t, p, ch',
    loss: 'hard sounds disappear, so names get misheard' },
  { hz: 8000, label: 'highest', sounds: 's, f, th, sh',
    loss: 'you hear that someone spoke but not which word — "fifteen" and "fifty" sound the same' },
];

// The one thing this page will never tell you, no matter what.
export const DECIBEL_REFUSAL = {
  code: 'cannot-give-decibels',
  says: 'This page cannot tell you your hearing in decibels.',
  because: 'Real decibels need headphones measured against a reference and a sound-treated room. A web page knows neither. Any site that gives you a decibel number is guessing.',
  instead: 'What a browser can honestly measure is the shape: which parts of the range you hear worst compared with your own middle range.',
};

const clone = s => ({ ...s, trials: s.trials.slice(), catches: s.catches.slice(),
  thresholds: { ...s.thresholds }, failed: { ...s.failed } });

/** Start a run. `freqs` defaults to the screening set. */
export function newRun(freqs = FREQUENCIES) {
  return {
    freqs: freqs.slice(),
    i: 0,
    att: START_ATT,
    lastWasMiss: false,
    sinceCatch: 0,
    trials: [],     // { hz, att, ascending, heard }
    catches: [],    // { heard }
    thresholds: {}, // hz -> att
    notes: {},      // hz -> 'at-our-quietest'
    failed: {},     // hz -> reason
    done: false,
  };
}

/** What to present next. `kind` is 'tone', 'catch' (silence) or 'done'. */
export function nextTrial(state) {
  if (state.done) return { kind: 'done' };
  if (state.sinceCatch >= CATCH_TRIAL_EVERY) return { kind: 'catch' };
  return { kind: 'tone', hz: state.freqs[state.i], att: state.att };
}

/** How far through the run we are, 0 to 1. */
export function progress(state) {
  const per = 1 / state.freqs.length;
  const settled = state.i * per;
  // Inside a frequency, count presentations. The level itself zigzags up and
  // down by design, so using it would make the bar run backwards.
  const hz = state.freqs[state.i];
  const shown = state.trials.filter(t => t.hz === hz).length;
  const within = Math.min(1, shown / 12) * per;
  return state.done ? 1 : Math.min(0.99, settled + within);
}

function countedThreshold(trials, hz) {
  const byLevel = new Map();
  for (const t of trials) {
    if (t.hz !== hz || !t.ascending) continue;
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

/** Record an answer to the trial `nextTrial` just handed out. */
export function record(state, heard) {
  const s = clone(state);
  const trial = nextTrial(s);
  if (trial.kind === 'done') return s;

  if (trial.kind === 'catch') {
    s.catches = s.catches.concat({ heard: !!heard });
    s.sinceCatch = 0;
    return s;
  }

  s.trials = s.trials.concat({
    hz: trial.hz, att: trial.att, ascending: s.lastWasMiss, heard: !!heard,
  });
  s.sinceCatch += 1;

  if (heard) {
    s.att = trial.att + DOWN_STEP;
    s.lastWasMiss = false;
  } else {
    s.att = trial.att - UP_STEP;
    s.lastWasMiss = true;
  }

  const hz = trial.hz;
  const shown = s.trials.filter(t => t.hz === hz).length;
  const found = countedThreshold(s.trials, hz);

  let settled = false;
  if (found !== null) {
    s.thresholds[hz] = found;
    settled = true;
  } else if (s.att > MAX_ATT) {
    // They heard the quietest tone we can make. Their hearing here is better
    // than this page can measure, which is worth saying plainly.
    s.thresholds[hz] = MAX_ATT;
    s.notes[hz] = 'at-our-quietest';
    settled = true;
  } else if (s.att < MIN_ATT) {
    s.failed[hz] = 'louder-than-we-can-play';
    settled = true;
  } else if (shown >= MAX_PRESENTATIONS) {
    s.failed[hz] = 'no-steady-answer';
    settled = true;
  }

  if (settled) {
    s.i += 1;
    s.att = START_ATT;
    s.lastWasMiss = false;
    if (s.i >= s.freqs.length) s.done = true;
  }
  return s;
}

/** Share of silent trials the person answered anyway. */
export function falsePositiveRate(state) {
  if (!state.catches.length) return 0;
  return state.catches.filter(c => c.heard).length / state.catches.length;
}

/**
 * Turn thresholds into a shape, relative to the person's own 1 kHz result.
 * Positive = heard quieter tones there than at 1 kHz (better).
 * Negative = needed a louder tone there than at 1 kHz (worse).
 */
export function relativeShape(thresholds) {
  const anchor = thresholds[ANCHOR_HZ];
  if (anchor === undefined) return null;
  const rel = {};
  for (const hz of Object.keys(thresholds)) rel[hz] = thresholds[hz] - anchor;
  return rel;
}

/** The band the person did worst in. */
export function weakestBand(rel) {
  let worst = null;
  for (const hz of Object.keys(rel)) {
    const n = Number(hz);
    if (worst === null || rel[n] < rel[worst]) worst = n;
  }
  return worst;
}

export function bandFor(hz) {
  return SPEECH_BANDS.find(b => b.hz === Number(hz)) || null;
}

/**
 * Patterns that are worth naming because they are textbook, not guesses.
 * - 'high-frequency': the curve falls away as frequency rises.
 * - 'notch': 4 kHz is worse than both 2 kHz and 8 kHz, the shape noise leaves.
 * - 'even': nothing stands out.
 */
export function pattern(rel) {
  const at = hz => rel[hz];
  if (at(4000) !== undefined && at(2000) !== undefined && at(8000) !== undefined
      && at(4000) <= at(2000) - 10 && at(4000) <= at(8000) - 10) {
    return 'notch';
  }
  if (at(8000) !== undefined && at(500) !== undefined && at(8000) <= at(500) - 15) {
    return 'high-frequency';
  }
  if (at(8000) !== undefined && at(1000) !== undefined && at(8000) <= -15) {
    return 'high-frequency';
  }
  return 'even';
}

/**
 * The whole answer, or an honest refusal. Never a diagnosis.
 */
export function assess(state, opts = {}) {
  const { headphones = true } = opts;

  if (!headphones) {
    return { ok: false, code: 'no-headphones',
      says: 'This needs headphones.',
      because: 'Through speakers the room changes the sound, and the two ears hear different things. The shape you would get back would be the room\u2019s shape, not yours.',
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

  const measured = Object.keys(state.thresholds).map(Number);
  if (!measured.includes(ANCHOR_HZ)) {
    return { ok: false, code: 'no-anchor',
      says: 'No result.',
      because: 'The 1 kHz tone is the one everything else is compared against, and it did not settle. Without it there is nothing to compare.',
      refusal: DECIBEL_REFUSAL };
  }
  if (measured.length < 3) {
    return { ok: false, code: 'not-enough',
      says: 'Not enough of the test finished.',
      because: `Only ${measured.length} of ${state.freqs.length} tones gave a steady answer. A shape needs at least three points.`,
      refusal: DECIBEL_REFUSAL };
  }

  const rel = relativeShape(state.thresholds);
  const weakest = weakestBand(rel);
  const band = bandFor(weakest);
  const shape = pattern(rel);
  const spread = Math.max(...measured.map(h => rel[h])) - Math.min(...measured.map(h => rel[h]));

  return {
    ok: true,
    thresholds: state.thresholds,
    notes: state.notes,
    failed: state.failed,
    rel,
    weakest,
    band,
    shape,
    spread,
    flat: spread < 10,
    falsePositiveRate: fpr,
    catches: state.catches.length,
    presentations: state.trials.length,
    refusal: DECIBEL_REFUSAL,
  };
}

/** One plain sentence for the top of the result card. */
export function headline(result) {
  if (!result.ok) return result.says;
  if (result.flat) return 'Your hearing is even across the range we tested.';
  const band = result.band;
  const where = band ? `the ${band.label} tones` : `${result.weakest} Hz`;
  return `You heard ${where} worst.`;
}
