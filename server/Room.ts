import { randomInt, randomUUID } from "node:crypto";
import { ARENA, PERKS, WEAPON_ORDER, type CharacterId, type PerkId } from "../src/config/gameConfig";
import {
  AWAY_MS, round, roundAngle, SNAPSHOT_MS, weaponIndex, zombieRow,
  type ClientMessage, type SentEvent, type ServerMessage, type WhoRow
} from "../src/net/protocol";
import type { Point } from "../src/sim/geometry";
import { Simulation, type GameEvent } from "../src/sim/Simulation";
import type { Survivor } from "../src/sim/Survivor";

/** People in one room. Bots fill the room up to a smaller number. */
export const ROOM_SIZE = 12;
const FILL_TO = ARENA.bots + 1;
/** Steps longer than this would let things jump through each other. */
const MAX_STEP_MS = 50;
/** Players are told about things this close, a little more than the biggest player can see. */
const NEAR_X = 1250;
const NEAR_Y = 950;
const PERK_IDS = Object.keys(PERKS) as PerkId[];

/** Without news from a player for this long, they stop walking and shooting. */
const QUIET_MS = 700;
/** Someone who lost the connection cannot be hurt this long, but only once in a while. */
const AWAY_SHIELD_MS = 5000;
const AWAY_SHIELD_EVERY_MS = 60_000;
/** No vowels, so a code never spells a word. */
const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";

