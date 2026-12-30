import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { parseClientMessage, PROTOCOL, SOCKET_PATH } from "../src/net/protocol";
import { Room, ROOM_SIZE, type Client } from "./Room";

/** Serves the built game and runs the online games. Start it with `npm start`. */
const PORT = Number(process.env.PORT) || 8080;
const FILES = resolve(process.env.FILES ?? "dist");
const TICK_MS = 25;
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 10;
const MAX_PER_ADDRESS = Number(process.env.MAX_PER_ADDRESS) || 8;
const JOIN_WITHIN_MS = 8000;
const PING_MS = 15_000;
/** A page sends about 35 messages a second. */
const MAX_MESSAGES_PER_SECOND = 90;
/** Slower connections are dropped, so messages do not pile up in memory. */
const MAX_WAITING_BYTES = 1_000_000;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".glb": "model/gltf-binary", ".json": "application/json", ".md": "text/plain; charset=utf-8", ".png": "image/png"
};

function serveFile(request: IncomingMessage, response: ServerResponse): void {
  const refuse = (code: number) => response.writeHead(code).end();
  if (request.method !== "GET" && request.method !== "HEAD") return void refuse(405);
  let path: string;
  try {
    path = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
  } catch {
    return void refuse(400);
  }
  if (path.includes("\0")) return void refuse(400);
  const file = resolve(join(FILES, path.endsWith("/") ? `${path}index.html` : path));
  // Never leaves the folder with the built game.
  if (!file.startsWith(FILES + sep) || !existsSync(file) || !statSync(file).isFile()) return void refuse(404);
  // Built files have a hash in their name, so they never change.
  const isFixed = /-[\w-]{8}\.(js|css)$/.test(file);
  response.writeHead(200, {
    "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
    "Content-Length": statSync(file).size,
    "Cache-Control": isFixed ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff"
  });
  if (request.method === "HEAD") response.end();
  else createReadStream(file).on("error", () => response.destroy()).pipe(response);
}

const rooms = new Set<Room>();
const perAddress = new Map<string, number>();
const server = createServer(serveFile);
const sockets = new WebSocketServer({ server, path: SOCKET_PATH, maxPayload: 1024 });

function findRoom(): Room | null {
  // The fullest room with space, so people meet each other.
  const open = [...rooms].filter((room) => room.size < ROOM_SIZE).sort((a, b) => b.size - a.size);
  if (open[0]) return open[0];
  if (rooms.size >= MAX_ROOMS) return null;
  const room = new Room();
  rooms.add(room);
  return room;
}

/** Hosts put a proxy in front of the server, which adds the real address at the end of this list. */
function addressOf(request: IncomingMessage): string {
  const forwarded = process.env.TRUST_PROXY ? String(request.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim() : "";
  return forwarded || (request.socket.remoteAddress ?? "");
}

sockets.on("connection", (socket: WebSocket, request) => {
  const address = addressOf(request);
  const count = (perAddress.get(address) ?? 0) + 1;
  perAddress.set(address, count);
  let room: Room | null = null;
  let messages = 0;
  let isAlive = true;
  const client: Client = {
    send: (message) => {
      if (socket.bufferedAmount > MAX_WAITING_BYTES) socket.terminate();
      else if (socket.readyState === socket.OPEN) socket.send(message);
    }
  };
  const refuse = (reason: string) => {
    client.send(JSON.stringify({ t: "refused", reason }));
    socket.close();
  };
  const joinTimer = setTimeout(() => socket.terminate(), JOIN_WITHIN_MS);
  const second = setInterval(() => (messages = 0), 1000);
  const ping = setInterval(() => {
    if (!isAlive) return socket.terminate();
    isAlive = false;
    socket.ping();
  }, PING_MS);

  socket.on("pong", () => (isAlive = true));
  socket.on("error", () => socket.terminate());
  socket.on("message", (data) => {
    if (++messages > MAX_MESSAGES_PER_SECOND) return socket.terminate();
    const message = parseClientMessage(data.toString());
    if (!message) return;
    if (message.t !== "join") return room?.handle(client, message);
    if (room) return;
    if (message.version !== PROTOCOL) return refuse("The game was updated. Reload the page to play.");
    room = findRoom();
    if (!room) return refuse("All online games are full. Try again in a moment.");
    clearTimeout(joinTimer);
    room.add(client, message.name, message.character);
  });
  socket.on("close", () => {
    clearTimeout(joinTimer);
    clearInterval(second);
    clearInterval(ping);
    const left = (perAddress.get(address) ?? 1) - 1;
    if (left > 0) perAddress.set(address, left);
    else perAddress.delete(address);
    if (!room) return;
    room.remove(client);
    if (room.size === 0) rooms.delete(room);
  });
  if (count > MAX_PER_ADDRESS) refuse("Too many players from this network.");
});

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  for (const room of rooms) {
    try {
      room.tick(now - last);
    } catch (error) {
      // One broken game must not end the others.
      console.error(error);
    }
  }
  last = now;
}, TICK_MS);

server.listen(PORT, () => console.log(`The game is running at http://localhost:${PORT}`));
