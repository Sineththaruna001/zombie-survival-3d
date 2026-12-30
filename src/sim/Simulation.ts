import {
  ARENA,
  BOSS,
  BULLET_RADIUS,
  COMBO,
  DASH,
  JUMP,
  EXPLODER,
  ORBS,
  PERK_GRACE_MS,
  PERKS,
  PICKUP_RULES,
  PLAYER,
  SPIT,
  SPITTER,
  WAVES,
  WEAPON_ORDER,
  WEAPON_SWITCH_MS,
  WEAPONS,
  WORLD,
  ZOMBIES,
  type GameMode,
  type Obstacle,
  type PerkId,
  type PickupKind,
  type WeaponId,
  type ZombieKind,
  type ZombieType
} from "../config/gameConfig";
import { getDifficulty, getWaveSize, isBossWave, pickZombieKind, type Difficulty } from "./difficulty";
import { findSpawnPosition, segmentHitsCircle, type Point } from "./geometry";
import { growthAt, levelFor } from "./growth";
import { Magazine } from "./Magazine";
import { Cover, FlowField } from "./obstacles";
import { offerPerks, type PerkRanks } from "./perks";
import { pickPickupKind } from "./pickups";
import { ScoreSystem } from "./ScoreSystem";

export interface Zombie extends Point {
  readonly id: number;
  readonly kind: ZombieKind;
  readonly stats: ZombieType;
  readonly speed: number;
  readonly maxHealth: number;
  health: number;
  angle: number;
  flashMs: number;
  /** Time until the next special attack. */
  attackMs: number;
  /** Time left in the warning before a special attack. The zombie stands still meanwhile. */
  windupMs: number;
  /** What the boss does next. */
  attack: "charge" | "volley";
  chargeMs: number;
  stunMs: number;
  /** Time left in the current swing at the player. */
  swingMs: number;
  /** Time until the next swing. */
  restMs: number;
}

/** Thrown by spitters and the boss. Cover stops it. */
export interface Spit extends Point {
  readonly angle: number;
  lifeMs: number;
}

export interface Bullet extends Point {
  readonly weapon: WeaponId;
  readonly angle: number;
  readonly speed: number;
  readonly damage: number;
  /** How high the player was when firing, from 0 to 1. High shots pass over barricades. */
  readonly height: number;
  lifeMs: number;
  travelled: number;
  targetsLeft: number;
  /** Zombies already hit, so a piercing bullet damages each one only once. */
  readonly hitIds: number[];
}

export interface Pickup extends Point {
  readonly id: number;
  readonly kind: PickupKind;
  lifeMs: number;
}

export interface PlayerState extends Point {
  health: number;
  maxHealth: number;
  /** Grows with the level in Arena. */
  radius: number;
  /** 1 is the normal size. */
  size: number;
  /** Always 0 in Endless. */
  orbs: number;
  level: number;
  angle: number;
  moving: boolean;
  invulnerableMs: number;
  /** Time left in the current dash. */
  dashMs: number;
  dashCooldownMs: number;
  /** Time left in the air. */
  jumpMs: number;
  /** Time left before the next jump. */
  jumpCooldownMs: number;
}

export interface Controls {
  /** Movement direction, each -1, 0 or 1. Positive y is towards the camera. */
  moveX: number;
  moveY: number;
  aim: Point;
  fire: boolean;
}

/** Dropped by zombies in Arena. Collecting them makes the player grow. */
export interface Orb extends Point {
  readonly id: number;
  readonly value: number;
  lifeMs: number;
}

/** Things the view and sound need to react to. */
export type GameEvent =
  | { type: "shoot"; weapon: WeaponId }
  | { type: "switch" }
  | { type: "dash" }
  | { type: "jump" }
  | { type: "land"; x: number; y: number }
  | { type: "pickup"; kind: PickupKind }
  | { type: "waveStart"; wave: number; isBoss: boolean }
  | { type: "waveCleared"; wave: number; choices: PerkId[] }
  | { type: "impact"; x: number; y: number; weapon?: WeaponId }
  | { type: "spit" }
  | { type: "charge" }
  | { type: "explosion"; x: number; y: number }
  | { type: "hit"; x: number; y: number; zombie: Zombie; damage: number; weapon?: WeaponId }
  /** `damage` is 0 when a nuke did it. */
  | { type: "kill"; zombie: Zombie; damage: number; weapon?: WeaponId }
  | { type: "combo"; count: number }
  | { type: "swing" }
  /** `angle` is the direction the hit came in. */
  | { type: "hurt"; x: number; y: number; angle: number }
  | { type: "reload" }
  | { type: "orb" }
  /** Only for a level not reached before in this run. */
  | { type: "levelUp"; level: number }
  | { type: "gameOver"; isRecord: boolean };

