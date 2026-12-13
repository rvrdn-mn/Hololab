// Studio data model. A model in the Studio is a flat list of parts, each with its own
// geometry in model space (already normalised to Holo Lab's size) plus the metadata that
// ends up in the library manifest.
import type * as THREE from 'three';

export type Vec3 = [number, number, number];

/** Longest side of a model after import, in metres. Matches Holo Lab's importer. */
export const TARGET_SIZE = 0.4;
/** Holo Lab warns above this many triangles. */
export const MAX_TRIANGLES = 150_000;
/** Holo Lab's importer stops at this many parts. */
export const MAX_PARTS = 300;

export interface StudioPart {
  uid: number;
  name: string;
  /** Interchangeability class. Empty means "derive it from the name". */
  kind: string;
  material: string;
  does: string;
  connects: string;
  /** Explode direction in model space. null means radial (centre of part minus centre of model). */
  axis: Vec3 | null;
  /** Who set the axis: nobody (radial), the solver, or a person. */
  axisSource: 'radial' | 'solver' | 'manual';
  /** Stays put when the model explodes. */
  anchor: boolean;
  /** Removal order: 1 leaves first. 0 means unset. */
  order: number;
  /** Sub-assembly name, taken from the source file's tree when it has one. */
  group: string;
  /** Position + normal only, in model space. */
  geometry: THREE.BufferGeometry;
  /** Real-world colour: sRGB hex from the source file or the saved manifest, or null (guessed from `material`). */
  color: number | null;
  /** Finish from a saved manifest (0 = plastic/paint, 1 = bare metal). Guessed from `material` when absent. */
  metalness?: number;
  /** Finish from a saved manifest (0 = mirror, 1 = matt). Guessed from `material` when absent. */
  roughness?: number;
}

export interface SourceInfo {
  /** Where the model came from: a URL, or "made in Studio". */
  origin: string;
  author: string;
  licence: string;
  credit: string;
  /** May this model be included in a public build? */
  publishable: boolean;
}

export interface StudioModel {
  id: string;
  name: string;
  source: SourceInfo;
  parts: StudioPart[];
  /** Longest side of the file before it was normalised, in the file's own units. */
  sourceExtent: number;
  /** Notes for the person: what the importer did or could not do. */
  notes: string[];
  /** The library id this model was opened from or last saved as. Saving over any other id asks first. */
  savedId?: string;
}

export const blankSource = (): SourceInfo => ({
  origin: '',
  author: '',
  licence: 'Unknown',
  credit: '',
  publishable: false,
});

let nextUid = 1;
export const newUid = (): number => nextUid++;

export function makePart(geometry: THREE.BufferGeometry, name: string, extra: Partial<StudioPart> = {}): StudioPart {
  return {
    uid: newUid(),
    name,
    kind: '',
    material: '',
    does: '',
    connects: '',
    axis: null,
    axisSource: 'radial',
    anchor: false,
    order: 0,
    group: '',
    geometry,
    color: null,
    ...extra,
  };
}

export const triangleCount = (g: THREE.BufferGeometry): number =>
  (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3;

/** "Head bolt 3" → "head-bolt": the default interchangeability class. */
export function kindOf(part: Pick<StudioPart, 'name' | 'kind'>): string {
  if (part.kind.trim()) return slug(part.kind);
  return slug(part.name.replace(/[\s_#-]*\d+\s*$/, '')) || 'part';
}

export const slug = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
