// The Studio's 3D view: orbit with the mouse, click a part to select it, and a slider
// that explodes the model with the same layout Holo Lab uses.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EXPOSURE, TONE_MAPPING, useStudioLighting } from '../core/environment';
import { lookFor } from '../core/looks';
import { explodeLayout, type LayoutResult } from './layout';
import { triangleCount, type StudioPart } from './types';

const AMBER = 0xffb547;
const BG = 0x05080d;

interface Item {
  part: StudioPart;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  edges: THREE.LineSegments | null;
  centre: THREE.Vector3;
  half: THREE.Vector3;
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.005, 50);
  private controls: OrbitControls;
  private root = new THREE.Group();
  private items: Item[] = [];
  private layout: LayoutResult | null = null;
  private explode = 0;
  private shown = 0;
  private selected = new Set<number>();
  private arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 0.1, AMBER, 0.03, 0.016);
  private raycaster = new THREE.Raycaster();
  private dirty = true;
  /** Where the camera is easing to, so the whole model stays in view as it explodes. */
  private want: { target: THREE.Vector3; dist: number } | null = null;
  /** Off once the user zooms or pans by hand; double-click the view to turn it back on. */
  private follow = true;
  onPick: (uid: number | null, additive: boolean) => void = () => {};
  /** Called when the 3D view is lost (false) and when it comes back (true). */
  onContext: (alive: boolean) => void = () => {};
  /** Outline geometry per part geometry, so splitting or deleting one part does not redo them all. */
  private edgeCache = new WeakMap<THREE.BufferGeometry, THREE.EdgesGeometry>();

  constructor(private canvas: HTMLCanvasElement) {
    // No preserveDrawingBuffer: snapshot() draws a frame and reads it back in the same task,
    // which works without it and lets the browser present frames the fast way.
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene.background = new THREE.Color(BG);
    // The same studio lighting as the lab, so colours look here as they will there.
    const key = new THREE.DirectionalLight(0xfff6ea, 1.2);
    key.position.set(1.1, 1.4, 0.45);
    this.camera.add(key);
    const rim = new THREE.DirectionalLight(0xdcefff, 1.0);
    rim.position.set(-0.4, 0.7, -1);
    this.scene.add(this.camera, rim, this.root, this.arrow);
    void useStudioLighting(this.renderer, this.scene).then(() => (this.dirty = true));
    this.renderer.toneMapping = TONE_MAPPING;
    this.renderer.toneMappingExposure = EXPOSURE;
    this.arrow.visible = false;
    (this.arrow.line.material as THREE.Material).depthTest = false;
    (this.arrow.cone.material as THREE.Material).depthTest = false;
    this.arrow.renderOrder = 10;

    const grid = new THREE.GridHelper(1.2, 24, 0x17384a, 0x0e2230);
    grid.position.y = -0.26;
    this.scene.add(grid);

    this.camera.position.set(0.45, 0.32, 0.62);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.addEventListener('change', () => (this.dirty = true));

    let down: { x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY };
      if (e.button !== 0) this.letGo();
    });
    canvas.addEventListener('wheel', () => this.letGo(), { passive: true });
    canvas.addEventListener('dblclick', () => this.fit());
    canvas.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(ndc, this.camera);
      const hit = this.raycaster.intersectObjects(this.items.map((i) => i.mesh), false)[0];
      const item = hit ? this.items.find((i) => i.mesh === hit.object) : undefined;
      this.onPick(item ? item.part.uid : null, e.shiftKey || e.metaKey || e.ctrlKey);
    });

    // The browser can take the graphics context away (GPU reset, too many tabs) and give it back.
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); // tells the browser we will carry on when it returns
      this.onContext(false);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.dirty = true;
      this.onContext(true);
    });

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement ?? canvas);
    this.resize();
    const tick = (): void => {
      requestAnimationFrame(tick);
      this.frame();
    };
    tick();
  }

  private resize(): void {
    const host = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(host.clientWidth, 2);
    const h = Math.max(host.clientHeight, 2);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  /** Rebuild the scene from the parts (after import, split, merge or delete). */
  setParts(parts: StudioPart[], refit = true): void {
    for (const it of this.items) {
      this.root.remove(it.mesh);
      it.mesh.material.dispose();
      (it.edges?.material as THREE.Material | undefined)?.dispose();
    }
    // Outlines of parts that are gone are freed; the rest are reused below.
    const kept = new Set(parts.map((p) => p.geometry));
    for (const it of this.items) {
      if (kept.has(it.part.geometry)) continue;
      this.edgeCache.get(it.part.geometry)?.dispose();
      this.edgeCache.delete(it.part.geometry);
    }
    const total = parts.reduce((n, p) => n + triangleCount(p.geometry), 0);
    const withEdges = total < 250_000;
    this.items = parts.map((part, i) => {
      part.geometry.computeBoundingBox();
      const box = part.geometry.boundingBox as THREE.Box3;
      // The part's real-world look, exactly as Holo Lab will draw it: its own colour when it
      // has one, otherwise a guess from its material text.
      const look = lookFor(
        {
          fileColor: part.color,
          material: part.material,
          name: part.name,
          ...(part.metalness !== undefined ? { metalness: part.metalness } : {}),
          ...(part.roughness !== undefined ? { roughness: part.roughness } : {}),
        },
        i,
      );
      const mesh = new THREE.Mesh(
        part.geometry,
        new THREE.MeshStandardMaterial({ color: look.color, metalness: look.metalness, roughness: look.roughness, side: THREE.DoubleSide }),
      );
      let edges: THREE.LineSegments | null = null;
      if (withEdges) {
        let outline = this.edgeCache.get(part.geometry);
        if (!outline) {
          outline = new THREE.EdgesGeometry(part.geometry, 32);
          this.edgeCache.set(part.geometry, outline);
        }
        edges = new THREE.LineSegments(
          outline,
          new THREE.LineBasicMaterial({ color: new THREE.Color(look.color).multiplyScalar(0.3), transparent: true, opacity: 0.35 }),
        );
        edges.userData.base = (edges.material as THREE.LineBasicMaterial).color.getHex();
        mesh.add(edges);
      }
      this.root.add(mesh);
      return { part, mesh, edges, centre: box.getCenter(new THREE.Vector3()), half: box.getSize(new THREE.Vector3()).multiplyScalar(0.5) };
    });
    this.relayout();
    if (refit) this.fit();
    this.paint();
  }

  /** A part's geometry was changed in place (the Turn buttons): its cached outline is stale. */
  forget(parts: StudioPart[]): void {
    for (const p of parts) {
      this.edgeCache.get(p.geometry)?.dispose();
      this.edgeCache.delete(p.geometry);
    }
  }

  /** Recompute the explode layout (after an axis or anchor change). */
  relayout(): void {
    this.layout = this.items.length
      ? explodeLayout(
          this.items.map((it) => ({
            centre: it.centre,
            half: it.half,
            axis: it.part.axis ? new THREE.Vector3(...it.part.axis) : null,
            anchor: it.part.anchor,
          })),
        )
      : null;
    this.dirty = true;
  }

  setExplode(t: number): void {
    this.explode = THREE.MathUtils.clamp(t, 0, 1);
    if (this.follow) this.aim();
  }

  private letGo(): void {
    this.follow = false;
    this.want = null;
  }

  /** Work out the camera target and distance that frame the model at the current explode setting. */
  private aim(): void {
    const box = new THREE.Box3();
    const v = new THREE.Vector3();
    const lay = this.layout;
    this.items.forEach((it, i) => {
      v.copy(it.centre);
      const dir = lay?.dirs[i];
      if (dir) v.addScaledVector(dir, (lay?.travel[i] ?? 0) * this.explode);
      box.expandByPoint(v.clone().sub(it.half));
      box.expandByPoint(v.clone().add(it.half));
    });
    if (box.isEmpty()) {
      this.want = { target: new THREE.Vector3(), dist: 1 };
      return;
    }
    const radius = Math.max(box.getSize(v).length() / 2, 0.05);
    const half = (this.camera.fov * Math.PI) / 360;
    const angle = Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect));
    this.want = { target: box.getCenter(new THREE.Vector3()), dist: (radius / Math.sin(angle)) * 1.02 };
  }

  setSelection(uids: Iterable<number>): void {
    this.selected = new Set(uids);
    this.paint();
  }

  private paint(): void {
    for (const it of this.items) {
      const on = this.selected.has(it.part.uid);
      it.mesh.material.emissive.setHex(on ? AMBER : 0x000000);
      it.mesh.material.emissiveIntensity = on ? 0.55 : 0;
      it.mesh.material.opacity = 1;
      if (it.edges) (it.edges.material as THREE.LineBasicMaterial).color.setHex(on ? AMBER : (it.edges.userData.base as number));
    }
    this.dirty = true;
  }

  /** Frame the model (and keep framing it as the explode slider moves). */
  fit(): void {
    this.follow = true;
    this.aim();
    this.dirty = true;
  }

  private frame(): void {
    if (this.want) {
      const dir = this.camera.position.clone().sub(this.controls.target);
      const dist = dir.length();
      const nextDist = dist + (this.want.dist - dist) * 0.2;
      this.controls.target.lerp(this.want.target, 0.2);
      this.camera.position.copy(this.controls.target).addScaledVector(dir.normalize(), nextDist);
      if (Math.abs(nextDist - this.want.dist) < 1e-4 && this.controls.target.distanceTo(this.want.target) < 1e-4) this.want = null;
      this.dirty = true;
    }
    this.controls.update();
    const next = this.shown + (this.explode - this.shown) * 0.18;
    if (Math.abs(next - this.shown) > 1e-4) {
      this.shown = next;
      this.dirty = true;
    } else if (this.shown !== this.explode) {
      this.shown = this.explode;
      this.dirty = true;
    }
    if (!this.dirty) return;
    this.dirty = false;
    const lay = this.layout;
    let arrowOn = false;
    this.items.forEach((it, i) => {
      const dir = lay?.dirs[i];
      const travel = lay?.travel[i] ?? 0;
      if (dir) it.mesh.position.copy(dir).multiplyScalar(travel * this.shown);
      if (dir && !arrowOn && this.selected.has(it.part.uid) && this.selected.size === 1 && !it.part.anchor) {
        arrowOn = true;
        this.arrow.position.copy(it.centre).add(it.mesh.position);
        this.arrow.setDirection(dir);
        const len = Math.max(it.half.length() * 1.6, 0.06);
        this.arrow.setLength(len, len * 0.28, len * 0.14);
      }
    });
    this.arrow.visible = arrowOn;
    this.renderer.render(this.scene, this.camera);
  }

  /** A small JPEG of the current view, for the library shelf. */
  async snapshot(size = 320): Promise<Blob | null> {
    if (this.want) {
      // Jump straight to the framed view so the picture is not taken mid-move.
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      this.controls.target.copy(this.want.target);
      this.camera.position.copy(this.want.target).addScaledVector(dir, this.want.dist);
      this.want = null;
    }
    this.dirty = true;
    this.frame();
    const src = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = size;
    out.height = size;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    const side = Math.min(src.width, src.height);
    ctx.drawImage(src, (src.width - side) / 2, (src.height - side) / 2, side, side, 0, 0, size, size);
    return new Promise((resolve) => out.toBlob((b) => resolve(b), 'image/jpeg', 0.85));
  }
}
