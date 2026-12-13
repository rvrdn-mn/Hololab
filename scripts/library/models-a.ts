// Starter library, set A: ball bearing, planetary gearbox, DC motor, turbofan.
// Shapes are made to look right and to come apart sensibly, not to exact dimensions.
import { arcBlock, around, bladeRow, bolt, circle, cone, cyl, extrude, gear, lathe, merge, ringGear, sphere, TAU, torus, tube, type G, type ModelSpec, type PartSpec } from './kit';

const deg = (d: number): number => (d * Math.PI) / 180;

// ───────────────────────── ball bearing ─────────────────────────

export function ballBearing(): ModelSpec {
  const parts: PartSpec[] = [];
  const groove = (inner: boolean): [number, number][] =>
    inner
      ? [
          [0.01, -0.007],
          [0.0138, -0.007],
          [0.0138, -0.003],
          [0.0128, 0],
          [0.0138, 0.003],
          [0.0138, 0.007],
          [0.01, 0.007],
        ]
      : [
          [0.0197, -0.007],
          [0.0235, -0.007],
          [0.0235, 0.007],
          [0.0197, 0.007],
          [0.0197, 0.003],
          [0.0207, 0],
          [0.0197, -0.003],
        ];
  parts.push({
    name: 'Outer race',
    material: 'Hardened chrome steel (52100)',
    does: 'Holds the balls in a groove and carries the load into the housing.',
    connects: 'Pressed into the housing bore; the balls roll in its inner groove.',
    anchor: true,
    geometry: lathe(groove(false), 'z'),
  });
  parts.push({
    name: 'Inner race',
    material: 'Hardened chrome steel (52100)',
    does: 'Turns with the shaft and gives the balls their inner track.',
    connects: 'Pressed onto the shaft; the balls roll in its outer groove.',
    axis: [0, 0, -1],
    geometry: lathe(groove(true), 'z'),
  });
  parts.push({
    name: 'Cage',
    material: 'Pressed steel',
    does: 'Keeps the balls evenly spaced so they never rub against each other.',
    connects: 'Rides on the balls between the two races.',
    axis: [0, 0, 1],
    geometry: merge([tube(0.0176, 0.0159, 0.0026, 'z'), ...around(8, 'z', () => tube(0.0049, 0.0042, 0.0026, 'z', [0.01675, 0, 0], 16))]),
  });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    parts.push({
      name: `Ball ${i + 1}`,
      kind: 'ball',
      material: 'Chrome steel, grade 10',
      does: 'Rolls between the races, turning sliding friction into much smaller rolling friction.',
      connects: 'Sits in a cage pocket and touches both race grooves.',
      axis: [0, 0, 1],
      geometry: sphere(0.00397, [0.01675 * Math.cos(a), 0.01675 * Math.sin(a), 0], 18),
    });
  }
  for (const side of [1, -1]) {
    parts.push({
      name: side > 0 ? 'Front shield' : 'Rear shield',
      kind: 'shield',
      material: 'Stamped steel',
      does: 'Keeps grease in and dirt out.',
      connects: 'Snaps into a groove in the outer race and clears the inner race by a hair.',
      axis: [0, 0, side],
      geometry: tube(0.0199, 0.0136, 0.0007, 'z', [0, 0, side * 0.0062]),
    });
  }
  return { id: 'ball-bearing', name: 'Ball bearing', parts };
}

// ───────────────────────── planetary gearbox ─────────────────────────

