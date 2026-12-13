// Builds the starter library from code: public/library/<id>/model.glb + model.json and index.json.
// Run: npx tsx scripts/build-library.ts
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { indexEntry, packModel } from '../src/studio/exporter';
import type { LibraryIndex } from '../src/studio/manifest';
import { makePart, TARGET_SIZE, type StudioModel } from '../src/studio/types';
import type { ModelSpec } from './library/kit';
import { applyLooks, LIBRARY_LOOKS } from './library/looks';
import { ballBearing, dcMotor, planetaryGearbox, turbofan } from './library/models-a';
import { cameraLens, clickPen, discBrake, hardDrive, keySwitch, loudspeaker } from './library/models-b';

const OUT = fileURLToPath(new URL('../public/library/', import.meta.url));
const specs: ModelSpec[] = [ballBearing(), planetaryGearbox(), dcMotor(), turbofan(), keySwitch(), discBrake(), cameraLens(), hardDrive(), loudspeaker(), clickPen()];

function toStudio(spec: ModelSpec): StudioModel {
  const box = new THREE.Box3();
  for (const p of spec.parts) {
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox as THREE.Box3);
  }
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const extent = Math.max(size.x, size.y, size.z);
  const k = TARGET_SIZE / extent;
  return {
    id: spec.id,
    name: spec.name,
    source: { origin: 'Built in code for Holo Lab (scripts/library)', author: 'Holo Lab', licence: 'Self-made', credit: '', publishable: true },
    sourceExtent: extent,
    notes: [],
    parts: spec.parts.map((p, i) => {
      p.geometry.translate(-centre.x, -centre.y, -centre.z).scale(k, k, k);
      p.geometry.computeBoundingBox();
      return makePart(p.geometry, p.name, {
        kind: p.kind ?? '',
        material: p.material,
        does: p.does,
        connects: p.connects,
        axis: p.axis ?? null,
        axisSource: p.axis ? 'manual' : 'radial',
        anchor: !!p.anchor,
        order: i + 1,
        group: p.group ?? '',
        // Real-world colour where one is set, so the .glb itself carries it too.
        color: LIBRARY_LOOKS[spec.id]?.[p.name] ? parseInt((LIBRARY_LOOKS[spec.id]?.[p.name]?.color as string).slice(1), 16) : null,
      });
    }),
  };
}

mkdirSync(OUT, { recursive: true });
const indexPath = `${OUT}index.json`;
const index: LibraryIndex = existsSync(indexPath) ? (JSON.parse(readFileSync(indexPath, 'utf8')) as LibraryIndex) : { format: 'hololab-library/1', models: [] };
for (const spec of specs) {
  // Real-world colours and finishes go into the manifest before it is packed, so the copy
  // inside the .glb and model.json agree.
  const packed = packModel(toStudio(spec), (manifest) => applyLooks(spec.id, manifest.parts));
  const dir = `${OUT}${spec.id}/`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}model.glb`, packed.glb);
  writeFileSync(`${dir}model.json`, `${JSON.stringify(packed.manifest, null, 2)}\n`);
  const entry = indexEntry(packed, existsSync(`${dir}thumb.jpg`));
  const at = index.models.findIndex((m) => m.id === spec.id);
  if (at >= 0) index.models[at] = entry;
  else index.models.push(entry);
  console.log(`${spec.id.padEnd(20)} ${String(packed.manifest.parts.length).padStart(3)} parts  ${String(Math.round(packed.triangles)).padStart(6)} triangles  ${(packed.glb.byteLength / 1024).toFixed(0)} kB`);
}
index.models.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
