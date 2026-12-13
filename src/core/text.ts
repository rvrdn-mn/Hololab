// In-scene text: canvas-textured sprites and panels. They live in the 3D scene so the
// same labels work on the desktop, in the phone's stereo view and in WebXR.
import * as THREE from 'three';
import { CSS } from '../config';

/** Text renders on its own layer so the desktop can draw it crisp, after the bloom pass. */
export const TEXT_LAYER = 3; // 1 and 2 are three.js eye layers in stereo/XR

export const FONT = `'JetBrains Mono', 'IBM Plex Mono', ui-monospace, Menlo, monospace`;

export interface PanelStyle {
  color?: string;
  accent?: string;
  fontPx?: number;
  padding?: number;
  frame?: boolean;
  background?: string;
  /** World height of one text line in metres. */
  lineHeight?: number;
  maxWidthPx?: number;
  /** If set, the sprite's world height follows the canvas height (constant text size). */
  metresPerPx?: number;
}

export interface TextLine {
  text: string;
  color?: string;
  bold?: boolean;
  scale?: number;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(' ');
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(next).width > maxWidth) {
      out.push(line);
      line = w;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out;
}

/** Draw lines of text into a fresh canvas, sized to fit. */
export function drawPanel(lines: (TextLine | string)[], style: PanelStyle = {}): HTMLCanvasElement {
  const fontPx = style.fontPx ?? 36;
  const pad = style.padding ?? 18;
  const maxWidth = style.maxWidthPx ?? 900;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;

  const laid: { text: string; color: string; font: string; h: number }[] = [];
  let width = 0;
  for (const raw of lines) {
    const l: TextLine = typeof raw === 'string' ? { text: raw } : raw;
    const px = fontPx * (l.scale ?? 1);
    const font = `${l.bold ? 600 : 400} ${px}px ${FONT}`;
    ctx.font = font;
    for (const part of wrap(ctx, l.text, maxWidth)) {
      width = Math.max(width, ctx.measureText(part).width);
      laid.push({ text: part, color: l.color ?? style.color ?? CSS.text, font, h: px * 1.35 });
    }
  }
  const height = laid.reduce((s, l) => s + l.h, 0);
  canvas.width = Math.ceil(width + pad * 2);
  canvas.height = Math.ceil(height + pad * 2);

  if (style.background) {
    ctx.fillStyle = style.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  if (style.frame) {
    const a = style.accent ?? CSS.cyan;
    ctx.strokeStyle = a;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 4;
    const k = Math.min(22, canvas.height / 3);
    const w = canvas.width;
    const h = canvas.height;
    ctx.beginPath();
    for (const [x, y, dx, dy] of [
      [2, 2, 1, 1],
      [w - 2, 2, -1, 1],
      [2, h - 2, 1, -1],
      [w - 2, h - 2, -1, -1],
    ] as const) {
      ctx.moveTo(x + dx * k, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * k);
    }
    ctx.stroke();
  }
  let y = pad;
  ctx.textBaseline = 'top';
  for (const l of laid) {
    ctx.font = l.font;
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, pad, y + l.h * 0.13);
    y += l.h;
  }
  return canvas;
}

function toTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  return tex;
}

/** A camera-facing text sprite. `worldHeight` is the height of the whole panel in metres. */
export class TextSprite extends THREE.Sprite {
  private worldHeight: number;
  private key = '';

  constructor(lines: (TextLine | string)[], worldHeight: number, private style: PanelStyle = {}) {
    super(
      new THREE.SpriteMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: false,
        toneMapped: false,
      }),
    );
    this.worldHeight = worldHeight;
    this.renderOrder = 10;
    this.layers.set(TEXT_LAYER);
    this.setText(lines);
  }

  setText(lines: (TextLine | string)[], worldHeight = this.worldHeight): void {
    const key = JSON.stringify(lines) + worldHeight;
    if (key === this.key) return;
    this.key = key;
    const canvas = drawPanel(lines, this.style);
    if (this.style.metresPerPx) worldHeight = canvas.height * this.style.metresPerPx;
    this.worldHeight = worldHeight;
    this.material.map?.dispose();
    this.material.map = toTexture(canvas);
    this.material.needsUpdate = true;
    this.scale.set((worldHeight * canvas.width) / canvas.height, worldHeight, 1);
  }

  set opacity(v: number) {
    this.material.opacity = v;
    this.visible = v > 0.01;
  }

  override dispose(): void {
    this.material.map?.dispose();
    this.material.dispose();
  }
}

/** A flat (non-billboard) text panel, e.g. for buttons on the wrist menu or the shelf. */
export function textPlane(
  lines: (TextLine | string)[],
  worldHeight: number,
  style: PanelStyle = {},
): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const canvas = drawPanel(lines, style);
  const mat = new THREE.MeshBasicMaterial({
    map: toTexture(canvas),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const geo = new THREE.PlaneGeometry((worldHeight * canvas.width) / canvas.height, worldHeight);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.layers.set(TEXT_LAYER);
  return mesh;
}
