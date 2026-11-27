// audio.js — every sound in the game, synthesised in WebAudio. No files, no samples.
//
// The engine is a stack of detuned sawtooths at the shaft frequency and its harmonics, run through
// a low-pass that opens as the throttle comes up, with a blade-pass tremolo over the top: that
// beating is what makes a propeller sound like a propeller rather than a buzzer. Wind is a seeded
// noise buffer through a band-pass that climbs with airspeed. The stall horn is a gated square,
// exactly as unpleasant as the real thing.

import { clamp, randomStream } from './math3d.js';

/** Two seconds of deterministic noise, the source of wind, touchdown rumble and the crash. */
function noiseBuffer(context, seed = 11) {
  const frames = Math.floor(context.sampleRate * 2);
  const buffer = context.createBuffer(1, frames, context.sampleRate);
  const data = buffer.getChannelData(0);
  const rng = randomStream(seed);
  let last = 0;
  for (let i = 0; i < frames; i++) {
    const white = rng() * 2 - 1;
    // A touch of integration makes it closer to the pink rush of air than to a hiss.
    last = last * 0.62 + white * 0.38;
    data[i] = clamp(last * 1.4, -1, 1);
  }
  return buffer;
}

/** The game's sound: one engine, one wind, one horn, and a handful of one-shots. */
export class SoundSystem {
  constructor() {
    this.context = null;
    this.ready = false;
    this.muted = false;
    this.nodes = null;
    this.lastHornState = false;
  }

  /** Builds the audio graph. Called from the first key or click, as browsers insist. */
  start() {
    if (this.ready) return;
    const Ctx = window.AudioContext ?? window.webkitAudioContext;
    if (!Ctx) return;
    try {
      this.context = new Ctx();
    } catch {
      return;
    }
    const ctx = this.context;
    const master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);

    // Engine: three sawtooths, a shaped low-pass, and a tremolo at the blade-pass rate.
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 400;
    engineFilter.Q.value = 0.9;
    const tremolo = ctx.createGain();
    tremolo.gain.value = 1;
    const bladeLfo = ctx.createOscillator();
    bladeLfo.type = 'triangle';
    bladeLfo.frequency.value = 24;
    const bladeDepth = ctx.createGain();
    bladeDepth.gain.value = 0.3;
    bladeLfo.connect(bladeDepth).connect(tremolo.gain);
    bladeLfo.start();

    const harmonics = [1, 2, 3.01, 4.97].map((ratio, i) => {
      const osc = ctx.createOscillator();
      osc.type = i === 0 ? 'sawtooth' : i === 3 ? 'square' : 'sawtooth';
      osc.frequency.value = 40 * ratio;
      const gain = ctx.createGain();
      gain.gain.value = [0.5, 0.3, 0.17, 0.07][i];
      osc.connect(gain).connect(engineFilter);
      osc.start();
      return { osc, gain, ratio };
    });
    engineFilter.connect(tremolo).connect(engineGain).connect(master);

    // Wind: looping noise through a band-pass that opens up with speed.
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer(ctx);
    noise.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 500;
    windFilter.Q.value = 0.7;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    noise.connect(windFilter).connect(windGain).connect(master);
    noise.start();

    // Stall horn: a square tone, gated on and off a few times a second.
    const horn = ctx.createOscillator();
    horn.type = 'square';
    horn.frequency.value = 430;
    const hornGate = ctx.createGain();
    hornGate.gain.value = 0;
    const hornLfo = ctx.createOscillator();
    hornLfo.type = 'square';
    hornLfo.frequency.value = 3.4;
    const hornDepth = ctx.createGain();
    hornDepth.gain.value = 0.5;
    const hornLevel = ctx.createGain();
    hornLevel.gain.value = 0;
    hornLfo.connect(hornDepth).connect(hornGate.gain);
    horn.connect(hornGate).connect(hornLevel).connect(master);
    horn.start();
    hornLfo.start();

