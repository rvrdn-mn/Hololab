// Procedural mechanical watch at hologram scale (about 6× life size). The dial faces +z.
import type { ModelDef, PartDef, SpareDef } from './types';
import { box, cyl, gear, merge, ring, rot, torus } from './primitives';

const TAU = Math.PI * 2;

const handGeo = (length: number, width: number, tail: number) => () =>
  merge([box(width, length + tail, 0.002, 0, (length - tail) / 2, 0), cyl(width * 1.4, 0.003, 'z', 0, 0, 0, { seg: 12 })]);

const hand = (id: string, name: string, length: number, width: number, z: number, does: string): PartDef => ({
  id,
  name,
  geometry: handGeo(length, width, length * 0.18),
  position: [0, 0, z],
  axis: [0, 0, 1],
  info: { does, material: 'Blued steel', connects: 'Presses onto its arbor at the centre of the dial.' },
});

// Gear train under the dial: id, name, radius, teeth, x, y, z, speed (rev/s when running).
const GEARS: [string, string, number, number, number, number, number, number][] = [
  ['gear-barrel', 'Mainspring barrel', 0.036, 30, -0.04, 0.035, -0.002, 0.02],
  ['gear-centre', 'Centre wheel', 0.03, 26, 0.0, 0.0, -0.008, -0.05],
  ['gear-third', 'Third wheel', 0.024, 22, 0.042, 0.02, -0.002, 0.12],
  ['gear-fourth', 'Fourth wheel', 0.02, 18, 0.045, -0.03, -0.008, -0.3],
  ['gear-escape', 'Escape wheel', 0.014, 15, 0.012, -0.055, -0.002, 0.75],
  ['gear-balance', 'Balance wheel', 0.028, 0, -0.04, -0.04, -0.008, 0],
];

const gearParts: PartDef[] = GEARS.map(([id, name, r, teeth, x, y, z], i) => ({
  id,
  name,
  geometry: () =>
    teeth > 0
      ? merge([gear(r, teeth, 0.004, r * 0.22), cyl(r * 0.22, 0.012, 'z', 0, 0, 0, { seg: 10 })])
      : merge([ring(r, r * 0.84, 0.004, 'z'), box(r * 1.8, 0.004, 0.003), box(0.004, r * 1.8, 0.003), cyl(0.004, 0.012, 'z', 0, 0, 0, { seg: 8 })]),
  position: [x, y, z],
  axis: [x * 14, y * 14, -1 - (i % 2) * 0.3],
  info: {
    does:
      id === 'gear-barrel'
        ? 'Houses the mainspring: the power source of the watch.'
        : id === 'gear-balance'
          ? 'Swings back and forth at a steady rate; it is the heartbeat that keeps time.'
          : id === 'gear-escape'
            ? 'Releases the gear train one tooth per swing of the balance. This makes the tick.'
            : 'Part of the gear train that steps the mainspring power down to the hands.',
    material: 'Brass wheel on a hardened steel pinion',
    connects: 'Meshes with the neighbouring wheels between the main plate and the bridges.',
  },
}));

const strapGeo = (dir: 1 | -1) => () =>
  merge([
    box(0.085, 0.05, 0.012, 0, dir * 0.025, 0),
    box(0.076, 0.045, 0.01, 0, dir * 0.0725, -0.004),
    box(0.068, 0.035, 0.008, 0, dir * 0.1125, -0.011),
    cyl(0.005, 0.09, 'x', 0, 0, 0, { seg: 8 }), // spring bar
  ]);

const strap = (id: string, name: string, dir: 1 | -1): PartDef => ({
  id,
  name,
  kind: 'strap',
  geometry: strapGeo(dir),
  position: [0, dir * 0.128, -0.004],
  axis: [0, dir, 0],
  info: {
    does: 'Holds the watch on the wrist.',
    material: 'Vegetable-tanned leather',
    connects: 'A spring bar clips it between the case lugs.',
  },
});

