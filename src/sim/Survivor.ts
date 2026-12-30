import {
  ARENA, CHARACTER_ORDER, PERKS, PLAYER, WEAPON_ORDER, WEAPONS,
  type CharacterId, type GameMode, type PerkId, type WeaponId
} from "../config/gameConfig";
import type { Brain } from "./bots";
import type { Point } from "./geometry";
import { growthAt, levelFor } from "./growth";
import { Magazine } from "./Magazine";
import type { PerkRanks } from "./perks";
import { ScoreSystem } from "./ScoreSystem";

/** What a survivor wants to do this frame. */
export interface Controls {
  /** -1 to 1 on each axis. */
  moveX: number;
  moveY: number;
  aim: Point;
  fire: boolean;
}

/** Someone fighting the zombies: the player, a computer rival or another online player. */
export class Survivor implements Point {
  x = 0;
  y = 0;
  health: number = PLAYER.maxHealth;
  maxHealth: number = PLAYER.maxHealth;
  /** Grows with the level in Arena. */
  radius: number = PLAYER.radius;
  /** 1 is the normal size. */
  size = 1;
  /** Always 0 in Endless. */
  orbs = 0;
  level = 1;
  angle = 0;
  moving = false;
  invulnerableMs = 0;
  /** Protects from rivals after appearing, until the first shot. */
  shieldMs = 0;
  dashMs = 0;
  dashCooldownMs = 0;
  /** Time left in the air. */
  jumpMs = 0;
  jumpCooldownMs = 0;

  weapon: WeaponId = "pistol";
  magazines = newMagazines();
  perks: PerkRanks = noPerks();
  /** Perks waiting for a choice. Empty when there is nothing to choose. */
  perkChoices: PerkId[] = [];
  /** Choices still to come after this one. */
  perksOwed = 0;
  /** Time left on each power-up. */
  powerUps = { rapidFire: 0, doubleDamage: 0 };
  score: ScoreSystem;

  /** Time until a dead rival returns. */
  respawnMs = 0;
  /** Who hurt this survivor last, for bots that want revenge. */
  lastHitBy = 0;
  bestLevel = 1;
  switchMs = 0;
  regenMs = 0;
  dashX = 0;
  dashY = 0;
  /** Set once a jump is high enough to clear barricades, until landing. */
  overBarricades = false;
  controls: Controls = { moveX: 0, moveY: 0, aim: { x: 1, y: 0 }, fire: false };

  constructor(
    readonly id: number,
    public name: string,
    public character: CharacterId = CHARACTER_ORDER[0],
    private readonly mode: GameMode = "endless",
    /** Only computer rivals have one. */
    readonly brain: Brain | null = null,
    readonly isBot = brain !== null
  ) {
    this.score = new ScoreSystem(mode);
  }

  get isAlive(): boolean {
    return this.health > 0;
  }

  /** The magazine of the weapon in hand. */
  get magazine(): Magazine {
    return this.magazines[this.weapon];
  }

  /** Orbs a dash costs. Always 0 outside Arena. */
  get dashCost(): number {
    if (this.mode !== "arena") return 0;
    const cost = ARENA.dashCost + this.level - 1;
    return Math.max(1, Math.round(cost * (1 - this.perks.dash * PERKS.dash.amount)));
  }

  /** Starts a new life with nothing but the first weapon. */
  reset(x: number, y: number): void {
    Object.assign(this, {
      x, y, health: PLAYER.maxHealth, maxHealth: PLAYER.maxHealth, radius: PLAYER.radius, size: 1, orbs: 0, level: 1,
      moving: false, invulnerableMs: 0, shieldMs: 0, dashMs: 0, dashCooldownMs: 0, jumpMs: 0, jumpCooldownMs: 0,
      weapon: "pistol", magazines: newMagazines(), perks: noPerks(), perkChoices: [], perksOwed: 0,
      powerUps: { rapidFire: 0, doubleDamage: 0 }, score: new ScoreSystem(this.mode),
      respawnMs: 0, lastHitBy: 0, bestLevel: 1, switchMs: 0, regenMs: 0, overBarricades: false
    });
  }

  /** Changes the size, health and level to match the orbs held. Losing orbs shrinks the survivor again. */
  setOrbs(orbs: number): void {
    this.orbs = orbs;
    const level = levelFor(orbs);
    if (level === this.level) return;
    const growth = growthAt(level);
    // Health keeps its share of the maximum, so shrinking and growing again cannot be used to heal.
    const maxHealth = this.maxHealth + growth.extraHealth - growthAt(this.level).extraHealth;
    this.health = Math.max(1, Math.round((this.health * maxHealth) / this.maxHealth));
    this.maxHealth = maxHealth;
    this.level = level;
    this.size = growth.size;
    this.radius = PLAYER.radius * growth.size;
  }

  heal(amount: number): void {
    this.health = Math.min(this.maxHealth, this.health + amount);
  }
}

function newMagazines(): Record<WeaponId, Magazine> {
  return Object.fromEntries(
    WEAPON_ORDER.map((id) => {
      const { magazineSize, reloadMs, fireIntervalMs } = WEAPONS[id];
      return [id, new Magazine(magazineSize, reloadMs, fireIntervalMs)];
    })
  ) as Record<WeaponId, Magazine>;
}

const noPerks = (): PerkRanks =>
  ({ damage: 0, fireRate: 0, reload: 0, magazine: 0, health: 0, regen: 0, speed: 0, dash: 0 });
