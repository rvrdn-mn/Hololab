// The library manifest: everything Holo Lab needs to know about a model that a .glb
// cannot say on its own. One manifest sits beside each model.glb as model.json, and a
// copy is embedded in the .glb (scene extras) so a single dropped file still works.
import { colorHex, isPlaceholder, parseColor } from '../core/looks';
import { kindOf, type SourceInfo, type StudioModel, type StudioPart, type Vec3 } from './types';

export const MANIFEST_FORMAT = 'hololab-model/1';

export interface ManifestPart {
  /** Node name inside the .glb. */
  mesh: string;
  id: string;
  name: string;
  kind: string;
  material?: string;
  does?: string;
  connects?: string;
  /** Explode direction in model space. Absent means radial. */
  axis?: Vec3;
  /** Removal order, 1 first. */
  order?: number;
  anchor?: boolean;
  group?: string;
  /** Real-world colour, "#rrggbb". Without it Holo Lab guesses from `material`. */
  color?: string;
  /** 0 = paint or plastic, 1 = bare metal. */
  metalness?: number;
  /** 0 = mirror polish, 1 = matt. */
  roughness?: number;
}

export interface LibraryManifest {
  format: typeof MANIFEST_FORMAT;
  id: string;
  name: string;
  source: SourceInfo;
  /** Longest side of the original file in its own units, for reference. */
  sourceExtent?: number;
  parts: ManifestPart[];
}

export interface LibraryIndexEntry {
  id: string;
  name: string;
  parts: number;
  triangles: number;
  licence: string;
  publishable: boolean;
  thumb?: string;
  updated: string;
}

export interface LibraryIndex {
  format: 'hololab-library/1';
  models: LibraryIndexEntry[];
}

/** Node name for the n-th part (0-based). Safe under three.js name sanitising. */
export const meshKey = (i: number): string => `p${String(i + 1).padStart(3, '0')}`;

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** Parts in export order: by removal order where set, then as listed. */
export function exportOrder(parts: StudioPart[]): StudioPart[] {
  return parts
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.order || 1e9) - (b.p.order || 1e9) || a.i - b.i)
    .map((x) => x.p);
}

export function buildManifest(model: StudioModel): LibraryManifest {
  const ordered = exportOrder(model.parts);
  const used = new Map<string, number>();
  const parts: ManifestPart[] = ordered.map((p, i) => {
    const kind = kindOf(p);
    const n = (used.get(kind) ?? 0) + 1;
    used.set(kind, n);
    const out: ManifestPart = { mesh: meshKey(i), id: `${kind}-${n}`, name: p.name.trim() || `Part ${i + 1}`, kind };
    if (p.material.trim()) out.material = p.material.trim();
    if (p.does.trim()) out.does = p.does.trim();
    if (p.connects.trim()) out.connects = p.connects.trim();
    if (p.axis) out.axis = [round(p.axis[0]), round(p.axis[1]), round(p.axis[2])];
    if (p.order) out.order = p.order;
    if (p.anchor) out.anchor = true;
    if (p.group.trim()) out.group = p.group.trim();
    if (p.color !== null && !isPlaceholder(p.color)) out.color = colorHex(p.color);
    if (p.metalness !== undefined) out.metalness = p.metalness;
    if (p.roughness !== undefined) out.roughness = p.roughness;
    return out;
  });
  // Parts that are the only one of their kind read better without "-1".
  for (const part of parts) if (used.get(part.kind) === 1) part.id = part.kind;
  return {
    format: MANIFEST_FORMAT,
    id: model.id,
    name: model.name,
    source: { ...model.source },
    sourceExtent: round(model.sourceExtent),
    parts,
  };
}

export function isManifest(x: unknown): x is LibraryManifest {
  const m = x as LibraryManifest | null;
  return !!m && typeof m === 'object' && m.format === MANIFEST_FORMAT && Array.isArray(m.parts);
}

const MAX_TEXT = 2000;
const text = (v: unknown, max = MAX_TEXT): string => (typeof v === 'string' ? v.slice(0, max) : '');
const optional = (v: unknown): string | undefined => text(v).trim() || undefined;

/** A unit vector from three finite numbers, or undefined. Rejects NaN, zero length and wrong shapes. */
export function cleanAxis(v: unknown): Vec3 | undefined {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
  const [x, y, z] = v as Vec3;
  const len = Math.hypot(x, y, z);
  if (len < 1e-6) return undefined;
  return [round(x / len), round(y / len), round(z / len)];
}

/**
 * Check a manifest that came from a file. Returns a clean copy holding only well-formed
 * values, or null when it is not a manifest at all. Files get edited by hand, downloaded
 * and passed around, so nothing in one is trusted: a wrong type is dropped rather than
 * allowed to reach the 3D scene as NaN.
 */
