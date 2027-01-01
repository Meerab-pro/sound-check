import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EARS, MODES, ALL_FREQUENCIES, ANCHOR_HZ, MIN_ATT, MAX_ATT, START_ATT,
  DOWN_STEP, UP_STEP, CATCH_TRIAL_EVERY, MAX_ESTIMATOR_GAP, ASYMMETRY_STRONG,
  GRID, pHear, newPosterior, updatePosterior, posteriorMean, posteriorSD,
  blocksFor, newRun, nextTrial, record, progress, falsePositiveRate, noisyShare,
  thresholds, anchorFor, relativeShape, earGap, weakestBand, pattern, bandFor,
  assess, headline, asText, key, SPEECH_BANDS, DECIBEL_REFUSAL,
} from '../js/audiometry.js';

// A listener with a fixed threshold per ear and frequency. Answers whenever
// the tone is at or louder than `limit` att (higher att = quieter).
const listener = limits => (hz, att, ear) =>
  att <= ((limits[ear] && limits[ear][hz]) ?? 40);

const EVEN = {
  right: { 500: 40, 1000: 40, 2000: 40, 3000: 40, 4000: 40, 6000: 40, 8000: 40 },
  left: { 500: 40, 1000: 40, 2000: 40, 3000: 40, 4000: 40, 6000: 40, 8000: 40 },
};
const SLOPING = {
  right: { 500: 45, 1000: 45, 2000: 35, 3000: 30, 4000: 25, 6000: 20, 8000: 15 },
  left: { 500: 45, 1000: 45, 2000: 35, 3000: 30, 4000: 25, 6000: 20, 8000: 15 },
};
const ONE_SIDED = {
  right: { 500: 45, 1000: 45, 2000: 45, 3000: 45, 4000: 45, 6000: 45, 8000: 45 },
  left: { 500: 20, 1000: 20, 2000: 20, 3000: 20, 4000: 20, 6000: 20, 8000: 20 },
};

function runThrough(limits, opts = {}) {
  const { pressAtSilence = false, mode = 'screening', noisy = false } = opts;
  const hears = listener(limits);
  let s = newRun({ mode });
  for (let guard = 0; guard < 20000 && !s.done; guard++) {
    const t = nextTrial(s);
    if (t.kind === 'done') break;
    if (t.kind === 'catch') s = record(s, pressAtSilence, { noisy });
    else s = record(s, hears(t.hz, t.att, t.ear), { noisy });
  }
  return s;
}

// ---- the Bayesian model ----

test('a louder tone is always at least as likely to be heard', () => {
  for (const theta of [10, 30, 50]) {
    for (let att = MIN_ATT; att < MAX_ATT; att++) {
      assert.ok(pHear(att, theta) >= pHear(att + 1, theta) - 1e-12,
        `quieter tone was more likely at att ${att}`);
    }
  }
});

test('the model allows for lucky presses and for missed tones', () => {
  assert.ok(pHear(MAX_ATT, 0) > 0, 'a tone far too quiet still has some chance');
  assert.ok(pHear(MIN_ATT, MAX_ATT) < 1, 'a clearly audible tone can still be missed');
});

test('a fresh belief peaks where we told it to look', () => {
  const p = newPosterior(30);
  // The peak sits exactly on the seed. The mean sits a little above it,
  // because the grid stops at 0 and cuts off the low tail — which is a real
  // property of the estimator, not a bug to paper over.
  const peak = GRID[p.indexOf(Math.max(...p))];
  assert.equal(peak, 30);
  assert.ok(posteriorMean(p) >= 30 && posteriorMean(p) < 34,
    `mean was ${posteriorMean(p).toFixed(1)}`);
  assert.ok(posteriorSD(p) > 10, 'and it starts wide');
});

test('the belief sums to one, before and after evidence', () => {
  let p = newPosterior(30);
  const sum = a => a.reduce((x, y) => x + y, 0);
  assert.ok(Math.abs(sum(p) - 1) < 1e-9);
  p = updatePosterior(p, 20, true);
  assert.ok(Math.abs(sum(p) - 1) < 1e-9);
});

test('evidence narrows the belief', () => {
  let p = newPosterior(30);
  const before = posteriorSD(p);
  for (let i = 0; i < 10; i++) {
    p = updatePosterior(p, 35, true);
    p = updatePosterior(p, 45, false);
  }
  assert.ok(posteriorSD(p) < before / 2, 'ten answers should have narrowed it');
});

