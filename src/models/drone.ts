// Procedural quadcopter, about 38 cm across. Front is +z (towards the viewer).
import type { ModelDef, PartDef, SpareDef, Vec3 } from './types';
import { box, cyl, merge, ring, rot, sphere, torus } from './primitives';

const ARM = 0.12; // motor offset from the centre on x and z
const CORNERS: { id: string; label: string; sx: number; sz: number }[] = [
  { id: 'fl', label: 'front left', sx: -1, sz: 1 },
  { id: 'fr', label: 'front right', sx: 1, sz: 1 },
  { id: 'rl', label: 'rear left', sx: -1, sz: -1 },
  { id: 'rr', label: 'rear right', sx: 1, sz: -1 },
];

const parts: PartDef[] = [
  {
    id: 'body',
    name: 'Body',
    anchor: true,
    geometry: () =>
      merge([
        box(0.1, 0.034, 0.2, 0, 0, 0),
        box(0.07, 0.014, 0.12, 0, -0.022, 0.01), // belly
        box(0.08, 0.006, 0.16, 0, 0.02, 0), // top plate
        cyl(0.012, 0.02, 'z', 0, 0.004, 0.105, { seg: 12 }), // nose sensor
      ]),
    position: [0, 0, 0],
    info: {
      does: 'Carries the flight controller, radio and wiring, and ties the four arms together.',
      material: 'Carbon-fibre plates with a polycarbonate shell',
      connects: 'Arms bolt to its corners; battery on top; camera under the nose.',
    },
  },
];

for (const c of CORNERS) {
  const diag: Vec3 = [c.sx * 0.7071, 0, c.sz * 0.7071];
  const yaw = Math.atan2(c.sx, c.sz);
  parts.push({
    id: `arm-${c.id}`,
    name: `Arm (${c.label})`,
    kind: 'arm',
    geometry: () => rot(merge([box(0.016, 0.012, 0.12, 0, 0, 0), box(0.022, 0.006, 0.03, 0, -0.008, 0.045)]), 0, yaw, 0),
    position: [c.sx * 0.066, 0, c.sz * 0.075],
    axis: diag,
    info: {
      does: 'Holds a motor out from the body so the propellers clear each other.',
      material: 'Carbon-fibre tube',
      connects: 'Bolts to a body corner; the motor mounts on its tip.',
    },
  });
}
for (const c of CORNERS) {
  parts.push({
    id: `motor-${c.id}`,
    name: `Motor (${c.label})`,
    kind: 'motor',
    geometry: () =>
      merge([cyl(0.017, 0.022, 'y', 0, 0, 0, { seg: 18 }), cyl(0.019, 0.006, 'y', 0, -0.012, 0, { seg: 18 }), cyl(0.004, 0.016, 'y', 0, 0.018, 0, { seg: 8 })]),
    position: [c.sx * ARM, 0.016, c.sz * ARM],
    axis: [c.sx * 0.7071, 0.12, c.sz * 0.7071],
    info: {
      does: 'Brushless outrunner that spins a propeller; speed changes steer the drone.',
      material: 'Aluminium bell, copper windings, neodymium magnets',
      connects: 'Screws to the arm tip; the propeller locks onto its shaft.',
    },
  });
}
for (const c of CORNERS) {
  parts.push({
    id: `prop-${c.id}`,
    name: `Propeller (${c.label})`,
    kind: 'prop',
    geometry: () =>
      merge([
        rot(box(0.07, 0.002, 0.016, 0.037, 0, 0), 0.18, 0, 0),
        rot(box(0.07, 0.002, 0.016, -0.037, 0, 0), -0.18, 0, 0),
        cyl(0.007, 0.008, 'y', 0, 0, 0, { seg: 10 }),
      ]),
    position: [c.sx * ARM, 0.038, c.sz * ARM],
    axis: [c.sx * 0.5, 0.75, c.sz * 0.5],
    info: {
      does: 'Pushes air down to make lift. Diagonal pairs spin the same way to cancel torque.',
      material: 'Glass-filled nylon',
      connects: 'Twist-locks onto the motor shaft.',
    },
  });
}
parts.push(
  {
    id: 'camera',
    name: 'Camera',
    geometry: () =>
      merge([box(0.036, 0.03, 0.03, 0, 0, 0), cyl(0.012, 0.014, 'z', 0, 0, 0.02, { seg: 16 }), ring(0.015, 0.011, 0.004, 'z', 0, 0, 0.028, 20)]),
    position: [0, -0.044, 0.085],
    axis: [0, -0.55, 0.85],
    info: {
      does: 'Records video and feeds the pilot a live view.',
      material: 'Magnesium housing, glass lens',
      connects: 'Hangs under the nose; a gimbal can go between it and the body.',
    },
  },
  {
    id: 'battery',
    name: 'Battery',
    kind: 'battery',
    geometry: () => merge([box(0.066, 0.026, 0.12, 0, 0, 0), box(0.03, 0.01, 0.014, 0, 0, -0.066)]),
    position: [0, 0.037, -0.015],
    axis: [0, 1, -0.25],
    info: {
      does: 'Lithium-polymer pack that powers the motors and electronics.',
      material: '4-cell LiPo in a hard shell',
      connects: 'Slides onto the top plate and latches at the rear.',
    },
  },
);

