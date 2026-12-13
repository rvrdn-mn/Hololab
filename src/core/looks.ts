// Real-world surface looks for model parts: colour, how metallic, how rough.
//
// Every part gets a look, in this order of preference:
//   1. an explicit colour (and finish) set on the part (built-in models, library manifests),
//   2. a real colour carried by the 3D file itself (not the Studio's grey-blue placeholder),
//   3. a guess from the part's material text ("Cast aluminium", "EPDM rubber", ...),
//   4. a pleasant industrial colour picked by the part's position in the model.
// The guess reads the material text left to right and uses the first material it knows, so
// "Forged steel hub, cast iron knuckle" looks like steel.

export interface Look {
  /** sRGB hex colour. */
  color: number;
  /** 0 = paint, plastic, rubber; 1 = bare metal. */
  metalness: number;
  /** 0 = mirror polish; 1 = completely matt. */
  roughness: number;
}

/** The colour the Studio writes into a .glb for parts that have no colour of their own. */
export const PLACEHOLDER_COLOR = 0x9aa7b4;

const L = (color: number, metalness: number, roughness: number): Look => ({ color, metalness, roughness });

// Known materials. The first key word found earliest in the text wins; longer phrases are
// listed before the single words they contain so "cast iron" beats "iron".
const RULES: [RegExp, Look][] = [
  // Phrases that would otherwise be caught by a word inside them ("glass", "hardened").
  [/glass-filled nylon|glass-filled/, L(0x26272a, 0, 0.6)],
  [/hardened chrome steel|chrome steel|bearing steel|52100/, L(0xcfd2d5, 1, 0.15)],
  // Finishes and platings that decide the colour whatever the base metal is.
  [/gold[- ]plated|\bgold\b/, L(0xd4af37, 1, 0.25)],
  [/chrome[- ]plated|chromed|\bchrome\b/, L(0xd9dce0, 1, 0.12)],
  [/rhodium/, L(0xdfe2e5, 1, 0.14)],
  [/nickel[- ]plated/, L(0xc9c6bd, 1, 0.22)],
  [/zinc[- ]plated|galvani[sz]ed/, L(0xbfc6cc, 1, 0.3)],
  [/blued steel|\bblued\b/, L(0x22407e, 1, 0.25)],
  [/black anodi[sz]ed|anodi[sz]ed black/, L(0x1b1c1f, 0.7, 0.4)],
  [/polished stainless|polished steel/, L(0xd6d9dc, 1, 0.12)],
  [/brushed (?:316l )?stainless|brushed steel/, L(0xbfc3c7, 1, 0.32)],
  // Composites, electronics, magnets.
  [/carbon[- ]fib(?:re|er)/, L(0x1d1f22, 0.35, 0.32)],
  [/carbon[- ]graphite|graphite/, L(0x2d2d2f, 0, 0.85)],
  [/fr-?4|circuit board|glass epoxy/, L(0x1f6b3a, 0.05, 0.45)],
  [/ferrite/, L(0x323335, 0.1, 0.75)],
  [/neodymium/, L(0xb9bcc0, 1, 0.28)],
  [/lipo|lithium|battery/, L(0x2c2f36, 0.1, 0.5)],
  [/friction compound|brake lining/, L(0x3d3631, 0, 0.95)],
  // Glass and crystals: drawn solid, as a deep tinted gloss (the app shows no see-through parts).
  [/sapphire/, L(0x5b7d94, 0.15, 0.05)],
  [/\bglass\b|crown|flint|\blens\b/, L(0x6f97a8, 0.15, 0.05)],
  // Ceramics.
  [/ceramic/, L(0xf0eee8, 0, 0.35)],
  // Metals.
  [/superalloy|inconel/, L(0x8f8a80, 1, 0.42)],
  [/titanium/, L(0x8e8984, 1, 0.36)],
  [/\bnickel\b/, L(0xa9a59b, 1, 0.38)],
  [/cast alumin(?:i)?um|die-cast alumin(?:i)?um/, L(0xa4a9ae, 1, 0.55)],
  [/alumin(?:i)?um/, L(0xb4b9be, 1, 0.34)],
  [/magnesium/, L(0x9ea3a8, 1, 0.48)],
  [/die-cast zinc|\bzinc\b/, L(0xa9aeb3, 1, 0.38)],
  [/brass/, L(0xc9a43c, 1, 0.3)],
  [/bronze/, L(0x9c6b30, 1, 0.42)],
  [/enamell?ed copper|copper wire|windings?/, L(0xb5612a, 1, 0.32)],
  [/copper/, L(0xc07838, 1, 0.3)],
  [/tungsten/, L(0x7d7f82, 1, 0.3)],
  [/cast iron|grey iron|gray iron|ductile iron|\biron\b/, L(0x5d5f62, 1, 0.66)],
  [/stainless/, L(0xc3c7cb, 1, 0.26)],
  [/hardened|nitrided|alloy steel|high-strength steel|tool steel/, L(0x767b80, 1, 0.42)],
  [/silicon steel|laminat/, L(0x5d6166, 1, 0.5)],
  [/mild steel|low-carbon|stamped|pressed steel|sheet steel/, L(0x868c92, 1, 0.48)],
  [/spring[- ]steel|steel wire/, L(0xb8bcc0, 1, 0.25)],
  [/\bsteel\b/, L(0x8d9399, 1, 0.38)],
  [/\bmetal\b/, L(0x9aa0a6, 1, 0.4)],
  // Soft materials.
  [/leather/, L(0x7a4a2a, 0, 0.7)],
  [/rubber|epdm|silicone|neoprene/, L(0x161617, 0, 0.88)],
  [/paper|pulp/, L(0x242425, 0, 0.92)],
  [/cotton|gauze/, L(0xa83a32, 0, 0.92)],
  [/cloth|fabric|woven/, L(0xc7a860, 0, 0.9)],
  [/foam/, L(0x2a2a2c, 0, 0.95)],
  [/kapton|polyimide/, L(0xc8781e, 0, 0.4)],
  [/phenolic|bakelite/, L(0x5a3a20, 0, 0.5)],
  // Plastics.
  [/nylon/, L(0xe6e1d3, 0, 0.55)],
  [/pom|acetal|delrin/, L(0xf2f0ea, 0, 0.45)],
  [/polycarbonate/, L(0x30343b, 0.05, 0.25)],
  [/polypropylene/, L(0x26282b, 0, 0.6)],
  [/\babs\b/, L(0x2d3138, 0, 0.45)],
  [/\bpbt\b/, L(0xe6e1d5, 0, 0.6)],
  [/plastic|polymer|resin|moulded|molded/, L(0x2b2d31, 0, 0.5)],
  [/wood/, L(0x9a6b3e, 0, 0.7)],
  [/paint/, L(0x8a1f22, 0.1, 0.45)],
];

