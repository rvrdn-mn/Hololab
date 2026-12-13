// Model registry: the three built-in models, anything imported at runtime, and the library.
//
// Library models are listed by name only until one is asked for: its geometry is fetched
// and built on first use, so a library of fifty models costs nothing at start-up.
import { drone } from './drone';
import { engine } from './engine';
import type { ModelDef } from './types';
import { watch } from './watch';

const registry = new Map<string, ModelDef>([
  [engine.id, engine],
  [drone.id, drone],
  [watch.id, watch],
]);

/** A model that is known about but not loaded yet. */
export interface LazyModel {
  id: string;
  name: string;
  parts: number;
  triangles: number;
  /** Address of a small preview picture, when the library has one. */
  thumb?: string;
  load(): Promise<ModelDef>;
}

const lazy = new Map<string, LazyModel>();
const loading = new Map<string, Promise<ModelDef | undefined>>();

export const getModel = (id: string): ModelDef | undefined => registry.get(id);
/** Models that are ready to show. */
export const listModels = (): ModelDef[] => [...registry.values()];
export const registerModel = (def: ModelDef): void => {
  registry.set(def.id, def);
  lazy.delete(def.id);
};

/** Models listed in the library that have not been loaded yet. */
export const listLazyModels = (): LazyModel[] => [...lazy.values()];
export const registerLazyModel = (model: LazyModel): void => {
  if (!registry.has(model.id)) lazy.set(model.id, model);
};
/** Is this id something loadModel can show, now or after a download? */
export const knowsModel = (id: string): boolean => registry.has(id) || lazy.has(id);

/**
 * The model with this id, loading it first if it is a library model that has not been used
 * yet. Two requests for the same model share one download. Resolves undefined when the id is
 * unknown or the download failed (a later call tries again).
 */
export function ensureModel(id: string): Promise<ModelDef | undefined> {
  const ready = registry.get(id);
  if (ready) return Promise.resolve(ready);
  const pending = loading.get(id);
  if (pending) return pending;
  const entry = lazy.get(id);
  if (!entry) return Promise.resolve(undefined);
  const job = entry
    .load()
    .then((def) => {
      registerModel({ ...def, id });
      return registry.get(id);
    })
    .catch((err: unknown) => {
      console.warn(`[hololab] model "${id}" could not be loaded`, err);
      return undefined;
    })
    .finally(() => loading.delete(id));
  loading.set(id, job);
  return job;
}

/** For tests: forget everything except the built-in models. */
export function resetRegistry(): void {
  for (const id of [...registry.keys()]) if (id !== engine.id && id !== drone.id && id !== watch.id) registry.delete(id);
  lazy.clear();
  loading.clear();
}
