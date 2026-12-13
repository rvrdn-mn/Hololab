// All sound is synthesised with Web Audio — no files.
export class AudioFx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private hum: { osc: OscillatorNode; osc2: OscillatorNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  muted = false;

  /** Must be called from a user gesture (click / key) — browsers block audio until then. */
  unlock(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, len);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }

  private get ready(): boolean {
    return !!this.ctx && !!this.master && !this.muted && this.ctx.state === 'running';
  }

  private tone(
    type: OscillatorType,
    f0: number,
    f1: number,
    dur: number,
    gain: number,
    delay = 0,
  ): void {
    if (!this.ready || !this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  private sweep(f0: number, f1: number, dur: number, gain: number, q = 1.2): void {
    if (!this.ready || !this.ctx || !this.master || !this.noise) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(f0, t);
    filter.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  /** Soft tick on pinch. */
  tick(): void {
    this.tone('sine', 1900, 1200, 0.045, 0.18);
  }
  untick(): void {
    this.tone('sine', 1100, 800, 0.04, 0.09);
  }
  /** Rising whoosh on explode. */
  whoosh(): void {
    this.sweep(260, 2400, 0.55, 0.35);
  }
  /** Low thunk on snap-back / rebuild. */
  thunk(): void {
    this.tone('sine', 150, 48, 0.24, 0.6);
    this.tone('triangle', 420, 120, 0.06, 0.15);
  }
  /** Click when a part snaps into its socket. */
  click(): void {
    this.tone('square', 2400, 1800, 0.022, 0.1);
    this.tone('sine', 620, 310, 0.09, 0.22, 0.012);
  }
  /** Part dissolving into particles. */
  dissolve(): void {
    this.sweep(5200, 900, 0.5, 0.22, 0.8);
  }
  /** Mode switch: two rising notes. */
  mode(): void {
    this.tone('sine', 660, 660, 0.07, 0.14);
    this.tone('sine', 990, 990, 0.1, 0.14, 0.07);
  }
  /** Something was selected / confirmed. */
  select(): void {
    this.tone('sine', 880, 1320, 0.11, 0.16);
  }
  /** Unknown command or nothing to do. */
  deny(): void {
    this.tone('sawtooth', 160, 110, 0.14, 0.1);
  }
  /** Boot sweep. */
  boot(): void {
    this.sweep(180, 3200, 1.1, 0.2, 2.5);
    this.tone('sine', 220, 880, 1.0, 0.08);
  }

  /** Continuous drawing hum; `speed` in m/s sets pitch and loudness. Pass null to stop. */
  drawHum(speed: number | null): void {
    if (!this.ctx || !this.master) return;
    if (speed === null) {
      if (this.hum) {
        const { osc, osc2, gain } = this.hum;
        const t = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setTargetAtTime(0, t, 0.05);
        osc.stop(t + 0.3);
        osc2.stop(t + 0.3);
        this.hum = null;
      }
      return;
    }
    if (!this.ready) return;
    if (!this.hum) {
      const osc = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc2.type = 'sine';
      filter.type = 'lowpass';
      filter.frequency.value = 500;
      gain.gain.value = 0;
      osc.connect(filter);
      osc2.connect(filter);
      filter.connect(gain).connect(this.master);
      osc.start();
      osc2.start();
      this.hum = { osc, osc2, gain, filter };
    }
    const t = this.ctx.currentTime;
    const s = Math.min(speed, 2.5);
    this.hum.osc.frequency.setTargetAtTime(88 + s * 70, t, 0.06);
    this.hum.osc2.frequency.setTargetAtTime(176 + s * 142, t, 0.06);
    this.hum.filter.frequency.setTargetAtTime(380 + s * 900, t, 0.06);
    this.hum.gain.gain.setTargetAtTime(0.035 + Math.min(s, 1.5) * 0.09, t, 0.05);
  }
}