const newCode = (): string => Array.from({ length: 6 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");

export interface Client {
  send: (message: string) => void;
}

interface Person {
  /** Null while the connection is lost. */
  client: Client | null;
  /** Only this player knows it, and gets their place back with it. */
  key: string;
  quietMs: number;
  shieldWaitMs: number;
  survivor: Survivor;
  ack: number;
  life: number;
  events: GameEvent[];
}

/** One online game. Runs the same rules as a game alone. */
export class Room {
  private readonly people = new Set<Person>();
  private readonly sim: Simulation;
  private time = 0;
  private sinceSnapshot = 0;

  constructor(random: () => number = Math.random, readonly code = newCode()) {
    this.sim = new Simulation((x, y) => this.isSeen(x, y), random, undefined, "arena", { hasPlayer: false, bots: FILL_TO });
  }

  /** Includes people who may still come back. */
  get size(): number {
    return this.people.size;
  }

  add(client: Client, name: string, character: CharacterId): void {
    const bots = this.sim.survivors.filter((survivor) => survivor.isBot);
    // The weakest bot leaves, so the leaderboard hardly changes.
    if (this.sim.survivors.length >= FILL_TO && bots.length > 0) {
      this.sim.removeSurvivor(bots.reduce((least, bot) => (bot.orbs < least.orbs ? bot : least)));
    }
    const survivor = this.sim.addPerson(this.uniqueName(name), character);
    const person: Person = { client, key: randomUUID(), quietMs: 0, shieldWaitMs: 0, survivor, ack: 0, life: 1, events: [] };
    this.people.add(person);
    this.send(client, { t: "welcome", id: survivor.id, room: this.code, key: person.key, isBack: false });
    this.announce();
  }

  /** Gives someone their place back. Returns false if it is gone. */
  resume(client: Client, key: string): boolean {
    const person = [...this.people].find((each) => each.key === key);
    if (!person) return false;
    // The server may not have noticed yet that the old connection is dead.
    person.client = client;
    person.quietMs = 0;
    person.events = [];
    this.send(client, { t: "welcome", id: person.survivor.id, room: this.code, key, isBack: true });
    this.announce();
    return true;
  }

  /** The connection of this client was lost. Their survivor waits for them. */
  lose(client: Client): void {
    const person = this.find(client);
    if (!person) return;
    person.client = null;
    person.quietMs = 0;
    const { survivor } = person;
    Object.assign(survivor.controls, { moveX: 0, moveY: 0, fire: false });
    if (!survivor.isAlive || person.shieldWaitMs > 0) return;
    person.shieldWaitMs = AWAY_SHIELD_EVERY_MS;
    survivor.shieldMs = Math.max(survivor.shieldMs, AWAY_SHIELD_MS);
    survivor.invulnerableMs = Math.max(survivor.invulnerableMs, AWAY_SHIELD_MS);
  }

  /** This client left on purpose. */
  remove(client: Client): void {
    const person = this.find(client);
    if (person) this.drop(person);
  }

  private find(client: Client): Person | undefined {
    return [...this.people].find((person) => person.client === client);
  }

  private drop(person: Person): void {
    this.people.delete(person);
    this.sim.removeSurvivor(person.survivor);
    if (this.sim.survivors.length < FILL_TO) this.sim.addBot();
    this.announce();
  }

  handle(client: Client, message: ClientMessage): void {
    const person = this.find(client);
    if (!person) return;
    const { sim } = this;
    const { survivor } = person;
    if (message.t === "input") {
      if (message.seq <= person.ack) return;
      person.ack = message.seq;
      person.quietMs = 0;
      survivor.controls.moveX = message.x;
      survivor.controls.moveY = message.y;
      survivor.controls.fire = message.fire;
      this.aim(survivor, message.angle);
    } else if (message.t === "respawn") {
      if (survivor.isAlive) return;
      survivor.name = this.uniqueName(message.name, survivor);
      survivor.character = message.character;
      sim.enter(survivor);
      person.life += 1;
      this.announce();
    } else if (message.t === "act") {
      const { act } = message;
      if (act.a === "dash") {
        // Messages travel at uneven speed, so a dash at the right moment can seem a little early here.
        if (survivor.dashCooldownMs < 150) survivor.dashCooldownMs = 0;
        sim.dash(act.x, act.y, survivor);
      }
      else if (act.a === "jump") sim.jump(survivor);
      else if (act.a === "reload") sim.reload(survivor);
      else if (act.a === "weapon") sim.selectWeapon(act.id, survivor);
      else sim.choosePerk(act.id, survivor);
    }
  }

  /** Advances the game, and tells everyone about it often enough. */
  tick(elapsedMs: number): void {
    // After a pause of the whole server the rest is skipped instead of rushed.
    let left = Math.min(elapsedMs, 250);
    while (left > 0) {
      const step = Math.min(left, MAX_STEP_MS);
      left -= step;
      this.time += step;
      // The aim is a point, so it has to move along with its owner.
      for (const person of this.people) {
        const { survivor } = person;
        person.shieldWaitMs -= step;
        person.quietMs += step;
        // For example when a phone shows another app.
        if (person.quietMs > QUIET_MS) Object.assign(survivor.controls, { moveX: 0, moveY: 0, fire: false });
        if (!person.client && person.quietMs > AWAY_MS) this.drop(person);
        else this.aim(survivor, survivor.angle);
      }
      const events = this.sim.update(step);
      for (const person of this.people) {
        if (person.client) person.events.push(...events.filter((event) => this.concerns(event, person.survivor)));
      }
    }
    this.sinceSnapshot += elapsedMs;
    if (this.sinceSnapshot < SNAPSHOT_MS - 1) return;
    this.sinceSnapshot = Math.max(0, Math.min(this.sinceSnapshot - SNAPSHOT_MS, SNAPSHOT_MS));
    for (const person of this.people) this.tell(person);
  }

  private aim(survivor: Survivor, angle: number): void {
    survivor.controls.aim = { x: survivor.x + Math.cos(angle) * 200, y: survivor.y + Math.sin(angle) * 200 };
    survivor.angle = angle;
  }

  private isSeen(x: number, y: number): boolean {
    for (const { survivor } of this.people) {
      // Bigger players see further.
      const reach = 1 + (survivor.size - 1) * 0.6;
      if (Math.abs(survivor.x - x) < 680 * reach && Math.abs(survivor.y - y) < 520 * reach) return true;
    }
    return false;
  }

  private isNear(survivor: Survivor, { x, y }: Point): boolean {
    return Math.abs(survivor.x - x) < NEAR_X && Math.abs(survivor.y - y) < NEAR_Y;
  }

  private concerns(event: GameEvent, survivor: Survivor): boolean {
    if (event.type === "died" || event.type === "bossArrived") return true;
    if ("zombie" in event) return this.isNear(survivor, event.zombie);
    if ("x" in event) return this.isNear(survivor, event);
    if (event.type === "shoot") {
      const shooter = this.sim.survivors.find(({ id }) => id === event.by);
      return shooter !== undefined && this.isNear(survivor, shooter);
    }
    return "by" in event && event.by === survivor.id;
  }

  private tell(person: Person): void {
    const { sim } = this;
    const { survivor: me, client, events } = person;
    if (!client) return;
    const near = <T extends Point>(list: readonly T[]) => list.filter((each) => this.isNear(me, each));
    const { score } = me;
    person.events = [];
    this.send(client, {
      t: "state",
      time: Math.round(this.time),
      own: {
        ack: person.ack,
        life: person.life,
        ammo: WEAPON_ORDER.map((id) => {
          const { ammo, size, reloading } = me.magazines[id];
          return [ammo, size, reloading];
        }),
        perks: PERK_IDS.map((id) => me.perks[id]),
        choices: me.perkChoices,
        power: [Math.round(me.powerUps.rapidFire), Math.round(me.powerUps.doubleDamage)],
        score: [score.score, score.kills, score.combo, score.bestCombo, Math.round(score.comboLeftMs), Math.round(score.elapsedMs)]
      },
      survivors: sim.survivors.map((s) => [
        s.id, round(s.x), round(s.y), roundAngle(s.angle), s.health, s.maxHealth, s.orbs, weaponIndex(s.weapon), s.moving ? 1 : 0,
        Math.round(s.jumpMs), Math.round(s.dashMs), Math.round(s.invulnerableMs), Math.round(s.shieldMs)
      ]),
      zombies: near(sim.zombies).map(zombieRow),
      bullets: near(sim.bullets).map((b) => [
        b.id, b.by, weaponIndex(b.weapon), round(b.x), round(b.y), roundAngle(b.angle), round(b.height), round(b.travelled)
      ]),
      spits: near(sim.spits).map((s) => [round(s.x), round(s.y), roundAngle(s.angle)]),
      pickups: near(sim.pickups).map((p) => [p.id, p.kind, round(p.x), round(p.y), Math.round(p.lifeMs)]),
      orbs: near(sim.orbs).map((o) => [o.id, round(o.x), round(o.y), o.value, Math.round(o.lifeMs)]),
      events: events.map((event): SentEvent => ("zombie" in event ? { ...event, zombie: zombieRow(event.zombie) } : event))
    });
  }

  /** Tells everyone who is in the room. */
  private announce(): void {
    const list = this.sim.survivors.map(({ id, name, character, isBot }): WhoRow => [id, name, character, isBot ? 1 : 0]);
    for (const { client } of this.people) if (client) this.send(client, { t: "who", list });
  }

  private uniqueName(name: string, self?: Survivor): string {
    const taken = new Set(this.sim.survivors.filter((other) => other !== self).map((other) => other.name));
    if (!taken.has(name)) return name;
    for (let i = 2; ; i++) if (!taken.has(`${name} ${i}`)) return `${name} ${i}`;
  }

  private send(client: Client, message: ServerMessage): void {
    client.send(JSON.stringify(message));
  }
}
