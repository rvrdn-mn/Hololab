// Starter library, set B: keyboard switch, disc brake, camera lens, hard drive,
// loudspeaker and click pen. Shapes are made to look right and to come apart sensibly.
import { arcBlock, around, bolt, box, circle, cone, cyl, extrude, gear, lathe, merge, spring, TAU, torus, tube, type G, type ModelSpec, type PartSpec } from './kit';
import type { Vec3 } from '../../src/studio/types';

const deg = (d: number): number => (d * Math.PI) / 180;
const unit = (x: number, y: number, z: number): Vec3 => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};

// ───────────────────────── keyboard switch ─────────────────────────

/** A square, tapered shell: the profile is [side length, height]. */
const squareLathe = (profile: [number, number][]): G =>
  lathe(
    profile.map(([s, y]) => [s / Math.SQRT2, y] as [number, number]),
    'y',
    [0, 0, 0],
    4,
  ).rotateY(Math.PI / 4);

export function keySwitch(): ModelSpec {
  const parts: PartSpec[] = [];
  parts.push({
    name: 'Keycap',
    material: 'PBT plastic, dye-sublimated legend',
    does: 'The part your finger touches. Its shape and texture decide how the key feels.',
    connects: 'Pushes onto the cross-shaped mount on top of the stem.',
    axis: [0, 1, 0],
    geometry: merge([
      squareLathe([
        [0.0165, 0.0085],
        [0.018, 0.0085],
        [0.0135, 0.0165],
        [0, 0.0165],
        [0, 0.0152],
        [0.012, 0.0152],
      ]),
      cyl(0.0027, 0.0035, 'y', [0, 0.0135, 0], 20),
    ]),
  });
  parts.push({
    name: 'Top housing',
    kind: 'housing',
    material: 'Polycarbonate',
    does: 'Guides the stem straight up and down and stops it at the top of its travel.',
    connects: 'Clips onto the bottom housing with four hooks; the stem slides through its opening.',
    axis: [0, 1, 0],
    geometry: squareLathe([
      [0.0138, 0.0055],
      [0.0156, 0.0055],
      [0.0118, 0.0105],
      [0.0074, 0.0105],
      [0.0074, 0.0095],
      [0.011, 0.0095],
    ]),
  });
  parts.push({
    name: 'Stem',
    material: 'POM (acetal), self-lubricating',
    does: 'The moving slider. Its two legs push the contact leaf aside to close the circuit, and the shape of those legs gives the switch its feel.',
    connects: 'Rides in the housing guides; sits on the spring; carries the keycap.',
    axis: [0, 1, 0],
    geometry: merge([
      box(0.0058, 0.0055, 0.0068, [0, 0.0055, 0]),
      box(0.0041, 0.0036, 0.00117, [0, 0.01, 0]),
      box(0.00117, 0.0036, 0.0041, [0, 0.01, 0]),
      cyl(0.001, 0.005, 'y', [0, 0.0005, 0], 12),
      box(0.0012, 0.003, 0.0012, [-0.002, 0.0035, -0.0039]),
      box(0.0012, 0.003, 0.0012, [0.002, 0.0035, -0.0039]),
    ]),
  });
  parts.push({
    name: 'Spring',
    material: 'Stainless steel wire',
    does: 'Returns the key after each press. Its stiffness sets how heavy the key feels.',
    connects: 'Stands on the centre post of the bottom housing and presses up inside the stem.',
    axis: [0, 1, 0],
    geometry: spring(0.0024, 0.00032, 0.0055, 6, 'y', [0, 0, 0]),
  });
  parts.push({
    name: 'Moving contact leaf',
    kind: 'contact',
    material: 'Copper alloy, gold-plated contact point',
    does: 'A springy leaf that is held away by the stem legs. When the key goes down it snaps onto the fixed contact.',
    connects: 'Seated in the bottom housing; its pin is soldered to the circuit board.',
    axis: [0, 1, 0],
    geometry: merge([box(0.0075, 0.0055, 0.0003, [-0.0005, -0.0005, -0.0046]), cyl(0.0005, 0.005, 'y', [-0.0038, -0.0057, -0.0046], 8)]),
  });
  parts.push({
    name: 'Fixed contact',
    kind: 'contact',
    material: 'Copper alloy, gold-plated contact point',
    does: 'The other half of the electrical switch.',
    connects: 'Seated in the bottom housing; its pin is soldered to the circuit board.',
    axis: [0, 1, 0],
    geometry: merge([box(0.006, 0.004, 0.0003, [0.0008, -0.0012, -0.0058]), cyl(0.0005, 0.005, 'y', [0.0025, -0.0057, -0.0058], 8)]),
  });
  parts.push({
    name: 'Bottom housing',
    kind: 'housing',
    material: 'Nylon',
    does: 'The body of the switch. It holds the contacts, the spring post and the pins that locate it on the board.',
    connects: 'Snaps into the mounting plate; its centre pin sits in the circuit board.',
    anchor: true,
    geometry: merge([
      squareLathe([
        [0, -0.005],
        [0.0138, -0.005],
        [0.014, -0.0005],
        [0.0156, 0],
        [0.0156, 0.0055],
        [0.0136, 0.0055],
        [0.0136, -0.0035],
        [0, -0.0035],
      ]),
      tube(0.0019, 0.0011, 0.0045, 'y', [0, -0.00125, 0], 16),
      cyl(0.002, 0.0035, 'y', [0, -0.00675, 0], 16),
    ]),
  });
  const half = 0.0095;
  const square = (h: number): [number, number][] => [
    [-h, -h],
    [h, -h],
    [h, h],
    [-h, h],
  ];
  parts.push({
    name: 'Mounting plate',
    material: 'Anodised aluminium',
    does: 'A stiff plate that holds every switch of the keyboard in line.',
    connects: 'The switch clips into its square cut-out from above.',
    axis: [0, -1, 0],
    geometry: extrude(square(half), 0.0015, 'y', [0, -0.00125, 0], [square(0.007).reverse()]),
  });
  parts.push({
    name: 'Circuit board',
    material: 'FR-4 glass epoxy with copper tracks',
    does: 'Carries the signal from the two contacts to the keyboard’s controller.',
    connects: 'The switch pins are soldered into its holes.',
    axis: [0, -1, 0],
    geometry: extrude(square(half), 0.0016, 'y', [0, -0.0058, 0], [
      circle(0.0021, 16).reverse(),
      circle(0.0008, 8, -0.0038, 0.0046).reverse(),
      circle(0.0008, 8, 0.0025, 0.0058).reverse(),
    ]),
  });
  return { id: 'keyboard-switch', name: 'Mechanical keyboard switch', parts };
}

