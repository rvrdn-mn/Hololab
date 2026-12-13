// Phase 3 input: hand frames tracked on the Mac, received over the relay.
import type { RelayLink } from '../core/relayLink';
import type { HandFrame, HandSource, SourceInfo } from '../types';

export class RemoteHandSource implements HandSource {
  /** Smoothed capture-to-phone latency in milliseconds (the on-screen latency probe). */
  latencyMs = 0;
  private frame: HandFrame | null = null;
  private fps = 0;
  private lastT = 0;

  constructor(private link: RelayLink) {}

  async start(): Promise<void> {
    this.link.onFrame = (frame, sentAt) => {
      const now = performance.now();
      const age = Math.max(0, this.link.now() - sentAt);
      this.latencyMs += (age - this.latencyMs) * (this.latencyMs ? 0.1 : 1);
      if (this.lastT) this.fps += (1000 / Math.max(now - this.lastT, 1) - this.fps) * 0.1;
      this.lastT = now;
      // Re-stamp on the local clock: the gesture engine only needs consistent deltas.
      this.frame = { t: now - age, hands: frame.hands };
    };
    this.link.connect();
  }

  latest(): HandFrame | null {
    // A stalled link must not leave frozen hands in the air.
    if (this.frame && performance.now() - this.lastT > 500) this.frame = { t: performance.now(), hands: [] };
    return this.frame;
  }

  stop(): void {
    this.link.onFrame = null;
    this.frame = null;
  }

  info(): SourceInfo {
    return { label: this.link.connected ? 'REMOTE' : 'NO LINK', fps: this.link.connected ? this.fps : 0 };
  }
}