export function planetaryGearbox(): ModelSpec {
  const parts: PartSpec[] = [];
  const m = 0.0025; // tooth module
  const sunR = 8 * m;
  const planetR = 8 * m;
  const ringR = 24 * m;
  const orbit = sunR + planetR;

  parts.push({
    name: 'Ring gear',
    material: 'Nitrided alloy steel',
    does: 'The fixed outer gear. The planets walk around its inside teeth, which is what gives the reduction.',
    connects: 'Clamped between the two housing covers; meshes with all three planet gears.',
    anchor: true,
    geometry: merge([ringGear(48, ringR - m, ringR + 1.25 * m, 0.068, 0.02, 'z'), tube(0.075, 0.0675, 0.03, 'z', [0, 0, 0.005])]),
  });
  parts.push({
    name: 'Sun gear and input shaft',
    material: 'Case-hardened steel',
    does: 'Driven by the motor. It turns the three planets at once, sharing the load between them.',
    connects: 'Runs in the input bearing and meshes with the planet gears.',
    axis: [0, 0, -1],
    geometry: merge([gear(16, sunR + m, sunR - 1.25 * m, 0.02, 0, 'z'), cyl(0.008, 0.055, 'z', [0, 0, -0.0375])]),
  });
  for (let i = 0; i < 3; i++) {
    const a = deg(90 + i * 120);
    const at: [number, number, number] = [orbit * Math.cos(a), orbit * Math.sin(a), 0];
    parts.push({
      name: `Planet gear ${i + 1}`,
      kind: 'planet-gear',
      material: 'Case-hardened steel',
      does: 'Rolls between the sun and the ring gear, carrying the carrier round at a third of the input speed.',
      connects: 'Spins on a planet pin; meshes with the sun gear and the ring gear.',
      axis: [0, 0, 1],
      geometry: gear(16, planetR + m, planetR - 1.25 * m, 0.018, 0.006, 'z', at, TAU / 32),
    });
  }
  parts.push({
    name: 'Planet carrier and output shaft',
    material: 'Forged steel',
    does: 'Collects the motion of the three planets and delivers it as slow, strong output rotation.',
    connects: 'Holds the planet pins; its shaft runs in the output bearing.',
    axis: [0, 0, 1],
    geometry: merge([
      extrude(circle(0.052, 3).map(([x, y]) => [-y * 1.05, x * 1.05] as [number, number]), 0.005, 'z', [0, 0, 0.0155]),
      cyl(0.03, 0.005, 'z', [0, 0, 0.0155]),
      cyl(0.011, 0.05, 'z', [0, 0, 0.043]),
    ]),
  });
  for (let i = 0; i < 3; i++) {
    const a = deg(90 + i * 120);
    parts.push({
      name: `Planet pin ${i + 1}`,
      kind: 'planet-pin',
      material: 'Hardened steel',
      does: 'The axle a planet gear spins on.',
      connects: 'Pressed into the carrier; passes through the planet gear.',
      axis: [0, 0, 1],
      geometry: cyl(0.0058, 0.028, 'z', [orbit * Math.cos(a), orbit * Math.sin(a), 0.004], 16),
    });
  }
  const cover = (z: number, hole: number): G =>
    lathe(
      [
        [hole, -0.002],
        [0.075, -0.002],
        [0.075, 0.002],
        [hole + 0.008, 0.002],
        [hole + 0.008, 0.008],
        [hole, 0.008],
      ],
      'z',
      [0, 0, z],
    );
  parts.push({
    name: 'Input cover',
    kind: 'cover',
    material: 'Cast aluminium',
    does: 'Closes the motor side of the gearbox and seats the input bearing.',
    connects: 'Bolted to the ring gear; the input shaft passes through its bearing.',
    axis: [0, 0, -1],
    geometry: cover(0.012, 0.0145).rotateY(Math.PI),
  });
  parts.push({
    name: 'Output cover',
    kind: 'cover',
    material: 'Cast aluminium',
    does: 'Closes the output side and seats the output bearing.',
    connects: 'Bolted to the ring gear; the output shaft passes through its bearing.',
    axis: [0, 0, 1],
    geometry: cover(0.022, 0.0175),
  });
  parts.push({
    name: 'Input bearing',
    kind: 'bearing',
    material: 'Chrome steel',
    does: 'Supports the fast-turning input shaft.',
    connects: 'Sits in the input cover around the input shaft.',
    axis: [0, 0, -1],
    geometry: tube(0.0144, 0.008, 0.006, 'z', [0, 0, -0.016]),
  });
  parts.push({
    name: 'Output bearing',
    kind: 'bearing',
    material: 'Chrome steel',
    does: 'Supports the output shaft against the side loads of whatever it drives.',
    connects: 'Sits in the output cover around the output shaft.',
    axis: [0, 0, 1],
    geometry: tube(0.0174, 0.011, 0.006, 'z', [0, 0, 0.027]),
  });
  for (let i = 0; i < 6; i++) {
    const a = deg(30 + i * 60);
    parts.push({
      name: `Housing bolt ${i + 1}`,
      kind: 'housing-bolt',
      material: 'Grade 8.8 steel',
      does: 'Clamps the two covers and the ring gear into one rigid housing.',
      connects: 'Passes through the output cover and ring gear into the input cover.',
      axis: [0, 0, 1],
      geometry: bolt(0.0045, 0.003, 0.0022, 0.036, 'z', [0.069 * Math.cos(a), 0.069 * Math.sin(a), 0.024], false),
    });
  }
  return { id: 'planetary-gearbox', name: 'Planetary gearbox', parts };
}