// ───────────────────────── disc brake ─────────────────────────

export function discBrake(): ModelSpec {
  const parts: PartSpec[] = [];
  const studAt = (k: number): [number, number] => [-0.05 * Math.cos((k / 5) * TAU), -0.05 * Math.sin((k / 5) * TAU)];
  parts.push({
    name: 'Hub and knuckle',
    material: 'Forged steel hub, cast iron knuckle',
    does: 'The wheel hub turns on its bearing; the knuckle is the fixed upright that everything else bolts to.',
    connects: 'The disc slides over the wheel studs; the caliper bracket bolts to the knuckle.',
    anchor: true,
    geometry: merge([
      cyl(0.066, 0.01, 'x', [0.04, 0, 0], 40),
      cyl(0.04, 0.085, 'x', [-0.0075, 0, 0], 32),
      cyl(0.029, 0.013, 'x', [0.0515, 0, 0], 32),
      box(0.012, 0.075, 0.13, [-0.044, 0.03, 0]),
      ...[0, 1, 2, 3, 4].map((k) => cyl(0.006, 0.04, 'x', [0.062, studAt(k)[0], studAt(k)[1]], 12)),
    ]),
  });
  parts.push({
    name: 'Brake disc',
    material: 'Grey cast iron',
    does: 'Turns with the wheel. The pads squeeze it, and it turns the car’s motion into heat. The vanes between its two faces pump cooling air through.',
    connects: 'Clamped between the hub and the wheel; runs through the caliper.',
    axis: [1, 0, 0],
    geometry: merge([
      tube(0.14, 0.069, 0.006, 'x', [0.007, 0, 0], 64),
      tube(0.14, 0.085, 0.006, 'x', [-0.007, 0, 0], 64),
      ...around(30, 'x', () => box(0.008, 0.05, 0.004, [0, 0.1125, 0])),
      tube(0.075, 0.069, 0.035, 'x', [0.0275, 0, 0], 48),
      extrude(circle(0.075, 48), 0.006, 'x', [0.048, 0, 0], [
        circle(0.03, 32).reverse(),
        ...[0, 1, 2, 3, 4].map((k) => circle(0.0068, 12, 0.05 * Math.cos((k / 5) * TAU), 0.05 * Math.sin((k / 5) * TAU)).reverse()),
      ]),
    ]),
  });
  parts.push({
    name: 'Caliper bracket',
    material: 'Ductile cast iron',
    does: 'Carries the braking force. The pads push against its ends, so the caliper itself only has to squeeze.',
    connects: 'Bolted to the knuckle; the pads sit between its arms and the caliper slides on pins in it.',
    axis: [0, 1, 0],
    geometry: merge([
      box(0.016, 0.015, 0.14, [-0.03, 0.0625, 0]),
      ...[1, -1].flatMap((s) => [
        box(0.016, 0.02, 0.02, [-0.03, 0.05, s * 0.05]),
        box(0.016, 0.091, 0.016, [-0.03, 0.1005, s * 0.062]),
        box(0.06, 0.014, 0.016, [-0.008, 0.139, s * 0.062]),
        box(0.008, 0.051, 0.016, [0.018, 0.1205, s * 0.062]),
      ]),
    ]),
  });
  const pad = (inner: boolean): G => {
    const s = inner ? -1 : 1;
    return merge([
      arcBlock(0.09, 0.136, Math.PI - 0.38, Math.PI + 0.38, 0.007, 'x', [s * 0.0135, 0, 0]),
      arcBlock(0.088, 0.137, Math.PI - 0.4, Math.PI + 0.4, 0.005, 'x', [s * 0.0195, 0, 0]),
    ]);
  };
  parts.push({
    name: 'Inner brake pad',
    kind: 'brake-pad',
    material: 'Friction compound on a steel backing plate',
    does: 'Pushed straight onto the disc by the piston.',
    connects: 'Slides in the bracket; the piston presses on its backing plate.',
    axis: unit(-0.6, 0.8, 0),
    geometry: pad(true),
  });
  parts.push({
    name: 'Outer brake pad',
    kind: 'brake-pad',
    material: 'Friction compound on a steel backing plate',
    does: 'Pulled onto the other face of the disc as the caliper slides back.',
    connects: 'Slides in the bracket; the caliper fingers press on its backing plate.',
    axis: unit(0.6, 0.8, 0),
    geometry: pad(false),
  });
  parts.push({
    name: 'Caliper body',
    material: 'Cast iron or aluminium',
    does: 'A sliding clamp. Fluid pressure pushes the piston one way and the body the other, so both pads grip with the same force.',
    connects: 'Slides on the two guide pins; wraps over the disc and both pads.',
    axis: [0, 1, 0],
    geometry: merge([
      tube(0.034, 0.027, 0.04, 'x', [-0.045, 0.105, 0], 40),
      cyl(0.034, 0.006, 'x', [-0.068, 0.105, 0], 40),
      box(0.015, 0.008, 0.06, [-0.0325, 0.14, 0]),
      box(0.072, 0.014, 0.09, [-0.004, 0.15, 0]),
      box(0.01, 0.072, 0.03, [0.027, 0.121, 0.024]),
      box(0.01, 0.072, 0.03, [0.027, 0.121, -0.024]),
      box(0.012, 0.016, 0.03, [-0.045, 0.105, 0.047]),
      box(0.012, 0.016, 0.03, [-0.045, 0.105, -0.047]),
    ]),
  });
  const hyd = unit(-0.8, 0.6, 0);
  parts.push({
    name: 'Piston seal',
    material: 'EPDM rubber',
    does: 'Seals the fluid in. It also flexes and pulls the piston back a fraction when you release the pedal, which frees the pads.',
    connects: 'Sits in a groove in the caliper bore, around the piston.',
    axis: hyd,
    geometry: torus(0.0268, 0.0012, 'x', [-0.035, 0.105, 0], 40),
  });
  parts.push({
    name: 'Piston',
    material: 'Chrome-plated steel or phenolic resin',
    does: 'Turns brake-fluid pressure into the force that clamps the pads.',
    connects: 'Slides in the caliper bore through the seal; its open end presses on the inner pad.',
    axis: hyd,
    geometry: lathe(
      [
        [0, 0],
        [0.0265, 0],
        [0.0265, 0.036],
        [0.022, 0.036],
        [0.022, 0.004],
        [0, 0.004],
      ],
      'x',
      [-0.058, 0.105, 0],
      40,
    ),
  });
  parts.push({
    name: 'Dust boot',
    material: 'Rubber',
    does: 'Keeps water and grit out of the bore.',
    connects: 'Stretches between the caliper and the end of the piston.',
    axis: hyd,
    geometry: tube(0.031, 0.0266, 0.003, 'x', [-0.0235, 0.105, 0], 40),
  });
  for (const s of [1, -1]) {
    parts.push({
      name: `Guide pin ${s > 0 ? 1 : 2}`,
      kind: 'guide-pin',
      material: 'Hardened steel, greased',
      does: 'Lets the caliper slide sideways so it centres itself over the disc as the pads wear.',
      connects: 'Passes through the caliper ear into the bracket.',
      axis: [-1, 0, 0],
      geometry: bolt(0.006, 0.005, 0.004, 0.03, 'x', [-0.051, 0.105, s * 0.056], true),
    });
  }
  for (const s of [1, -1]) {
    parts.push({
      name: `Bracket bolt ${s > 0 ? 1 : 2}`,
      kind: 'bracket-bolt',
      material: 'Grade 10.9 steel',
      does: 'Holds the bracket, and through it the whole braking force, to the knuckle.',
      connects: 'Passes through the knuckle into the bracket.',
      axis: [-1, 0, 0],
      geometry: bolt(0.007, 0.005, 0.004, 0.026, 'x', [-0.05, 0.05, s * 0.05], true),
    });
  }
  parts.push({
    name: 'Bleed screw',
    material: 'Zinc-plated steel',
    does: 'Opened to let trapped air out of the brake fluid.',
    connects: 'Screwed into the highest point of the caliper bore.',
    axis: [0, 1, 0],
    geometry: bolt(0.004, 0.004, 0.0025, 0.008, 'y', [-0.058, 0.139, 0.012]),
  });
  return { id: 'disc-brake', name: 'Disc brake', parts };
}

