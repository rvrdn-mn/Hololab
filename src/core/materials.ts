// Model materials. Parts are solid, lit, real-coloured surfaces (solidMaterial); the older
// Fresnel-rim hologram glass (holoMaterial) is kept for effects. Thin edge lines go with both.
// All of them share one uniform block (time, slice plane, glow boost).
import * as THREE from 'three';
import { PALETTE } from '../config';
import type { Look } from './looks';

export const shared = {
  uTime: { value: 0 },
  /** World-space slice plane (nx, ny, nz, d): fragments with dot(n, p) + d > 0 are cut away. */
  uSlice: { value: new THREE.Vector4(1, 0, 0, 0) },
  uSliceOn: { value: 0 },
  /** Emissive boost used when full-screen bloom is off (phone / XR performance mode). */
  uBoost: { value: 1 },
};

const VERT = /* glsl */ `
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vec4 mv = viewMatrix * world;
    vView = -mv.xyz;
    vN = normalMatrix * normal;
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHi;
  uniform float uGlow;
  uniform float uOpacity;
  uniform float uRim;
  uniform float uFill;
  uniform float uTime;
  uniform vec4 uSlice;
  uniform float uSliceOn;
  uniform float uBoost;
  varying vec3 vN;
  varying vec3 vView;
  varying vec3 vWorld;
  void main() {
    float sd = dot(vWorld, uSlice.xyz) + uSlice.w;
    if (uSliceOn > 0.5 && sd > 0.0) discard;
    vec3 n = normalize(vN);
    vec3 v = normalize(vView);
    float fres = pow(1.0 - abs(dot(n, v)), uRim);
    // Scan lines, faded out wherever they would be finer than the pixels can show. Without the
    // fade they turn into a crawling moire pattern on small or distant parts.
    float phase = vWorld.y * 900.0;
    float fine = fwidth(phase);
    float scan = 0.9 + 0.1 * (1.0 - smoothstep(0.9, 2.2, fine)) * sin(phase - uTime * 2.0);
    vec3 col = mix(uColor, uHi, uGlow);
    float a = (uFill + fres * 0.5 + uGlow * 0.04) * scan * (1.0 - 0.4 * uGlow);
    if (uSliceOn > 0.5) {
      // Opaque pass while slicing: back faces seen through the cut read as a glowing cap.
      float edge = smoothstep(-0.004, 0.0, sd);
      vec3 base = col * (0.05 + a * 0.6);
      if (!gl_FrontFacing) {
        float hatch = step(0.5, fract((vWorld.x + vWorld.y + vWorld.z) * 110.0));
        base = uHi * (0.1 + 0.12 * hatch);
      }
      gl_FragColor = vec4((base + uHi * edge * 0.9) * uOpacity * uBoost, 1.0);
    } else {
      gl_FragColor = vec4(col * uBoost, a * uOpacity);
    }
  }
`;

export interface HoloOptions {
  color?: number;
  rim?: number;
  fill?: number;
  opacity?: number;
}

export function holoMaterial(opts: HoloOptions = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Color(opts.color ?? PALETTE.cyan) },
      uHi: { value: new THREE.Color(PALETTE.amber) },
      uGlow: { value: 0 },
      uOpacity: { value: opts.opacity ?? 1 },
      uRim: { value: opts.rim ?? 2.6 },
      uFill: { value: opts.fill ?? 0.006 },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

const EDGE_VERT = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const EDGE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uHi;
  uniform float uGlow;
  uniform float uOpacity;
  uniform vec4 uSlice;
  uniform float uSliceOn;
  uniform float uBoost;
  varying vec3 vWorld;
  void main() {
    if (uSliceOn > 0.5 && dot(vWorld, uSlice.xyz) + uSlice.w > 0.0) discard;
    gl_FragColor = vec4(mix(uColor, uHi, uGlow) * uBoost, uOpacity * (1.0 + 0.6 * uGlow));
  }
