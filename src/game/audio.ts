// Procedural Web Audio API sound effects engine (zero external audio files)
// Pre-bakes realistic choral human cheering voices, "woo!" swoops, dense applause,
// and arena early-reflection reverb so crowd cheers sound like real people in a gym.

function create2PoleResonator(freq: number, bandwidth: number, sr: number) {
  const r = Math.exp((-Math.PI * bandwidth) / sr);
  const w = (2 * Math.PI * freq) / sr;
  const a1 = -2 * r * Math.cos(w);
  const a2 = r * r;
  const gain = (1 - r) * 0.55;
  let y1 = 0;
  let y2 = 0;
  return (x: number): number => {
    const y = gain * x - a1 * y1 - a2 * y2;
    y2 = y1;
    y1 = y;
    return y;
  };
}

function bakeCrowdCheerBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * durationSec);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);

  // 1. 18 Layered Human Cheering Voices (male + female pitch registers, formant filtered)
  const voiceCount = 18;
  for (let v = 0; v < voiceCount; v++) {
    const isHigh = v % 3 !== 0;
    const basePitch = isHigh
      ? 285 + Math.random() * 145
      : 145 + Math.random() * 75;
    const startSec = Math.random() * 0.35;
    const voiceDur = durationSec * (0.55 + Math.random() * 0.38);
    const startIdx = Math.floor(startSec * sr);
    const endIdx = Math.min(len, startIdx + Math.floor(voiceDur * sr));

    // Vowel formants ("AAAH / YAAAH / EEEEH")
    const f1Freq = (isHigh ? 780 : 660) + (Math.random() - 0.5) * 140;
    const f2Freq = (isHigh ? 1420 : 1180) + (Math.random() - 0.5) * 260;
    const res1 = create2PoleResonator(f1Freq, 115, sr);
    const res2 = create2PoleResonator(f2Freq, 155, sr);

    const vibFreq = 4.8 + Math.random() * 2.4;
    const vibDepth = 0.018 + Math.random() * 0.014;
    const pitchGlide = (Math.random() - 0.35) * 0.16;
    const voiceAmp = (0.048 + Math.random() * 0.03) / Math.sqrt(voiceCount);

    let phase = Math.random() * Math.PI * 2;
    let breathLP = 0;

    for (let i = startIdx; i < endIdx; i++) {
      const u = (i - startIdx) / Math.max(1, endIdx - startIdx);
      // Natural shout envelope: quick enthusiastic attack, sustained roar, gentle taper
      const env =
        u < 0.08
          ? u / 0.08
          : u < 0.55
            ? 1 - (u - 0.08) * 0.18
            : Math.max(0, 1 - (u - 0.55) / 0.45) * 0.915;

      const timeSec = (i - startIdx) / sr;
      const scoop = u < 0.12 ? 0.88 + (u / 0.12) * 0.12 : 1;
      const freq =
        basePitch *
        scoop *
        (1 + pitchGlide * u + Math.sin(timeSec * Math.PI * 2 * vibFreq) * vibDepth);
      phase += (2 * Math.PI * freq) / sr;
      if (phase > Math.PI * 2) phase -= Math.PI * 2;

      // Warm human glottal harmonic pulse + subtle breath turbulence
      const glottal =
        (Math.sin(phase) +
          0.58 * Math.sin(2 * phase) +
          0.34 * Math.sin(3 * phase) +
          0.18 * Math.sin(4 * phase) +
          0.08 * Math.sin(5 * phase)) *
        0.44;
      const white = Math.random() * 2 - 1;
      breathLP = breathLP * 0.72 + white * 0.28;
      const excitation = glottal * 0.8 + breathLP * 0.28;

      const voiced = res1(excitation) * 0.72 + res2(excitation) * 0.52;
      out[i] += voiced * env * voiceAmp * 2.6;
    }
  }

  // 2. Exultant "WOOO!" Rising Vocal Whoops over the crowd
  const whoops = [
    { start: 0.1, dur: 0.62, fStart: 390, fPeak: 650, fEnd: 480 },
    { start: 0.34, dur: 0.72, fStart: 440, fPeak: 740, fEnd: 530 },
    { start: 0.68, dur: 0.66, fStart: 350, fPeak: 590, fEnd: 430 },
  ];
  for (const w of whoops) {
    const startIdx = Math.floor(w.start * sr);
    const endIdx = Math.min(len, startIdx + Math.floor(w.dur * sr));
    const res1 = create2PoleResonator(560, 110, sr);
    const res2 = create2PoleResonator(1050, 140, sr);
    let phase = 0;

    for (let i = startIdx; i < endIdx; i++) {
      const u = (i - startIdx) / Math.max(1, endIdx - startIdx);
      const env = Math.sin(u * Math.PI);
      const pitch =
        u < 0.36
          ? w.fStart + (w.fPeak - w.fStart) * (u / 0.36)
          : w.fPeak + (w.fEnd - w.fPeak) * ((u - 0.36) / 0.64);
      phase += (2 * Math.PI * pitch) / sr;
      const sig =
        (Math.sin(phase) + 0.38 * Math.sin(2 * phase) + 0.14 * Math.sin(3 * phase)) *
        0.55;
      const form = res1(sig) * 0.75 + res2(sig) * 0.45;
      out[i] += form * env * 0.11;
    }
  }

  // 3. Dense Organic Stadium Applause (140 overlapping hand claps across the crowd!)
  const clapCount = 140;
  for (let c = 0; c < clapCount; c++) {
    const u = c / clapCount;
    // Denser during peak (0.12s -> 1.5s), tapering naturally
    const timeSec = 0.04 + Math.pow(u, 0.9) * (durationSec - 0.25) + Math.random() * 0.06;
    const startIdx = Math.floor(timeSec * sr);
    const clapSamples = Math.floor(0.032 * sr);
    const centerFreq = 950 + Math.random() * 1400;
    const res = create2PoleResonator(centerFreq, 420, sr);
    const amp = (0.045 + Math.random() * 0.055) * (1 - u * 0.52);

    for (let k = 0; k < clapSamples && startIdx + k < len; k++) {
      const t = k / clapSamples;
      // Double-palm slap transient + crisp decay
      const snap = Math.exp(-t * 9.5) * (t < 0.08 ? t / 0.08 : 1);
      const x = (Math.random() * 2 - 1) * snap;
      out[startIdx + k] += res(x) * amp;
    }
  }

  // 4. Warm Stadium Ambience Bed (gentle pink floor underneath voices & claps)
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < len; i++) {
    const u = i / len;
    const bedEnv =
      u < 0.1 ? u / 0.1 : u < 0.45 ? 1 : Math.max(0, 1 - (u - 0.45) / 0.55);
    const w = Math.random() * 2 - 1;
    b0 = 0.996 * b0 + w * 0.06;
    b1 = 0.975 * b1 + w * 0.14;
    b2 = 0.88 * b2 + w * 0.22;
    out[i] += (b0 + b1 + b2) * 0.038 * bedEnv;
  }

  // 5. Arena Room Early-Reflection Reverb (gives real indoor gymnasium depth)
  const taps = [
    { delayMs: 21, gain: 0.34 },
    { delayMs: 39, gain: 0.25 },
    { delayMs: 64, gain: 0.18 },
    { delayMs: 97, gain: 0.12 },
  ];
  const dry = new Float32Array(out);
  for (const tap of taps) {
    const dSamples = Math.floor((tap.delayMs / 1000) * sr);
    for (let i = dSamples; i < len; i++) {
      out[i] += dry[i - dSamples] * tap.gain;
    }
  }

  // Gentle soft-clip normalize so peaks sit cleanly around 0.82
  let maxAbs = 0.001;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(out[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const norm = Math.min(1.6, 0.82 / maxAbs);
  for (let i = 0; i < len; i++) {
    out[i] = Math.tanh(out[i] * norm);
  }

  return buf;
}

function bakeCrowdOooBuffer(ctx: AudioContext): AudioBuffer {
  const sr = ctx.sampleRate;
  const durationSec = 1.05;
  const len = Math.floor(sr * durationSec);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);

  // 16 voices swooping "OOOOH!" in shock/excitement + brief applause burst
  const voiceCount = 16;
  for (let v = 0; v < voiceCount; v++) {
    const isHigh = v % 3 === 0;
    const startPitch = (isHigh ? 230 : 128) + Math.random() * 45;
    const peakPitch = startPitch * (1.42 + Math.random() * 0.25);
    const startIdx = Math.floor(Math.random() * 0.09 * sr);
    const endIdx = Math.min(len, Math.floor((0.72 + Math.random() * 0.26) * sr));
    const res1 = create2PoleResonator(isHigh ? 520 : 440, 95, sr);
    const res2 = create2PoleResonator(isHigh ? 980 : 840, 120, sr);
    let phase = Math.random() * Math.PI * 2;
    const amp = 0.06 / Math.sqrt(voiceCount);

    for (let i = startIdx; i < endIdx; i++) {
      const u = (i - startIdx) / Math.max(1, endIdx - startIdx);
      const env = Math.sin(u * Math.PI);
      const pitch =
        u < 0.35
          ? startPitch + (peakPitch - startPitch) * (u / 0.35)
          : peakPitch - (peakPitch - startPitch * 1.08) * ((u - 0.35) / 0.65);
      phase += (2 * Math.PI * pitch) / sr;
      const glottal =
        (Math.sin(phase) + 0.45 * Math.sin(2 * phase) + 0.2 * Math.sin(3 * phase)) *
        0.5;
      const voiced = res1(glottal) * 0.8 + res2(glottal) * 0.4;
      out[i] += voiced * env * amp * 2.8;
    }
  }

  let maxAbs = 0.001;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(out[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const norm = Math.min(1.8, 0.78 / maxAbs);
  for (let i = 0; i < len; i++) {
    out[i] = Math.tanh(out[i] * norm);
  }
  return buf;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private enabled = true;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private cheerBuffer: AudioBuffer | null = null;
  private oooBuffer: AudioBuffer | null = null;
  private lastSqueakAt = 0;
  private lastBounceAt = 0;
  private lastCheerAt = 0;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        enabled ? 0.85 : 0,
        this.ctx.currentTime,
        0.02
      );
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      // Master dynamics compressor prevents overlapping sound clipping
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4.5;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;

      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.pinkNoiseBuffer && this.ctx) {
      const len = Math.floor(this.ctx.sampleRate * 2.0);
      const pinkBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const pink = pinkBuf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        const val = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
        pink[i] = Math.max(-1, Math.min(1, val));
      }
      this.pinkNoiseBuffer = pinkBuf;
      this.cheerBuffer = bakeCrowdCheerBuffer(this.ctx, 2.35);
      this.oooBuffer = bakeCrowdOooBuffer(this.ctx);
    }

    return this.ctx;
  }

  private get out(): AudioNode | null {
    return this.compressor;
  }

  public unlock(): void {
    this.ensureContext();
  }

  public playBounce(intensity = 0.7): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.pinkNoiseBuffer) return;

    const now = ctx.currentTime;
    if (now - this.lastBounceAt < 0.045) return;
    this.lastBounceAt = now;

    const amt = Math.min(1, Math.max(0.15, intensity));

    // 1. Hollow leather/air basketball resonance
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165 + amt * 35, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.075);

    oscGain.gain.setValueAtTime(amt * 0.24, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(oscGain);
    oscGain.connect(out);
    osc.start(now);
    osc.stop(now + 0.095);

    // 2. Crisp maple hardwood contact slap
    const slap = ctx.createBufferSource();
    slap.buffer = this.pinkNoiseBuffer;
    const slapFilter = ctx.createBiquadFilter();
    slapFilter.type = 'bandpass';
    slapFilter.frequency.value = 540 + amt * 180;
    slapFilter.Q.value = 1.1;

    const slapGain = ctx.createGain();
    slapGain.gain.setValueAtTime(amt * 0.11, now);
    slapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

    slap.connect(slapFilter);
    slapFilter.connect(slapGain);
    slapGain.connect(out);
    slap.start(now, Math.random() * 1.2, 0.04);
  }

  public playRimClang(intensity = 0.8): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.pinkNoiseBuffer) return;

    const now = ctx.currentTime;
    const vol = Math.min(0.2, Math.max(0.05, intensity * 0.16));

    const partials = [
      { freq: 148, gain: 1.0, dur: 0.11, type: 'triangle' as OscillatorType },
      { freq: 292, gain: 0.52, dur: 0.08, type: 'sine' as OscillatorType },
      { freq: 525, gain: 0.22, dur: 0.055, type: 'sine' as OscillatorType },
    ];
    partials.forEach((p) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(p.freq + Math.random() * 10, now);
      osc.frequency.exponentialRampToValueAtTime(p.freq * 0.84, now + p.dur);
      gain.gain.setValueAtTime(vol * p.gain, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + p.dur);
      osc.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(now + p.dur + 0.01);
    });
  }

  public playBackboardThud(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(108, now);
    osc.frequency.exponentialRampToValueAtTime(44, now + 0.095);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.12);

    const glass = ctx.createBufferSource();
    glass.buffer = this.pinkNoiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    const gGain = ctx.createGain();
    gGain.gain.setValueAtTime(0.14, now);
    gGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    glass.connect(lp);
    lp.connect(gGain);
    gGain.connect(out);
    glass.start(now, Math.random() * 1.2, 0.07);
  }

  public playSwish(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(750, now);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, now);
    lp.frequency.linearRampToValueAtTime(3600, now + 0.06);
    lp.frequency.exponentialRampToValueAtTime(1100, now + 0.19);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

    src.connect(hp);
    hp.connect(lp);
    lp.connect(gain);
    gain.connect(out);
    src.start(now, Math.random() * 1.0, 0.22);
  }

  public playSqueak(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out) return;
    const now = ctx.currentTime;
    if (now - this.lastSqueakAt < 0.22) return;
    this.lastSqueakAt = now;

    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    const base = 2150 + Math.random() * 480;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.82, now + 0.042);

    lp.type = 'bandpass';
    lp.frequency.value = base;
    lp.Q.value = 3.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.022, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  public playWhistle(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(2620, now);
    osc2.frequency.setValueAtTime(2740, now);

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 36;
    lfoGain.gain.value = 55;
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);

    lp.type = 'lowpass';
    lp.frequency.value = 3200;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.048, now + 0.025);
    gain.gain.setValueAtTime(0.045, now + 0.19);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.29);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(gain);
    gain.connect(out);

    const breath = ctx.createBufferSource();
    breath.buffer = this.pinkNoiseBuffer;
    const bFilter = ctx.createBiquadFilter();
    bFilter.type = 'bandpass';
    bFilter.frequency.value = 2400;
    bFilter.Q.value = 1.2;
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.001, now);
    bGain.gain.linearRampToValueAtTime(0.025, now + 0.03);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.27);
    breath.connect(bFilter);
    bFilter.connect(bGain);
    bGain.connect(out);

    lfo.start(now);
    osc1.start(now);
    osc2.start(now);
    breath.start(now, Math.random() * 0.8, 0.28);
    lfo.stop(now + 0.3);
    osc1.stop(now + 0.3);
    osc2.stop(now + 0.3);
  }

  public playBuzzer(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 640;
    lp.Q.value = 1.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.03);
    gain.gain.setValueAtTime(0.13, now + 0.42);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.64);

    lp.connect(gain);
    gain.connect(out);

    [110, 146.8, 220].forEach((freq) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.connect(lp);
      osc.start(now);
      osc.stop(now + 0.66);
    });
  }

  public playCrowdCheer(big = false): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.cheerBuffer) return;

    const now = ctx.currentTime;
    if (now - this.lastCheerAt < 0.28) return;
    this.lastCheerAt = now;

    const dur = big ? 2.3 : 1.55;
    const peak = big ? 0.56 : 0.36;

    // Primary choral cheer + applause layer
    const src1 = ctx.createBufferSource();
    src1.buffer = this.cheerBuffer;
    src1.playbackRate.value = 0.96 + Math.random() * 0.08;

    const gain1 = ctx.createGain();
    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.linearRampToValueAtTime(peak, now + 0.09);
    gain1.gain.setValueAtTime(peak * 0.85, now + dur * 0.55);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src1.connect(gain1);
    gain1.connect(out);
    src1.start(now, 0, dur + 0.02);

    // On big plays (dunks, 3-pointers, blocks, buzzers), add a wider second crowd layer
    if (big) {
      const src2 = ctx.createBufferSource();
      src2.buffer = this.cheerBuffer;
      src2.playbackRate.value = 1.05 + Math.random() * 0.06;

      const gain2 = ctx.createGain();
      gain2.gain.setValueAtTime(0.001, now + 0.04);
      gain2.gain.linearRampToValueAtTime(peak * 0.65, now + 0.16);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + dur);

      src2.connect(gain2);
      gain2.connect(out);
      src2.start(now + 0.04, 0.08, dur + 0.02);
    }
  }

  public playCrowdOoo(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.oooBuffer) return;

    const now = ctx.currentTime;
    if (now - this.lastCheerAt < 0.24) return;
    this.lastCheerAt = now;

    const src = ctx.createBufferSource();
    src.buffer = this.oooBuffer;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.52, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.0);

    src.connect(gain);
    gain.connect(out);
    src.start(now);
  }

  public playGreenRelease(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const notes = [880, 1318.5];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.09, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.24);

      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  }

  public playDunkSlam(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    // Deep stanchion punch
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.24);

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.36, now + 0.01);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(subGain);
    subGain.connect(out);
    osc.start(now);
    osc.stop(now + 0.3);

    // Metallic rim spring rattle
    const spring = ctx.createOscillator();
    spring.type = 'triangle';
    spring.frequency.setValueAtTime(410, now + 0.015);
    spring.frequency.exponentialRampToValueAtTime(240, now + 0.2);

    const springGain = ctx.createGain();
    springGain.gain.setValueAtTime(0.001, now + 0.015);
    springGain.gain.linearRampToValueAtTime(0.11, now + 0.025);
    springGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    spring.connect(springGain);
    springGain.connect(out);
    spring.start(now + 0.015);
    spring.stop(now + 0.24);
  }

  public playShotClockTick(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.045);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.065, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playPassWhoosh(isLob = false): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isLob ? 420 : 680, now);
    bp.frequency.exponentialRampToValueAtTime(isLob ? 980 : 320, now + 0.11);
    bp.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isLob ? 0.095 : 0.075, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(out);
    src.start(now, Math.random() * 1.1, 0.14);
  }

  public playStealSlap(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1250;
    bp.Q.value = 1.1;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(out);
    src.start(now, Math.random() * 1.0, 0.06);
  }

  public playScreenBump(): void {
    const ctx = this.ensureContext();
    const out = this.out;
    if (!ctx || !out) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.11);

    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(gain);
    gain.connect(out);
    osc.start(now);
    osc.stop(now + 0.13);
  }
}

export const soundEngine = new SoundEngine();