test('the model converges on a listener with a known threshold', () => {
  let p = newPosterior(START_ATT);
  // Feed it answers from a listener whose real threshold is 42.
  for (let i = 0; i < 60; i++) {
    const att = 30 + (i % 25);
    p = updatePosterior(p, att, att <= 42);
  }
  assert.ok(Math.abs(posteriorMean(p) - 42) < 3,
    `landed on ${posteriorMean(p).toFixed(1)}, expected about 42`);
});

test('the grid covers every level we can play and nothing else', () => {
  assert.equal(GRID[0], MIN_ATT);
  assert.equal(GRID[GRID.length - 1], MAX_ATT);
});

// ---- running a test ----

test('every ear gets every frequency, right ear first', () => {
  const blocks = blocksFor([1000, 2000]);
  assert.deepEqual(blocks, [
    { ear: 'right', hz: 1000 }, { ear: 'right', hz: 2000 },
    { ear: 'left', hz: 1000 }, { ear: 'left', hz: 2000 },
  ]);
});

test('1 kHz is tested first, because everything is compared against it', () => {
  assert.equal(MODES.screening.freqs[0], ANCHOR_HZ);
  assert.equal(MODES.full.freqs[0], ANCHOR_HZ);
});

test('a fresh run starts on the right ear at the starting level', () => {
  const t = nextTrial(newRun());
  assert.equal(t.kind, 'tone');
  assert.equal(t.ear, 'right');
  assert.equal(t.hz, ANCHOR_HZ);
  assert.equal(t.att, START_ATT);
});

test('every trial names the ear it is going to', () => {
  const s = runThrough(EVEN);
  for (const t of s.trials) {
    assert.ok(EARS.includes(t.ear), `trial had ear ${t.ear}`);
  }
});

test('hearing a tone makes the next one quieter, missing it makes it louder', () => {
  assert.equal(nextTrial(record(newRun(), true)).att, START_ATT + DOWN_STEP);
  assert.equal(nextTrial(record(newRun(), false)).att, START_ATT - UP_STEP);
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
});

test('the measured threshold lands on the simulated listener, every ear and tone', () => {
  const s = runThrough(SLOPING, { mode: 'full' });
  assert.equal(s.done, true);
  const th = thresholds(s);
  for (const ear of EARS) {
    for (const hz of MODES.full.freqs) {
      assert.equal(th[ear][hz], SLOPING[ear][hz], `${ear} ${hz} Hz`);
    }
  }
});

test('the two estimators agree on a consistent listener', () => {
  const s = runThrough(SLOPING, { mode: 'full' });
  for (const k of Object.keys(s.results)) {
    const r = s.results[k];
    assert.ok(Math.abs(r.staircase - r.zest) <= MAX_ESTIMATOR_GAP,
      `${k}: ladder ${r.staircase}, model ${r.zest.toFixed(1)}`);
  }
  assert.deepEqual(s.failed, {});
});

test('the Bayesian estimate is reported alongside, with how sure it is', () => {
  const s = runThrough(EVEN);
  const r = s.results[key('right', 1000)];
  assert.equal(typeof r.zest, 'number');
  assert.ok(r.sd > 0 && r.sd < 20, `sd was ${r.sd}`);
});

test('a run ends once every ear and tone has settled', () => {
  const s = runThrough(EVEN);
  assert.equal(s.done, true);
  assert.equal(nextTrial(s).kind, 'done');
  assert.equal(progress(s), 1);
});

test('progress only moves forward', () => {
  const hears = listener(SLOPING);
  let s = newRun({ mode: 'full' });
  let last = 0;
  while (!s.done) {
    const t = nextTrial(s);
    s = record(s, t.kind === 'catch' ? false : hears(t.hz, t.att, t.ear));
    const p = progress(s);
    assert.ok(p >= last - 1e-9, `progress went backwards: ${last} -> ${p}`);
    last = p;
  }
});

test('later tones start near what we already know, not back at the beginning', () => {
  // A listener far from the starting level: the first block has to walk there,
  // later blocks should not have to walk the whole way again.
  const quiet = {
    right: { 500: 65, 1000: 65, 2000: 65, 4000: 65 },
    left: { 500: 65, 1000: 65, 2000: 65, 4000: 65 },
  };
  const s = runThrough(quiet);
  const per = hzEar => s.trials.filter(t => `${t.ear}:${t.hz}` === hzEar).length;
  assert.ok(per('right:2000') < per('right:1000'),
    'the second tone should take fewer presentations than the first');
});

