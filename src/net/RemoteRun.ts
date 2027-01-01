import { PERKS, SPIT, WEAPON_ORDER, WEAPONS, type CharacterId, type PerkId, type WeaponId } from "../config/gameConfig";
import { Simulation, type Bullet, type GameEvent, type Zombie } from "../sim/Simulation";
import { Survivor, type Controls } from "../sim/Survivor";
import {
  AWAY_MS, PROTOCOL, SNAPSHOT_MS, SOCKET_PATH, zombieFrom,
  type Action, type BulletRow, type ClientMessage, type ServerMessage, type Snapshot, type SurvivorRow, type ZombieRow
} from "./protocol";

/** Everything is shown this far in the past, so there is always a next state to move towards. */
const DELAY_MS = SNAPSHOT_MS * 2.4;
const INPUT_MS = 33;
/** Further from the server's position than this, the player is moved there at once. */
const TELEPORT = 160;
/** The server sends 20 messages a second, so this long without one means the connection is dead. */
const SILENCE_MS = 4000;
const RETRY_MS = 1000;
/** A try that gets no answer for this long is given up. */
const TRY_MS = 5000;
const PERK_IDS = Object.keys(PERKS) as PerkId[];

export interface RemoteHandlers {
  onReady: () => void;
  /** The connection is lost, but the player may get it back. */
  onLost: () => void;
  /** The connection is back. `isSame` is false when the old place was gone, so the player starts again. */
  onBack: (isSame: boolean) => void;
  /** The game is not available, or the connection was lost. */
  onEnd: (reason: string) => void;
}

/** Where the game server is. Empty in the settings means the same address as this page. */
function socketAddress(): string {
  const configured = import.meta.env.VITE_SERVER_URL as string | undefined;
  const base = new URL(configured || window.location.href);
  base.protocol = base.protocol === "https:" || base.protocol === "wss:" ? "wss:" : "ws:";
  return new URL(SOCKET_PATH, base).href;
}

/**
 * An online game. The server decides everything. This keeps a copy of it in `sim`, which is drawn like any
 * other game. Only the player's own movement is calculated here first, so it never feels late.
 */
export class RemoteRun {
  readonly sim = new Simulation(() => false, Math.random, undefined, "arena", { hasPlayer: false });
  private socket!: WebSocket;
  private id = 0;
  /** The code of this game, for invite links. */
  room: string | undefined;
  private key: string | undefined;
  /** When the connection was lost, or null while it works. */
  private lostAt: number | null = null;
  private isSamePlace = true;
  private heardAt = performance.now();
  private updatedAt = performance.now();
  private timer = 0;
  private hasEnded = false;
  private isReady = false;
  private snapshots: Snapshot[] = [];
  private previous: Snapshot | null = null;
  private clock = 0;
  private life = -1;
  private readonly people = new Map<number, Survivor>();
  private readonly zombies = new Map<number, Zombie>();
  private readonly bullets = new Map<number, Bullet>();
  private seq = 0;
  private inputLeftMs = 0;
  /** Where the player was here when each input was sent. */
  private history: { seq: number; x: number; y: number }[] = [];
  /** The server hears about a new weapon a little later, so ignore its old answer meanwhile. */
  private weaponHoldMs = 0;
  private choiceHoldMs = 0;

  /** With `room` the player joins that game, otherwise any. */
  constructor(private name: string, private character: CharacterId, room: string | undefined, private readonly handlers: RemoteHandlers) {
    this.room = room;
    this.connect();
  }

  get isLost(): boolean {
    return this.lostAt !== null;
  }

  private connect(): void {
    const socket = new WebSocket(socketAddress());
    this.socket = socket;
    // An old connection can still report things after a new one has started.
    const on = <K extends keyof WebSocketEventMap>(type: K, run: (event: WebSocketEventMap[K]) => void) =>
      socket.addEventListener(type, (event) => {
        if (socket === this.socket && !this.hasEnded) run(event);
      });
    on("open", () => this.send({
      t: "join", version: PROTOCOL, name: this.name, character: this.character, room: this.room, key: this.key
    }));
    on("message", ({ data }) => {
      this.heardAt = performance.now();
      this.receive(JSON.parse(String(data)) as ServerMessage);
    });
    on("close", () => this.lose());
  }

