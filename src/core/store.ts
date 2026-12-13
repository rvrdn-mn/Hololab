// localStorage that never throws (private windows, sandboxed pages, quota).
export const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`hololab.${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(`hololab.${key}`, value);
    } catch {
      /* not persisted */
    }
  },
  getJSON<T>(key: string): T | null {
    const raw = store.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  },
  setJSON(key: string, value: unknown): void {
    store.set(key, JSON.stringify(value));
  },
};
