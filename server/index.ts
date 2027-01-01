import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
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

/** A mark that changes with the content, so browsers only download what is new. */
const tags = new Map<string, string>();
function tagOf(file: string): string {
  const key = `${file} ${statSync(file).mtimeMs}`;
  let tag = tags.get(key);
  if (!tag) tags.set(key, (tag = createHash("sha1").update(readFileSync(file)).digest("base64url").slice(0, 16)));
  return tag;
}

/** The build leaves smaller versions next to the files. */
function pickEncoding(file: string, accepted: string): { path: string; encoding?: string } {
  for (const [encoding, extension] of [["br", ".br"], ["gzip", ".gz"]]) {
    if (new RegExp(`\\b${encoding}\\b`).test(accepted) && existsSync(file + extension)) return { path: file + extension, encoding };
  }
  return { path: file };
}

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
  const { path: sent, encoding } = pickEncoding(file, String(request.headers["accept-encoding"] ?? ""));
  // "W/" because some proxies change the compression on the way.
  const tag = `W/"${tagOf(file)}"`;
  const isKnown = String(request.headers["if-none-match"] ?? "").includes(tagOf(file));
  response.writeHead(isKnown ? 304 : 200, {
    ...(isKnown ? {} : { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Content-Length": statSync(sent).size }),
    ...(encoding && !isKnown ? { "Content-Encoding": encoding } : {}),
    ETag: tag,
    Vary: "Accept-Encoding",
    "Cache-Control": isFixed ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff"
  });
  if (request.method === "HEAD" || isKnown) response.end();
  else createReadStream(sent).on("error", () => response.destroy()).pipe(response);
}

const rooms = new Set<Room>();
const perAddress = new Map<string, number>();
const server = createServer(serveFile);
const sockets = new WebSocketServer({
  server, path: SOCKET_PATH, maxPayload: 1024,
  // States of the game look alike, so even the fastest compression makes them several times smaller.
  perMessageDeflate: { threshold: 256, zlibDeflateOptions: { level: 1, memLevel: 7 }, clientNoContextTakeover: true }
});

/** What browsers report when a page is closed or the player leaves. Anything else is a lost connection. */
const LEFT_CODES = [1000, 1001, 1005];

/** The game of an invite. When it is over it starts again, so friends with an old link still meet. */
function findRoom(code?: string): Room | string {
  const wanted = code && [...rooms].find((room) => room.code === code);
  if (wanted) return wanted.size < ROOM_SIZE ? wanted : "That game is full. Choose Online in the main menu to join another one.";
  // The fullest room with space, so people meet each other.
  const open = code ? [] : [...rooms].filter((room) => room.size < ROOM_SIZE).sort((a, b) => b.size - a.size);
  if (open[0]) return open[0];
  if (rooms.size >= MAX_ROOMS) return "All online games are full. Try again in a moment.";
  const room = new Room(Math.random, code);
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
    const { key } = message;
    const old = key && [...rooms].find((each) => each.code === message.room);
    if (old && old.resume(client, key)) {
      clearTimeout(joinTimer);
      room = old;
      return;
    }
    const found = findRoom(message.room);
    if (typeof found === "string") return refuse(found);
    clearTimeout(joinTimer);
    room = found;
    room.add(client, message.name, message.character);
  });
  socket.on("close", (code) => {
    clearTimeout(joinTimer);
    clearInterval(second);
    clearInterval(ping);
    const left = (perAddress.get(address) ?? 1) - 1;
    if (left > 0) perAddress.set(address, left);
    else perAddress.delete(address);
    if (LEFT_CODES.includes(code)) room?.remove(client);
    else room?.lose(client);
  });
  if (count > MAX_PER_ADDRESS) refuse("Too many players from this network.");
});

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  for (const room of rooms) {
    if (room.size === 0) rooms.delete(room);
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
