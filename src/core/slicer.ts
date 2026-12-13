// X-ray slice: a glowing plane that follows the right hand and cuts the model open.
// Think of the hand as a pane of glass: everything on the back-of-hand side is removed.
import * as THREE from 'three';
import { PALETTE } from '../config';
import type { HandState } from '../gestures/engine';
import { glowLine, setSliceMode, shared } from './materials';

const Z = new THREE.Vector3(0, 0, 1);

export class Slicer {
  on = false;
  readonly visual = new THREE.Group();
  private normal = new THREE.Vector3(0, 0, 1);
  private point = new THREE.Vector3();
  private n = new THREE.Vector3();

  constructor() {
    const s = 0.3;
    const pts = [
      -s, -s, 0, s, -s, 0, s, -s, 0, s, s, 0, s, s, 0, -s, s, 0, -s, s, 0, -s, -s, 0,
      -s * 0.2, 0, 0, s * 0.2, 0, 0, 0, -s * 0.2, 0, 0, s * 0.2, 0,
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const fill = new THREE.Mesh(
      new THREE.PlaneGeometry(s * 2, s * 2),
      new THREE.MeshBasicMaterial({
        color: PALETTE.amber,
        transparent: true,
        opacity: 0.035,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.visual.add(new THREE.LineSegments(geo, glowLine(PALETTE.amber, 0.7)), fill);
    this.visual.visible = false;
  }

  /** Turn slicing on or off for the given part materials. */
  set(on: boolean, materials: Iterable<THREE.Material>): void {
    this.on = on;
    this.visual.visible = on;
    setSliceMode(materials, on);
  }

  /**
   * Follow the hand if there is one, otherwise a fallback point (the cursor) with the
   * plane facing the viewer.
   */
  update(dt: number, hand: HandState | null, fallback: THREE.Vector3, viewDir: THREE.Vector3): void {
    if (!this.on) return;
    const k = 1 - Math.exp(-12 * dt);
    if (hand?.present) {
      this.n.copy(hand.f.normal).negate();
      this.normal.lerp(this.n, k).normalize();
      this.point.lerp(hand.f.palm, k);
    } else {
      this.normal.lerp(this.n.copy(viewDir).negate(), k).normalize();
      this.point.lerp(fallback, k);
    }
    shared.uSlice.value.set(this.normal.x, this.normal.y, this.normal.z, -this.normal.dot(this.point));
    this.visual.position.copy(this.point);
    this.visual.quaternion.setFromUnitVectors(Z, this.normal);
  }
}
