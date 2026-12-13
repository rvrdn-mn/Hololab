// Data model: a model is a list of parts, optional spares and named sockets.
// A workspace is just a list of part instances, so it saves and loads as JSON.
import type * as THREE from 'three';

export type Vec3 = [number, number, number];

export interface PartInfo {
  does: string;
  material: string;
  connects: string;
}

export interface PartDef {
  id: string;
  name: string;
  /** Interchangeability class: a spare fits any vacant slot/socket that accepts its kind. Defaults to id. */
  kind?: string;
  /** Geometry in part-local coordinates (the origin is the part's pivot). */
  geometry(): THREE.BufferGeometry;
  /** Pivot position in model space when assembled. */
  position: Vec3;
  rotation?: Vec3;
  /** Explicit explode axis in model space. Without it the axis is centre-of-part minus centre-of-model. */
  axis?: Vec3;
  /** The part stays put when the model explodes (the main body). */
  anchor?: boolean;
  info: PartInfo;
  /** Real-world colour (sRGB hex). Without it the colour is guessed from info.material. */
  color?: number;
  /** 0 = paint or plastic, 1 = bare metal. Guessed from info.material when left out. */
  metalness?: number;
  /** 0 = mirror polish, 1 = matt. Guessed from info.material when left out. */
  roughness?: number;
  /** Colour found in an imported 3D file (used when no colour is set above). */
  fileColor?: number | null;
  /**
   * The imported file's own surface (colour, textures, vertex colours), shown as it is so a
   * downloaded model keeps its original look. Always drawn opaque.
   */
  appearance?: THREE.Material;
}

export interface SpareDef extends Omit<PartDef, 'position'> {
  /** How many of this spare the inventory holds. */
  count?: number;
}

export interface SocketDef {
  id: string;
  position: Vec3;
  rotation?: Vec3;
  /** Part kinds this socket accepts. */
  accepts: string[];
  axis?: Vec3;
}

export interface ModelDef {
  id: string;
  name: string;
  parts: PartDef[];
  spares: SpareDef[];
  sockets: SocketDef[];
  /**
   * Run the mechanism. `slot(id)` returns the animation node of whatever part
   * currently sits in that slot (so a spare piston pumps too), or undefined.
   */
  animate?(t: number, slot: (id: string) => THREE.Object3D | undefined): void;
}
