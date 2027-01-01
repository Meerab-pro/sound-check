import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FREQUENCIES, ANCHOR_HZ, MIN_ATT, MAX_ATT, START_ATT, DOWN_STEP, UP_STEP,
  CATCH_TRIAL_EVERY, newRun, nextTrial, record, progress, falsePositiveRate,
  relativeShape, weakestBand, bandFor, pattern, assess, headline,
  DECIBEL_REFUSAL, SPEECH_BANDS,
} from '../js/audiometry.js';

// A listener with a fixed threshold at every frequency: answers whenever the
// tone is at or louder than `limit` att (remember, higher att = quieter).
const listenerWith = limits => (hz, att) => att <= (limits[hz] ?? 40);

// Run a whole test through a simulated listener.
function runThrough(limits, { pressAtSilence = false, freqs = FREQUENCIES } = {}) {
  const hears = listenerWith(limits);
  let s = newRun(freqs);
  for (let guard = 0; guard < 4000 && !s.done; guard++) {
    const t = nextTrial(s);
    if (t.kind === 'done') break;
    if (t.kind === 'catch') s = record(s, pressAtSilence);
    else s = record(s, hears(t.hz, t.att));
  }
  return s;
}

test('a fresh run starts at the first frequency and the starting level', () => {
  const s = newRun();
  const t = nextTrial(s);
  assert.equal(t.kind, 'tone');
  assert.equal(t.hz, FREQUENCIES[0]);
  assert.equal(t.att, START_ATT);
  assert.equal(s.done, false);
});

test('1 kHz is tested first, because everything is compared against it', () => {
  assert.equal(FREQUENCIES[0], ANCHOR_HZ);
});

test('hearing a tone makes the next one quieter by the down step', () => {
  const s = record(newRun(), true);
  assert.equal(nextTrial(s).att, START_ATT + DOWN_STEP);
});

test('missing a tone makes the next one louder by the up step', () => {
  const s = record(newRun(), false);
  assert.equal(nextTrial(s).att, START_ATT - UP_STEP);
});

test('down 10 up 5 is the clinical rule, not the other way round', () => {
  assert.equal(DOWN_STEP, 10);
  assert.equal(UP_STEP, 5);
});

test('a silent trial arrives and does not count as a presentation', () => {
  let s = newRun();
  for (let i = 0; i < CATCH_TRIAL_EVERY; i++) s = record(s, false);
  assert.equal(nextTrial(s).kind, 'catch');
  const before = s.trials.length;
  s = record(s, false);
  assert.equal(s.trials.length, before, 'silence is not a tone presentation');
  assert.equal(s.catches.length, 1);
  assert.equal(nextTrial(s).kind, 'tone');
});

test('a threshold needs two answers at the same level on the way up', () => {
  const s = runThrough({ 1000: 40 });
  assert.equal(s.thresholds[1000], 40);
});

test('the measured threshold lands on the simulated listener, every frequency', () => {
  const limits = { 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 };
  const s = runThrough(limits);
  assert.equal(s.done, true);
  for (const hz of FREQUENCIES) {
    assert.equal(s.thresholds[hz], limits[hz], `${hz} Hz`);
  }
});

test('a run ends once every frequency has settled', () => {
  const s = runThrough({ 500: 30, 1000: 30, 2000: 30, 4000: 30, 8000: 30 });
  assert.equal(s.done, true);
  assert.equal(nextTrial(s).kind, 'done');
  assert.equal(progress(s), 1);
});

test('very good hearing is reported as "better than we can measure", not as a number', () => {
  const s = runThrough({ 1000: 999, 2000: 999, 4000: 999, 8000: 999, 500: 999 });
  assert.equal(s.thresholds[1000], MAX_ATT);
  assert.equal(s.notes[1000], 'at-our-quietest');
});

test('a tone nobody could hear is a failure, not a threshold of zero', () => {
  const s = runThrough({ 1000: -999, 2000: -999, 4000: -999, 8000: -999, 500: -999 });
  assert.equal(s.thresholds[1000], undefined);
  assert.equal(s.failed[1000], 'louder-than-we-can-play');
});

test('the loudest tone we will play is the floor, and the quietest the ceiling', () => {
  const s = runThrough({ 1000: 999 });
  for (const t of s.trials) {
    assert.ok(t.att >= MIN_ATT, `att ${t.att} went below the floor`);
    assert.ok(t.att <= MAX_ATT + DOWN_STEP, `att ${t.att} went past the ceiling`);
  }
});

test('record does not mutate the state handed to it', () => {
  const a = newRun();
  const before = JSON.stringify(a);
  record(a, true);
  assert.equal(JSON.stringify(a), before);
});