const parts: PartDef[] = [
  {
    id: 'case',
    name: 'Case',
    anchor: true,
    geometry: () =>
      merge([
        ring(0.112, 0.099, 0.044, 'z', 0, 0, 0, 48),
        ...[-1, 1].flatMap((sx) => [-1, 1].map((sy) => box(0.016, 0.034, 0.02, sx * 0.052, sy * 0.115, -0.004))), // lugs
        cyl(0.011, 0.016, 'x', 0.121, 0, 0, { seg: 14 }), // crown
      ]),
    position: [0, 0, 0],
    info: {
      does: 'Protects the movement from dust, water and knocks.',
      material: 'Brushed 316L stainless steel',
      connects: 'Bezel and crystal on top, caseback behind, strap between the lugs.',
    },
  },
  {
    id: 'bezel',
    name: 'Bezel',
    geometry: () => merge([torus(0.106, 0.008, 'z', 0, 0, 0, 56), ring(0.104, 0.097, 0.004, 'z', 0, 0, 0.004, 48)]),
    position: [0, 0, 0.026],
    axis: [0, 0, 1],
    info: {
      does: 'Frames the dial and holds the crystal in place.',
      material: 'Polished stainless steel with a sapphire crystal',
      connects: 'Press-fits onto the top of the case.',
    },
  },
  {
    id: 'dial',
    name: 'Dial',
    geometry: () =>
      merge([
        cyl(0.097, 0.003, 'z', 0, 0, 0, { seg: 48 }),
        ...Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * TAU;
          const long = i % 3 === 0;
          return rot(box(0.005, long ? 0.02 : 0.011, 0.003, 0, 0.084 - (long ? 0.01 : 0.0055), 0.003), 0, 0, -a);
        }),
      ]),
    position: [0, 0, 0.012],
    axis: [0, 0, 1],
    info: {
      does: 'The face of the watch: hour markers to read the hands against.',
      material: 'Lacquered brass with applied markers',
      connects: 'Dial feet locate it on the main plate; the hand arbors pass through its centre.',
    },
  },
  hand('hand-hour', 'Hour hand', 0.05, 0.008, 0.017, 'Shows the hour: one turn every 12 hours.'),
  hand('hand-minute', 'Minute hand', 0.074, 0.006, 0.02, 'Shows the minutes: one turn every hour.'),
  hand('hand-second', 'Second hand', 0.086, 0.0026, 0.023, 'Sweeps once a minute, moving a small step with every tick.'),
  ...gearParts,
  strap('strap-top', 'Strap (upper)', 1),
  strap('strap-bottom', 'Strap (lower)', -1),
];

const spares: SpareDef[] = [
  {
    id: 'chronograph',
    name: 'Chronograph module',
    geometry: () =>
      merge([
        ring(0.094, 0.07, 0.006, 'z', 0, 0, 0, 40),
        gear(0.022, 20, 0.004, 0.004).translate(0.045, 0.04, 0.004),
        gear(0.016, 14, 0.004, 0.003).translate(-0.05, 0.03, 0.004),
        gear(0.026, 24, 0.004, 0.004).translate(0, -0.05, 0.004),
        box(0.11, 0.006, 0.003, 0, 0, 0.004),
        cyl(0.007, 0.014, 'x', 0.098, 0.05, 0, { seg: 10 }), // pushers
        cyl(0.007, 0.014, 'x', 0.098, -0.05, 0, { seg: 10 }),
      ]),
    info: {
      does: 'Adds a stopwatch: start, stop and reset with the two pushers.',
      material: 'Rhodium-plated brass with steel levers',
      connects: 'Screws onto the back of the movement and drives off the fourth wheel.',
    },
  },
  {
    id: 'strap-steel',
    name: 'Steel bracelet half',
    kind: 'strap',
    count: 2,
    geometry: () =>
      merge([
        ...Array.from({ length: 5 }, (_, i) => box(0.08 - i * 0.003, 0.022, 0.008, 0, 0.013 + i * 0.025, -i * 0.002)),
        ...Array.from({ length: 5 }, (_, i) => box(0.03, 0.024, 0.01, 0, 0.013 + i * 0.025, -i * 0.002)),
        cyl(0.005, 0.09, 'x', 0, 0, 0, { seg: 8 }),
      ]),
    info: {
      does: 'A second strap style: a brushed steel link bracelet.',
      material: 'Stainless steel links',
      connects: 'Clips between the lugs once the leather strap is removed.',
    },
  },
  {
    id: 'caseback',
    name: 'Sapphire caseback',
    geometry: () => merge([ring(0.108, 0.082, 0.005, 'z', 0, 0, 0, 48), cyl(0.082, 0.002, 'z', 0, 0, 0, { seg: 40 })]),
    info: {
      does: 'A see-through back that shows the movement at work.',
      material: 'Steel ring with a sapphire window',
      connects: 'Screws into the back of the case.',
    },
  },
];

export const watch: ModelDef = {
  id: 'watch',
  name: 'Watch',
  parts,
  spares,
  sockets: [
    { id: 'chrono', position: [0, 0, -0.016], accepts: ['chronograph'], axis: [0, 0.1, -1] },
    { id: 'back', position: [0, 0, -0.025], accepts: ['caseback'], axis: [0, 0, -1] },
  ],
  animate(t, slot) {
    // Four ticks a second, like a 4 Hz movement. The slower hands are sped up so they visibly move.
    const ticks = Math.floor(t * 4);
    const ease = Math.min((t * 4 - ticks) * 3, 1);
    const stepped = (ticks + ease * ease * (3 - 2 * ease)) / 4;
    const second = slot('hand-second');
    if (second) second.rotation.z = -stepped * (TAU / 60);
    const minute = slot('hand-minute');
    if (minute) minute.rotation.z = -stepped * (TAU / 60) * 0.2 - 1.1;
    const hour = slot('hand-hour');
    if (hour) hour.rotation.z = -stepped * (TAU / 60) * 0.03 - 5.4;
    for (const [id, , , , , , , speed] of GEARS) {
      const g = slot(id);
      if (!g) continue;
      g.rotation.z = id === 'gear-balance' ? Math.sin(t * 4 * Math.PI) * 1.9 : stepped * TAU * speed * 4;
    }
  },
};
