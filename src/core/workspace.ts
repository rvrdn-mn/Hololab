// Saved workspaces (.json): what a save contains, and the check a file must pass before any
// of it is applied. A workspace can come from an old version, a hand edit or a half-written
// download, so nothing in it is trusted: wrong shapes are dropped or replaced by safe values,
// and a file that is not a workspace at all is refused with a plain message.
import type { AssemblySave, PartSave, PartState } from './assembly';
import type { StrokeData } from './strokes';
import type { Vec3 } from '../models/types';
import { MODE_ORDER, type ModeName } from '../types';

export interface WorkspaceFile {
  app: 'hololab';
  version: 1;
  mode: ModeName;
  view: { quat: number[]; zoom: number };
  assembly: AssemblySave | null;
  strokes: StrokeData[];
}

/** Largest workspace file worth reading. A real one is a few hundred kilobytes at most. */
export const MAX_WORKSPACE_BYTES = 20 * 1024 * 1024;
const MAX_PARTS = 2000;
const MAX_STROKES = 2000;
const MAX_POINTS = 20000;
const STATES: PartState[] = ['attached', 'held', 'free', 'removed'];

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

function vec3(x: unknown): Vec3 | null {
  return Array.isArray(x) && x.length === 3 && x.every(num) ? [x[0], x[1], x[2]] : null;
}

/** A unit quaternion, or null if the four numbers are not usable as a rotation. */
function quat(x: unknown): [number, number, number, number] | null {
  if (!Array.isArray(x) || x.length !== 4 || !x.every(num)) return null;
  const len = Math.hypot(x[0], x[1], x[2], x[3]);
  if (len < 1e-6) return null;
  return [x[0] / len, x[1] / len, x[2] / len, x[3] / len];
}

function part(x: unknown): PartSave | null {
  if (!isObject(x) || typeof x.uid !== 'string' || typeof x.def !== 'string') return null;
  const state = STATES.includes(x.state as PartState) ? (x.state as PartState) : null;
  const pos = vec3(x.pos);
  const q = quat(x.quat);
  if (!state || !pos || !q) return null;
  return { uid: x.uid, def: x.def, spare: x.spare === true, state, slot: typeof x.slot === 'string' ? x.slot : null, pos, quat: q };
}

function assembly(x: unknown): AssemblySave | null {
  if (!isObject(x) || typeof x.model !== 'string' || !x.model) return null;
  const parts = Array.isArray(x.parts) ? x.parts.slice(0, MAX_PARTS).map(part).filter((p): p is PartSave => !!p) : [];
  return { model: x.model, explode: num(x.explode) ? clamp(x.explode, 0, 1) : 0, running: x.running === true, parts };
}

function stroke(x: unknown): StrokeData | null {
  if (!isObject(x) || !Array.isArray(x.points)) return null;
  const points = x.points.slice(0, MAX_POINTS).map(vec3).filter((p): p is Vec3 => !!p);
  if (!points.length) return null;
  return {
    points,
    color: num(x.color) ? clamp(Math.round(x.color), 0, 0xffffff) : 0xffffff,
    radius: num(x.radius) ? clamp(x.radius, 0.0005, 0.05) : 0.004,
  };
}

/** Check a parsed .json and return a workspace that is safe to apply. Throws if it is not one. */
export function parseWorkspace(raw: unknown): WorkspaceFile {
  if (!isObject(raw) || raw.app !== 'hololab') throw new Error('Not a Holo Lab workspace file.');
  if (num(raw.version) && raw.version > 1) throw new Error('This workspace was saved by a newer Holo Lab. Update the app to open it.');
  const view = isObject(raw.view) ? raw.view : {};
  return {
    app: 'hololab',
    version: 1,
    mode: MODE_ORDER.includes(raw.mode as ModeName) ? (raw.mode as ModeName) : 'explode',
    view: { quat: quat(view.quat) ?? [0, 0, 0, 1], zoom: num(view.zoom) ? clamp(view.zoom, 0.25, 4) : 1 },
    assembly: assembly(raw.assembly),
    strokes: Array.isArray(raw.strokes) ? raw.strokes.slice(0, MAX_STROKES).map(stroke).filter((s): s is StrokeData => !!s) : [],
  };
}
