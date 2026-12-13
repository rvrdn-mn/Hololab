// Hand-frame relay (Phase 3): a tiny WebSocket fan-out. The tracking page (role=mac) sends
// binary hand frames and JSON app events; every other client in the room receives them.
// It runs inside Vite (see vite.config.ts) or standalone: `npm run relay`.
import { createServer, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';

const PATH = '/relay';

/** Anything that emits Node's HTTP `upgrade` event (http, https or Vite's dev server). */
export interface UpgradeSource {
  on(event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
}

export function attachRelay(server: UpgradeSource): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, Set<WebSocket>>();

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== PATH && !url.pathname.endsWith(PATH)) return; // leave Vite's own HMR socket alone
    wss.handleUpgrade(req, socket, head, (ws) => {
      const room = url.searchParams.get('room') ?? 'lab';
      let peers = rooms.get(room);
      if (!peers) rooms.set(room, (peers = new Set()));
      peers.add(ws);
      ws.on('message', (data, isBinary) => {
        if (!isBinary) {
          // Clock probe: answer pings directly so each client can measure its offset to the relay.
          const text = data.toString();
          if (text.startsWith('{"type":"ping"')) {
            const msg = JSON.parse(text) as { id: number };
            ws.send(JSON.stringify({ type: 'pong', id: msg.id, server: Date.now() }));
            return;
          }
        }
        for (const peer of peers) {
          // Drop frames for slow clients instead of queueing them: late hand data is useless.
          if (peer !== ws && peer.readyState === peer.OPEN && (!isBinary || peer.bufferedAmount < 8192)) {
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