export function sanitiseManifest(x: unknown): LibraryManifest | null {
  if (!isManifest(x)) return null;
  const raw = x as unknown as Record<string, unknown>;
  const src = (raw.source && typeof raw.source === 'object' ? raw.source : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const parts: ManifestPart[] = [];
  for (const entry of (raw.parts as unknown[]).slice(0, 2000)) {
    if (!entry || typeof entry !== 'object') continue;
    const p = entry as Record<string, unknown>;
    const mesh = text(p.mesh, 200);
    if (!mesh || seen.has(mesh)) continue;
    seen.add(mesh);
    const name = text(p.name, 200).trim() || `Part ${parts.length + 1}`;
    const out: ManifestPart = { mesh, id: text(p.id, 200).trim() || mesh, name, kind: text(p.kind, 200).trim() };
    const axis = cleanAxis(p.axis);
    if (axis) out.axis = axis;
    if (typeof p.order === 'number' && Number.isFinite(p.order) && p.order > 0) out.order = Math.min(Math.round(p.order), 9999);
    if (p.anchor === true) out.anchor = true;
    for (const key of ['material', 'does', 'connects', 'group'] as const) {
      const v = optional(p[key]);
      if (v) out[key] = v;
    }
    const color = parseColor(p.color);
    if (color !== undefined) out.color = colorHex(color);
    for (const key of ['metalness', 'roughness'] as const) {
      const v = p[key];
      if (typeof v === 'number' && Number.isFinite(v)) out[key] = Math.min(Math.max(v, 0), 1);
    }
    parts.push(out);
  }
  const id = text(raw.id, 120)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const manifest: LibraryManifest = {
    format: MANIFEST_FORMAT,
    id: id || 'model',
    name: text(raw.name, 200).trim() || 'Model',
    source: {
      origin: text(src.origin),
      author: text(src.author, 200),
      licence: text(src.licence, 200) || 'Unknown',
      credit: text(src.credit),
      // Only an explicit "true" publishes: anything unclear stays private.
      publishable: src.publishable === true,
    },
    parts,
  };
  if (typeof raw.sourceExtent === 'number' && Number.isFinite(raw.sourceExtent) && raw.sourceExtent > 0) manifest.sourceExtent = raw.sourceExtent;
  return manifest;
}

/** Check a library index read from disk or the network. Entries without a usable id are dropped. */
export function sanitiseIndex(x: unknown): LibraryIndex {
  const out: LibraryIndex = { format: 'hololab-library/1', models: [] };
  const list = (x as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return out;
  const seen = new Set<string>();
  for (const entry of list.slice(0, 5000)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const id = text(e.id, 120);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
    const item: LibraryIndexEntry = {
      id,
      name: text(e.name, 200).trim() || id,
      parts: count(e.parts),
      triangles: count(e.triangles),
      licence: text(e.licence, 200) || 'Unknown',
      publishable: e.publishable === true,
      updated: /^\d{4}-\d{2}-\d{2}$/.test(text(e.updated, 10)) ? text(e.updated, 10) : '',
    };
    // A thumbnail must sit inside the model's own folder.
    if (e.thumb === `${id}/thumb.jpg`) item.thumb = `${id}/thumb.jpg`;
    out.models.push(item);
  }
  return out;
}

// ───────────────────────── inventory ─────────────────────────

export interface InventoryRow {
  kind: string;
  name: string;
  quantity: number;
  material: string;
  group: string;
  does: string;
}

/** Bill of materials: one row per kind of part. */
export function inventory(parts: Pick<StudioPart, 'name' | 'kind' | 'material' | 'group' | 'does'>[]): InventoryRow[] {
  const rows = new Map<string, InventoryRow>();
  for (const p of parts) {
    const kind = kindOf(p);
    const row = rows.get(kind);
    if (row) {
      row.quantity++;
      if (!row.material && p.material) row.material = p.material;
      if (!row.does && p.does) row.does = p.does;
      if (row.group !== p.group) row.group = row.group && p.group ? 'several' : row.group || p.group;
    } else {
      rows.set(kind, {
        kind,
        name: p.name.replace(/[\s_#-]*\d+\s*$/, '').trim() || p.name,
        quantity: 1,
        material: p.material,
        group: p.group,
        does: p.does,
      });
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const cell = (v: string | number): string => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function inventoryCSV(rows: InventoryRow[]): string {
  const lines = [['Part', 'Quantity', 'Material', 'Sub-assembly', 'What it does', 'Kind'].join(',')];
  for (const r of rows) lines.push([r.name, r.quantity, r.material, r.group, r.does, r.kind].map(cell).join(','));
  return `${lines.join('\n')}\n`;
}
