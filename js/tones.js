// Making the tones. Nothing here decides anything about your hearing — that is
// all in audiometry.js. This file only has to produce a clean tone, at a given
// loudness, in a chosen ear, and stop it again without a click.

// Why the ramps matter: switching a tone on instantly makes a click, and a
// click contains every frequency at once. Someone who cannot hear an 8 kHz
// tone can still hear the click, and the test would record a threshold that
// isn't there. So every tone fades in and out over 25 ms.
const RAMP_SECONDS = 0.025;
export const TONE_SECONDS = 0.9;
export const ANSWER_WINDOW_SECONDS = 1.3;
export const LONG_ANSWER_WINDOW_SECONDS = 3.0;

// The loudest this page will ever go, as a share of full scale. The person
// sets their own device volume during setup, so this only stops a bug from
// turning into a painful noise.
const CEILING = 0.45;

export function attToGain(att) {
  return CEILING * Math.pow(10, -att / 20);
}

/** 'right' -> pan +1, 'left' -> pan -1, anything else -> both ears. */
export function panFor(ear, swapped = false) {
  const side = swapped
    ? (ear === 'right' ? 'left' : ear === 'left' ? 'right' : ear)
    : ear;
  if (side === 'right') return 1;
  if (side === 'left') return -1;
  return 0;
}

export function supported() {
  return typeof window !== 'undefined'
    && !!(window.AudioContext || window.webkitAudioContext);
}

export class Tones {
  constructor() {
    this.ctx = null;
    this.current = null;
    // Set when the headphone check shows the cups are on the wrong way round.
    this.swapped = false;
  }

  /** Must be called from a click or key press, or browsers refuse to make sound. */
  async start() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx.state === 'running';
  }

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /** Build oscillator -> gain -> panner -> out, and hand back the parts. */
  _chain(hz, ear) {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);

    let out = gain;
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.setValueAtTime(panFor(ear, this.swapped), now);
      gain.connect(pan);
      out = pan;
    } else {
      // Older Safari: route the single channel into one side by hand.
      const merge = ctx.createChannelMerger(2);
      const side = panFor(ear, this.swapped);
      gain.connect(merge, 0, side > 0 ? 1 : 0);
      if (side === 0) gain.connect(merge, 0, 1);
      out = merge;
    }
    out.connect(ctx.destination);
    osc.connect(gain);
    return { osc, gain, now };
  }

  /**
   * Play one tone. Resolves when the tone has finished sounding.
   * `att` is decibels below the ceiling: 0 is loudest, bigger is quieter.
   */
  play(hz, att, ear = 'both', seconds = TONE_SECONDS) {
    if (!this.ready) return Promise.resolve(false);
    const { osc, gain, now } = this._chain(hz, ear);
    const peak = attToGain(att);
    // Exponential ramps sound smooth to the ear; they cannot touch zero, so
    // the floor is a value far below anything audible rather than silence.
    gain.gain.exponentialRampToValueAtTime(peak, now + RAMP_SECONDS);
    gain.gain.setValueAtTime(peak, now + seconds - RAMP_SECONDS);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + seconds);
    osc.start(now);
    osc.stop(now + seconds + 0.02);
    this.current = { osc, gain };

    return new Promise(resolve => {
      osc.onended = () => {
        try { gain.disconnect(); } catch (e) { /* already gone */ }
        if (this.current && this.current.osc === osc) this.current = null;
        resolve(true);
      };
    });
  }

  /** A tone that keeps going, for the volume-setting step. */
  hold(hz, att, ear = 'both') {
    this.stop();
    if (!this.ready) return;
    const { osc, gain, now } = this._chain(hz, ear);
    gain.gain.exponentialRampToValueAtTime(attToGain(att), now + RAMP_SECONDS);
    osc.start(now);
    this.current = { osc, gain, held: true };
  }

  setHeldLevel(att) {
    if (!this.current || !this.current.held || !this.ready) return;
    const now = this.ctx.currentTime;
    const g = this.current.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(0.0001, g.value), now);
    g.exponentialRampToValueAtTime(Math.max(0.0001, attToGain(att)), now + 0.05);
  }

  stop() {
    if (!this.current || !this.ready) return;
    const { osc, gain } = this.current;
    const now = this.ctx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + RAMP_SECONDS);
      osc.stop(now + RAMP_SECONDS + 0.02);
    } catch (e) { /* already stopped */ }
    this.current = null;
  }
}