/** Part of its walking speed a zombie keeps while swinging. */
const SWING_STEP = 0.6;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** How high the player is, from 0 on the ground to 1 at the top of a jump. */
export function jumpHeight({ jumpMs }: PlayerState): number {
  const left = jumpMs / JUMP.durationMs;
  return 4 * left * (1 - left);
}

/** All game rules for one run. Knows nothing about rendering, input devices or sound. */
export class Simulation {
  readonly player: PlayerState = {
    x: WORLD.width / 2,
    y: WORLD.height / 2,
    health: PLAYER.maxHealth,
    maxHealth: PLAYER.maxHealth,
    radius: PLAYER.radius,
    size: 1,
    orbs: 0,
    level: 1,
    angle: 0,
    moving: false,
    invulnerableMs: 0,
    dashMs: 0,
    dashCooldownMs: 0,
    jumpMs: 0,
    jumpCooldownMs: 0
  };
  weapon: WeaponId = "pistol";
  readonly magazines = Object.fromEntries(
    WEAPON_ORDER.map((id) => {
      const { magazineSize, reloadMs, fireIntervalMs } = WEAPONS[id];
      return [id, new Magazine(magazineSize, reloadMs, fireIntervalMs)];
    })
  ) as Record<WeaponId, Magazine>;
  readonly perks: PerkRanks = {
    damage: 0, fireRate: 0, reload: 0, magazine: 0, health: 0, regen: 0, speed: 0, dash: 0
  };
  /** Perks waiting for a choice. Empty when there is nothing to choose. */
  perkChoices: PerkId[] = [];
  /** Time left on each power-up. */
  readonly powerUps = { rapidFire: 0, doubleDamage: 0 };
  readonly score: ScoreSystem;
  zombies: Zombie[] = [];
  bullets: Bullet[] = [];
  pickups: Pickup[] = [];
  orbs: Orb[] = [];
  spits: Spit[] = [];
  wave = 1;
  /** Zombies of this wave that have not appeared yet, not counting the boss. */
  toSpawn = getWaveSize(1);
  /** Time left in the break between waves. 0 during a wave. */
  breakMs = 0;
  difficulty: Difficulty = getDifficulty(1);
  isOver = false;
  untilSpawnMs: number = WAVES.firstSpawnMs;
  readonly cover: Cover;
  private readonly field: FlowField;
  private readonly bossField: FlowField;
  private bossPending = false;
  private events: GameEvent[] = [{ type: "waveStart", wave: 1, isBoss: false }];
  private nextId = 1;
  private switchMs = 0;
  private regenMs = 0;
  private dashX = 0;
  private dashY = 0;
  /** Set once a jump is high enough to clear barricades, until the player lands. */
  private overBarricades = false;
  private bestLevel = 1;

  constructor(
    private readonly isVisible: (x: number, y: number) => boolean = () => false,
    private readonly random: () => number = Math.random,
    obstacles?: readonly Obstacle[],
    readonly mode: GameMode = "endless"
  ) {
    this.score = new ScoreSystem(mode);
    if (mode === "arena") this.setOrbs(ARENA.startOrbs);
    this.cover = new Cover(obstacles);
    this.field = new FlowField(this.cover, ZOMBIES.brute.radius);
    this.bossField = new FlowField(this.cover, ZOMBIES.boss.radius);
  }

  /** Zombies still to kill in this wave. */
  get remaining(): number {
    return this.zombies.length + this.toSpawn + Number(this.bossPending);
  }

  get boss(): Zombie | undefined {
    return this.zombies.find((zombie) => zombie.kind === "boss");
  }

  /** The magazine of the weapon in hand. */
  get magazine(): Magazine {
    return this.magazines[this.weapon];
  }

  /** Orbs a dash costs. Always 0 outside Arena. */
  get dashCost(): number {
    if (this.mode !== "arena") return 0;
    const cost = ARENA.dashCost + this.player.level - 1;
    return Math.max(1, Math.round(cost * (1 - this.perks.dash * PERKS.dash.amount)));
  }

  get dashCooldownTotalMs(): number {
    if (this.mode === "arena") return ARENA.dashCooldownMs;
    return DASH.cooldownMs * (1 - this.perks.dash * PERKS.dash.amount);
  }

  /** Advances the run and returns what happened. */
  update(deltaMs: number, controls: Controls): GameEvent[] {
    if (!this.isOver) {
      this.score.tick(deltaMs);
      this.updatePlayer(deltaMs, controls);
      this.updateWeapon(deltaMs, controls.fire);
      this.updateBullets(deltaMs);
      this.updatePickups(deltaMs);
      this.updateOrbs(deltaMs);
      this.updateZombies(deltaMs);
      this.updateSpits(deltaMs);
      this.updateWave(deltaMs);
    }
    const events = this.events;
    this.events = [];
    return events;
  }

