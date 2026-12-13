// Hand-frame relay (Phase 3): a tiny WebSocket fan-out. The tracking page (role=mac) sends
// binary hand frames and JSON app events; every other client in the room receives them.
// It runs inside Vite (see vite.config.ts) or standalone: `npm run relay`.
//
// Hand frames describe a person's hands live, so the relay only talks to Holo Lab pages served
// from this computer or the local network: other websites open in the same browser, and
// addresses that are not local (DNS rebinding), are turned away before the socket opens.
import { createServer, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';

const PATH = '/relay';
/** A hand frame is well under 2 KB and a state message under 4 KB. */
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_ROOMS = 16;
const MAX_PEERS_PER_ROOM = 8;
const ROOM_NAME = /^[A-Za-z0-9_-]{1,32}$/;

/** Anything that emits Node's HTTP `upgrade` event (http, https or Vite's dev server). */
export interface UpgradeSource {
  on(event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
}

/** localhost, a private network address (IPv4 or IPv6) or a .local name. */
export function isLocalHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  if (h.includes(':')) return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h) || h.startsWith('::ffff:127.');
  return false;
}

const hostnameOf = (hostHeader: string | undefined): string | null => {
  if (!hostHeader) return null;
  try {
    return new URL(`http://${hostHeader}`).hostname;
  } catch {
    return null;
  }
};

/**
 * May this upgrade request join the relay? The Host must be a local address, and a browser's
 * Origin (if any) must be the same machine. Programs that are not browsers send no Origin.
 */
export function relayRequestAllowed(req: Pick<IncomingMessage, 'headers'>): boolean {
  const host = hostnameOf(req.headers.host);
  if (!host || !isLocalHostname(host)) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    const o = new URL(origin);
    if (o.protocol !== 'http:' && o.protocol !== 'https:') return false;
    // Same machine name (the port may differ: the standalone relay runs beside the dev server).
    return o.hostname.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function refuse(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

export function attachRelay(server: UpgradeSource): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const rooms = new Map<string, Set<WebSocket>>();

  server.on('upgrade', (req, socket, head) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return;
    }
    if (url.pathname !== PATH && !url.pathname.endsWith(PATH)) return; // leave Vite's own HMR socket alone
    if (!relayRequestAllowed(req)) return refuse(socket, '403 Forbidden');
    const room = url.searchParams.get('room') ?? 'lab';
    if (!ROOM_NAME.test(room)) return refuse(socket, '400 Bad Request');
    const existing = rooms.get(room);
    if ((!existing && rooms.size >= MAX_ROOMS) || (existing && existing.size >= MAX_PEERS_PER_ROOM)) {
      return refuse(socket, '503 Service Unavailable');
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      let peers = rooms.get(room);
      if (!peers) rooms.set(room, (peers = new Set()));
      peers.add(ws);
      ws.on('error', () => ws.terminate());
      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          // Clock probe: answer pings directly so each client can measure its offset to the relay.
          const text = data.toString();
          if (text.startsWith('{"type":"ping"')) {
            try {
              const id = (JSON.parse(text) as { id?: unknown }).id;
              if (typeof id === 'number' && Number.isFinite(id)) ws.send(JSON.stringify({ type: 'pong', id, server: Date.now() }));
            } catch {
              /* malformed probe: ignore it */
            }
            return;
          }
        }
        for (const peer of peers) {
          // Drop frames for slow clients instead of queueing them: late hand data is useless.
          if (peer !== ws && peer.readyState === peer.OPEN && peer.bufferedAmount < (isBinary ? 8192 : 256 * 1024)) {
            peer.send(data, { binary: isBinary });
          }
        }
      });
      ws.on('close', () => {
        peers.delete(ws);
        if (!peers.size) rooms.delete(room);
      });
    });
  });
  return wss;
}

// Standalone mode.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT ?? 8787);
  const server = createServer((_req, res) => res.writeHead(200).end('Holo Lab relay\n'));
  attachRelay(server);
  server.listen(port, () => console.log(`[relay] ws://localhost:${port}${PATH}`));
}
