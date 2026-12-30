import { describe, expect, it } from "vitest";
import { Room, ROOM_SIZE, type Client } from "../../server/Room";
import { ARENA } from "../../src/config/gameConfig";
import { cleanName, NAME_LENGTH, parseClientMessage, type ServerMessage, type Snapshot, type WhoRow } from "../../src/net/protocol";

class FakeClient implements Client {
  id = 0;
  who: WhoRow[] = [];
  last: Snapshot | null = null;
  bytes = 0;
  readonly events: string[] = [];

  send = (text: string): void => {
    this.bytes += text.length;
    const message = JSON.parse(text) as ServerMessage;
    if (message.t === "welcome") this.id = message.id;
    if (message.t === "who") this.who = message.list;
    if (message.t !== "state") return;
    this.last = message;
    this.events.push(...message.events.map(({ type }) => type));
  };

  get me() {
    return this.last!.survivors.find(([id]) => id === this.id)!;
  }
}

const parse = (value: unknown) => parseClientMessage(JSON.stringify(value));
const wait = (room: Room, ms: number) => {
  for (let t = 0; t < ms; t += 25) room.tick(25);
};

describe("messages from browsers", () => {
  it("are limited to what the game allows", () => {
    expect(parse({ t: "input", seq: 1, x: 99, y: -99, angle: 1, fire: "yes" })).toEqual({ t: "input", seq: 1, x: 1, y: -1, angle: 1, fire: false });
    expect(parse({ t: "act", act: { a: "dash", x: 50, y: 0 } })).toEqual({ t: "act", act: { a: "dash", x: 1, y: 0 } });
    expect(parse({ t: "join", version: 1, name: "Zed", character: "dragon" })).toMatchObject({ character: "alan" });
  });

  it.each([
    "", "nonsense", "null", "[]", "5", '{"t":"input"}', '{"t":"input","seq":1,"x":null,"y":0,"angle":0}',
    '{"t":"act"}', '{"t":"act","act":{"a":"weapon","id":"laser"}}', '{"t":"act","act":{"a":"perk","id":"__proto__"}}'
  ])("are ignored when broken: %s", (text) => {
    expect(parseClientMessage(text)).toBeNull();
  });

  it("have clean names", () => {
    expect(cleanName("  Big   Ben  ")).toBe("Big Ben");
    expect(cleanName("a\u202eb\u0000c\n")).toBe("abc");
    expect(cleanName("x".repeat(50))).toHaveLength(NAME_LENGTH);
    for (const empty of ["", "   ", undefined, 5, {}]) expect(cleanName(empty)).toBe("Survivor");
  });
});

describe("an online room", () => {
  it("gives people the places of bots, and fills up again when they leave", () => {
    const room = new Room();
    const clients = Array.from({ length: ROOM_SIZE }, () => new FakeClient());
    clients.slice(0, 3).forEach((client) => room.add(client, "Kim", "nora"));
    const { who } = clients[0];
    expect(who).toHaveLength(ARENA.bots + 1);
    expect(who.filter(([, , , isBot]) => !isBot).map(([, name]) => name)).toEqual(["Kim", "Kim 2", "Kim 3"]);
    clients.slice(3).forEach((client) => room.add(client, "Kim", "nora"));
    expect(clients[0].who).toHaveLength(ROOM_SIZE);
    expect(clients[0].who.some(([, , , isBot]) => isBot)).toBe(false);
    clients.slice(1).forEach((client) => room.remove(client));
    expect(room.size).toBe(1);
    expect(clients[0].who).toHaveLength(ARENA.bots + 1);
  });

  it("moves people at the speed of the rules, whatever they send", () => {
    const room = new Room();
    const client = new FakeClient();
    room.add(client, "Kim", "nora");
    wait(room, 100);
    const [, x, y] = client.me;
    for (let seq = 1; seq <= 40; seq++) {
      for (let i = 0; i < 5; i++) room.handle(client, { t: "input", seq: seq * 10 + i, x: 1, y: 0, angle: 0, fire: false });
      room.tick(25);
    }
    expect(Math.hypot(client.me[1] - x, client.me[2] - y)).toBeLessThan(265);
    expect(client.last!.own.ack).toBeGreaterThan(300);
  });

  it("lets only the dead start again", () => {
    const room = new Room();
    const client = new FakeClient();
    room.add(client, "Kim", "nora");
    wait(room, 100);
    room.handle(client, { t: "respawn", name: "Lee", character: "striker" });
    wait(room, 100);
    expect(client.last!.own.life).toBe(1);
    const inside = room as unknown as { sim: { survivors: { id: number; health: number }[] } };
    inside.sim.survivors.find(({ id }) => id === client.id)!.health = 0;
    room.handle(client, { t: "respawn", name: "Lee", character: "striker" });
    wait(room, 100);
    expect(client.last!.own.life).toBe(2);
    expect(client.me[4]).toBeGreaterThan(0);
    expect(client.who).toContainEqual([client.id, "Lee", "striker", 0]);
  });

  it("sends small messages about 20 times a second", () => {
    const room = new Room();
    const client = new FakeClient();
    room.add(client, "Kim", "nora");
    wait(room, 5000);
    client.bytes = 0;
    client.events.length = 0;
    wait(room, 10_000);
    expect(client.bytes / 10).toBeLessThan(200_000);
    expect(client.last!.time).toBeGreaterThan(14_000);
  });
});