  reload(): void {
    if (!this.isOver && this.magazine.startReload()) this.events.push({ type: "reload" });
  }

  selectWeapon(id: WeaponId): void {
    if (this.isOver || id === this.weapon) return;
    // An unfinished reload is lost, and starts over when the weapon is taken out again.
    this.magazine.cancelReload();
    this.weapon = id;
    this.switchMs = WEAPON_SWITCH_MS;
    this.events.push({ type: "switch" });
  }

  /** Moves through the weapon slots, wrapping around at the ends. */
  cycleWeapon(step: 1 | -1): void {
    const count = WEAPON_ORDER.length;
    this.selectWeapon(WEAPON_ORDER[(WEAPON_ORDER.indexOf(this.weapon) + step + count) % count]);
  }

  /** Dashes in the movement direction, or straight back from the aim when standing still. */
  dash(moveX: number, moveY: number): void {
    const { player } = this;
    if (this.isOver || player.dashCooldownMs > 0 || player.orbs < this.dashCost) return;
    this.setOrbs(player.orbs - this.dashCost);
    const length = Math.hypot(moveX, moveY);
    this.dashX = length > 0 ? moveX / length : -Math.cos(player.angle);
    this.dashY = length > 0 ? moveY / length : -Math.sin(player.angle);
    player.dashMs = DASH.durationMs;
    player.dashCooldownMs = this.dashCooldownTotalMs;
    this.events.push({ type: "dash" });
  }

  /** Jumps up. The player keeps full control of their movement in the air. */
  jump(): void {
    const { player } = this;
    if (this.isOver || player.jumpCooldownMs > 0) return;
    player.jumpMs = JUMP.durationMs;
    player.jumpCooldownMs = JUMP.durationMs + JUMP.landingMs;
    this.events.push({ type: "jump" });
  }

  /** Takes one of the offered perks. Returns false if it was not on offer. */
  choosePerk(id: PerkId): boolean {
    if (this.isOver || !this.perkChoices.includes(id)) return false;
    this.perkChoices = [];
    this.perks[id] += 1;
    const { player, perks } = this;
    if (id === "health") {
      player.maxHealth += PERKS.health.amount;
      player.health += PERKS.health.amount;
    }
    if (id === "magazine" || id === "reload") {
      for (const weapon of WEAPON_ORDER) {
        const { magazineSize, reloadMs } = WEAPONS[weapon];
        this.magazines[weapon].upgrade(
          Math.round(magazineSize * (1 + perks.magazine * PERKS.magazine.amount)),
          reloadMs * (1 - PERKS.reload.amount) ** perks.reload
        );
      }
    }
    player.invulnerableMs = Math.max(player.invulnerableMs, PERK_GRACE_MS);
    return true;
  }

  addPickup(kind: PickupKind, x: number, y: number): Pickup {
    const pickup = { id: this.nextId++, kind, x, y, lifeMs: PICKUP_RULES.lifetimeMs };
    this.pickups.push(pickup);
    return pickup;
  }

  addZombie(kind: ZombieKind, x: number, y: number): Zombie {
    const stats = ZOMBIES[kind];
    const returns = kind === "boss" ? Math.max(0, this.wave / WAVES.bossEvery - 1) : 0;
    const health = Math.round(
      stats.health * this.difficulty.healthMultiplier * (1 + returns * BOSS.healthPerReturn)
    );
    const zombie: Zombie = {
      id: this.nextId++,
      kind,
      stats,
      x,
      y,
      maxHealth: health,
      health,
      speed: stats.speed * this.difficulty.speedMultiplier * (0.9 + this.random() * 0.2),
      angle: Math.atan2(this.player.y - y, this.player.x - x),
      flashMs: 0,
      // Spitters differ a little, so a group does not fire all at once.
      attackMs: kind === "boss" ? BOSS.cooldownMs / 2 : this.random() * 800,
      windupMs: 0,
      attack: "charge",
      chargeMs: 0,
      stunMs: 0,
      swingMs: 0,
      restMs: 0
    };
    this.zombies.push(zombie);
    return zombie;
  }

  /** Starts a wave right away. */
  startWave(wave: number): void {
    this.wave = wave;
    this.breakMs = 0;
    this.toSpawn = getWaveSize(wave);
    this.bossPending = isBossWave(wave);
    this.difficulty = getDifficulty(wave);
    this.untilSpawnMs = WAVES.firstSpawnMs;
    this.events.push({ type: "waveStart", wave, isBoss: this.bossPending });
  }

  private updateWave(deltaMs: number): void {
    if (this.isOver) return;
    if (this.breakMs > 0) {
      this.breakMs = Math.max(0, this.breakMs - deltaMs);
      if (this.breakMs === 0) this.startWave(this.wave + 1);
    } else if (this.remaining > 0) {
      this.updateSpawning(deltaMs);
    } else {
      this.breakMs = WAVES.breakMs;
      this.spits = [];
      this.perkChoices = offerPerks(this.perks, this.random);
      this.events.push({ type: "waveCleared", wave: this.wave, choices: this.perkChoices });
    }
  }