// ───────────────────────── camera lens ─────────────────────────

/** A lens element on the Z axis. Positive sag bulges outward on that face, negative is hollow. */
function element(r: number, zBack: number, zFront: number, sagFront: number, sagBack: number): G {
  const n = 10;
  const prof: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    prof.push([r * t, zFront + sagFront * (1 - t * t)]);
  }
  for (let i = n; i >= 0; i--) {
    const t = i / n;
    prof.push([r * t, zBack - sagBack * (1 - t * t)]);
  }
  return lathe(prof, 'z', [0, 0, 0], 40, true);
}

export function cameraLens(): ModelSpec {
  const parts: PartSpec[] = [];
  const front: Vec3 = [0, 0, 1];
  const back: Vec3 = [0, 0, -1];
  const ribs = (count: number, r: number, len: number, z: number): G[] => around(count, 'z', () => box(0.0016, 0.0012, len, [0, r, z]));

  parts.push({
    name: 'Lens barrel',
    material: 'Machined aluminium, black anodised',
    does: 'The fixed body. It keeps every glass element centred on one optical axis to within a few hundredths of a millimetre.',
    connects: 'Carries the focus ring, the aperture ring and the mount; the two lens cells screw into it.',
    anchor: true,
    geometry: tube(0.031, 0.0275, 0.034, 'z', [0, 0, -0.002]),
  });
  parts.push({
    name: 'Focus ring',
    kind: 'ring',
    material: 'Aluminium with a rubber grip',
    does: 'Turning it screws the front lens cell forward or back, which moves the plane of sharp focus.',
    connects: 'Turns on the barrel and drives the front cell through a fine helical thread.',
    axis: front,
    geometry: merge([tube(0.0346, 0.0314, 0.02, 'z', [0, 0, 0.004]), ...ribs(36, 0.0351, 0.014, 0.004)]),
  });
  parts.push({
    name: 'Front lens cell',
    kind: 'lens-cell',
    material: 'Brass, blackened inside',
    does: 'Holds the front group of elements at exact spacings.',
    connects: 'Threads into the barrel; the elements drop in from the front.',
    axis: front,
    geometry: tube(0.0273, 0.0245, 0.026, 'z', [0, 0, 0.009]),
  });
  parts.push({
    name: 'Element 3 (negative)',
    kind: 'glass-element',
    material: 'Dense flint glass, multi-coated',
    does: 'Spreads the light again just before the diaphragm and cancels much of the colour fringing of the two elements in front.',
    connects: 'Seated in the front cell, just ahead of the diaphragm.',
    axis: front,
    geometry: element(0.019, 0.008, 0.012, 0.002, -0.004),
  });
  parts.push({
    name: 'Element 2 (positive)',
    kind: 'glass-element',
    material: 'Crown glass, multi-coated',
    does: 'Continues bending the light inward.',
    connects: 'Seated in the front cell behind the front element.',
    axis: front,
    geometry: element(0.021, 0.014, 0.016, 0.005, -0.003),
  });
  parts.push({
    name: 'Element 1 (front)',
    kind: 'glass-element',
    material: 'Crown glass, multi-coated',
    does: 'Gathers the light from the scene and starts bending it toward the sensor.',
    connects: 'Held in the filter ring at the very front of the lens.',
    axis: front,
    geometry: element(0.024, 0.022, 0.024, 0.006, -0.002),
  });
  parts.push({
    name: 'Filter ring',
    kind: 'ring',
    material: 'Aluminium',
    does: 'Retains the front element and gives a thread for filters and the lens cap.',
    connects: 'Screws onto the front of the front cell.',
    axis: front,
    geometry: merge([tube(0.0273, 0.0245, 0.009, 'z', [0, 0, 0.027]), tube(0.0245, 0.0228, 0.0015, 'z', [0, 0, 0.03075])]),
  });
  parts.push({
    name: 'Front cap',
    kind: 'cap',
    material: 'ABS plastic',
    does: 'Protects the front element.',
    connects: 'Clips into the filter thread.',
    axis: front,
    geometry: cyl(0.0285, 0.004, 'z', [0, 0, 0.0345], 48),
  });
  parts.push({
    name: 'Aperture diaphragm',
    material: 'Blackened spring-steel blades',
    does: 'Seven blades form an adjustable hole. A smaller hole lets in less light and makes more of the scene sharp.',
    connects: 'Sits between the front and rear groups; turned by the aperture ring.',
    axis: back,
    geometry: merge([tube(0.0245, 0.0205, 0.0012, 'z', [0, 0, -0.0004]), ...around(7, 'z', (_a, i) => arcBlock(0.0075, 0.021, deg(-5), deg(80), 0.00012, 'z', [0.0035, -0.002, -0.0009 + i * 0.00014]))]),
  });
  parts.push({
    name: 'Element 4 (negative)',
    kind: 'glass-element',
    material: 'Dense flint glass, multi-coated',
    does: 'The mirror image of element 3. The near-symmetry around the diaphragm cancels distortion.',
    connects: 'Cemented to element 5 and seated in the rear cell.',
    axis: back,
    geometry: element(0.018, -0.008, -0.004, -0.004, 0.002),
  });
  parts.push({
    name: 'Element 5 (positive)',
    kind: 'glass-element',
    material: 'Lanthanum crown glass, multi-coated',
    does: 'Paired with element 4 as a cemented doublet that corrects colour.',
    connects: 'Cemented to element 4.',
    axis: back,
    geometry: element(0.018, -0.0098, -0.0083, -0.002, 0.005),
  });
  parts.push({
    name: 'Rear lens cell',
    kind: 'lens-cell',
    material: 'Brass, blackened inside',
    does: 'Holds the rear group of elements.',
    connects: 'Threads into the back of the barrel.',
    axis: back,
    geometry: tube(0.0205, 0.0185, 0.022, 'z', [0, 0, -0.0135]),
  });
  parts.push({
    name: 'Aperture ring',
    kind: 'ring',
    material: 'Aluminium with engraved f-stops',
    does: 'Sets how far the diaphragm closes, with a click at each stop.',
    connects: 'Turns on the rear of the barrel and moves the diaphragm through a pin.',
    axis: back,
    geometry: merge([tube(0.033, 0.0312, 0.008, 'z', [0, 0, -0.014]), ...ribs(24, 0.0334, 0.005, -0.014)]),
  });
  parts.push({
    name: 'Element 6 (rear)',
    kind: 'glass-element',
    material: 'Crown glass, multi-coated',
    does: 'Brings the light to its final focus on the sensor.',
    connects: 'Held at the back of the rear cell.',
    axis: back,
    geometry: element(0.016, -0.021, -0.0195, 0.003, 0.003),
  });
  parts.push({
    name: 'Lens mount',
    material: 'Chrome-plated brass',
    does: 'The bayonet that locks the lens to the camera at an exact distance from the sensor.',
    connects: 'Screwed to the back of the barrel; its three tabs twist into the camera body.',
    axis: back,
    geometry: merge([
      tube(0.031, 0.021, 0.003, 'z', [0, 0, -0.0205]),
      tube(0.0225, 0.021, 0.004, 'z', [0, 0, -0.024]),
      ...around(3, 'z', () => arcBlock(0.0225, 0.0255, deg(-25), deg(25), 0.0012, 'z', [0, 0, -0.0252])),
    ]),
  });
  for (let i = 0; i < 4; i++) {
    const a = deg(45 + i * 90);
    parts.push({
      name: `Mount screw ${i + 1}`,
      kind: 'mount-screw',
      material: 'Stainless steel',
      does: 'Fixes the mount to the barrel.',
      connects: 'Passes through the mount flange into the barrel.',
      axis: unit(0.5 * Math.cos(a), 0.5 * Math.sin(a), -1),
      geometry: bolt(0.0013, 0.0007, 0.0008, 0.003, 'z', [0.027 * Math.cos(a), 0.027 * Math.sin(a), -0.022], true),
    });
  }
  parts.push({
    name: 'Rear cap',
    kind: 'cap',
    material: 'ABS plastic',
    does: 'Protects the rear element and the mount when the lens is off the camera.',
    connects: 'Twists onto the bayonet.',
    axis: back,
    geometry: lathe(
      [
        [0, -0.004],
        [0.0275, -0.004],
        [0.0275, 0.004],
        [0.0262, 0.004],
        [0.0262, -0.0028],
        [0, -0.0028],
      ],
      'z',
      [0, 0, -0.0275],
    ),
  });
  return { id: 'camera-lens', name: 'Camera lens (50 mm prime)', parts };
}

