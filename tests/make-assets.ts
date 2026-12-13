// Test fixtures: a small bolted assembly as (a) a multi-part GLB, (b) one fused STL,
// plus an SVG and a PNG outline.
import { writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { writeGLB } from '../src/studio/glb';
import { mergeGeometry, plain } from '../src/studio/split';

const out = new URL('./assets/', import.meta.url).pathname;
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => plain(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
const cyl = (r: number, len: number, x: number, y: number, z: number, axis: 'x' | 'y' = 'y') => {
  const g = new THREE.CylinderGeometry(r, r, len, 20);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  return plain(g.translate(x, y, z));
};

const parts: { name: string; g: THREE.BufferGeometry }[] = [];
parts.push({ name: 'Base_block', g: box(0.3, 0.1, 0.2, 0, 0, 0) });
parts.push({ name: 'Cover-plate', g: box(0.3, 0.02, 0.2, 0, 0.0601, 0) });
let n = 1;
for (const x of [-0.12, 0.12]) for (const z of [-0.07, 0.07]) {
  // Bolt: head above the cover, shank through the cover into the block.
  parts.push({ name: `Bolt_${n++}`, g: mergeGeometry([cyl(0.014, 0.01, x, 0.0752, z), cyl(0.006, 0.06, x, 0.045, z)]) });
}
parts.push({ name: 'Shaft', g: cyl(0.02, 0.16, 0.2, 0, 0, 'x') });
parts.push({ name: 'Knob', g: cyl(0.035, 0.03, 0.295, 0, 0, 'x') });

writeFileSync(out + 'assembly.glb', writeGLB(parts.map((p) => ({ key: p.name, label: p.name, geometry: p.g, color: null })), 'Test assembly'));

// Fused: everything in one binary STL.
const fused = mergeGeometry(parts.map((p) => p.g));
const pos = fused.getAttribute('position') as THREE.BufferAttribute;
const tris = pos.count / 3;
const buf = Buffer.alloc(84 + tris * 50);
buf.writeUInt32LE(tris, 80);
for (let t = 0; t < tris; t++) {
  const o = 84 + t * 50 + 12;
  for (let v = 0; v < 3; v++) {
    buf.writeFloatLE(pos.getX(t * 3 + v), o + v * 12);
    buf.writeFloatLE(pos.getY(t * 3 + v), o + v * 12 + 4);
    buf.writeFloatLE(pos.getZ(t * 3 + v), o + v * 12 + 8);
  }
}
writeFileSync(out + 'fused.stl', buf);

writeFileSync(out + 'gasket.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120">
  <path id="gasket_body" fill-rule="evenodd" d="M10 10H190V110H10Z M60 60a20 20 0 1 0 40 0a20 20 0 1 0 -40 0Z M120 60a20 20 0 1 0 40 0a20 20 0 1 0 -40 0Z"/>
  <circle id="washer" cx="30" cy="30" r="9" fill="#c33"/>
</svg>`);
console.log('assets written:', parts.length, 'parts,', tris, 'triangles fused');