test('progress only moves forward', () => {
  const hears = listenerWith({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 });
  let s = newRun();
  let last = 0;
  while (!s.done) {
    const t = nextTrial(s);
    s = record(s, t.kind === 'catch' ? false : hears(t.hz, t.att));
    const p = progress(s);
    assert.ok(p >= last - 1e-9, `progress went backwards: ${last} -> ${p}`);
    last = p;
  }
});

// ---- reading the result ----

test('the shape is measured against the person\'s own 1 kHz result', () => {
  const rel = relativeShape({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 });
  assert.equal(rel[1000], 0);
  assert.equal(rel[500], 5);
  assert.equal(rel[8000], -25);
});

test('no 1 kHz result means no shape at all', () => {
  assert.equal(relativeShape({ 500: 45, 2000: 35 }), null);
});

test('the weakest band is the one that needed the loudest tone', () => {
  const rel = relativeShape({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 });
  assert.equal(weakestBand(rel), 8000);
});

test('a curve that falls away at the top is called a high-frequency pattern', () => {
  const rel = relativeShape({ 500: 45, 1000: 45, 2000: 35, 4000: 25, 8000: 15 });
  assert.equal(pattern(rel), 'high-frequency');
});

test('a dip at 4 kHz that recovers at 8 kHz is called a notch', () => {
  const rel = relativeShape({ 500: 45, 1000: 45, 2000: 45, 4000: 25, 8000: 45 });
  assert.equal(pattern(rel), 'notch');
});

test('an even curve is not given a pattern name', () => {
  const rel = relativeShape({ 500: 40, 1000: 40, 2000: 40, 4000: 40, 8000: 40 });
  assert.equal(pattern(rel), 'even');
});

test('every tested frequency has speech sounds attached to it', () => {
  for (const hz of FREQUENCIES) {
    const band = bandFor(hz);
    assert.ok(band, `${hz} Hz has no speech band`);
    assert.ok(band.sounds.length > 0);
    assert.ok(band.loss.length > 0);
  }
});

test('the speech bands are listed from low to high', () => {
  const hz = SPEECH_BANDS.map(b => b.hz);
  assert.deepEqual(hz, [...hz].sort((a, b) => a - b));
});

// ---- refusals ----

test('speakers are refused outright', () => {
  const s = runThrough({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 });
  const r = assess(s, { headphones: false });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'no-headphones');
});

test('answering the silent trials throws the whole result out', () => {
  const s = runThrough({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 },
    { pressAtSilence: true });
  assert.ok(s.catches.length >= 3, 'needs enough silent trials to judge');
  assert.equal(falsePositiveRate(s), 1);
  const r = assess(s);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'pressed-at-silence');
});

test('an honest listener is not accused of pressing at silence', () => {
  const s = runThrough({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 });
  assert.equal(falsePositiveRate(s), 0);
  assert.equal(assess(s).ok, true);
});

test('no 1 kHz threshold means a refusal, not a guess', () => {
  const s = runThrough({ 1000: -999, 2000: 35, 4000: 20, 8000: 15, 500: 45 });
  const r = assess(s);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'no-anchor');
});

test('fewer than three points is a refusal', () => {
  const s = runThrough({ 1000: 40, 2000: -999, 4000: -999, 8000: -999, 500: -999 });
  const r = assess(s);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'not-enough');
});

test('the decibel refusal is attached to every answer, pass or fail', () => {
  const good = assess(runThrough({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 }));
  const bad = assess(newRun(), { headphones: false });
  assert.equal(good.refusal.code, 'cannot-give-decibels');
  assert.equal(bad.refusal.code, 'cannot-give-decibels');
});

test('the word decibel never appears as a measurement of the person', () => {
  const r = assess(runThrough({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 }));
  assert.equal(r.dbHL, undefined);
  assert.ok(DECIBEL_REFUSAL.says.includes('cannot'));
});

test('a good result carries the counts that back it up', () => {
  const r = assess(runThrough({ 500: 45, 1000: 40, 2000: 35, 4000: 20, 8000: 15 }));
  assert.equal(r.ok, true);
  assert.ok(r.presentations > 10);
  assert.ok(r.catches >= 3);
  assert.equal(r.weakest, 8000);
  assert.equal(r.shape, 'high-frequency');
});

test('an even result says so instead of naming a weakest band', () => {
  const r = assess(runThrough({ 500: 40, 1000: 40, 2000: 40, 4000: 40, 8000: 40 }));
  assert.equal(r.flat, true);
  assert.match(headline(r), /even/);
});

test('the headline names the band in words, not in hertz', () => {
  const r = assess(runThrough({ 500: 45, 1000: 45, 2000: 35, 4000: 25, 8000: 15 }));
  assert.match(headline(r), /highest/);
  assert.doesNotMatch(headline(r), /Hz/);
});

test('a refused result\'s headline is the refusal, not a number', () => {
  const r = assess(newRun(), { headphones: false });
  assert.equal(headline(r), r.says);
});
