// Procedural inline-twin engine, real scale (about 40 cm wide). Every part is its own mesh.
import type { ModelDef, PartDef, SpareDef } from './types';
import { box, cyl, merge, ring, rot, torus } from './primitives';

const SHAFT_Y = -0.055;
const CRANK_R = 0.022;
const ROD = 0.085;
const BORE_X = 0.062;
const TAU = Math.PI * 2;

/** Slider-crank: height of the piston pin above the crank axis for crank angle a. */
const pinHeight = (a: number): number =>
  CRANK_R * Math.cos(a) + Math.sqrt(ROD * ROD - CRANK_R * CRANK_R * Math.sin(a) ** 2);

const pistonGeo = () =>
  merge([
    cyl(0.042, 0.045, 'y', 0, 0.006, 0), // crown + skirt
    ring(0.0435, 0.039, 0.004, 'y', 0, 0.02, 0), // compression ring
    ring(0.0435, 0.039, 0.004, 'y', 0, 0.011, 0),
    cyl(0.008, 0.07, 'z', 0, 0, 0, { seg: 12 }), // wrist pin
    box(0.016, ROD, 0.012, 0, -ROD / 2, 0), // connecting rod
    cyl(0.015, 0.014, 'x', 0, -ROD, 0, { seg: 16 }), // big end
  ]);

const piston = (n: 1 | 2): PartDef => {
  const phase = n === 1 ? 0 : Math.PI;
  return {
    id: `piston-${n}`,
    name: `Piston ${n}`,
    kind: 'piston',
    geometry: pistonGeo,
    position: [n === 1 ? -BORE_X : BORE_X, SHAFT_Y + pinHeight(phase), 0],
    axis: [n === 1 ? -0.35 : 0.35, 1, 0.25],
    info: {
      does: 'Turns the pressure of burning fuel into a downward push on the connecting rod.',
      material: 'Forged aluminium alloy with steel rings',
      connects: 'Slides in the cylinder bore; the rod joins it to a crankshaft throw.',
    },
  };
};

const bolts: PartDef[] = [];
{
  let n = 1;
  for (const z of [-0.055, 0.055]) {
    for (const x of [-0.112, -0.038, 0.038, 0.112]) {
      bolts.push({
        id: `bolt-${n}`,
        name: `Head bolt ${n}`,
        kind: 'head-bolt',
        geometry: () =>
          merge([cyl(0.009, 0.008, 'y', 0, 0.004, 0, { seg: 6 }), cyl(0.0045, 0.05, 'y', 0, -0.025, 0, { seg: 8 })]),
        position: [x, 0.142, z],
        axis: [x * 1.2, 1, z * 2.2],
        info: {
          does: 'Clamps the cylinder head to the block so the combustion chambers stay sealed.',
          material: 'High-tensile steel, torque-to-yield',
          connects: 'Passes through the head into threads in the block deck.',
        },
      });
      n++;
    }
  }
}

