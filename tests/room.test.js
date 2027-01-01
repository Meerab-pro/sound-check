import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rmsDb, median, isNoisy, describe, NOISE_MARGIN_DB,
} from '../js/room.js';
import { panFor, attToGain } from '../js/tones.js';

// ---- measuring the room ----

test('silence reads as far below full scale', () => {
  assert.ok(rmsDb(new Float32Array(512)) <= -120);
});

test('a louder signal reads higher than a quiet one', () => {
  const tone = amp => Float32Array.from({ length: 512 },
    (_, i) => amp * Math.sin(2 * Math.PI * i / 32));
  assert.ok(rmsDb(tone(0.5)) > rmsDb(tone(0.05)));
});

test('a full-scale signal reads near zero', () => {
  const full = Float32Array.from({ length: 512 }, () => 1);
  assert.ok(Math.abs(rmsDb(full)) < 0.1);
});

test('no samples is not pretended to be silence we measured', () => {
  assert.equal(rmsDb([]), -120);
  assert.equal(rmsDb(null), -120);
});

test('the middle value ignores a one-off bang', () => {
  assert.equal(median([-60, -59, -61, -60, 0]), -60);
});

test('the middle value of an even list is the average of the middle two', () => {
  assert.equal(median([-60, -50]), -55);
});

// ---- deciding a tone was spoilt ----

test('a room at its baseline is not called noisy', () => {
  assert.equal(isNoisy(-60, -60), false);
  assert.equal(isNoisy(-60 + NOISE_MARGIN_DB - 1, -60), false);
});

test('a room well above its baseline is called noisy', () => {
  assert.equal(isNoisy(-60 + NOISE_MARGIN_DB + 1, -60), true);
});

test('with no baseline nothing is called noisy, rather than guessed at', () => {
  assert.equal(isNoisy(-10, null), false);
  assert.equal(isNoisy(-10, undefined), false);
});

test('the room is described in plain words, with the share named', () => {
  assert.match(describe(0), /stayed as quiet/);
  assert.match(describe(0.1), /10%/);
  assert.match(describe(0.5), /harder to hear/);
});

// ---- sending a tone to one ear ----

test('right is the right channel and left is the left one', () => {
  assert.equal(panFor('right'), 1);
  assert.equal(panFor('left'), -1);
});

test('anything else goes to both ears', () => {
  assert.equal(panFor('both'), 0);
  assert.equal(panFor(), 0);
});

test('swapped headphones are corrected, not ignored', () => {
  assert.equal(panFor('right', true), -1);
  assert.equal(panFor('left', true), 1);
  assert.equal(panFor('both', true), 0);
});

// ---- loudness ----

test('attenuation zero is the loudest, and louder than anything else', () => {
  assert.ok(attToGain(0) > attToGain(10));
  assert.ok(attToGain(10) > attToGain(70));
});

test('twenty decibels of attenuation is a tenth of the amplitude', () => {
  assert.ok(Math.abs(attToGain(20) / attToGain(0) - 0.1) < 1e-9);
});

test('the loudest tone is well short of full scale', () => {
  assert.ok(attToGain(0) < 0.5);
});