const spares: SpareDef[] = [
  {
    id: 'prop-guard',
    name: 'Prop guard',
    count: 4,
    geometry: () =>
      merge([
        torus(0.08, 0.003, 'y', 0, 0.022, 0, 36),
        torus(0.08, 0.003, 'y', 0, 0.004, 0, 36),
        ...[0, 1, 2, 3, 4, 5].map((i) => {
          const a = (i / 6) * Math.PI * 2;
          return cyl(0.002, 0.018, 'y', Math.cos(a) * 0.08, 0.013, Math.sin(a) * 0.08, { seg: 6 });
        }),
        box(0.16, 0.003, 0.006, 0, 0.004, 0),
      ]),
    info: {
      does: 'A ring around each propeller that protects it (and fingers) in a bump.',
      material: 'Flexible polypropylene',
      connects: 'Clips around the motor mount.',
    },
  },
  {
    id: 'camera-gimbal',
    name: 'Camera gimbal',
    geometry: () =>
      merge([
        cyl(0.012, 0.012, 'y', 0, 0.012, 0, { seg: 14 }),
        box(0.05, 0.005, 0.01, 0, 0.004, 0),
        box(0.005, 0.03, 0.01, -0.024, -0.012, 0),
        box(0.005, 0.03, 0.01, 0.024, -0.012, 0),
        cyl(0.006, 0.008, 'x', 0.028, -0.022, 0, { seg: 10 }),
      ]),
    info: {
      does: 'Three-axis stabiliser that keeps the camera level while the drone tilts.',
      material: 'Machined aluminium with brushless gimbal motors',
      connects: 'Mounts under the body, just behind the camera.',
    },
  },
  {
    id: 'payload-hook',
    name: 'Payload hook',
    geometry: () =>
      merge([
        box(0.03, 0.008, 0.03, 0, 0.012, 0),
        cyl(0.003, 0.03, 'y', 0, -0.006, 0, { seg: 8 }),
        torus(0.011, 0.003, 'x', 0, -0.03, 0, 18),
        sphere(0.005, 0, -0.019, 0),
      ]),
    info: {
      does: 'Servo-released hook for carrying and dropping a small payload.',
      material: 'Steel hook on a nylon servo mount',
      connects: 'Screws to the belly under the centre of gravity.',
    },
  },
  {
    id: 'extra-battery',
    name: 'Extra battery',
    kind: 'battery',
    geometry: () => merge([box(0.066, 0.026, 0.12, 0, 0, 0), box(0.03, 0.01, 0.014, 0, 0, -0.066), box(0.05, 0.002, 0.09, 0, 0.014, 0)]),
    info: {
      does: 'A second pack for longer flights. Stacks on the first, or replaces it.',
      material: '4-cell LiPo in a hard shell',
      connects: 'Latches on top of the main battery.',
    },
  },
];

export const drone: ModelDef = {
  id: 'drone',
  name: 'Drone',
  parts,
  spares,
  sockets: [
    ...CORNERS.map((c) => ({
      id: `guard-${c.id}`,
      position: [c.sx * ARM, 0.022, c.sz * ARM] as Vec3,
      accepts: ['prop-guard'],
      axis: [c.sx * 0.8, -0.1, c.sz * 0.8] as Vec3,
    })),
    { id: 'gimbal', position: [0, -0.046, 0.035], accepts: ['camera-gimbal'], axis: [0, -1, 0.15] },
    { id: 'payload', position: [0, -0.046, -0.04], accepts: ['payload-hook'], axis: [0, -1, -0.3] },
    { id: 'battery-2', position: [0, 0.066, -0.015], accepts: ['battery'], axis: [0, 1, -0.25] },
  ],
  animate(t, slot) {
    for (const c of CORNERS) {
      const prop = slot(`prop-${c.id}`);
      if (prop) prop.rotation.y = t * 26 * (c.sx * c.sz > 0 ? 1 : -1);
    }
  },
};
