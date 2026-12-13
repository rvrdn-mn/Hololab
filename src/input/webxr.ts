// Phase 4 input: the headset's own hand tracking. WebXR reports 25 joints per hand;
// they are mapped onto the same 21-joint HandFrame everything else already uses.
import type { Hand, HandFrame, HandSource, Joint, SourceInfo } from '../types';

/**
 * WebXR joint name for each MediaPipe index. The four finger metacarpals are dropped:
 * MediaPipe's "MCP" is the knuckle, which WebXR calls phalanx-proximal.
 */
export const XR_TO_MEDIAPIPE: XRHandJoint[] = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];

export class WebXRHandSource implements HandSource {
  private frame: HandFrame | null = null;
  private fps = 0;
  private lastT = 0;

  async start(): Promise<void> {}

  /** Called from the render loop with the current XRFrame. */
  onXRFrame(xrFrame: XRFrame, refSpace: XRReferenceSpace): void {
    const now = performance.now();
    const hands: Hand[] = [];
    for (const input of xrFrame.session.inputSources) {
      if (!input.hand || (input.handedness !== 'left' && input.handedness !== 'right')) continue;
      const joints: Joint[] = [];
      for (const name of XR_TO_MEDIAPIPE) {
        const space = input.hand.get(name);
        const pose = space ? xrFrame.getJointPose?.(space, refSpace) : undefined;
        if (!pose) break; // the runtime lost this hand for a frame
        const p = pose.transform.position;
        joints.push({ x: p.x, y: p.y, z: p.z, c: 1 });
      }
      if (joints.length === 21) hands.push({ side: input.handedness, joints, depth: 'xr' });
    }
    if (this.lastT) this.fps += (1000 / Math.max(now - this.lastT, 1) - this.fps) * 0.1;
    this.lastT = now;
    this.frame = { t: now, hands };
  }

  latest(): HandFrame | null {
    return this.frame;
  }

  stop(): void {
    this.frame = null;
  }

  info(): SourceInfo {
    return { label: 'XR HANDS', fps: this.fps };
  }
}
