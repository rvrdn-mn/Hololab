// Binary wire format for hand frames (Phase 3): about 0.7 KB for two hands.
//   Float64  t            capture time in relay-clock milliseconds
//   Uint8    count        number of hands (0–2)
//   Uint8×2  flags        per hand: bit 0 = right hand, bits 1–2 = depth source
//   Uint8    reserved
//   Float32  count × 21 × (x, y, z, confidence)
import type { DepthSource, Hand, HandFrame, Joint } from '../types';

const HEADER = 12;
const HAND_FLOATS = 21 * 4;
const DEPTHS: DepthSource[] = ['mono', 'stereo', 'xr'];

export function encodeFrame(frame: HandFrame, t: number = frame.t): ArrayBuffer {
  const hands = frame.hands.slice(0, 2);
  const buffer = new ArrayBuffer(HEADER + hands.length * HAND_FLOATS * 4);
  const view = new DataView(buffer);
  view.setFloat64(0, t, true);
  view.setUint8(8, hands.length);
  const floats = new Float32Array(buffer, HEADER);
  hands.forEach((hand, h) => {
    view.setUint8(9 + h, (hand.side === 'right' ? 1 : 0) | (DEPTHS.indexOf(hand.depth) << 1));
    for (let i = 0; i < 21; i++) {
      const j = hand.joints[i] as Joint;
      floats.set([j.x, j.y, j.z, j.c], h * HAND_FLOATS + i * 4);
    }
  });
  return buffer;
}

export function decodeFrame(buffer: ArrayBuffer): HandFrame | null {
  if (buffer.byteLength < HEADER) return null;
  const view = new DataView(buffer);
  const count = view.getUint8(8);
  if (count > 2 || buffer.byteLength < HEADER + count * HAND_FLOATS * 4) return null;
  const floats = new Float32Array(buffer, HEADER, count * HAND_FLOATS);
  const hands: Hand[] = [];
  for (let h = 0; h < count; h++) {
    const flags = view.getUint8(9 + h);
    const joints: Joint[] = [];
    for (let i = 0; i < 21; i++) {
      const o = h * HAND_FLOATS + i * 4;
      joints.push({ x: floats[o]!, y: floats[o + 1]!, z: floats[o + 2]!, c: floats[o + 3]! });
    }
    hands.push({ side: flags & 1 ? 'right' : 'left', depth: DEPTHS[(flags >> 1) & 3] ?? 'mono', joints });
  }
  return { t: view.getFloat64(0, true), hands };
}
