// Watching the room.
//
// A browser cannot tell you how loud your room is, for exactly the same reason
// it cannot tell you your hearing in decibels: nobody has measured the
// microphone against a reference. What it can do is watch for the room getting
// LOUDER than it was a moment ago. That is a comparison, not a measurement,
// and a comparison survives a missing calibration.
//
// So: take a baseline while the room is quiet, then flag any tone that was
// played while the noise was well above it. A car going past, a door, someone
// talking — each one makes a tone harder to hear, and without this the test
// would quietly record that as hearing loss.

export const NOISE_MARGIN_DB = 8;   // above baseline before a tone counts as spoilt
export const BASELINE_SECONDS = 4;

/** Root-mean-square of a frame, as decibels below full scale. */
export function rmsDb(samples) {
  if (!samples || !samples.length) return -120;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / samples.length);
  return 20 * Math.log10(Math.max(rms, 1e-7));
}

/** The middle value, which ignores the one-off bang a mean would smear. */
export function median(values) {
  if (!values.length) return -120;
  const v = values.slice().sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function isNoisy(level, baseline, margin = NOISE_MARGIN_DB) {
  if (baseline === null || baseline === undefined) return false;
  return level > baseline + margin;
}

/** Plain words for how the room compared with its own quiet baseline. */
export function describe(share) {
  if (share <= 0) return 'The room stayed as quiet as when we started.';
  if (share < 0.2) return `The room got louder during ${Math.round(share * 100)}% of the tones. Not enough to spoil the result.`;
  return `The room got louder during ${Math.round(share * 100)}% of the tones, which is enough to make tones harder to hear than they should have been.`;
}

export function available() {
  return typeof navigator !== 'undefined'
    && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}

export class RoomNoise {
  constructor() {
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
    this.buf = null;
    this.baseline = null;
  }

  get watching() { return !!this.analyser; }

  /** Ask for the microphone. Returns false if it is refused or missing. */
  async start() {
    if (!available()) return false;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // All three of these exist to remove background noise, which is the
          // one thing we are trying to measure. They have to be off.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (e) {
      return false;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.buf = new Float32Array(this.analyser.fftSize);
    src.connect(this.analyser);
    return true;
  }

  /** Current level, in decibels below full scale. */
  level() {
    if (!this.analyser) return null;
    this.analyser.getFloatTimeDomainData(this.buf);
    return rmsDb(this.buf);
  }

  /** Listen for a few seconds and remember how quiet the room is. */
  async measureBaseline(seconds = BASELINE_SECONDS) {
    if (!this.analyser) return null;
    const samples = [];
    const until = Date.now() + seconds * 1000;
    while (Date.now() < until) {
      samples.push(this.level());
      await new Promise(r => setTimeout(r, 80));
    }
    this.baseline = median(samples);
    return this.baseline;
  }

  /** Was the room louder than its baseline just now? */
  noisyNow() {
    const l = this.level();
    if (l === null) return false;
    return isNoisy(l, this.baseline);
  }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    if (this.ctx) { try { this.ctx.close(); } catch (e) { /* already closed */ } }
    this.stream = null;
    this.ctx = null;
    this.analyser = null;
  }
}