// ───────────────────────── hard drive ─────────────────────────

export function hardDrive(): ModelSpec {
  const parts: PartSpec[] = [];
  const up: Vec3 = [0, 1, 0];
  const sz = 0.022; // spindle position along Z
  const pivot: [number, number] = [0.024, -0.038];
  const swing = -0.364;

  parts.push({
    name: 'Base casting',
    material: 'Die-cast aluminium',
    does: 'A rigid tub that holds the spindle and the actuator in exact relation to each other.',
    connects: 'Everything mounts into it; the cover seals it.',
    anchor: true,
    geometry: merge([
      box(0.1016, 0.004, 0.147, [0, -0.011, 0]),
      box(0.003, 0.02, 0.147, [0.0493, 0.001, 0]),
      box(0.003, 0.02, 0.147, [-0.0493, 0.001, 0]),
      box(0.0956, 0.02, 0.003, [0, 0.001, 0.072]),
      box(0.0956, 0.02, 0.003, [0, 0.001, -0.072]),
    ]),
  });
  parts.push({
    name: 'Spindle motor',
    material: 'Steel hub on a fluid-dynamic bearing',
    does: 'Spins the platters at a constant speed, typically 5,400 or 7,200 turns a minute.',
    connects: 'Pressed into the base; the platters stack on its hub.',
    axis: up,
    geometry: merge([cyl(0.0124, 0.0135, 'y', [0, -0.00225, sz]), cyl(0.018, 0.0015, 'y', [0, -0.00825, sz]), cyl(0.016, 0.005, 'y', [0, -0.005, sz])]),
  });
  parts.push({
    name: 'Lower magnet',
    kind: 'magnet',
    material: 'Neodymium magnet on a steel plate',
    does: 'Half of the strong fixed field that the voice coil pushes against.',
    connects: 'Screwed to the base under the voice coil.',
    axis: up,
    geometry: box(0.028, 0.0025, 0.02)
      .rotateY(swing)
      .translate(pivot[0] + 0.0064, -0.00325, pivot[1] - 0.0168),
  });
  for (const [i, y] of [-0.002, 0.004].entries()) {
    parts.push({
      name: `Platter ${i + 1}`,
      kind: 'platter',
      material: 'Glass or aluminium disc with a magnetic coating',
      does: 'Stores the data as billions of tiny magnetised regions on both faces.',
      connects: 'Clamped on the spindle hub; a head flies just above each face.',
      axis: up,
      geometry: tube(0.0475, 0.0125, 0.0008, 'y', [0, y, sz], 72),
    });
    if (i === 0) {
      parts.push({
        name: 'Platter spacer',
        material: 'Aluminium',
        does: 'Sets the gap between the platters so an arm can pass between them.',
        connects: 'Stacked on the hub between the two platters.',
        axis: up,
        geometry: tube(0.016, 0.0125, 0.0052, 'y', [0, 0.001, sz]),
      });
    }
  }
  const stack: G[] = [cyl(0.007, 0.014, 'y', [0, 0.0015, 0], 24)];
  for (const y of [-0.004, 0.001, 0.006]) {
    stack.push(
      extrude(
        [
          [-0.006, 0],
          [0.006, 0],
          [0.002, -0.04],
          [-0.002, -0.04],
        ],
        0.001,
        'y',
        [0, y, 0],
      ),
    );
    stack.push(box(0.002, 0.0003, 0.007, [0, y, 0.043]));
  }
  for (const y of [0.0051, 0.0031, -0.0011, -0.0031]) stack.push(box(0.0016, 0.0009, 0.0016, [0, y, 0.0458]));
  stack.push(
    extrude(
      [
        [-0.004, 0.006],
        [0.004, 0.006],
        [0.01, 0.028],
        [-0.01, 0.028],
      ],
      0.002,
      'y',
      [0, 0.001, 0],
      [
        [
          [-0.002, 0.01],
          [-0.006, 0.024],
          [0.006, 0.024],
          [0.002, 0.01],
        ],
      ],
    ),
  );
  parts.push({
    name: 'Head stack',
    material: 'Aluminium arms, steel suspensions, ceramic sliders, copper coil',
    does: 'Swings the read/write heads across the platters. Each head flies a few nanometres above the surface on a cushion of air.',
    connects: 'Turns on a pivot bearing in the base; its coil sits between the two magnets.',
    axis: up,
    geometry: merge(stack).rotateY(swing).translate(pivot[0], 0, pivot[1]),
  });
  const clampScrews: G[] = [];
  for (let k = 0; k < 6; k++) clampScrews.push(cyl(0.001, 0.0006, 'y', [0.0105 * Math.cos((k / 6) * TAU), 0.0059, sz + 0.0105 * Math.sin((k / 6) * TAU)], 8));
  parts.push({
    name: 'Platter clamp',
    material: 'Stainless steel',
    does: 'Presses the platter stack onto the hub so nothing can slip.',
    connects: 'Screwed to the top of the spindle hub.',
    axis: up,
    geometry: merge([cyl(0.016, 0.0012, 'y', [0, 0.005, sz]), ...clampScrews]),
  });
  parts.push({
    name: 'Upper magnet',
    kind: 'magnet',
    material: 'Neodymium magnet on a steel plate',
    does: 'The other half of the fixed field. Current in the coil between the magnets swings the arms in milliseconds.',
    connects: 'Sits on posts above the voice coil.',
    axis: up,
    geometry: box(0.028, 0.0025, 0.02)
      .rotateY(swing)
      .translate(pivot[0] + 0.0064, 0.00525, pivot[1] - 0.0168),
  });
  parts.push({
    name: 'Top cover',
    material: 'Stainless steel with a foam gasket',
    does: 'Seals the drive. The air inside must stay cleaner than an operating theatre.',
    connects: 'Screwed to the base around its edge.',
    axis: up,
    geometry: box(0.1016, 0.0012, 0.147, [0, 0.0116, 0]),
  });
  let n = 0;
  for (const x of [0.046, -0.046]) {
    for (const z of [0.068, 0, -0.068]) {
      n++;
      parts.push({
        name: `Cover screw ${n}`,
        kind: 'cover-screw',
        material: 'Steel, Torx head',
        does: 'Holds the cover down on its gasket.',
        connects: 'Passes through the cover into the base wall.',
        axis: up,
        geometry: bolt(0.0022, 0.0012, 0.0012, 0.002, 'y', [x, 0.0122, z]),
      });
    }
  }
  parts.push({
    name: 'Controller board',
    material: 'FR-4 circuit board with controller, memory and motor-driver chips',
    does: 'The drive’s computer. It turns requests from the PC into head movements and reads the faint signals back.',
    connects: 'Screwed under the base; spring contacts reach the motor and the heads through the casting.',
    axis: [0, -1, 0],
    geometry: merge([
      box(0.096, 0.0012, 0.085, [0, -0.0138, -0.028]),
      box(0.045, 0.005, 0.006, [-0.018, -0.0169, -0.0675]),
      box(0.014, 0.0012, 0.014, [0.012, -0.015, -0.03]),
      box(0.009, 0.001, 0.012, [-0.02, -0.0149, -0.02]),
      box(0.007, 0.001, 0.007, [0.026, -0.0149, -0.052]),
    ]),
  });
  return { id: 'hard-drive', name: 'Hard disk drive', parts };
}

