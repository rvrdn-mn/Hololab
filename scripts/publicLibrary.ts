// Keeps private models out of a public build.
//
// The Studio marks a model `publishable: false` when its licence does not allow sharing it
// (for example a model downloaded for personal use). Such models are fine on this computer,
// but must never be uploaded with the public site. This removes them from a built copy of
// the library: both the files and the index entry. Anything not explicitly marked
// publishable is treated as private, and so is any folder the index does not mention.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface StripResult {
  kept: string[];
  removed: string[];
}

export function stripPrivateModels(libraryDir: string): StripResult {
  const result: StripResult = { kept: [], removed: [] };
  const indexFile = join(libraryDir, 'index.json');
  if (!existsSync(indexFile)) return result;

  let index: { models?: unknown };
  try {
    index = JSON.parse(readFileSync(indexFile, 'utf8')) as { models?: unknown };
  } catch {
    // An unreadable index cannot vouch for anything: publish no models at all.
    index = { models: [] };
  }
  const entries = Array.isArray(index.models) ? index.models : [];
  const keep = entries.filter((e): e is { id: string; publishable: true } => {
    const m = e as { id?: unknown; publishable?: unknown } | null;
    return !!m && typeof m.id === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(m.id) && m.publishable === true;
  });
  const keepIds = new Set(keep.map((m) => m.id));

  for (const name of readdirSync(libraryDir)) {
    const path = join(libraryDir, name);
    if (!statSync(path).isDirectory()) continue;
    if (keepIds.has(name)) {
      result.kept.push(name);
    } else {
      rmSync(path, { recursive: true, force: true });
      result.removed.push(name);
    }
  }
  // Only list models whose files are really there.
  const models = keep.filter((m) => result.kept.includes(m.id));
  writeFileSync(indexFile, `${JSON.stringify({ ...index, models }, null, 1)}\n`);
  return result;
}
