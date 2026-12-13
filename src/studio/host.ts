// Where the Studio is running. Inside Holo Lab's own site it can save files normally.
// Opened as a hosted page on claude.ai, the frame blocks ordinary downloads and folder
// access, so files go through the host's save prompt instead, bundled as one .zip.

interface HostDownloads {
  save(req: { filename: string; data: string | Blob | ArrayBuffer | ArrayBufferView }): Promise<{ status: string }>;
}
interface HostClaude {
  use(name: 'downloads'): Promise<HostDownloads | null>;
}

const claude = (window as unknown as { claude?: HostClaude }).claude;

/** True when the page is a hosted copy rather than part of the Holo Lab site. */
export const hosted = typeof claude?.use === 'function';

let downloads: Promise<HostDownloads | null> | null = null;

/** Save a file through the host. Returns 'saved', 'declined' or 'unavailable'. */
export async function hostSave(filename: string, data: string | Uint8Array | Blob): Promise<'saved' | 'declined' | 'unavailable'> {
  if (!claude) return 'unavailable';
  downloads ??= claude.use('downloads').catch(() => null);
  const d = await downloads;
  if (!d) return 'unavailable';
  try {
    await d.save({ filename, data: data instanceof Uint8Array ? new Blob([data as BlobPart]) : data });
    return 'saved';
  } catch (err) {
    return (err as { code?: string } | null)?.code === 'declined' ? 'declined' : 'unavailable';
  }
}

// ───────────────────────── a minimal .zip writer (stored, no compression) ─────────────────────────

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = (CRC[(c ^ (data[i] as number)) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files: { path: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.path);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, f.data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, f.data.length, true);
    dir.setUint32(24, f.data.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const dirSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  const out = new Uint8Array(offset + dirSize + 22);
  let at = 0;
  for (const c of [...chunks, ...central, new Uint8Array(end.buffer)]) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
