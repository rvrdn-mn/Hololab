// Real-world colours for the code-built library models, where the material text alone does
// not say the colour (a plastic barrel could be any colour; a caliper may be painted).
// Each value matches how the real part usually looks. Parts not listed here get their look
// from their material text (src/core/looks.ts). Applied by scripts/build-library.ts.
export interface PartLook {
  color: string;
  metalness?: number;
  roughness?: number;
}

export const LIBRARY_LOOKS: Record<string, Record<string, PartLook>> = {
  'click-pen': {
    // A classic blue retractable ballpoint.
    'Upper barrel': { color: '#1f3f8f', metalness: 0, roughness: 0.35 },
    'Lower barrel': { color: '#1f3f8f', metalness: 0, roughness: 0.35 },
    Plunger: { color: '#1f3f8f', metalness: 0, roughness: 0.35 },
    'Ink refill': { color: '#2a4fb5', metalness: 0, roughness: 0.3 },
    Cam: { color: '#f2f0ea', metalness: 0, roughness: 0.45 },
    Clip: { color: '#d9dce0', metalness: 1, roughness: 0.15 },
  },
  'keyboard-switch': {
    // Cherry MX Red style: black housings, red stem, a beige PBT keycap on a black plate.
    Keycap: { color: '#e6e0cf', metalness: 0, roughness: 0.65 },
    'Top housing': { color: '#1b1b1d', metalness: 0, roughness: 0.4 },
    'Bottom housing': { color: '#1b1b1d', metalness: 0, roughness: 0.45 },
    Stem: { color: '#c8222b', metalness: 0, roughness: 0.4 },
    'Mounting plate': { color: '#202124', metalness: 0.7, roughness: 0.4 },
  },
  loudspeaker: {
    Basket: { color: '#1e1f21', metalness: 0.3, roughness: 0.55 },
    'Top plate': { color: '#a9aeb3', metalness: 1, roughness: 0.35 },
    'Back plate and pole piece': { color: '#a9aeb3', metalness: 1, roughness: 0.35 },
    Spider: { color: '#d3b066', metalness: 0, roughness: 0.9 },
    'Dust cap': { color: '#18181a', metalness: 0, roughness: 0.85 },
  },
  'hard-drive': {
    'Platter 1': { color: '#e2e5e9', metalness: 1, roughness: 0.05 },
    'Platter 2': { color: '#e2e5e9', metalness: 1, roughness: 0.05 },
    'Controller board': { color: '#1d5a33', metalness: 0.05, roughness: 0.45 },
    'Head stack': { color: '#b4b9be', metalness: 1, roughness: 0.3 },
  },
  'camera-lens': {
    // A black lens with a rubber focus grip and a chrome bayonet mount.
    'Focus ring': { color: '#161617', metalness: 0, roughness: 0.85 },
    'Aperture ring': { color: '#1d1e21', metalness: 0.6, roughness: 0.4 },
    'Filter ring': { color: '#1d1e21', metalness: 0.6, roughness: 0.4 },
    'Front cap': { color: '#151517', metalness: 0, roughness: 0.55 },
    'Rear cap': { color: '#151517', metalness: 0, roughness: 0.55 },
    'Front lens cell': { color: '#1d1e21', metalness: 0.6, roughness: 0.4 },
    'Rear lens cell': { color: '#1d1e21', metalness: 0.6, roughness: 0.4 },
  },
  turbofan: {
    // Airliner nacelles are painted white; the fan and spinner are bare metal.
    'Upper nacelle cowl': { color: '#eef0f2', metalness: 0.1, roughness: 0.35 },
    'Lower nacelle cowl': { color: '#eef0f2', metalness: 0.1, roughness: 0.35 },
  },
  'disc-brake': {
    // A machined disc face is brighter than the raw cast iron around it.
    'Brake disc': { color: '#8a8c8f', metalness: 1, roughness: 0.45 },
    'Caliper body': { color: '#55575a', metalness: 0.9, roughness: 0.7 },
  },
  'dc-motor': {
    // Small brushed motors have a bright zinc-plated can.
    'Motor can': { color: '#b5bac0', metalness: 1, roughness: 0.3 },
    'Rear end bell': { color: '#1d1d1f', metalness: 0, roughness: 0.5 },
  },
};

/** Put the colours into a manifest's parts (by part name). */
export function applyLooks(modelId: string, parts: { name: string; color?: string; metalness?: number; roughness?: number }[]): void {
  const looks = LIBRARY_LOOKS[modelId];
  if (!looks) return;
  for (const p of parts) {
    const look = looks[p.name];
    if (!look) continue;
    p.color = look.color;
    if (look.metalness !== undefined) p.metalness = look.metalness;
    if (look.roughness !== undefined) p.roughness = look.roughness;
  }
}
