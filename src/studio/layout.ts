// The explode layout, ported from Holo Lab's Assembly.layout() so the Studio preview
// shows exactly what the lab will show: each part moves along its axis (or radially),
// and parts that leave along the same axis get stepped distances so they clear each other.
import * as THREE from 'three';

export interface LayoutItem {
  centre: THREE.Vector3;
  half: THREE.Vector3;
  axis: THREE.Vector3 | null;
  anchor: boolean;
}

export interface LayoutResult {
  dirs: THREE.Vector3[];
  travel: number[];
  centre: THREE.Vector3;
  radius: number;
  /** Bounding radius of the fully exploded model. */
  reach: number;
}

const GAP = 0.012;

export function explodeLayout(items: LayoutItem[]): LayoutResult {
  const box = new THREE.Box3();
  for (const it of items) {
    box.expandByPoint(it.centre.clone().sub(it.half));
    box.expandByPoint(it.centre.clone().add(it.half));
  }
  const centre = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
  const radius = box.isEmpty() ? 0.02 : Math.max(box.getSize(new THREE.Vector3()).length() / 2, 0.02);
  const T = radius * 1.5;

  const dirs = items.map(() => new THREE.Vector3(0, 1, 0));
  const travel = items.map(() => 0);
  interface Work {
    i: number;
    c: THREE.Vector3;
    f: number;
    proj: number;
    ext: number;
    lat: number;
  }
  const work: Work[] = [];
  items.forEach((it, i) => {
    const dir = dirs[i] as THREE.Vector3;
    const rel = it.centre.clone().sub(centre);
    const r = rel.length();
    if (it.anchor) {
      if (r > 1e-4) dir.copy(rel).normalize();
      else dir.set(0, -1, 0);
      return;
    }
    if (it.axis) dir.copy(it.axis).normalize();
    else if (r > radius * 0.06) dir.copy(rel).normalize();
    else dir.set(0, 1, 0);
    const h = it.half;
    const ext = Math.abs(h.x * dir.x) + Math.abs(h.y * dir.y) + Math.abs(h.z * dir.z);
    const lat = Math.sqrt(Math.max(h.lengthSq() - ext * ext, 0));
    work.push({ i, c: it.centre, f: 0.5 + 0.5 * Math.min(r / radius, 1), proj: rel.dot(dir), ext, lat });
  });

  const clusters: Work[][] = [];
  for (const w of work) {
    const home = clusters.find((cl) => (dirs[(cl[0] as Work).i] as THREE.Vector3).dot(dirs[w.i] as THREE.Vector3) > 0.93);
    if (home) home.push(w);
    else clusters.push([w]);
  }
  const v = new THREE.Vector3();
  for (const cl of clusters) {
    cl.sort((a, b) => a.proj - b.proj);
    for (let i = 1; i < cl.length; i++) {
      const b = cl[i] as Work;
      const bd = dirs[b.i] as THREE.Vector3;
      for (let k = 0; k < i; k++) {
        const a = cl[k] as Work;
        v.copy(b.c).sub(a.c);
        const along = v.dot(bd);
        const lateral = Math.sqrt(Math.max(v.lengthSq() - along * along, 0));
        if (lateral > a.lat + b.lat) continue;
        const need = a.ext + b.ext + GAP - (b.proj - a.proj);
        b.f = Math.max(b.f, a.f + need / T);
      }
    }
  }
  let reach = radius;
  for (const w of work) {
    travel[w.i] = T * w.f;
    const it = items[w.i] as LayoutItem;
    v.copy(w.c).addScaledVector(dirs[w.i] as THREE.Vector3, T * w.f).sub(centre);
    reach = Math.max(reach, v.length() + it.half.length());
  }
  return { dirs, travel, centre, radius, reach };
}