// ───────────────────────── DC motor ─────────────────────────

export function dcMotor(): ModelSpec {
  const parts: PartSpec[] = [];
  parts.push({
    name: 'Motor can',
    material: 'Mild steel',
    does: 'The body of the motor. It also completes the magnetic circuit between the two magnets.',
    connects: 'Holds the magnets inside; the two end bells close its ends.',
    anchor: true,
    geometry: tube(0.03, 0.0286, 0.07, 'x'),
  });
  parts.push({
    name: 'Magnet (north)',
    kind: 'magnet',
    material: 'Ferrite ceramic',
    does: 'Provides the fixed magnetic field the armature pushes against.',
    connects: 'Glued or clipped to the inside of the can, above the armature.',
    axis: [1, 0, 0],
    geometry: arcBlock(0.0238, 0.0284, deg(125), deg(235), 0.045, 'x', [0.006, 0, 0]),
  });
  parts.push({
    name: 'Magnet (south)',
    kind: 'magnet',
    material: 'Ferrite ceramic',
    does: 'The opposite pole of the fixed field.',
    connects: 'Fixed to the inside of the can, below the armature.',
    axis: [1, 0, 0],
    geometry: arcBlock(0.0238, 0.0284, deg(-55), deg(55), 0.045, 'x', [0.006, 0, 0]),
  });
  parts.push({
    name: 'Armature core',
    material: 'Laminated silicon steel',
    does: 'The spinning iron core. Its slots carry the windings, and its thin laminations cut eddy-current losses.',
    connects: 'Pressed onto the shaft; turns inside the magnets with a small air gap.',
    axis: [-1, 0, 0],
    geometry: gear(12, 0.0228, 0.013, 0.04, 0.004, 'x', [0.006, 0, 0]),
  });
  parts.push({
    name: 'Windings',
    material: 'Enamelled copper wire',
    does: 'Carry the current. Each coil becomes an electromagnet that is pulled round by the fixed field.',
    connects: 'Wound through the armature slots; each coil ends on a commutator segment.',
    axis: [-1, 0, 0],
    geometry: merge([torus(0.0165, 0.0052, 'x', [0.0285, 0, 0]), torus(0.0165, 0.0052, 'x', [-0.0165, 0, 0])]),
  });
  parts.push({
    name: 'Commutator',
    material: 'Copper segments on a phenolic hub',
    does: 'A rotary switch: it reverses the current in each coil every half turn so the push always goes the same way.',
    connects: 'Fixed on the shaft behind the armature; the brushes press on it.',
    axis: [-1, 0, 0],
    geometry: merge(around(12, 'x', () => arcBlock(0.0045, 0.008, deg(-12), deg(12), 0.012, 'x', [-0.026, 0, 0]))),
  });
  parts.push({
    name: 'Shaft',
    material: 'Hardened steel',
    does: 'Carries the armature and delivers the motor’s torque to the load.',
    connects: 'Runs in the two bearings; the armature and commutator are pressed onto it.',
    axis: [1, 0, 0],
    geometry: cyl(0.004, 0.125, 'x', [0.008, 0, 0], 20),
  });
  const bell = (front: boolean): G => {
    const g = lathe(
      [
        [0.0045, 0],
        [0.03, 0],
        [0.03, 0.004],
        [0.012, 0.007],
        [0.012, 0.012],
        [0.0045, 0.012],
      ],
      'x',
    );
    if (!front) g.rotateZ(Math.PI);
    return g.translate(front ? 0.035 : -0.035, 0, 0);
  };
  parts.push({
    name: 'Front end bell',
    kind: 'end-bell',
    material: 'Die-cast zinc',
    does: 'Closes the front of the can and holds the front bearing in line.',
    connects: 'Crimped to the can; the shaft passes through its bearing.',
    axis: [1, 0, 0],
    geometry: bell(true),
  });
  parts.push({
    name: 'Front bearing',
    kind: 'bearing',
    material: 'Sintered bronze, oil-filled',
    does: 'Supports the output end of the shaft.',
    connects: 'Pressed into the front end bell.',
    axis: [1, 0, 0],
    geometry: tube(0.0085, 0.0041, 0.006, 'x', [0.05, 0, 0]),
  });
  parts.push({
    name: 'Brush plate',
    material: 'Glass-filled nylon',
    does: 'Holds the two brushes in position against the commutator.',
    connects: 'Clipped inside the rear of the can, around the commutator.',
    axis: [-1, 0, 0],
    geometry: tube(0.0282, 0.0125, 0.003, 'x', [-0.0335, 0, 0]),
  });
  for (const s of [1, -1]) {
    parts.push({
      name: s > 0 ? 'Brush (positive)' : 'Brush (negative)',
      kind: 'brush',
      material: 'Carbon-graphite',
      does: 'A sliding contact that feeds current into the spinning commutator. It wears down slowly by design.',
      connects: 'Slides in the brush plate and is sprung against the commutator.',
      axis: [-1, 0, 0],
      geometry: extrude(
        [
          [-0.003, 0.0082],
          [0.003, 0.0082],
          [0.003, 0.016],
          [-0.003, 0.016],
        ].map(([x, y]) => [x as number, (y as number) * s] as [number, number]),
        0.006,
        'z',
        [-0.026, 0, 0],
      ),
    });
  }
  parts.push({
    name: 'Rear end bell',
    kind: 'end-bell',
    material: 'Moulded plastic',
    does: 'Closes the back of the motor and carries the terminals.',
    connects: 'Pressed into the can behind the brush plate.',
    axis: [-1, 0, 0],
    geometry: bell(false),
  });
  parts.push({
    name: 'Rear bearing',
    kind: 'bearing',
    material: 'Sintered bronze, oil-filled',
    does: 'Supports the commutator end of the shaft.',
    connects: 'Pressed into the rear end bell.',
    axis: [-1, 0, 0],
    geometry: tube(0.0085, 0.0041, 0.006, 'x', [-0.05, 0, 0]),
  });
  for (const s of [1, -1]) {
    parts.push({
      name: `Through bolt ${s > 0 ? 1 : 2}`,
      kind: 'through-bolt',
      material: 'Zinc-plated steel',
      does: 'Pulls the two end bells together so the whole motor is clamped as one unit.',
      connects: 'Runs the length of the can, between the magnets, from the rear bell into the front bell.',
      axis: [-1, 0, 0],
      geometry: bolt(0.0028, 0.002, 0.0013, 0.078, 'x', [-0.039, 0, s * 0.0262], true),
    });
  }
  return { id: 'dc-motor', name: 'DC motor', parts };
}

