// Client side of the relay (Phase 3). The tracking page publishes hand frames (binary,
// up to 60 Hz) and app events (JSON); the phone subscribes. Both measure their clock offset
// to the relay so the phone can show true end-to-end latency.
import type { AppState } from '../app';
import { decodeFrame, encodeFrame } from '../input/codec';
import type { HandFrame } from '../types';

export type RelayMessage =
  | { type: 'cmd'; name: string; arg?: string }
  | { type: 'state'; state: AppState }
  | { type: 'hello'; role: 'mac' | 'phone' };

const MIN_FRAME_GAP_MS = 1000 / 61;

export function relayUrl(room = 'lab'): string {
  // A relay somewhere else (?relay=ws://host:8787/relay) is only for the development server:
  // on the public site a link must never be able to send someone's hand data to another address.
  const override = import.meta.env.DEV ? new URLSearchParams(location.search).get('relay') : null;
  if (override && /^wss?:\/\//i.test(override)) return `${override}${override.includes('?') ? '&' : '?'}room=${room}`;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = location.pathname.replace(/[^/]*$/, '');
  return `${proto}//${location.host}${base}relay?room=${room}`;
}

export class RelayLink {
  connected = false;
  /** Add to Date.now() to get the relay's clock. */
  clockOffset = 0;
  rttMs = 0;
  onFrame: ((frame: HandFrame, sentAtRelayMs: number) => void) | null = null;
  onMessage: ((msg: RelayMessage) => void) | null = null;
  onStatus: ((connected: boolean) => void) | null = null;

  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 500;
  private pingId = 0;
  private pings = new Map<number, number>();
  private pingTimer = 0;
  private lastSent = 0;
  private bestRtt = Infinity;

  constructor(
    private role: 'mac' | 'phone',
    private url: string = relayUrl(),
  ) {}

  connect(): void {
    if (this.closed || this.ws) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.retry = 500;
      this.bestRtt = Infinity;
      this.onStatus?.(true);
      this.send({ type: 'hello', role: this.role });
      this.ping();
      this.pingTimer = window.setInterval(() => this.ping(), 2000);
    };
    ws.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) {
        const frame = decodeFrame(e.data);
        if (frame) this.onFrame?.(frame, frame.t);
        return;
      }
      try {
        const msg = JSON.parse(e.data as string) as RelayMessage | { type: 'pong'; id: number; server: number };
        if (msg.type === 'pong') this.onPong(msg.id, msg.server);
        else this.onMessage?.(msg);
      } catch {
        /* ignore malformed messages */
      }
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      this.ws = null;
      if (this.connected) this.onStatus?.(false);
      this.connected = false;
      // Keep trying quietly: the relay only exists while the dev server runs.
      if (!this.closed) setTimeout(() => this.connect(), (this.retry = Math.min(this.retry * 2, 8000)));
    };
    ws.onerror = () => ws.close();
  }

  close(): void {
    this.closed = true;
    this.ws?.close();
  }

  private ping(): void {
    if (!this.connected) return;
    const id = ++this.pingId;
    this.pings.set(id, Date.now());
    this.ws?.send(JSON.stringify({ type: 'ping', id }));
  }

  private onPong(id: number, server: number): void {
    const sent = this.pings.get(id);
    this.pings.delete(id);
    if (sent === undefined) return;
    const now = Date.now();
    const rtt = now - sent;
    this.rttMs = rtt;
    // The lowest round trip gives the most trustworthy offset estimate.
    if (rtt <= this.bestRtt + 2) {
      this.bestRtt = Math.min(rtt, this.bestRtt);
      this.clockOffset = server - (sent + now) / 2;
    }
  }

  /** Relay-clock "now" in milliseconds. */
  now(): number {
    return Date.now() + this.clockOffset;
  }

  send(msg: RelayMessage): void {
    if (this.connected) this.ws?.send(JSON.stringify(msg));
  }

  /** Publish a hand frame (rate-limited to 60 Hz). `frame.t` is on the local performance clock. */
  sendFrame(frame: HandFrame): void {
    const ws = this.ws;
    if (!this.connected || !ws || ws.bufferedAmount > 4096) return;
    const local = performance.now();
    if (local - this.lastSent < MIN_FRAME_GAP_MS) return;
    this.lastSent = local;
    // Convert capture time to the relay clock so the receiver can compute its age.
    ws.send(encodeFrame(frame, this.now() - (local - frame.t)));
  }
}