/** Colours for parts the guess knows nothing about: distinct, but believable as real parts. */
const FALLBACK: Look[] = [
  L(0x8d9399, 1, 0.38), // steel
  L(0xc9a43c, 1, 0.3), // brass
  L(0x2b6cb0, 0.1, 0.4), // blue paint
  L(0xc6cacd, 1, 0.32), // aluminium
  L(0xc0392b, 0.1, 0.42), // red paint
  L(0x2b2d31, 0, 0.5), // black plastic
  L(0xb5612a, 1, 0.32), // copper
  L(0xe3a21a, 0.1, 0.45), // yellow paint
  L(0x2e7d4f, 0.1, 0.45), // green paint
  L(0xf0eee8, 0, 0.4), // white plastic
];

/** Guess a look from material text (and the part name as a second source). Null when nothing matches. */
export function guessLook(material: string | undefined, name = ''): Look | null {
  for (const text of [material ?? '', name]) {
    const t = text.toLowerCase();
    if (!t.trim()) continue;
    let best: { at: number; look: Look } | null = null;
    for (const [re, look] of RULES) {
      const m = re.exec(t);
      if (m && (!best || m.index < best.at)) best = { at: m.index, look };
    }
    if (best) {
      const look = { ...best.look };
      // "blackened steel blades" are black; "brass, blackened inside" is still brass outside.
      if (/\bblack(?:ened)?\b(?! inside)/.test(t)) look.color = 0x1c1d20;
      return look;
    }
  }
  return null;
}

export interface LookSource {
  color?: number;
  metalness?: number;
  roughness?: number;
  /** A colour found in the 3D file. */
  fileColor?: number | null;
  material?: string;
  name?: string;
}

/** The Studio placeholder, allowing for rounding on the way through a file. */
export function isPlaceholder(c: number): boolean {
  return [16, 8, 0].every((s) => Math.abs(((c >> s) & 255) - ((PLACEHOLDER_COLOR >> s) & 255)) <= 2);
}

/** The final look for a part. */
export function lookFor(src: LookSource, index = 0): Look {
  const guess = guessLook(src.material, src.name);
  const fileColor = src.fileColor != null && !isPlaceholder(src.fileColor) ? src.fileColor : undefined;
  const base = guess ?? (fileColor !== undefined ? L(fileColor, 0.1, 0.5) : (FALLBACK[index % FALLBACK.length] as Look));
  const look = { ...base };
  if (fileColor !== undefined) look.color = fileColor;
  if (src.color !== undefined) look.color = src.color;
  if (src.metalness !== undefined) look.metalness = src.metalness;
  if (src.roughness !== undefined) look.roughness = src.roughness;
  return look;
}

/** "#c0282b", "c0282b" or a number → a colour number, or undefined. */
export function parseColor(x: unknown): number | undefined {
  if (typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 0xffffff) return x;
  if (typeof x !== 'string') return undefined;
  const m = /^#?([0-9a-f]{6})$/i.exec(x.trim());
  return m ? parseInt(m[1] as string, 16) : undefined;
}

export const colorHex = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;
