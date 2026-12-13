// One Euro filter (Casiez et al. 2012): low jitter when slow, low lag when fast.
import type { Hand, Joint } from '../types';

const TAU = Math.PI * 2;
const alpha = (cutoff: number, dt: number): number => {
  const r = TAU * cutoff * dt;
  return r / (r + 1);
};

export class OneEuro {
  private x = 0;
  private dx = 0;
  private ready = false;

  constructor(
    public minCutoff = 1.5,
    public beta = 0.02,
    public dCutoff = 1.0,
  ) {}

  reset(): void {
    this.ready = false;
  }

  /** @param dt seconds since the previous sample */
  filter(value: number, dt: number): number {
    if (!this.ready || dt <= 0) {
      this.ready = true;
      this.x = value;
      this.dx = 0;
      return value;
    }
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }

  get value(): number {
    return this.x;
  }
}

export interface FilterParams {
  minCutoff: number;
  beta: number;
}

/** One Euro per landmark axis for a whole hand, with a slower filter on a shared depth term. */
export class HandFilter {
  private xy: OneEuro[] = [];
  private depth: OneEuro;
  private scale = new OneEuro(0.8, 0.4);
  private lastT = 0;

  constructor(
    // Tuned for a 30 Hz webcam: steady at rest, but quick to follow once the hand moves.
    lateral: FilterParams = { minCutoff: 1.7, beta: 14.0 },
    depth: FilterParams = { minCutoff: 0.6, beta: 1.2 },
  ) {
    for (let i = 0; i < 21 * 3; i++) this.xy.push(new OneEuro(lateral.minCutoff, lateral.beta));
    this.depth = new OneEuro(depth.minCutoff, depth.beta);
  }

  reset(): void {
    for (const f of this.xy) f.reset();
    this.depth.reset();
    this.scale.reset();
    this.lastT = 0;
  }

  /** Filter the apparent palm scale so the hand does not "breathe" in size. */
  filterScale(scale: number, tMs: number): number {
    const dt = this.lastT ? (tMs - this.lastT) / 1000 : 0;
    return this.scale.filter(scale, dt);
  }

  /** Filter the shared hand depth (the noisiest axis) before joints are composed. */
  filterDepth(z: number, tMs: number): number {
    const dt = this.lastT ? (tMs - this.lastT) / 1000 : 0;
    return this.depth.filter(z, dt);
  }

  /** Filter all joints in place. Call once per frame, after filterDepth. */
  apply(hand: Hand, tMs: number): void {
    const dt = this.lastT ? (tMs - this.lastT) / 1000 : 0;
    this.lastT = tMs;
    for (let i = 0; i < 21; i++) {
      const j = hand.joints[i] as Joint;
      j.x = (this.xy[i * 3] as OneEuro).filter(j.x, dt);
      j.y = (this.xy[i * 3 + 1] as OneEuro).filter(j.y, dt);
      j.z = (this.xy[i * 3 + 2] as OneEuro).filter(j.z, dt);
    }
  }
}

/** Critically simple exponential smoother for UI values. */
export const damp = (current: number, target: number, lambda: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-lambda * dt));
