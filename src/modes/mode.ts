// Mode contract plus the slice of the app that modes are allowed to touch.
import type * as THREE from 'three';
import type { Assembly, PartInstance } from '../core/assembly';
import type { AudioFx } from '../core/audio';
import type { Grabber } from '../core/grabber';
import type { History } from '../core/history';
import type { World } from '../core/scene';
import type { Strokes } from '../core/strokes';
import type { GestureEngine, GestureEvents } from '../gestures/engine';
import type { ModeName, Side } from '../types';

export interface Lab {
  readonly world: World;
  readonly gestures: GestureEngine;
  readonly audio: AudioFx;
  readonly history: History;
  readonly strokes: Strokes;
  readonly grabber: Grabber;
  readonly assembly: Assembly | null;
  /** Depth weighting for proximity tests: low for estimated (mono) depth. */
  zWeight(side: Side): number;
  selectPart(part: PartInstance | null): void;
  toast(text: string, tone?: 'info' | 'warn'): void;
  exec(name: string, arg?: string): void;
  /** Convert a world point into stage-local coordinates. */
  toStage(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3;
}

export interface Mode {
  readonly name: ModeName;
  readonly hint: string;
  enter(): void;
  exit(): void;
  update(dt: number): void;
  /** Return true if the pinch was used; an unused pinch becomes a view drag (orbit). */
  onPinchStart?(e: GestureEvents['pinchstart']): boolean;
  onPinchEnd?(e: GestureEvents['pinchend']): void;
  onDoublePinch?(e: GestureEvents['doublepinch']): void;
  onPointHold?(e: GestureEvents['pointhold']): void;
  onSpreadStart?(): void;
  onSpreadEnd?(): void;
  onTwistStart?(): void;
  /** "clear" in this mode. Returns true if it handled the command. */
  clear?(): boolean;
}