const parts: PartDef[] = [
  {
    id: 'block',
    name: 'Engine block',
    anchor: true,
    geometry: () =>
      merge([
        box(0.26, 0.1, 0.13, 0, 0.04, 0), // cylinder deck
        cyl(0.046, 0.1, 'y', -BORE_X, 0.04, 0, { open: true }), // liners
        cyl(0.046, 0.1, 'y', BORE_X, 0.04, 0, { open: true }),
        cyl(0.07, 0.26, 'x', 0, SHAFT_Y, 0, { seg: 24 }), // crankcase
        box(0.24, 0.035, 0.11, 0, -0.125, 0), // sump
        box(0.03, 0.05, 0.16, -0.1, -0.06, 0), // mounts
        box(0.03, 0.05, 0.16, 0.1, -0.06, 0),
      ]),
    position: [0, 0, 0],
    info: {
      does: 'The backbone of the engine: holds the cylinders, the crankshaft and the oil.',
      material: 'Cast aluminium with iron cylinder liners',
      connects: 'Head bolts on top, crankshaft in the main bearings below, sump underneath.',
    },
  },
  piston(1),
  piston(2),
  {
    id: 'crankshaft',
    name: 'Crankshaft',
    geometry: () => {
      const throwAt = (x: number, angle: number) => {
        const y = Math.cos(angle) * CRANK_R;
        const z = Math.sin(angle) * CRANK_R;
        return [
          cyl(0.011, 0.03, 'x', x, y, z, { seg: 14 }), // crank pin
          rot(box(0.008, 0.062, 0.03, 0, 0, 0), angle, 0, 0).translate(x - 0.019, y / 2, z / 2), // webs
          rot(box(0.008, 0.062, 0.03, 0, 0, 0), angle, 0, 0).translate(x + 0.019, y / 2, z / 2),
        ];
      };
      return merge([
        cyl(0.012, 0.33, 'x', 0, 0, 0, { seg: 14 }), // main journal
        ...throwAt(-BORE_X, 0),
        ...throwAt(BORE_X, Math.PI),
        cyl(0.02, 0.012, 'x', -0.16, 0, 0, { seg: 16 }), // pulley
      ]);
    },
    position: [0, SHAFT_Y, 0],
    axis: [0, -1, 0.35],
    info: {
      does: 'Converts the up-and-down motion of the pistons into rotation.',
      material: 'Forged steel, induction-hardened journals',
      connects: 'Runs in the block main bearings; rods on the throws; flywheel on the end.',
    },
  },
  {
    id: 'flywheel',
    name: 'Flywheel',
    geometry: () =>
      merge([
        cyl(0.085, 0.02, 'x', 0, 0, 0, { seg: 36 }),
        ring(0.092, 0.08, 0.012, 'x', 0, 0, 0),
        cyl(0.03, 0.034, 'x', 0, 0, 0, { seg: 18 }),
        ...[0, 1, 2, 3, 4, 5].map((i) =>
          cyl(0.012, 0.024, 'x', 0, Math.cos((i / 6) * TAU) * 0.055, Math.sin((i / 6) * TAU) * 0.055, { seg: 10 }),
        ),
      ]),
    position: [0.165, SHAFT_Y, 0],
    axis: [1, 0, 0],
    info: {
      does: 'Stores rotational energy to smooth out the pulses from each power stroke.',
      material: 'Cast iron with a steel ring gear',
      connects: 'Bolted to the crankshaft flange; the clutch and starter engage it.',
    },
  },
  {
    id: 'head',
    name: 'Cylinder head',
    geometry: () =>
      merge([
        box(0.26, 0.05, 0.13, 0, 0, 0),
        box(0.21, 0.03, 0.085, 0, 0.04, 0), // valve cover
        cyl(0.018, 0.03, 'z', -BORE_X, 0, -0.078, { seg: 14 }), // intake ports
        cyl(0.018, 0.03, 'z', BORE_X, 0, -0.078, { seg: 14 }),
        cyl(0.016, 0.02, 'z', -BORE_X, -0.005, 0.072, { seg: 14 }), // exhaust ports
        cyl(0.016, 0.02, 'z', BORE_X, -0.005, 0.072, { seg: 14 }),
      ]),
    position: [0, 0.115, 0],
    axis: [0, 1, 0],
    info: {
      does: 'Closes the top of the cylinders and carries the valves, ports and spark plugs.',
      material: 'Cast aluminium',
      connects: 'Eight head bolts clamp it to the block over the head gasket.',
    },
  },
  ...bolts,
];