test('very good hearing is reported as "better than we can measure", not as a number', () => {
  const great = { right: {}, left: {} };
  for (const hz of ALL_FREQUENCIES) { great.right[hz] = 999; great.left[hz] = 999; }
  const s = runThrough(great);
  assert.equal(s.results[key('right', 1000)].staircase, MAX_ATT);
  assert.equal(s.results[key('right', 1000)].note, 'at-our-quietest');
});

test('a tone nobody could hear is a failure, not a threshold of zero', () => {
  const deaf = { right: {}, left: {} };
  for (const hz of ALL_FREQUENCIES) { deaf.right[hz] = -999; deaf.left[hz] = -999; }
  const s = runThrough(deaf);
  assert.equal(s.results[key('right', 1000)], undefined);
  assert.equal(s.failed[key('right', 1000)], 'louder-than-we-can-play');
});

test('no tone is ever played louder than the floor or quieter than the ceiling', () => {
  const s = runThrough(SLOPING, { mode: 'full' });
  for (const t of s.trials) {
    assert.ok(t.att >= MIN_ATT, `att ${t.att} went below the floor`);
    assert.ok(t.att <= MAX_ATT + DOWN_STEP, `att ${t.att} went past the ceiling`);
  }
});

test('record does not change the state handed to it', () => {
  const a = newRun();
  const before = JSON.stringify(a);
  record(a, true);
  assert.equal(JSON.stringify(a), before);
});

test('a tone played while the room was loud is marked, and counted', () => {
  const clean = runThrough(EVEN);
  assert.equal(noisyShare(clean), 0);
  const spoilt = runThrough(EVEN, { noisy: true });
  assert.equal(noisyShare(spoilt), 1);
  assert.ok(spoilt.trials.every(t => t.noisy));
});

// ---- reading the result ----

test('the anchor is the better ear at 1 kHz, not each ear against itself', () => {
  const th = { right: { 1000: 30 }, left: { 1000: 50 } };
  assert.equal(anchorFor(th), 50);
});

test('one ear being worse shows up instead of being normalised away', () => {
  const s = runThrough(ONE_SIDED);
  const th = thresholds(s);
  const rel = relativeShape(th, anchorFor(th));
  // In ONE_SIDED the right ear answers quieter tones (45) than the left (20),
  // so the right ear is the better one.
  assert.equal(rel.right[1000], 0, 'the better ear is the zero');
  assert.equal(rel.left[1000], -25, 'and the worse ear sits below it');
});

test('a one-sided difference is flagged', () => {
  const s = runThrough(ONE_SIDED);
  const gap = earGap(thresholds(s));
  assert.equal(gap.flagged, true);
  assert.equal(gap.better, 'right');
  assert.ok(gap.size >= ASYMMETRY_STRONG);
});

test('matching ears are not flagged', () => {
  const gap = earGap(thresholds(runThrough(EVEN)));
  assert.equal(gap.flagged, false);
});

test('a small difference between ears is not treated as a finding', () => {
  const slight = {
    right: { 1000: 40, 2000: 40, 4000: 40 },
    left: { 1000: 45, 2000: 45, 4000: 45 },
  };
  assert.equal(earGap(thresholds(runThrough(slight))).flagged, false);
});

test('the weakest band is the one that needed the loudest tone', () => {
  const s = runThrough(SLOPING, { mode: 'full' });
  const th = thresholds(s);
  const rel = relativeShape(th, anchorFor(th));
  assert.equal(weakestBand(rel.right), 8000);
});

test('a curve that falls away at the top is called a high-frequency pattern', () => {
  const rel = { 500: 0, 1000: 0, 2000: -10, 4000: -20, 8000: -30 };
  assert.equal(pattern(rel), 'high-frequency');
});

test('a dip at 4 kHz that recovers above it is called a notch', () => {
  const rel = { 500: 0, 1000: 0, 2000: 0, 4000: -20, 6000: 0, 8000: 0 };
  assert.equal(pattern(rel), 'notch');
});

test('an even curve is not given a pattern name', () => {
  assert.equal(pattern({ 500: 0, 1000: 0, 2000: 0, 4000: 0, 8000: 0 }), 'even');
});

