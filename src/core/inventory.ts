// Inventory: a curved holographic shelf above the left palm (or docked at the bottom of
// the view). Three tabs: Models · Parts (spares that fit this model) · Removed.
import * as THREE from 'three';
import { PALETTE } from '../config';
import type { GestureEngine, GestureEvents } from '../gestures/engine';
import { knowsModel, listLazyModels, listModels } from '../models';
import type { ModelDef } from '../models/types';
import type { Side } from '../types';
import type { Assembly, PartInstance } from './assembly';
import type { AudioFx } from './audio';
import { damp } from './filters';
import type { Grabber } from './grabber';
import { glowLine, setGlow } from './materials';
import type { World } from './scene';
import { TextSprite } from './text';

export type InventoryTab = 'models' | 'parts' | 'removed';
const TABS: InventoryTab[] = ['models', 'parts', 'removed'];

export interface InventoryHost {
  readonly world: World;
  readonly gestures: GestureEngine;
  readonly grabber: Grabber;
  readonly audio: AudioFx;
  readonly assembly: Assembly | null;
  zWeight(side: Side): number;
  exec(name: string, arg?: string): void;
  toast(text: string, tone?: 'info' | 'warn'): void;
}

interface Item {
  /** 'more' is the last card on a full shelf: it turns to the next page. */
  type: 'model' | 'spare' | 'removed' | 'more';
  id: string;
  node: THREE.Group;
  /** The small picture on the card: a line drawing, or the library's preview image. */
  mini: THREE.Object3D & { material: THREE.LineBasicMaterial | THREE.SpriteMaterial | THREE.MeshStandardMaterial };
  label: TextSprite;
  part?: PartInstance;
  hover: number;
}

const ITEM_SIZE = 0.03; // radius a miniature is scaled to
const HIT = 0.05;
const DOCK = new THREE.Vector3(0, -0.15, 0.3);
const edgeCache = new Map<string, THREE.BufferGeometry>();
const v = new THREE.Vector3();
const w = new THREE.Vector3();

// Keyed by the definition itself, so a re-imported model with the same id gets a fresh outline.
const modelEdgeCache = new WeakMap<ModelDef, THREE.BufferGeometry>();
let placeholder: THREE.BufferGeometry | null = null;

/** The shelf picture for a library model that has not been downloaded yet: a plain crate. */
function placeholderEdges(): THREE.BufferGeometry {
  if (!placeholder) {
    const box = new THREE.BoxGeometry(1, 1, 1);
    placeholder = new THREE.EdgesGeometry(box);
    box.dispose();
  }
  return placeholder;
}

const thumbs = new Map<string, THREE.Texture>();

/** The preview picture for a library model, loaded once and shared. */
function thumbTexture(url: string): THREE.Texture {
  let t = thumbs.get(url);
  if (!t) {
    t = new THREE.TextureLoader().load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    thumbs.set(url, t);
  }
  return t;
}

let chevrons: THREE.BufferGeometry | null = null;

/** The picture on the "more" card: two arrowheads pointing right. */
function moreEdges(): THREE.BufferGeometry {
  if (!chevrons) {
    const pts: number[] = [];
    for (const x of [-0.45, 0.15]) pts.push(x, 0.6, 0, x + 0.5, 0, 0, x + 0.5, 0, 0, x, -0.6, 0);
    chevrons = new THREE.BufferGeometry();
    chevrons.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  }
  return chevrons;
}

/** Cards on one shelf page. A longer list is split into pages with a "more" card at the end. */
const PER_PAGE = 8;