const spares: SpareDef[] = [
  {
    id: 'turbocharger',
    name: 'Turbocharger',
    geometry: () =>
      merge([
        cyl(0.036, 0.026, 'x', -0.03, 0, 0), // compressor housing
        torus(0.03, 0.01, 'x', -0.03, 0, 0, 28),
        cyl(0.03, 0.026, 'x', 0.03, 0, 0), // turbine housing
        torus(0.026, 0.009, 'x', 0.03, 0, 0, 28),
        cyl(0.014, 0.05, 'x', 0, 0, 0, { seg: 14 }), // centre housing
        cyl(0.016, 0.03, 'x', -0.058, 0, 0, { seg: 16, rTop: 0.02 }), // inlet
        cyl(0.012, 0.035, 'y', 0.03, 0.035, 0, { seg: 12 }), // exhaust flange
      ]),
    info: {
      does: 'Uses exhaust gas to spin a compressor that forces more air into the cylinders.',
      material: 'Cast-iron turbine housing, aluminium compressor housing',
      connects: 'Bolts to the exhaust manifold collector; feeds the intake side.',
    },
  },
  {
    id: 'air-filter',
    name: 'Air filter',
    geometry: () =>
      merge([
        cyl(0.04, 0.07, 'z', 0, 0, -0.01, { rTop: 0.03 }),
        ...[-0.03, -0.015, 0, 0.015].map((z) => torus(0.038 - (z + 0.03) * 0.12, 0.003, 'z', 0, 0, z, 24)),
        cyl(0.02, 0.02, 'z', 0, 0, 0.035, { seg: 16 }),
      ]),
    info: {
      does: 'Traps dust before the air reaches the cylinders.',
      material: 'Pleated cotton gauze on an aluminium cage',
      connects: 'Clamps onto the intake ports at the back of the head.',
    },
  },
  {
    id: 'spare-piston',
    name: 'Spare piston',
    kind: 'piston',
    geometry: pistonGeo,
    info: {
      does: 'A replacement piston and rod. Fits either cylinder once the old one is out.',
      material: 'Forged aluminium alloy with steel rings',
      connects: 'Slides in the cylinder bore; the rod joins it to a crankshaft throw.',
    },
  },
  {
    id: 'spark-plug',
    name: 'Spark plug',
    count: 4,
    geometry: () =>
      merge([
        cyl(0.005, 0.03, 'y', 0, 0.02, 0, { seg: 10 }), // insulator
        cyl(0.009, 0.008, 'y', 0, 0.002, 0, { seg: 6 }), // hex
        cyl(0.006, 0.018, 'y', 0, -0.011, 0, { seg: 10 }), // thread
        cyl(0.003, 0.008, 'y', 0, 0.039, 0, { seg: 8 }), // terminal
      ]),
    info: {
      does: 'Fires a spark that ignites the fuel-air mixture.',
      material: 'Ceramic insulator, nickel-plated steel shell, iridium tip',
      connects: 'Threads into the cylinder head, two per cylinder on this twin-spark head.',
    },
  },
  {
    id: 'exhaust-manifold',
    name: 'Exhaust manifold',
    geometry: () =>
      merge([
        cyl(0.015, 0.05, 'z', -BORE_X, 0, 0.0, { seg: 14 }),
        cyl(0.015, 0.05, 'z', BORE_X, 0, 0.0, { seg: 14 }),
        cyl(0.018, 0.16, 'x', 0, 0, 0.028, { seg: 14 }),
        box(0.2, 0.04, 0.006, 0, 0, -0.024), // flange
        cyl(0.016, 0.03, 'y', 0, -0.02, 0.028, { seg: 14 }), // collector outlet
      ]),
    info: {
      does: 'Collects exhaust gas from both cylinders into one outlet.',
      material: 'Cast iron',
      connects: 'Bolts to the exhaust ports on the front of the head; the turbocharger hangs off it.',
    },
  },
];

export const engine: ModelDef = {
  id: 'engine',
  name: 'Engine',
  parts,
  spares,
  sockets: [
    { id: 'exhaust', position: [0, 0.11, 0.112], accepts: ['exhaust-manifold'], axis: [0, 0.2, 1] },
    { id: 'turbo', position: [0, 0.045, 0.165], accepts: ['turbocharger'], axis: [0, -0.3, 1] },
    { id: 'intake', position: [0, 0.115, -0.14], accepts: ['air-filter'], axis: [0, 0.1, -1] },
    ...[-1, 1].flatMap((side) =>
      [-1, 1].map((k) => ({
        id: `plug-${side < 0 ? 'a' : 'b'}${k < 0 ? 1 : 2}`,
        position: [side * BORE_X + k * 0.02, 0.182, 0] as [number, number, number],
        accepts: ['spark-plug'],
        axis: [side * 0.3 + k * 0.12, 1, -0.45] as [number, number, number],
      })),
    ),
  ],
  animate(t, slot) {
    const a = t * TAU * 0.9;
    const crank = slot('crankshaft');
    if (crank) crank.rotation.x = a;
    const fly = slot('flywheel');
    if (fly) fly.rotation.x = a;
    const p1 = slot('piston-1');
    if (p1) p1.position.y = pinHeight(a) - pinHeight(0);
    const p2 = slot('piston-2');
    if (p2) p2.position.y = pinHeight(a + Math.PI) - pinHeight(Math.PI);
  },
};