test('every testable frequency has speech sounds attached to it', () => {
  for (const hz of ALL_FREQUENCIES) {
    const band = bandFor(hz);
    assert.ok(band, `${hz} Hz has no speech band`);
    assert.ok(band.sounds.length > 0 && band.loss.length > 0);
  }
});

test('the speech bands are listed from low to high', () => {
  const hz = SPEECH_BANDS.map(b => b.hz);
  assert.deepEqual(hz, [...hz].sort((a, b) => a - b));
});

// ---- refusals ----

test('speakers are refused outright', () => {
  const r = assess(runThrough(EVEN), { headphones: false });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'no-headphones');
});

test('answering the silent trials throws the whole result out', () => {
  const s = runThrough(EVEN, { pressAtSilence: true });
  assert.ok(s.catches.length >= 3, 'needs enough silent trials to judge');
  assert.equal(falsePositiveRate(s), 1);
  const r = assess(s);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'pressed-at-silence');
});

test('an honest listener is not accused of pressing at silence', () => {
  const s = runThrough(SLOPING);
  assert.equal(falsePositiveRate(s), 0);
  assert.equal(assess(s).ok, true);
});

test('no 1 kHz threshold in either ear means a refusal, not a guess', () => {
  const noAnchor = {
    right: { 1000: -999, 2000: 40, 4000: 40 },
    left: { 1000: -999, 2000: 40, 4000: 40 },
  };
  const r = assess(runThrough(noAnchor));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'no-anchor');
});

test('too little measured is a refusal', () => {
  const mostlyDeaf = {
    right: { 1000: 40, 2000: -999, 4000: -999 },
    left: { 1000: -999, 2000: -999, 4000: -999 },
  };
  const r = assess(runThrough(mostlyDeaf));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'not-enough');
});

test('the decibel refusal is attached to every answer, pass or fail', () => {
  assert.equal(assess(runThrough(EVEN)).refusal.code, 'cannot-give-decibels');
  assert.equal(assess(newRun(), { headphones: false }).refusal.code, 'cannot-give-decibels');
});

test('no result ever carries a decibel hearing level', () => {
  const r = assess(runThrough(SLOPING, { mode: 'full' }));
  assert.equal(r.dbHL, undefined);
  assert.ok(DECIBEL_REFUSAL.says.includes('cannot'));
});

test('a good result carries the counts that back it up', () => {
  const r = assess(runThrough(SLOPING, { mode: 'full' }));
  assert.equal(r.ok, true);
  assert.ok(r.presentations > 20);
  assert.ok(r.catches >= 3);
  assert.deepEqual(r.disagreed, []);
});

// ---- headlines and the saved copy ----

test('a difference between the ears outranks everything else in the headline', () => {
  assert.match(headline(assess(runThrough(ONE_SIDED))), /two ears/);
});

test('even hearing says so, and says the ears matched', () => {
  const h = headline(assess(runThrough(EVEN)));
  assert.match(h, /even/);
  assert.match(h, /match/);
});

test('otherwise the headline names the band in words, not in hertz', () => {
  const h = headline(assess(runThrough(SLOPING, { mode: 'full' })));
  assert.match(h, /tones worst/);
  assert.doesNotMatch(h, /Hz/);
});

test('a refused result\'s headline is the refusal, not a number', () => {
  const r = assess(newRun(), { headphones: false });
  assert.equal(headline(r), r.says);
});

test('the saved copy leads with what it is not', () => {
  const text = asText(assess(runThrough(SLOPING, { mode: 'full' })));
  assert.ok(text.includes('NOT A DECIBEL MEASUREMENT'));
  assert.ok(text.indexOf('NOT A DECIBEL MEASUREMENT') < text.indexOf('RESULT:'));
});

test('the saved copy carries both ears and the gap between them', () => {
  const text = asText(assess(runThrough(ONE_SIDED)));
  assert.ok(text.includes('Right'));
  assert.ok(text.includes('Left'));
  assert.ok(text.includes('Gap'));
  assert.ok(text.includes('1000 Hz'));
});

test('the saved copy says it is a screening, not a diagnosis', () => {
  const text = asText(assess(runThrough(EVEN)));
  assert.ok(text.includes('screening, not a diagnosis'));
});

test('a refused result still saves, and still refuses', () => {
  const text = asText(assess(newRun(), { headphones: false }));
  assert.ok(text.includes('RESULT: This needs headphones.'));
  assert.ok(text.includes('NOT A DECIBEL MEASUREMENT'));
});