    this.nodes = { master, engineGain, engineFilter, harmonics, windFilter, windGain, bladeLfo, hornLevel };
    this.ready = true;
  }

  /** Lets the context run after a gesture; harmless when there is no context yet. */
  resume() {
    this.start();
    if (this.context && this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ready) this.nodes.master.gain.value = muted ? 0 : 0.9;
  }

  /** Follows the aeroplane: shaft speed, airspeed and the stall warning, every frame. */
  update(aircraft, dt) {
    if (!this.ready || this.muted) return;
    const ctx = this.context;
    const n = this.nodes;
    const now = ctx.currentTime;
    const smoothing = clamp(dt * 6, 0.02, 1);
    const rpm = clamp(aircraft.rpm, 0, 1);
    const fundamental = 26 + rpm * 74;
    for (const h of n.harmonics) {
      h.osc.frequency.setTargetAtTime(fundamental * h.ratio, now, 0.05);
    }
    n.bladeLfo.frequency.setTargetAtTime(14 + rpm * 46, now, 0.08);
    n.engineFilter.frequency.setTargetAtTime(260 + rpm * 2100, now, 0.08);
    const engineLevel = aircraft.engineRunning ? 0.1 + rpm * 0.3 : 0.015;
    n.engineGain.gain.setTargetAtTime(engineLevel * (aircraft.crashed ? 0 : 1), now, smoothing);

    const speed = clamp(aircraft.airspeed / 95, 0, 1.4);
    n.windFilter.frequency.setTargetAtTime(360 + speed * 1500, now, 0.1);
    n.windGain.gain.setTargetAtTime(0.015 + speed * speed * 0.2, now, smoothing);

    const horn = aircraft.stallWarning || aircraft.stalled;
    n.hornLevel.gain.setTargetAtTime(horn ? 0.06 : 0, now, 0.04);
    this.lastHornState = horn;
  }

  /** A short tone, the building block of every one-shot. */
  tone(frequency, duration, type = 'sine', level = 0.16, slide = 0) {
    if (!this.ready || this.muted) return;
    const ctx = this.context;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(frequency, now);
    if (slide !== 0) osc.frequency.exponentialRampToValueAtTime(Math.max(frequency + slide, 30), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(level, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(this.nodes.master);
    osc.start(now);
    osc.stop(now + duration + 0.05);
  }

  /** A burst of filtered noise: wheels, gravel, breaking things. */
  burst(duration, cutoff, level = 0.3, type = 'lowpass') {
    if (!this.ready || this.muted) return;
    const ctx = this.context;
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer(ctx, 29);
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = cutoff;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter).connect(gain).connect(this.nodes.master);
    source.start(now);
    source.stop(now + duration + 0.05);
  }

  /** A gate flown: a rising two-note chime. */
  gateChime() {
    this.tone(660, 0.16, 'triangle', 0.18);
    window.setTimeout(() => this.tone(990, 0.26, 'triangle', 0.16), 90);
  }

  /** An outpost delivered: a lower, friendlier pair. */
  dropChime() {
    this.tone(440, 0.2, 'sine', 0.18);
    window.setTimeout(() => this.tone(587, 0.3, 'sine', 0.14), 120);
  }

  /** Wheels on asphalt, as hard as the sink rate says. */
  touchdown(sink) {
    const hard = clamp(sink / 4, 0.1, 1);
    this.burst(0.3 + hard * 0.4, 220 + hard * 500, 0.14 + hard * 0.34);
    this.tone(70, 0.22, 'sine', 0.1 + hard * 0.16);
  }

  /** The undercarriage going out or coming up. */
  gear(down) {
    this.burst(0.42, down ? 480 : 700, 0.16);
    this.tone(down ? 120 : 180, 0.3, 'sawtooth', 0.07, down ? -40 : 60);
  }

  /** Flap motor: a short whirr. */
  flaps() {
    this.tone(210, 0.26, 'sawtooth', 0.05, 30);
    this.burst(0.26, 1200, 0.07, 'bandpass');
  }

  /** The end of a sortie that went wrong. */
  crash() {
    this.burst(1.3, 320, 0.5);
    this.tone(90, 0.9, 'square', 0.2, -50);
  }

  /** The sortie banked: a little three-note flourish. */
  fanfare() {
    [523, 659, 784].forEach((f, i) => window.setTimeout(() => this.tone(f, 0.34, 'triangle', 0.16), i * 130));
  }

  /** A menu move. */
  click() {
    this.tone(880, 0.06, 'square', 0.07);
  }
}