// ───────────────────────── turbofan ─────────────────────────

export function turbofan(): ModelSpec {
  const parts: PartSpec[] = [];
  const drum = (x0: number, x1: number, r0: number, r1: number): G =>
    lathe(
      [
        [0.008, 0],
        [r0, 0],
        [r1, x1 - x0],
        [0.008, x1 - x0],
      ],
      'x',
      [x0, 0, 0],
      32,
    );

  parts.push({
    name: 'Core casing',
    material: 'Titanium and nickel alloy',
    does: 'The pressure vessel of the engine core. Everything that compresses, burns and expands the air sits inside it.',
    connects: 'Carries the compressor, combustor and turbine; the nacelle hangs around it.',
    anchor: true,
    geometry: lathe(
      [
        [0.056, -0.085],
        [0.06, -0.085],
        [0.064, 0.05],
        [0.058, 0.135],
        [0.054, 0.135],
        [0.06, 0.05],
      ],
      'x',
    ),
  });
  parts.push({
    name: 'Spinner',
    material: 'Aluminium alloy',
    does: 'Smooths the air into the fan root and sheds ice.',
    connects: 'Bolted to the front of the fan hub.',
    axis: [-1, 0, 0],
    geometry: lathe(
      [
        [0, -0.045],
        [0.012, -0.03],
        [0.024, -0.012],
        [0.03, 0],
        [0, 0],
      ],
      'x',
      [-0.152, 0, 0],
    ),
  });
  parts.push({
    name: 'Fan',
    material: 'Titanium blades on a titanium disc',
    does: 'Moves a huge mass of air. Most of it bypasses the core and gives the engine most of its thrust.',
    connects: 'Driven by the low-pressure shaft; spins inside the fan case.',
    axis: [-1, 0, 0],
    geometry: merge([cyl(0.03, 0.034, 'x', [-0.135, 0, 0]), bladeRow(18, 0.029, 0.096, 0.036, 0.003, 0.62, 'x', [-0.135, 0, 0])]),
  });
  parts.push({
    name: 'Outlet guide vanes',
    material: 'Carbon-fibre composite',
    does: 'Straighten the swirling air behind the fan and hold the fan case to the core.',
    connects: 'Fixed between the core casing and the fan case.',
    axis: [-1, 0, 0],
    geometry: merge([tube(0.062, 0.058, 0.018, 'x', [-0.094, 0, 0]), bladeRow(26, 0.06, 0.098, 0.018, 0.002, -0.35, 'x', [-0.094, 0, 0])]),
  });
  parts.push({
    name: 'Low-pressure compressor',
    material: 'Titanium alloy',
    does: 'The first squeeze: raises the pressure of the air entering the core.',
    connects: 'Turns with the fan on the low-pressure shaft.',
    axis: [-1, 0, 0],
    geometry: merge([
      drum(-0.08, -0.03, 0.03, 0.038),
      ...[0, 1, 2].map((k) => bladeRow(22, 0.031 + k * 0.003, 0.054, 0.009, 0.0015, 0.7, 'x', [-0.072 + k * 0.017, 0, 0])),
    ]),
  });
  parts.push({
    name: 'High-pressure compressor',
    material: 'Titanium front stages, nickel alloy rear stages',
    does: 'Squeezes the air to dozens of times atmospheric pressure, heating it by compression alone.',
    connects: 'Driven by the high-pressure turbine through its own hollow shaft.',
    axis: [-1, 0, 0],
    geometry: merge([
      drum(-0.022, 0.042, 0.036, 0.046),
      ...[0, 1, 2, 3, 4].map((k) => bladeRow(28, 0.037 + k * 0.002, 0.055, 0.007, 0.0012, 0.75, 'x', [-0.016 + k * 0.0125, 0, 0])),
    ]),
  });
  parts.push({
    name: 'Combustor',
    material: 'Nickel superalloy with ceramic coating',
    does: 'Fuel is sprayed in and burned continuously, raising the gas temperature beyond the melting point of the metal around it.',
    connects: 'Sits between the compressor and the turbine; cooled by air bled through thousands of small holes.',
    axis: [1, 0, 0],
    geometry: lathe(
      [
        [0.03, 0],
        [0.05, 0],
        [0.056, 0.014],
        [0.054, 0.036],
        [0.047, 0.042],
        [0.034, 0.042],
        [0.028, 0.03],
        [0.027, 0.012],
      ],
      'x',
      [0.046, 0, 0],
    ),
  });
  parts.push({
    name: 'High-pressure turbine',
    material: 'Single-crystal nickel superalloy',
    does: 'Takes energy from the hottest gas to drive the high-pressure compressor.',
    connects: 'On the high-pressure shaft, directly behind the combustor.',
    axis: [1, 0, 0],
    geometry: merge([drum(0.091, 0.103, 0.036, 0.036), bladeRow(36, 0.035, 0.053, 0.009, 0.0016, -0.7, 'x', [0.097, 0, 0])]),
  });
  parts.push({
    name: 'Low-pressure turbine',
    material: 'Nickel alloy',
    does: 'Takes what energy is left in the gas and uses it to drive the fan at the front.',
    connects: 'On the low-pressure shaft, which runs forward through the centre of the engine.',
    axis: [1, 0, 0],
    geometry: merge([
      drum(0.107, 0.134, 0.034, 0.028),
      ...[0, 1].map((k) => bladeRow(32, 0.031 - k * 0.003, 0.052, 0.009, 0.0016, -0.65, 'x', [0.113 + k * 0.014, 0, 0])),
    ]),
  });
  parts.push({
    name: 'Low-pressure shaft',
    material: 'High-strength steel',
    does: 'Joins the low-pressure turbine at the back to the fan at the front.',
    connects: 'Runs inside the hollow high-pressure shaft from the turbine to the fan.',
    axis: [1, 0, 0],
    geometry: cyl(0.0075, 0.3, 'x', [-0.005, 0, 0], 20),
  });
  parts.push({
    name: 'Exhaust nozzle',
    material: 'Titanium alloy',
    does: 'Speeds the core gas up one last time as it leaves, adding thrust.',
    connects: 'Bolted to the back of the core casing.',
    axis: [1, 0, 0],
    geometry: lathe(
      [
        [0.054, 0],
        [0.058, 0],
        [0.044, 0.055],
        [0.041, 0.055],
      ],
      'x',
      [0.136, 0, 0],
    ),
  });
  parts.push({
    name: 'Tail cone',
    material: 'Titanium alloy',
    does: 'Shapes the exhaust stream so it leaves smoothly.',
    connects: 'Fixed behind the low-pressure turbine, inside the nozzle.',
    axis: [1, 0, 0],
    geometry: cone(0.027, 0.002, 0.065, 'x', [0.17, 0, 0]),
  });
  const cowl = (upper: boolean): G => {
    const prof: [number, number][] = [];
    // Half a ring with an aerofoil-ish section: thicker at the lip, thin at the trailing edge.
    const n = 24;
    const a0 = upper ? deg(90) : deg(-90);
    for (let i = 0; i <= n; i++) prof.push([Math.cos(a0 + (i / n) * Math.PI), Math.sin(a0 + (i / n) * Math.PI)]);
    const outer = prof.map(([c, s]) => [c * 0.112, s * 0.112] as [number, number]);
    const inner = prof.map(([c, s]) => [c * 0.1, s * 0.1] as [number, number]).reverse();
    return extrude([...outer, ...inner], 0.15, 'x', [-0.1, 0, 0]);
  };
  parts.push({
    name: 'Upper nacelle cowl',
    kind: 'nacelle-cowl',
    material: 'Carbon-fibre composite',
    does: 'The outer skin: forms the inlet lip, contains the fan and opens for maintenance.',
    connects: 'Hinged at the pylon; latches to the lower cowl around the fan case.',
    axis: [0, 1, 0],
    geometry: cowl(true),
  });
  parts.push({
    name: 'Lower nacelle cowl',
    kind: 'nacelle-cowl',
    material: 'Carbon-fibre composite',
    does: 'The lower half of the outer skin.',
    connects: 'Latches to the upper cowl along both sides.',
    axis: [0, -1, 0],
    geometry: cowl(false),
  });
  return { id: 'turbofan', name: 'Turbofan engine', parts };
}
