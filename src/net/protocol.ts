import {
  CHARACTER_ORDER, PERKS, WEAPON_ORDER, ZOMBIES,
  type CharacterId, type PerkId, type PickupKind, type WeaponId, type ZombieKind
} from "../config/gameConfig";
import type { GameEvent, Zombie } from "../sim/Simulation";
import { isRude } from "./names";

/** Raise this when messages change, so old pages are told to reload. */
export const PROTOCOL = 2;
export const SOCKET_PATH = "/ws";
export const NAME_LENGTH = 14;
/** Someone whose connection is lost keeps their place this long. */
export const AWAY_MS = 30_000;
/** How often the server sends the state of the game. */
export const SNAPSHOT_MS = 50;

const ZOMBIE_KINDS = Object.keys(ZOMBIES) as ZombieKind[];
const PERK_IDS = Object.keys(PERKS) as PerkId[];

export type Action =
  | { a: "dash"; x: number; y: number }
  | { a: "jump" }
  | { a: "reload" }
  | { a: "weapon"; id: WeaponId }
  | { a: "perk"; id: PerkId };

export type ClientMessage =
  /** With `room` the player joins that game, and with `key` takes their old place in it again. */
  | { t: "join"; version: number; name: string; character: CharacterId; room?: string; key?: string }
  | { t: "input"; seq: number; x: number; y: number; angle: number; fire: boolean }
  | { t: "act"; act: Action }
  | { t: "respawn"; name: string; character: CharacterId };

/** id, name, character, 1 for a bot */
export type WhoRow = [number, string, CharacterId, 0 | 1];
/** id, x, y, angle, health, max health, orbs, weapon, moving, jumpMs, dashMs, invulnerableMs, shieldMs */
export type SurvivorRow = [number, number, number, number, number, number, number, number, 0 | 1, number, number, number, number];
/** id, kind, x, y, angle, health, max health, windupMs, swingMs, chargeMs, stunMs, flashMs, 1 for a volley */
export type ZombieRow = [number, number, number, number, number, number, number, number, number, number, number, number, 0 | 1];
/** id, by, weapon, x, y, angle, height, travelled */
export type BulletRow = [number, number, number, number, number, number, number, number];
/** x, y, angle */
export type SpitRow = [number, number, number];
/** id, kind, x, y, lifeMs */
export type PickupRow = [number, PickupKind, number, number, number];
/** id, x, y, value, lifeMs */
export type OrbRow = [number, number, number, number, number];
/** Same as GameEvent, but with a row in place of the zombie. */
export type SentEvent = Exclude<GameEvent, { zombie: Zombie }> | (Omit<Extract<GameEvent, { zombie: Zombie }>, "zombie"> & { zombie: ZombieRow });

/** Details only the player at this screen needs. */
export interface OwnState {
  ack: number;
  /** Changes with every new life. */
  life: number;
  ammo: [number, number, boolean][];
  perks: number[];
  choices: PerkId[];
  power: [number, number];
  /** points, kills, combo, best combo, combo time left, time alive */
  score: [number, number, number, number, number, number];
}

export interface Snapshot {
  t: "state";
  time: number;
  own: OwnState;
  survivors: SurvivorRow[];
  zombies: ZombieRow[];
  bullets: BulletRow[];
  spits: SpitRow[];
  pickups: PickupRow[];
  orbs: OrbRow[];
  events: SentEvent[];
}

export type ServerMessage =
  /** `isBack` is true for someone who got their old place again. */
  | { t: "welcome"; id: number; room: string; key: string; isBack: boolean }
  | { t: "refused"; reason: string }
  | { t: "who"; list: WhoRow[] }
  | Snapshot;

export const round = (value: number): number => Math.round(value * 10) / 10;
export const roundAngle = (value: number): number => Math.round(value * 1000) / 1000;

export const zombieRow = (z: Zombie): ZombieRow => [
  z.id, ZOMBIE_KINDS.indexOf(z.kind), round(z.x), round(z.y), roundAngle(z.angle), Math.ceil(z.health), z.maxHealth,
  Math.round(z.windupMs), Math.round(z.swingMs), Math.round(z.chargeMs), Math.round(z.stunMs), Math.round(z.flashMs),
  z.attack === "volley" ? 1 : 0
];

export function zombieFrom([id, kind, x, y, angle, health, maxHealth, windupMs, swingMs, chargeMs, stunMs, flashMs, volley]: ZombieRow): Zombie {
  const name = ZOMBIE_KINDS[kind];
  return {
    id, kind: name, stats: ZOMBIES[name], x, y, angle, health, maxHealth, windupMs, swingMs, chargeMs, stunMs, flashMs,
    attack: volley ? "volley" : "charge", speed: 0, target: null, attackMs: 0, restMs: 0
  };
}

export const weaponIndex = (id: WeaponId): number => WEAPON_ORDER.indexOf(id);

/** The code of a game in an invite link, or undefined. */
export function roomCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[B-Z]{6}$/.test(value) ? value : undefined;
}

/** Removes anything that could break the layout, and rude names. An empty name gets a default. */
export function cleanName(value: unknown): string {
  const text = typeof value === "string" ? value : "";
  // Control characters, and marks that change the direction or stack on other letters.
  const plain = text.normalize("NFKC").replace(/[\p{C}\p{M}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").trim();
  const name = [...plain].slice(0, NAME_LENGTH).join("").trim();
  return name && !isRude(name) ? name : "Survivor";
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** Checks a message from a browser. Anything unexpected gives null, because players can send whatever they like. */
export function parseClientMessage(text: string): ClientMessage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const m = raw as Record<string, unknown>;
  const character = CHARACTER_ORDER.find((id) => id === m.character) ?? CHARACTER_ORDER[0];
  if (m.t === "join") {
    const key = typeof m.key === "string" && m.key.length <= 64 ? m.key : undefined;
    return { t: "join", version: isNumber(m.version) ? m.version : 0, name: cleanName(m.name), character, room: roomCode(m.room), key };
  }
  if (m.t === "respawn") return { t: "respawn", name: cleanName(m.name), character };
  const axis = (value: number) => Math.max(-1, Math.min(1, value));
  if (m.t === "input") {
    if (!isNumber(m.seq) || !isNumber(m.x) || !isNumber(m.y) || !isNumber(m.angle)) return null;
    return { t: "input", seq: m.seq, x: axis(m.x), y: axis(m.y), angle: m.angle, fire: m.fire === true };
  }
  if (m.t !== "act" || typeof m.act !== "object" || m.act === null) return null;
  const act = m.act as Record<string, unknown>;
  if (act.a === "jump" || act.a === "reload") return { t: "act", act: { a: act.a } };
  if (act.a === "dash" && isNumber(act.x) && isNumber(act.y)) return { t: "act", act: { a: "dash", x: axis(act.x), y: axis(act.y) } };
  const weapon = WEAPON_ORDER.find((id) => id === act.id);
  if (act.a === "weapon" && weapon) return { t: "act", act: { a: "weapon", id: weapon } };
  const perk = PERK_IDS.find((id) => id === act.id);
  if (act.a === "perk" && perk) return { t: "act", act: { a: "perk", id: perk } };
  return null;
}