`;

export function edgeMaterial(color: number = PALETTE.cyan, opacity = 0.2, additive = true): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uColor: { value: new THREE.Color(color) },
      uHi: { value: new THREE.Color(PALETTE.amber) },
      uGlow: { value: 0 },
      uOpacity: { value: opacity },
    },
    vertexShader: EDGE_VERT,
    fragmentShader: EDGE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

/**
 * A solid, opaque, lit part surface in its real colour. It honours the shared slice plane:
 * while slicing, the cut face shows as a darker hatched cap with a glowing amber edge.
 * Hover and grab highlights are a warm emissive glow (see setGlow).
 */
export function solidMaterial(look: Look): THREE.MeshStandardMaterial {
  const m = new THREE.MeshPhysicalMaterial({
    color: look.color,
    metalness: look.metalness,
    roughness: look.roughness,
    side: THREE.DoubleSide,
  });
  // Glossy paint and moulded plastic have a thin clear surface layer that throws a sharp,
  // white reflection over the colour underneath; bare metal and matt rubber do not.
  if (look.metalness < 0.5 && look.roughness < 0.6) {
    m.clearcoat = THREE.MathUtils.clamp(1.1 - look.roughness * 1.4, 0.2, 1);
    m.clearcoatRoughness = 0.06 + look.roughness * 0.25;
  }
  m.userData.solid = true;
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uSlice = shared.uSlice;
    shader.uniforms.uSliceOn = shared.uSliceOn;
    shader.uniforms.uHi = { value: new THREE.Color(PALETTE.amber) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHoloWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvHoloWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHoloWorld;\nuniform vec4 uSlice;\nuniform float uSliceOn;\nuniform vec3 uHi;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        float holoSd = dot(vHoloWorld, uSlice.xyz) + uSlice.w;
        if (uSliceOn > 0.5 && holoSd > 0.0) discard;`,
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uSliceOn > 0.5) {
          if (!gl_FrontFacing) {
            // Inside of the part seen through the cut: a darker, hatched cap in the part's colour.
            float hatch = step(0.5, fract((vHoloWorld.x + vHoloWorld.y + vHoloWorld.z) * 110.0));
            outgoingLight = diffuseColor.rgb * (0.3 + 0.06 * hatch);
          }
          outgoingLight = mix(outgoingLight, uHi * 1.6, smoothstep(-0.004, 0.0, holoSd) * 0.9);
        }
        #include <opaque_fragment>`,
      );
  };
  return m;
}

/**
 * A solid part surface that keeps an imported file's own look: its colour, texture maps and
 * vertex colours, exactly as the file has them. Only see-through is turned off.
 */
export function solidFromFile(file: THREE.Material, look: Look): THREE.MeshStandardMaterial {
  const m = solidMaterial(look);
  const f = file as Partial<THREE.MeshStandardMaterial & THREE.MeshPhysicalMaterial>;
  if (f.color) m.color.copy(f.color);
  if (f.map) m.map = f.map;
  if (f.vertexColors) m.vertexColors = true;
  if (file instanceof THREE.MeshStandardMaterial) {
    m.metalness = file.metalness;
    m.roughness = file.roughness;
    m.metalnessMap = file.metalnessMap;
    m.roughnessMap = file.roughnessMap;
    m.normalMap = file.normalMap;
    m.normalScale.copy(file.normalScale);
    m.aoMap = file.aoMap;
    m.aoMapIntensity = file.aoMapIntensity;
    m.emissive.copy(file.emissive);
    m.emissiveMap = file.emissiveMap;
    m.emissiveIntensity = file.emissiveIntensity;
  } else {
    // Unlit or older material types: keep the colour and picture, with a neutral finish.
    m.metalness = 0;
    m.roughness = 0.6;
  }
  // Cut-out textures (leaves, mesh grilles) keep their holes; nothing is blended see-through.
  if (file.alphaTest > 0) m.alphaTest = file.alphaTest;
  m.userData.baseEmissive = m.emissive.clone();
  return m;
}

const GLOW = new THREE.Color(PALETTE.amber);
const glowTmp = new THREE.Color();
/** Highlight strength 0–1 (hovered, held): a warm glow over the part's own colour. */
export function setGlow(m: THREE.MeshStandardMaterial, glow: number): void {
  const base = m.userData.baseEmissive as THREE.Color | undefined;
  glowTmp.copy(GLOW).multiplyScalar(glow * 0.45);
  if (base) glowTmp.add(base);
  m.emissive.copy(glowTmp);
}

/** Switch every hologram material between additive glass and the opaque slice look. Solid parts are opaque already. */
export function setSliceMode(materials: Iterable<THREE.Material>, on: boolean): void {
  shared.uSliceOn.value = on ? 1 : 0;
  for (const m of materials) {
    if (!(m instanceof THREE.ShaderMaterial) || !m.uniforms.uRim) continue; // solid parts and edges stay as they are
    m.blending = on ? THREE.NormalBlending : THREE.AdditiveBlending;
    m.transparent = !on;
    m.depthWrite = on;
    m.needsUpdate = true;
  }
}

/** A glowing unlit colour (strokes, reticles, lines). */
export function glowLine(color: number = PALETTE.cyan, opacity = 0.9): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