function modelEdges(def: ModelDef): THREE.BufferGeometry {
  const cached = modelEdgeCache.get(def);
  if (cached) return cached;
  const pts: number[] = [];
  for (const p of def.parts) {
    const g = p.geometry();
    const e = new THREE.EdgesGeometry(g, 30);
    const pos = e.getAttribute('position');
    for (let i = 0; i < pos.count; i++) pts.push(pos.getX(i) + p.position[0], pos.getY(i) + p.position[1], pos.getZ(i) + p.position[2]);
    g.dispose();
    e.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  modelEdgeCache.set(def, geo);
  return geo;
}

function spareEdges(def: { id: string; geometry(): THREE.BufferGeometry }, modelId: string): THREE.BufferGeometry {
  const key = `spare:${modelId}:${def.id}`;
  const cached = edgeCache.get(key);
  if (cached) return cached;
  const g = def.geometry();
  const e = new THREE.EdgesGeometry(g, 24);
  g.dispose();
  edgeCache.set(key, e);
  return e;
}

export class Inventory {
  readonly group = new THREE.Group();
  /** Where the shelf sits when it is not riding on the left hand. */
  readonly dockPosition = DOCK.clone();
  tab: InventoryTab = 'models';
  private want = false;
  private anchored: 'hand' | 'dock' = 'dock';
  private openness = 0;
  private items: Item[] = [];
  private tabs: TextSprite[] = [];
  private shelfLine: THREE.Line;
  private itemGroup = new THREE.Group();
  private dirty = true;
  private wrapPage = false;
  private page: Record<InventoryTab, number> = { models: 0, parts: 0, removed: 0 };
  private spin = 0;

  constructor(private host: InventoryHost) {
    TABS.forEach((_, i) => {
      const s = new TextSprite([''], 0.017, { fontPx: 30, padding: 10, frame: true, background: 'rgba(5,8,13,0.6)' });
      s.position.set((i - 1) * 0.125, 0.085, 0);
      this.tabs.push(s);
      this.group.add(s);
    });
    const arc: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const x = (i / 40 - 0.5) * 0.74;
      arc.push(new THREE.Vector3(x, -0.045, -x * x * 0.9));
    }
    this.shelfLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(arc), glowLine(PALETTE.cyan, 0.5));
    this.group.add(this.shelfLine, this.itemGroup);
    this.group.visible = false;
  }

  get isOpen(): boolean {
    return this.want;
  }

  open(anchor: 'hand' | 'dock'): void {
    if (this.want && this.anchored === anchor) return;
    // With nothing loaded the Parts and Removed tabs are empty, so show what can be loaded.
    if (!this.host.assembly && this.tab !== 'models') {
      this.tab = 'models';
      this.page.models = 0;
    }
    this.want = true;
    this.anchored = anchor;
    this.dirty = true;
    if (anchor === 'dock') this.group.position.copy(this.dockPosition);
    this.host.audio.select();
  }

  close(): void {
    this.want = false;
  }

  /** Close only if the shelf was opened by the palm-up gesture. */
  closeIfHand(): void {
    if (this.anchored === 'hand') this.close();
  }

  toggle(): void {
    if (this.want) this.close();
    else this.open('dock');
  }

  /** The MODELS button: open the shelf on the full model list, or close it if that is already showing. */
  toggleModels(): void {
    if (this.want && this.tab === 'models') return this.close();
    this.setTab('models');
    this.open('dock');
  }

  setTab(tab: InventoryTab): void {
    if (tab === this.tab) return;
    this.tab = tab;
    this.dirty = true;
    this.host.audio.tick();
  }

  nextTab(): void {
    this.setTab(TABS[(TABS.indexOf(this.tab) + 1) % TABS.length]!);
  }

  /** Call when parts were added/removed or the model changed. */
  refresh(): void {
    this.dirty = true;
  }

  private rebuild(): void {
    this.dirty = false;
    for (const it of this.items) {
      this.itemGroup.remove(it.node);
      it.label.dispose();
      it.mini.material.dispose();
    }
    this.items = [];
    const a = this.host.assembly;

    // Gather what belongs on this tab first; only the cards on the current page are built.
    const cards: { type: Item['type']; id: string; name: string; edges: () => THREE.BufferGeometry; part?: PartInstance; thumb?: string }[] = [];
    const add = (type: Item['type'], id: string, name: string, edges: () => THREE.BufferGeometry, part?: PartInstance, thumb?: string) =>
      cards.push({ type, id, name, edges, part, thumb });
    const build = (type: Item['type'], id: string, name: string, edges: THREE.BufferGeometry, part?: PartInstance, thumb?: string) => {
      const pivot = new THREE.Group();
      let mini: Item['mini'];
      const picture = thumb ? thumbTexture(thumb) : null;
      if (picture) {
        // A library model that has not been downloaded yet: show its preview picture, in its
        // real colours. The picture's background is the lab's own background colour.
        mini = new THREE.Sprite(new THREE.SpriteMaterial({ map: picture, transparent: true, depthWrite: false }));
        mini.scale.setScalar(ITEM_SIZE * 2.3);
      } else if (part) {
        // A removed part: a small solid copy in the part's own colours.
        const geo = part.mesh.geometry;
        geo.computeBoundingSphere();
        const sphere = geo.boundingSphere as THREE.Sphere;
        const material = part.mesh.material.clone();
        material.opacity = 1;
        material.transparent = false;
        mini = new THREE.Mesh(geo, material);
        const s = ITEM_SIZE / Math.max(sphere.radius, 1e-4);
        mini.scale.setScalar(s);
        mini.position.copy(sphere.center).multiplyScalar(-s);
      } else {
        edges.computeBoundingSphere();
        const sphere = edges.boundingSphere as THREE.Sphere;
        mini = new THREE.LineSegments(edges, glowLine(PALETTE.cyan, 0.5));
        const s = ITEM_SIZE / Math.max(sphere.radius, 1e-4);
        mini.scale.setScalar(s);
        mini.position.copy(sphere.center).multiplyScalar(-s);
      }
      pivot.add(mini);
      const label = new TextSprite([name], 0.011, { fontPx: 28, padding: 6 });
      label.position.set(0, -0.052, 0);
      const node = new THREE.Group();
      node.add(pivot, label);
      this.itemGroup.add(node);
      this.items.push({ type, id, node, mini, label, part, hover: 0 });
    };

    if (this.tab === 'models') {
      for (const def of listModels()) add('model', def.id, def.name, () => modelEdges(def));
      // Library models not used yet: listed by name, drawn as a crate until first picked.
      for (const m of listLazyModels()) add('model', m.id, m.name, placeholderEdges, undefined, m.thumb);
    } else if (this.tab === 'parts' && a) {
      for (const s of a.def.spares) {
        const left = a.spareLeft.get(s.id) ?? 0;
        if (left > 0) add('spare', s.id, left > 1 ? `${s.name} ×${left}` : s.name, () => spareEdges(s, a.def.id));
      }
    } else if (this.tab === 'removed' && a) {
      for (const p of a.removed) add('removed', p.uid, p.name, () => p.edges.geometry, p);
    }

    // One row of cards. A longer list is paged, so nothing ever hangs off the bottom of the view.
    if (cards.length <= PER_PAGE) {
      this.page[this.tab] = 0;
      for (const c of cards) build(c.type, c.id, c.name, c.edges(), c.part, c.thumb);
    } else {
      const size = PER_PAGE - 1;
      const pages = Math.ceil(cards.length / size);
      if (this.wrapPage && this.page[this.tab] >= pages) this.page[this.tab] = 0;
      this.wrapPage = false;
      const page = (this.page[this.tab] = Math.min(this.page[this.tab], pages - 1));
      for (const c of cards.slice(page * size, page * size + size)) build(c.type, c.id, c.name, c.edges(), c.part, c.thumb);
      build('more', 'more', `More ${page + 1}/${pages}`, moreEdges());
    }
    this.items.forEach((it, i) => {
      const x = (i - (this.items.length - 1) / 2) * 0.09;
      it.node.position.set(x, 0, -x * x * 0.9);
    });
    this.shelfLine.visible = true;

    const counts: Record<InventoryTab, number | null> = {
      models: null,
      parts: a ? [...a.spareLeft.values()].reduce((n, c) => n + c, 0) : 0,
      removed: a ? a.removed.length : 0,
    };
    TABS.forEach((t, i) => {
      const active = t === this.tab;
      const n = counts[t];
      this.tabs[i]!.setText([
        { text: `${t.toUpperCase()}${n === null ? '' : ` ${n}`}`, color: active ? '#FFB547' : 'rgba(63,224,255,0.7)', bold: active },
      ]);
    });
  }

  private hit(point: THREE.Vector3, zWeight: number): { tab?: InventoryTab; item?: Item } | null {
    let best: { tab?: InventoryTab; item?: Item } | null = null;
    let bestD = HIT;
    const test = (obj: THREE.Object3D, result: { tab?: InventoryTab; item?: Item }) => {
      obj.getWorldPosition(v).sub(point);
      v.z *= zWeight;
      const d = v.length();
      if (d < bestD) {
        bestD = d;
        best = result;
      }
    };
    this.tabs.forEach((t, i) => test(t, { tab: TABS[i]! }));
    for (const it of this.items) test(it.node, { item: it });
    return best;
  }

  private usable(side: Side): boolean {
    return this.want && this.openness > 0.6 && !(this.anchored === 'hand' && side === 'left');
  }

  /** A pinch near the shelf: switch tab, load a model, or take a part. Returns true if handled. */
  onPinchStart(e: GestureEvents['pinchstart']): boolean {
    if (!this.usable(e.side) || this.host.grabber.isHolding(e.side)) return false;
    const h = this.hit(e.hand.f.pinchPoint, this.host.zWeight(e.side));
    if (!h) return false;
    if (h.tab) this.setTab(h.tab);
    else if (h.item) this.activate(h.item, e.side);
    return true;
  }

  /** Point-and-hold on a tab or a model card works like a HUD button. */
  onPointHold(e: GestureEvents['pointhold']): boolean {
    if (!this.usable(e.side)) return false;
    const h = this.hit(e.hand.f.indexTip, this.host.zWeight(e.side));
    if (!h) return false;
    if (h.tab) this.setTab(h.tab);
    else if (h.item?.type === 'model' || h.item?.type === 'more') this.activate(h.item, e.side);
    return true;
  }

  private activate(item: Item, side: Side): void {
    const { assembly: a, grabber } = this.host;
    if (item.type === 'more') {
      this.page[this.tab]++; // rebuild wraps it back to the first page after the last
      this.wrapPage = true;
      this.dirty = true;
      return;
    }
    if (item.type === 'model') {
      if (knowsModel(item.id)) this.host.exec('load', item.id);
      return;
    }
    if (!a) return;
    if (item.type === 'spare') {
      const part = a.spawnSpare(item.id);
      if (!part) {
        this.host.toast('None left', 'warn');
        return;
      }
      grabber.begin(side, part, null);
    } else if (item.part) {
      grabber.begin(side, item.part, a.savePart(item.part));
    }
    this.dirty = true;
  }

  /** For the mouse: world depth of the shelf element under a ray, or null. */
  pickDepth(ray: THREE.Ray): number | null {
    if (!this.want || this.openness < 0.6) return null;
    let best: number | null = null;
    let bestD = 0.04;
    const test = (obj: THREE.Object3D) => {
      obj.getWorldPosition(v);
      const d = ray.distanceToPoint(v);
      if (d < bestD) {
        bestD = d;
        best = v.z;
      }
    };
    this.tabs.forEach(test);
    for (const it of this.items) test(it.node);
    return best;
  }

  update(dt: number, camera: THREE.Camera): void {
    this.openness = damp(this.openness, this.want ? 1 : 0, 12, dt);
    this.group.visible = this.openness > 0.02;
    if (!this.group.visible) return;
    if (this.dirty) this.rebuild();

    const { gestures } = this.host;
    if (this.anchored === 'hand') {
      const left = gestures.hands.left;
      if (left.present) {
        v.copy(left.f.palm);
        v.y += 0.15;
        this.group.position.lerp(v, 1 - Math.exp(-10 * dt));
      }
    }
    // Face the viewer (yaw only) and unfold.
    camera.getWorldPosition(w);
    this.group.rotation.set(0, Math.atan2(w.x - this.group.position.x, w.z - this.group.position.z), 0);
    this.group.scale.set(this.openness, Math.max(this.openness * this.openness, 0.001), this.openness);

    this.spin += dt * 0.7;
    let hot: Item | null = null;
    for (const side of ['left', 'right'] as const) {
      const hand = gestures.hands[side];
      if (!hand.present || !this.usable(side) || this.host.grabber.isHolding(side)) continue;
      const h = this.hit(hand.pointing ? hand.f.indexTip : hand.f.pinchPoint, this.host.zWeight(side));
      if (h?.item) hot = h.item;
    }
    for (const it of this.items) {
      it.hover = damp(it.hover, it === hot ? 1 : 0, 14, dt);
      it.node.children[0]!.rotation.y = this.spin;
      it.node.children[0]!.scale.setScalar(1 + it.hover * 0.35);
      const m = it.mini.material;
      if (m instanceof THREE.MeshStandardMaterial) setGlow(m, it.hover);
      else if (m instanceof THREE.SpriteMaterial) m.color.setHex(it.hover > 0.5 ? 0xffe2b0 : PALETTE.white);
      else m.color.setHex(it.hover > 0.5 ? PALETTE.amber : PALETTE.cyan);
    }
  }
}