  private movePlayer(dx: number, dy: number): void {
    const { player } = this;
    // Small steps, so a dash in a slow frame cannot pass through a barricade.
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 10));
    for (let i = 0; i < steps; i++) {
      player.x = clamp(player.x + dx / steps, player.radius, WORLD.width - player.radius);
      player.y = clamp(player.y + dy / steps, player.radius, WORLD.height - player.radius);
      this.cover.pushOut(player, player.radius, this.overBarricades);
    }
  }

  private updateJump(deltaMs: number): void {
    const { player } = this;
    player.jumpCooldownMs = Math.max(0, player.jumpCooldownMs - deltaMs);
    if (player.jumpMs === 0) return;
    player.jumpMs = Math.max(0, player.jumpMs - deltaMs);
    if (jumpHeight(player) >= JUMP.clearHeight) this.overBarricades = true;
    if (player.jumpMs > 0) return;
    this.overBarricades = false;
    // Slides off a barricade when landing on one.
    this.cover.pushOut(player, player.radius);
    this.events.push({ type: "land", x: player.x, y: player.y });
  }

  private updatePlayer(deltaMs: number, { moveX, moveY, aim }: Controls): void {
    const { player, perks } = this;
    this.updateJump(deltaMs);
    player.dashCooldownMs = Math.max(0, player.dashCooldownMs - deltaMs);
    // A dash can end partway through a frame. The rest of the frame is normal movement.
    const dashing = Math.min(deltaMs, player.dashMs);
    player.dashMs -= dashing;
    const dashStep = (DASH.speed * dashing) / 1000;
    this.movePlayer(this.dashX * dashStep, this.dashY * dashStep);

    const length = Math.hypot(moveX, moveY);
    player.moving = length > 0;
    if (length > 0) {
      // Dividing by the length keeps diagonal movement at the same speed.
      const speed = PLAYER.speed * (1 + perks.speed * PERKS.speed.amount) * growthAt(player.level).speed;
      const step = (speed * (deltaMs - dashing)) / 1000 / length;
      this.movePlayer(moveX * step, moveY * step);
    }
    player.angle = Math.atan2(aim.y - player.y, aim.x - player.x);
    player.invulnerableMs = Math.max(0, player.invulnerableMs - deltaMs);

    this.regenMs += deltaMs * perks.regen * PERKS.regen.amount;
    while (this.regenMs >= 1000) {
      this.regenMs -= 1000;
      this.heal(1);
    }
  }

  private heal(amount: number): void {
    const { player } = this;
    player.health = Math.min(player.maxHealth, player.health + amount);
  }

  private updateWeapon(deltaMs: number, fire: boolean): void {
    const { perks, powerUps, player } = this;
    const fireRate =
      (1 + perks.fireRate * PERKS.fireRate.amount) *
      (powerUps.rapidFire > 0 ? PICKUP_RULES.rapidFireMultiplier : 1);
    // Every weapon cools down, so switching away and back cannot skip the wait between shots.
    for (const id of WEAPON_ORDER) {
      if (this.magazines[id].tick(deltaMs, fireRate)) this.events.push({ type: "reload" });
    }
    this.switchMs = Math.max(0, this.switchMs - deltaMs);

    if (fire && this.switchMs === 0 && this.magazine.canFire) {
      this.magazine.consume();
      const weapon = WEAPONS[this.weapon];
      const damage =
        weapon.bulletDamage *
        (1 + perks.damage * PERKS.damage.amount) *
        growthAt(player.level).damage *
        (powerUps.doubleDamage > 0 ? PICKUP_RULES.damageMultiplier : 1);
      for (let i = 0; i < weapon.pellets; i++) {
        // Bullets start at the player's center so zombies pressed against them can be hit.
        this.bullets.push({
          weapon: this.weapon,
          x: player.x,
          y: player.y,
          angle: player.angle + (this.random() * 2 - 1) * weapon.spreadRadians,
          speed: weapon.bulletSpeed,
          damage,
          height: jumpHeight(player),
          lifeMs: weapon.bulletLifetimeMs,
          travelled: 0,
          targetsLeft: weapon.maxTargets,
          hitIds: []
        });
      }
      this.events.push({ type: "shoot", weapon: this.weapon });
    }
    if (this.magazine.ammo === 0) this.reload();
  }

  private updateBullets(deltaMs: number): void {
    this.bullets = this.bullets.filter((bullet) => {
      const step = (bullet.speed * deltaMs) / 1000;
      const end = {
        x: bullet.x + Math.cos(bullet.angle) * step,
        y: bullet.y + Math.sin(bullet.angle) * step
      };
      const wall = this.cover.firstHit(bullet, end, bullet.height >= JUMP.clearHeight);
      const hits: { zombie: Zombie; t: number }[] = [];
      for (const zombie of this.zombies) {
        if (bullet.hitIds.includes(zombie.id)) continue;
        const t = segmentHitsCircle(bullet, end, zombie, zombie.stats.radius + BULLET_RADIUS);
        if (t !== null && t <= (wall ?? 1)) hits.push({ zombie, t });
      }
      hits.sort((a, b) => a.t - b.t);
      for (const { zombie, t } of hits) {
        bullet.hitIds.push(zombie.id);
        this.damageZombie(zombie, bullet.damage, {
          x: bullet.x + (end.x - bullet.x) * t,
          y: bullet.y + (end.y - bullet.y) * t
        }, bullet.weapon);
        if (--bullet.targetsLeft === 0) return false;
      }
      if (wall !== null) {
        this.events.push({
          type: "impact",
          x: bullet.x + (end.x - bullet.x) * wall,
          y: bullet.y + (end.y - bullet.y) * wall,
          weapon: bullet.weapon
        });
        return false;
      }
      bullet.x = end.x;
      bullet.y = end.y;
      bullet.travelled += step;
      bullet.lifeMs -= deltaMs;
      return bullet.lifeMs > 0;
    });
  }

  private damageZombie(zombie: Zombie, damage: number, at: Point, weapon?: WeaponId): void {
    // An explosion may have killed it earlier in the same frame.
    if (zombie.health <= 0) return;
    zombie.health -= damage;
    if (zombie.health > 0) {
      zombie.flashMs = 70;
      this.events.push({ type: "hit", x: at.x, y: at.y, zombie, damage, weapon });
      return;
    }
    this.killZombie(zombie, damage, weapon);
    if (zombie.kind === "exploder") this.explode(zombie);
    if (zombie.kind === "boss") {
      this.addPickup("health", zombie.x - 30, zombie.y);
      this.addPickup(this.random() < 0.5 ? "rapidFire" : "doubleDamage", zombie.x + 30, zombie.y);
      return;
    }
    if (this.pickups.length < PICKUP_RULES.maxOnGround && this.random() < zombie.stats.dropChance) {
      this.addPickup(pickPickupKind(this.random()), zombie.x, zombie.y);
    }
  }

  private explode(zombie: Zombie): void {
    this.removeZombie(zombie);
    this.events.push({ type: "explosion", x: zombie.x, y: zombie.y });
    // Cover protects from the blast.
    const reaches = (target: Point, radius: number) =>
      Math.hypot(target.x - zombie.x, target.y - zombie.y) < EXPLODER.blastRadius + radius &&
      this.cover.isClear(zombie, target);
    for (const other of this.zombies) {
      if (reaches(other, other.stats.radius)) this.damageZombie(other, EXPLODER.zombieDamage, other);
    }
    if (reaches(this.player, 0)) this.hurtPlayer(EXPLODER.playerDamage, this.angleToPlayer(zombie));
  }

  private removeZombie(zombie: Zombie): void {
    zombie.health = 0;
    this.zombies = this.zombies.filter((other) => other !== zombie);
  }

  private killZombie(zombie: Zombie, damage = 0, weapon?: WeaponId): void {
    this.removeZombie(zombie);
    this.score.addKill(zombie.stats.points);
    if (this.mode === "arena") this.dropOrbs(zombie);
    this.events.push({ type: "kill", zombie, damage, weapon });
    if (this.score.combo % COMBO.step === 0) this.events.push({ type: "combo", count: this.score.combo });
  }

  private updatePickups(deltaMs: number): void {
    const { player, powerUps } = this;
    powerUps.rapidFire = Math.max(0, powerUps.rapidFire - deltaMs);
    powerUps.doubleDamage = Math.max(0, powerUps.doubleDamage - deltaMs);
    this.pickups = this.pickups.filter((pickup) => {
      pickup.lifeMs -= deltaMs;
      if (pickup.lifeMs <= 0) return false;
      const reach = player.radius + PICKUP_RULES.radius;
      if (Math.hypot(pickup.x - player.x, pickup.y - player.y) > reach) return true;
      // Health packs stay on the ground until they are useful.
      if (pickup.kind === "health" && player.health >= player.maxHealth) return true;
      this.collect(pickup.kind);
      return false;
    });
  }

  /** Changes the size, health and level to match the orbs held. Losing orbs shrinks the player again. */
  private setOrbs(orbs: number): void {
    const { player } = this;
    player.orbs = orbs;
    const level = levelFor(orbs);
    if (level === player.level) return;
    const growth = growthAt(level);
    // Health keeps its share of the maximum, so shrinking and growing again cannot be used to heal.
    const maxHealth = player.maxHealth + growth.extraHealth - growthAt(player.level).extraHealth;
    player.health = Math.max(1, Math.round((player.health * maxHealth) / player.maxHealth));
    player.maxHealth = maxHealth;
    player.level = level;
    player.size = growth.size;
    player.radius = PLAYER.radius * growth.size;
    if (level <= this.bestLevel) return;
    this.bestLevel = level;
    this.heal(ARENA.levelUpHeal);
    this.events.push({ type: "levelUp", level });
  }

  addOrb(x: number, y: number, value: number): Orb {
    const { radius, lifetimeMs, maxOnGround } = ORBS;
    const orb = {
      id: this.nextId++,
      x: clamp(x, radius, WORLD.width - radius),
      y: clamp(y, radius, WORLD.height - radius),
      value,
      lifeMs: lifetimeMs
    };
    this.cover.pushOut(orb, radius);
    this.orbs.push(orb);
    if (this.orbs.length > maxOnGround) this.orbs.shift();
    return orb;
  }

  /** Scatters the orbs of a dead zombie around it. */
  private dropOrbs({ kind, stats, x, y }: Zombie): void {
    const total = ORBS.drops[kind];
    const value = total >= ORBS.bigFrom ? ORBS.bigValue : 1;
    const count = total / value;
    const start = this.random() * Math.PI * 2;
    const spread = count > 1 ? stats.radius * 1.3 : 0;
    for (let i = 0; i < count; i++) {
      const angle = start + (i / count) * Math.PI * 2;
      this.addOrb(x + Math.cos(angle) * spread, y + Math.sin(angle) * spread, value);
    }
  }

  private updateOrbs(deltaMs: number): void {
    const { player } = this;
    let collected = 0;
    this.orbs = this.orbs.filter((orb) => {
      orb.lifeMs -= deltaMs;
      if (orb.lifeMs <= 0) return false;
      const touching = player.radius + ORBS.radius;
      const distance = Math.hypot(player.x - orb.x, player.y - orb.y);
      if (distance > touching + ORBS.pullDistance) return true;
      const step = (ORBS.pullSpeed * deltaMs) / 1000;
      if (distance - step <= touching) {
        collected += orb.value;
        return false;
      }
      orb.x += ((player.x - orb.x) / distance) * step;
      orb.y += ((player.y - orb.y) / distance) * step;
      return true;
    });
    if (collected === 0) return;
    this.events.push({ type: "orb" });
    this.setOrbs(player.orbs + collected);
  }

  private collect(kind: PickupKind): void {
    this.events.push({ type: "pickup", kind });
    if (kind === "health") this.heal(PICKUP_RULES.healAmount);
    else if (kind === "nuke") {
      for (const zombie of this.zombies) {
        if (zombie.kind === "boss") this.damageZombie(zombie, BOSS.nukeDamage, zombie);
        else this.killZombie(zombie);
      }
    } else this.powerUps[kind] = PICKUP_RULES.powerUpMs;
  }

  private updateZombies(deltaMs: number): void {
    const { player } = this;
    this.field.setTarget({ x: player.x, y: player.y });
    if (this.boss) this.bossField.setTarget({ x: player.x, y: player.y });
    for (const zombie of this.zombies) {
      if (zombie.health <= 0) continue;
      zombie.flashMs = Math.max(0, zombie.flashMs - deltaMs);
      if (!this.swing(zombie, deltaMs) && !this.act(zombie, deltaMs)) this.chase(zombie, deltaMs);
      if (this.isOver) return;
    }
    this.separateZombies();
  }

  /** Whether the zombie could hit the player from where it stands. */
  private canReach(zombie: Zombie, reach: number): boolean {
    const touching = zombie.stats.radius + this.player.radius;
    const distance = this.distanceToPlayer(zombie);
    return distance <= touching || (distance <= touching + reach && this.cover.isClear(zombie, this.player));
  }

  /** Swings at a player in reach. Returns true while the zombie is busy with it. */
  private swing(zombie: Zombie, deltaMs: number): boolean {
    const { melee, damage } = zombie.stats;
    if (!melee) return false;
    if (zombie.swingMs === 0) {
      zombie.restMs = Math.max(0, zombie.restMs - deltaMs);
      const busy = zombie.windupMs > 0 || zombie.chargeMs > 0 || zombie.stunMs > 0;
      // The boss prefers its special attack when that is ready.
      if (busy || zombie.restMs > 0 || (zombie.kind === "boss" && zombie.attackMs === 0)) return false;
      if (!this.canReach(zombie, melee.reach * 0.4)) return false;
      zombie.swingMs = melee.hitMs + melee.recoverMs;
      this.events.push({ type: "swing" });
    }
    if (zombie.kind === "boss") zombie.attackMs = Math.max(0, zombie.attackMs - deltaMs);
    const wasRaised = zombie.swingMs > melee.recoverMs;
    zombie.swingMs = Math.max(0, zombie.swingMs - deltaMs);
    if (wasRaised) {
      // Steps after the player until the hit lands.
      this.chase(zombie, deltaMs * SWING_STEP);
      zombie.angle = this.angleToPlayer(zombie);
      if (zombie.swingMs <= melee.recoverMs && this.canReach(zombie, melee.reach)) this.hurtPlayer(damage, zombie.angle);
    }
    if (zombie.swingMs === 0) zombie.restMs = melee.cooldownMs;
    return true;
  }

  /** Walks towards the player, around any cover in the way. */
  private chase(zombie: Zombie, deltaMs: number): void {
    const { player } = this;
    const { radius } = zombie.stats;
    const distance = Math.hypot(player.x - zombie.x, player.y - zombie.y);
    // Stop once touching, so zombies surround the player instead of standing on them.
    const reach = (radius + player.radius) * 0.8;
    if (distance <= reach) {
      zombie.angle = this.angleToPlayer(zombie);
      return;
    }
    const goal = (zombie.kind === "boss" ? this.bossField : this.field).next(zombie, radius);
    const dx = goal.x - zombie.x;
    const dy = goal.y - zombie.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) return;
    const step = Math.min((zombie.speed * deltaMs) / 1000, distance - reach);
    zombie.x += (dx / length) * step;
    zombie.y += (dy / length) * step;
    zombie.angle = Math.atan2(dy, dx);
  }

  /** Special attacks. Returns true if the zombie is busy and should not walk this frame. */
  private act(zombie: Zombie, deltaMs: number): boolean {
    if (zombie.kind === "spitter") return this.actSpitter(zombie, deltaMs);
    if (zombie.kind === "exploder") return this.actExploder(zombie, deltaMs);
    if (zombie.kind === "boss") return this.actBoss(zombie, deltaMs);
    return false;
  }

  private distanceToPlayer(zombie: Zombie): number {
    return Math.hypot(this.player.x - zombie.x, this.player.y - zombie.y);
  }

  private angleToPlayer(zombie: Zombie): number {
    return Math.atan2(this.player.y - zombie.y, this.player.x - zombie.x);
  }

  /** Counts down the warning. Returns true on the frame it ends. */
  private windupEnds(zombie: Zombie, deltaMs: number): boolean {
    zombie.windupMs = Math.max(0, zombie.windupMs - deltaMs);
    return zombie.windupMs === 0;
  }

  private actSpitter(zombie: Zombie, deltaMs: number): boolean {
    zombie.attackMs = Math.max(0, zombie.attackMs - deltaMs);
    if (zombie.windupMs > 0) {
      zombie.angle = this.angleToPlayer(zombie);
      if (this.windupEnds(zombie, deltaMs)) {
        this.spit(zombie, zombie.angle);
        zombie.attackMs = SPITTER.cooldownMs;
      }
      return true;
    }
    if (this.distanceToPlayer(zombie) > SPITTER.range) return false;
    if (!this.cover.isClear(zombie, this.player, SPIT.radius)) return false;
    // Keeps its distance and waits for the next shot.
    zombie.angle = this.angleToPlayer(zombie);
    if (zombie.attackMs === 0) zombie.windupMs = SPITTER.windupMs;
    return true;
  }

  private actExploder(zombie: Zombie, deltaMs: number): boolean {
    if (zombie.windupMs > 0) {
      if (this.windupEnds(zombie, deltaMs)) this.explode(zombie);
      return true;
    }
    if (this.distanceToPlayer(zombie) > EXPLODER.triggerDistance) return false;
    if (!this.cover.isClear(zombie, this.player)) return false;
    zombie.windupMs = EXPLODER.fuseMs;
    return true;
  }

  private actBoss(boss: Zombie, deltaMs: number): boolean {
    if (boss.stunMs > 0) {
      boss.stunMs = Math.max(0, boss.stunMs - deltaMs);
      return true;
    }
    if (boss.chargeMs > 0) {
      const { radius } = boss.stats;
      const step = (BOSS.chargeSpeed * Math.min(deltaMs, boss.chargeMs)) / 1000;
      boss.x += Math.cos(boss.angle) * step;
      boss.y += Math.sin(boss.angle) * step;
      boss.chargeMs = Math.max(0, boss.chargeMs - deltaMs);
      if (this.distanceToPlayer(boss) < radius + this.player.radius) this.hurtPlayer(boss.stats.damage, boss.angle);
      const atEdge =
        boss.x < radius || boss.y < radius || boss.x > WORLD.width - radius || boss.y > WORLD.height - radius;
      if (this.cover.pushOut(boss, radius) || atEdge) {
        boss.chargeMs = 0;
        boss.stunMs = BOSS.crashStunMs;
        this.events.push({ type: "impact", x: boss.x, y: boss.y });
      } else if (boss.chargeMs === 0) boss.stunMs = BOSS.recoverMs;
      return true;
    }
    if (boss.windupMs > 0) {
      // The direction is fixed when the warning starts, so the player can step aside.
      if (!this.windupEnds(boss, deltaMs)) return true;
      if (boss.attack === "charge") {
        boss.chargeMs = BOSS.chargeMs;
        this.events.push({ type: "charge" });
      } else {
        for (let i = 0; i < BOSS.volleySize; i++) {
          this.spit(boss, boss.angle + (i / (BOSS.volleySize - 1) - 0.5) * BOSS.volleySpread);
        }
      }
      boss.attack = boss.attack === "charge" ? "volley" : "charge";
      boss.attackMs = BOSS.cooldownMs;
      return true;
    }
    boss.attackMs = Math.max(0, boss.attackMs - deltaMs);
    if (boss.attackMs > 0 || this.distanceToPlayer(boss) > BOSS.attackRange) return false;
    if (!this.cover.isClear(boss, this.player, SPIT.radius)) return false;
    boss.angle = this.angleToPlayer(boss);
    boss.windupMs = BOSS.windupMs;
    return true;
  }

  private spit(from: Zombie, angle: number): void {
    this.spits.push({ x: from.x, y: from.y, angle, lifeMs: SPIT.lifetimeMs });
    this.events.push({ type: "spit" });
  }

  private updateSpits(deltaMs: number): void {
    const { player } = this;
    const step = (SPIT.speed * deltaMs) / 1000;
    this.spits = this.spits.filter((spit) => {
      if (this.isOver) return true;
      const end = { x: spit.x + Math.cos(spit.angle) * step, y: spit.y + Math.sin(spit.angle) * step };
      const wall = this.cover.firstHit(spit, end);
      const t = segmentHitsCircle(spit, end, player, player.radius + SPIT.radius);
      // Dashing goes through it, and it flies under a jump.
      const avoided = player.dashMs > 0 || jumpHeight(player) >= JUMP.clearHeight;
      if (t !== null && t <= (wall ?? 1) && !avoided) {
        this.hurtPlayer(SPIT.damage, spit.angle);
        return false;
      }
      if (wall !== null) return false;
      Object.assign(spit, end);
      spit.lifeMs -= deltaMs;
      return spit.lifeMs > 0;
    });
  }

  /** Pushes overlapping zombies apart. */
  private separateZombies(): void {
    const { zombies } = this;
    for (let i = 0; i < zombies.length; i++) {
      for (let j = i + 1; j < zombies.length; j++) {
        const a = zombies[i];
        const b = zombies[j];
        const minimum = a.stats.radius + b.stats.radius;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distance = Math.hypot(dx, dy);
        if (distance >= minimum) continue;
        const push = minimum - distance;
        // The heavier zombie moves less.
        const share = b.stats.radius ** 2 / (a.stats.radius ** 2 + b.stats.radius ** 2);
        // Zombies at exactly the same spot are split sideways.
        const nx = distance > 0 ? dx / distance : 1;
        const ny = distance > 0 ? dy / distance : 0;
        a.x -= nx * push * share;
        a.y -= ny * push * share;
        b.x += nx * push * (1 - share);
        b.y += ny * push * (1 - share);
      }
    }
    for (const zombie of zombies) {
      const { radius } = zombie.stats;
      zombie.x = clamp(zombie.x, radius, WORLD.width - radius);
      zombie.y = clamp(zombie.y, radius, WORLD.height - radius);
      this.cover.pushOut(zombie, radius);
    }
  }

  private hurtPlayer(damage: number, angle: number): void {
    const { player } = this;
    if (player.invulnerableMs > 0 || player.dashMs > 0) return;
    player.health = Math.max(0, player.health - damage);
    player.invulnerableMs = PLAYER.invulnerabilityMs;
    this.events.push({ type: "hurt", x: player.x, y: player.y, angle });
    if (player.health === 0) {
      this.isOver = true;
      this.events.push({ type: "gameOver", isRecord: this.score.finish() });
    }
  }

  private updateSpawning(deltaMs: number): void {
    this.untilSpawnMs -= deltaMs;
    if (this.isOver || this.untilSpawnMs > 0) return;
    this.untilSpawnMs = this.difficulty.spawnIntervalMs;
    if (this.zombies.length >= this.difficulty.maxAlive) return;
    const position = findSpawnPosition(this.player, this.isVisible, this.random, (point) =>
      this.cover.overlaps(point, ZOMBIES.boss.radius)
    );
    if (!position) return;
    if (this.bossPending) {
      this.bossPending = false;
      this.addZombie("boss", position.x, position.y);
      return;
    }
    if (this.toSpawn === 0) return;
    this.toSpawn -= 1;
    this.addZombie(pickZombieKind(this.wave, this.random()), position.x, position.y);
  }
}