  /** Tries to connect again for as long as the server keeps the place. */
  private lose(): void {
    if (!this.isReady) return this.end("The online game is not available right now.");
    const now = performance.now();
    if (this.lostAt === null) {
      this.lostAt = now;
      this.handlers.onLost();
    }
    if (now - this.lostAt > AWAY_MS) return this.end("The connection to the game was lost.");
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.connect();
      this.timer = window.setTimeout(() => this.abandon(), TRY_MS);
    }, RETRY_MS);
  }

  /** Gives up on a connection without waiting for it to close, which can take minutes without a network. */
  private abandon(): void {
    const old = this.socket;
    this.lose();
    old.close(4000);
  }

  close(): void {
    this.hasEnded = true;
    window.clearTimeout(this.timer);
    this.socket.close();
  }

  update(deltaMs: number, controls: Controls): GameEvent[] {
    const { player } = this.sim;
    const now = performance.now();
    // After a break, for example behind another app, messages may be waiting to be read.
    if (now - this.updatedAt > 1000) this.heardAt = now;
    this.updatedAt = now;
    if (this.isLost) return [];
    if (this.isReady && now - this.heardAt > SILENCE_MS) {
      this.abandon();
      return [];
    }
    this.clock += deltaMs;
    this.weaponHoldMs = Math.max(0, this.weaponHoldMs - deltaMs);
    this.choiceHoldMs = Math.max(0, this.choiceHoldMs - deltaMs);
    const events = this.advance();

    player.controls = controls;
    if (player.isAlive) this.sim.move(player, deltaMs);
    events.push(...this.sim.takeEvents());
    this.inputLeftMs -= deltaMs;
    if (this.inputLeftMs <= 0) {
      this.inputLeftMs = Math.max(0, this.inputLeftMs + INPUT_MS);
      this.seq += 1;
      this.history.push({ seq: this.seq, x: player.x, y: player.y });
      if (this.history.length > 90) this.history.shift();
      this.send({ t: "input", seq: this.seq, x: controls.moveX, y: controls.moveY, angle: player.angle, fire: controls.fire });
    }
    return events;
  }

  dash(x: number, y: number): void {
    // Shown at once. If the server disagrees, the player slides back.
    this.sim.dash(x, y);
    this.act({ a: "dash", x, y });
  }

  jump(): void {
    this.sim.jump();
    this.act({ a: "jump" });
  }

  reload(): void {
    this.act({ a: "reload" });
  }

  selectWeapon(id: WeaponId): void {
    this.sim.selectWeapon(id);
    this.weaponHoldMs = 400;
    this.act({ a: "weapon", id });
  }

  cycleWeapon(step: 1 | -1): void {
    const count = WEAPON_ORDER.length;
    this.selectWeapon(WEAPON_ORDER[(WEAPON_ORDER.indexOf(this.sim.weapon) + step + count) % count]);
  }

  choosePerk(id: PerkId): boolean {
    if (!this.sim.perkChoices.includes(id)) return false;
    this.sim.player.perkChoices = [];
    this.choiceHoldMs = 400;
    this.act({ a: "perk", id });
    return true;
  }

  respawn(name: string, character: CharacterId): void {
    [this.name, this.character] = [name, character];
    this.send({ t: "respawn", name, character });
  }

  private act(act: Action): void {
    this.send({ t: "act", act });
  }

  private send(message: ClientMessage): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private end(reason: string): void {
    if (this.hasEnded) return;
    this.hasEnded = true;
    window.clearTimeout(this.timer);
    this.handlers.onEnd(reason);
  }

  private receive(message: ServerMessage): void {
    if (message.t === "refused") {
      this.end(message.reason);
      this.socket.close();
    } else if (message.t === "welcome") {
      [this.id, this.room, this.key, this.isSamePlace] = [message.id, message.room, message.key, message.isBack];
      this.snapshots = [];
      this.previous = null;
      this.history = [];
      if (!message.isBack) {
        this.life = -1;
        this.people.clear();
      }
    }
    else if (message.t === "who") {
      const present = new Set(message.list.map(([id]) => id));
      for (const id of this.people.keys()) if (!present.has(id)) this.people.delete(id);
      for (const [id, name, character, isBot] of message.list) {
        const known = this.people.get(id);
        if (known) Object.assign(known, { name, character });
        else this.people.set(id, new Survivor(id, name, character, "arena", null, isBot === 1));
      }
      const me = this.people.get(this.id);
      if (me) this.sim.player = me;
    } else this.accept(message);
  }

  private accept(snapshot: Snapshot): void {
    if (this.snapshots.length > 40) this.snapshots = [];
    this.snapshots.push(snapshot);
    const wanted = snapshot.time - DELAY_MS;
    // Follows the server's clock gently, or jumps when it is far off, for example after the page was hidden.
    if (!this.isReady || this.isLost || Math.abs(wanted - this.clock) > 350) this.clock = wanted;
    else this.clock += (wanted - this.clock) * 0.06;
    this.applyOwn(snapshot);
    if (!this.people.has(this.id)) return;
    if (this.isLost) {
      this.lostAt = null;
      window.clearTimeout(this.timer);
      this.handlers.onBack(this.isSamePlace);
    }
    if (this.isReady) return;
    this.isReady = true;
    this.handlers.onReady();
  }

  /** The player's own state is used right away, not in the past like everything else. */
  private applyOwn({ own, survivors }: Snapshot): void {
    const me = this.people.get(this.id);
    const row = survivors.find(([id]) => id === this.id);
    if (!me || !row) return;
    const [, x, y, , health, maxHealth, orbs, weapon, , , , invulnerableMs, shieldMs] = row;
    const isNewLife = own.life !== this.life;
    if (isNewLife) {
      me.reset(x, y);
      this.life = own.life;
      this.history = [];
    }
    me.setOrbs(orbs);
    Object.assign(me, { health, maxHealth, invulnerableMs, shieldMs });
    if (this.weaponHoldMs === 0) me.weapon = WEAPON_ORDER[weapon];
    own.ammo.forEach(([ammo, size, reloading], i) => me.magazines[WEAPON_ORDER[i]].sync(ammo, size, reloading));
    PERK_IDS.forEach((id, i) => (me.perks[id] = own.perks[i]));
    if (this.choiceHoldMs === 0) me.perkChoices = own.choices;
    [me.powerUps.rapidFire, me.powerUps.doubleDamage] = own.power;
    const [score, kills, combo, bestCombo, comboLeftMs, elapsedMs] = own.score;
    Object.assign(me.score, { score, kills, combo, bestCombo, comboLeftMs, elapsedMs });

    const then = this.history.find(({ seq }) => seq === own.ack);
    if (!then) return;
    this.history = this.history.filter(({ seq }) => seq >= own.ack);
    const errorX = x - then.x;
    const errorY = y - then.y;
    const error = Math.hypot(errorX, errorY);
    // While moving, a small difference is only the delay.
    const share = error > TELEPORT ? 1 : error > 14 || !me.moving ? 0.15 : 0;
    if (share === 0) return;
    me.x += errorX * share;
    me.y += errorY * share;
    for (const entry of this.history) {
      entry.x += errorX * share;
      entry.y += errorY * share;
    }
  }

  /** Moves the shown time forward and returns the events that happened up to it. */
  private advance(): GameEvent[] {
    const events: GameEvent[] = [];
    while (this.snapshots.length > 0 && (!this.previous || this.snapshots[0].time <= this.clock)) {
      this.previous = this.snapshots.shift()!;
      for (const event of this.previous.events) {
        const own = "by" in event && event.by === this.id;
        // These were already shown when the key was pressed.
        if (own && ["dash", "jump", "land", "switch"].includes(event.type)) continue;
        if ("zombie" in event) events.push({ ...event, zombie: zombieFrom(event.zombie) } as GameEvent);
        else events.push(event);
      }
    }
    if (this.previous) this.show(this.previous, this.snapshots[0] ?? this.previous);
    return events;
  }

  /** Puts everything between two states. */
  private show(from: Snapshot, to: Snapshot): void {
    const span = to.time - from.time;
    const share = span > 0 ? Math.min(1, Math.max(0, (this.clock - from.time) / span)) : 0;
    const mix = (a: number, b: number) => a + (b - a) * share;
    const mixAngle = (a: number, b: number) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * share;
    const { sim } = this;

    const nextSurvivors = new Map(to.survivors.map((row) => [row[0], row]));
    sim.survivors = [];
    for (const row of from.survivors) {
      const survivor = this.people.get(row[0]);
      if (!survivor) continue;
      sim.survivors.push(survivor);
      if (survivor.id === this.id) continue;
      const next: SurvivorRow = nextSurvivors.get(row[0]) ?? row;
      // A new life starts somewhere else.
      const isSame = Math.hypot(next[1] - row[1], next[2] - row[2]) < TELEPORT;
      survivor.x = isSame ? mix(row[1], next[1]) : row[1];
      survivor.y = isSame ? mix(row[2], next[2]) : row[2];
      survivor.angle = mixAngle(row[3], next[3]);
      survivor.setOrbs(row[6]);
      [survivor.health, survivor.maxHealth] = [row[4], row[5]];
      survivor.weapon = WEAPON_ORDER[row[7]];
      survivor.moving = row[8] === 1;
      survivor.jumpMs = row[9] > 0 && next[9] < row[9] ? mix(row[9], next[9]) : row[9];
      [survivor.dashMs, survivor.invulnerableMs, survivor.shieldMs] = [row[10], row[11], row[12]];
    }

    const nextZombies = new Map(to.zombies.map((row) => [row[0], row]));
    sim.zombies = from.zombies.map((row) => {
      const next: ZombieRow = nextZombies.get(row[0]) ?? row;
      const zombie = this.zombies.get(row[0]) ?? zombieFrom(row);
      this.zombies.set(row[0], zombie);
      const timer = (i: number) => (next[i] < row[i] ? mix(row[i], next[i]) : row[i]);
      return Object.assign(zombie, zombieFrom(row), {
        x: mix(row[2], next[2]), y: mix(row[3], next[3]), angle: mixAngle(row[4], next[4]),
        windupMs: timer(7), swingMs: timer(8), chargeMs: timer(9)
      });
    });
    const shownZombies = new Set(from.zombies.map(([id]) => id));
    for (const id of this.zombies.keys()) if (!shownZombies.has(id)) this.zombies.delete(id);

    // Shots fly straight, so they can be moved past the last known place.
    const passedMs = this.clock - from.time;
    sim.bullets = from.bullets.map((row) => this.moveBullet(row, passedMs));
    const shownBullets = new Set(from.bullets.map(([id]) => id));
    for (const id of this.bullets.keys()) if (!shownBullets.has(id)) this.bullets.delete(id);

    sim.spits = from.spits.map(([x, y, angle]) => {
      const step = (SPIT.speed * passedMs) / 1000;
      return { x: x + Math.cos(angle) * step, y: y + Math.sin(angle) * step, angle, lifeMs: 1 };
    });
    sim.pickups = from.pickups.map(([id, kind, x, y, lifeMs]) => ({ id, kind, x, y, lifeMs }));
    const nextOrbs = new Map(to.orbs.map((row) => [row[0], row]));
    sim.orbs = from.orbs.map((row) => {
      const next = nextOrbs.get(row[0]) ?? row;
      return { id: row[0], x: mix(row[1], next[1]), y: mix(row[2], next[2]), value: row[3], lifeMs: row[4] };
    });
  }

  private moveBullet([id, by, weapon, x, y, angle, height, travelled]: BulletRow, passedMs: number): Bullet {
    const type = WEAPON_ORDER[weapon];
    const { bulletSpeed: speed } = WEAPONS[type];
    const step = (speed * Math.min(passedMs, SNAPSHOT_MS * 1.5)) / 1000;
    // The same object each time, because the view remembers where each shot started.
    const bullet = this.bullets.get(id) ?? {
      id, by, weapon: type, x, y, angle, speed, damage: 0, height, lifeMs: 1, travelled, targetsLeft: 1, hitIds: []
    };
    this.bullets.set(id, bullet);
    bullet.x = x + Math.cos(angle) * step;
    bullet.y = y + Math.sin(angle) * step;
    bullet.travelled = travelled + step;
    return bullet;
  }
}