// ───────────────────────── loudspeaker ─────────────────────────

export function loudspeaker(): ModelSpec {
  const parts: PartSpec[] = [];
  const front: Vec3 = [0, 0, 1];
  const back: Vec3 = [0, 0, -1];

  parts.push({
    name: 'Basket',
    material: 'Stamped steel or cast aluminium',
    does: 'The frame. It holds the heavy magnet rigidly behind the cone while staying open so air can move.',
    connects: 'The magnet assembly bolts to its back; the surround and spider glue to its rims.',
    anchor: true,
    geometry: merge([
      tube(0.083, 0.07, 0.003, 'z', [0, 0, 0], 64),
      tube(0.04, 0.022, 0.003, 'z', [0, 0, -0.05]),
      tube(0.045, 0.042, 0.002, 'z', [0, 0, -0.0362]),
      ...around(6, 'z', () => box(0.0628, 0.012, 0.002).rotateY(-0.921).translate(0.053, 0, -0.025)),
    ]),
  });
  parts.push({
    name: 'Top plate',
    material: 'Low-carbon steel',
    does: 'Guides the magnet’s field into a narrow ring-shaped gap, where the voice coil sits.',
    connects: 'Sandwiched between the basket and the magnet.',
    axis: back,
    geometry: tube(0.04, 0.0135, 0.005, 'z', [0, 0, -0.054]),
  });
  parts.push({
    name: 'Magnet',
    material: 'Ferrite ceramic',
    does: 'Supplies the permanent magnetic field that the voice coil pushes against.',
    connects: 'Glued between the top plate and the back plate.',
    axis: back,
    geometry: tube(0.045, 0.02, 0.018, 'z', [0, 0, -0.0655]),
  });
  parts.push({
    name: 'Back plate and pole piece',
    material: 'Low-carbon steel',
    does: 'Carries the field from the back of the magnet up the centre pole to the gap. The hole lets air escape from behind the dust cap.',
    connects: 'Glued to the back of the magnet; the pole stands inside the voice coil.',
    axis: back,
    geometry: lathe(
      [
        [0.004, 0],
        [0.04, 0],
        [0.04, 0.006],
        [0.012, 0.006],
        [0.012, 0.029],
        [0.004, 0.029],
      ],
      'z',
      [0, 0, -0.0805],
    ),
  });
  parts.push({
    name: 'Voice coil',
    material: 'Copper wire on a Kapton former',
    does: 'The motor. The music signal flows through it, and the field in the gap pushes it in and out in step with the sound.',
    connects: 'Hangs in the magnetic gap; glued to the neck of the cone.',
    axis: front,
    geometry: merge([tube(0.0131, 0.0127, 0.03, 'z', [0, 0, -0.04]), tube(0.0134, 0.0131, 0.012, 'z', [0, 0, -0.049])]),
  });
  const waves: [number, number][] = [];
  const nw = 10;
  for (let i = 0; i <= nw; i++) waves.push([0.0134 + ((0.042 - 0.0134) * i) / nw, i % 2 ? 0.0012 : -0.0012]);
  parts.push({
    name: 'Spider',
    material: 'Resin-treated woven cloth',
    does: 'A corrugated spring that keeps the voice coil centred in the gap and pulls it back to rest.',
    connects: 'Glued to the voice coil former and to the inner rim of the basket.',
    axis: front,
    geometry: lathe([...waves, ...waves.map(([r, z]) => [r, z - 0.0006] as [number, number]).reverse()], 'z', [0, 0, -0.034]),
  });
  parts.push({
    name: 'Cone',
    material: 'Treated paper pulp',
    does: 'The piston that moves the air. It has to be light so it can follow the signal, and stiff so it does not bend.',
    connects: 'Glued to the voice coil at its neck and to the surround at its edge.',
    axis: front,
    geometry: lathe(
      [
        [0.0134, -0.027],
        [0.03, -0.017],
        [0.05, -0.0075],
        [0.068, 0.0015],
        [0.068, 0.0023],
        [0.05, -0.0067],
        [0.03, -0.0162],
        [0.0134, -0.0262],
      ],
      'z',
    ),
  });
  const dome: [number, number][] = [];
  for (let i = 0; i <= 8; i++) dome.push([0.035 * Math.sin((i / 8) * (Math.PI / 2)), 0.01 * Math.cos((i / 8) * (Math.PI / 2))]);
  parts.push({
    name: 'Dust cap',
    material: 'Treated paper or fabric',
    does: 'Keeps dust and grit out of the magnetic gap and stiffens the centre of the cone.',
    connects: 'Glued to the cone over the voice coil.',
    axis: front,
    geometry: lathe([...dome, ...dome.map(([r, z]) => [r * 0.97, z * 0.92] as [number, number]).reverse()], 'z', [0, 0, -0.0145], 48, true),
  });
  const roll: [number, number][] = [];
  for (let i = 0; i <= 10; i++) roll.push([0.074 - 0.006 * Math.cos((i / 10) * Math.PI), 0.006 * Math.sin((i / 10) * Math.PI)]);
  parts.push({
    name: 'Surround',
    material: 'Butyl rubber',
    does: 'A flexible hinge that lets the cone move in and out while sealing its edge.',
    connects: 'Glued to the edge of the cone and to the front rim of the basket.',
    axis: front,
    geometry: lathe([...roll, ...roll.map(([r, z]) => [0.074 + (r - 0.074) * 0.87, z * 0.87] as [number, number]).reverse()], 'z', [0, 0, 0.0015], 64, true),
  });
  parts.push({
    name: 'Trim ring',
    material: 'Moulded plastic with a foam gasket',
    does: 'Clamps the edge of the surround and seals the speaker against its cabinet.',
    connects: 'Fixed over the surround on the front rim of the basket.',
    axis: front,
    geometry: tube(0.083, 0.0805, 0.008, 'z', [0, 0, 0.0055], 64),
  });
  return { id: 'loudspeaker', name: 'Loudspeaker driver', parts };
}

