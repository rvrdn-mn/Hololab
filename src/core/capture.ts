// Snapshot (PNG), 10-second recording (MediaRecorder) and file downloads.

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const stamp = (): string => new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);

/** Save the canvas as a PNG. Call right after rendering a frame (the buffer is not preserved). */
export function snapshot(canvas: HTMLCanvasElement): void {
  canvas.toBlob((blob) => {
    if (blob) download(blob, `hololab-${stamp()}.png`);
  }, 'image/png');
}

export class Recorder {
  private rec: MediaRecorder | null = null;

  get recording(): boolean {
    return this.rec !== null;
  }

  /** Record the canvas for `ms` milliseconds, then download the clip. Returns false if unsupported. */
  start(canvas: HTMLCanvasElement, ms: number, onDone: () => void): boolean {
    if (this.rec || typeof MediaRecorder === 'undefined' || !canvas.captureStream) return false;
    const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    if (!type) return false;
    const stream = canvas.captureStream(60);
    const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 12_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      this.rec = null;
      download(new Blob(chunks, { type }), `hololab-${stamp()}.${type.includes('mp4') ? 'mp4' : 'webm'}`);
      onDone();
    };
    rec.start();
    this.rec = rec;
    setTimeout(() => rec.state !== 'inactive' && rec.stop(), ms);
    return true;
  }

  stop(): void {
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
  }
}