// ───────────────────────── click pen ─────────────────────────

export function clickPen(): ModelSpec {
  const parts: PartSpec[] = [];
  const tipward: Vec3 = [-1, 0, 0];
  const backward: Vec3 = [1, 0, 0];

  parts.push({
    name: 'Upper barrel',
    kind: 'barrel',
    material: 'ABS plastic',
    does: 'The back half of the body. Ridges moulded inside it are the track the click mechanism runs in.',
    connects: 'Screws onto the lower barrel; holds the cam and the plunger.',
    anchor: true,
    geometry: tube(0.0052, 0.0042, 0.07, 'x', [0.031, 0, 0], 32),
  });
  parts.push({
    name: 'Ink refill',
    material: 'Brass tip with a tungsten-carbide ball, plastic ink tube',
    does: 'Holds the ink. The tiny ball in the tip rolls ink onto the paper.',
    connects: 'Runs through the whole pen; the spring pushes it back and the cam pushes it forward.',
    axis: tipward,
    geometry: merge([cyl(0.0016, 0.1, 'x', [-0.012, 0, 0], 16), cone(0.0004, 0.0012, 0.01, 'x', [-0.067, 0, 0], 16)]),
  });
  parts.push({
    name: 'Lower barrel',
    kind: 'barrel',
    material: 'ABS plastic',
    does: 'The front half of the body, where you hold the pen.',
    connects: 'Screws into the upper barrel; the tip cone screws into its front.',
    axis: tipward,
    geometry: tube(0.0052, 0.0042, 0.05, 'x', [-0.029, 0, 0], 32),
  });
  parts.push({
    name: 'Grip sleeve',
    material: 'Soft rubber',
    does: 'Gives the fingers something soft that does not slip.',
    connects: 'Stretched over the lower barrel.',
    axis: tipward,
    geometry: merge([tube(0.0059, 0.0052, 0.028, 'x', [-0.036, 0, 0], 32), ...[0, 1, 2, 3, 4].map((k) => torus(0.0059, 0.0004, 'x', [-0.046 + k * 0.005, 0, 0], 32))]),
  });
  parts.push({
    name: 'Return spring',
    material: 'Stainless steel wire',
    does: 'Pushes the refill back into the barrel when you click again.',
    connects: 'Sits around the front of the refill, inside the tip cone.',
    axis: tipward,
    geometry: spring(0.0024, 0.0003, 0.012, 8, 'x', [-0.058, 0, 0]),
  });
  parts.push({
    name: 'Tip cone',
    material: 'Chrome-plated brass',
    does: 'Guides the refill tip and takes the knocks.',
    connects: 'Screws into the front of the lower barrel.',
    axis: tipward,
    geometry: lathe(
      [
        [0.0013, 0],
        [0.002, 0],
        [0.0045, 0.016],
        [0.0036, 0.016],
      ],
      'x',
      [-0.07, 0, 0],
      32,
    ),
  });
  parts.push({
    name: 'Cam',
    material: 'Acetal plastic',
    does: 'The clever part. Each click turns it one step, so it rests alternately in a deep slot (tip in) and a shallow slot (tip out).',
    connects: 'Sits on the back of the refill and runs in the ridges inside the upper barrel.',
    axis: backward,
    geometry: gear(8, 0.0041, 0.0032, 0.008, 0.0017, 'x', [0.043, 0, 0]),
  });
  parts.push({
    name: 'Plunger',
    material: 'ABS plastic',
    does: 'The button you click. Its angled teeth push the cam forward and twist it.',
    connects: 'Slides in the back of the upper barrel and presses on the cam.',
    axis: backward,
    geometry: merge([gear(8, 0.0041, 0.0034, 0.01, 0, 'x', [0.053, 0, 0]), cyl(0.0032, 0.016, 'x', [0.066, 0, 0], 24)]),
  });
  parts.push({
    name: 'Clip',
    material: 'Spring steel',
    does: 'Holds the pen in a pocket.',
    connects: 'Clipped to the top of the upper barrel.',
    axis: [0, 1, 0],
    geometry: merge([box(0.04, 0.0008, 0.003, [0.044, 0.0072, 0]), box(0.005, 0.0018, 0.003, [0.0615, 0.0061, 0]), box(0.003, 0.0012, 0.003, [0.0255, 0.0064, 0])]),
  });
  return { id: 'click-pen', name: 'Click pen', parts };
}
