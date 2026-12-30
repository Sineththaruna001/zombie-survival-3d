import {
  ARENA,
  CHARACTER_ORDER,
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
  ZOMBIES,
  type CharacterId,
  type GameMode,
  type Obstacle,
  type PerkId,
  type PickupKind,
  type WeaponId,
  type ZombieKind,
  type ZombieType
} from "../config/gameConfig";
import { MAPS, type GameMap } from "../config/maps";
import { botStartOrbs, newBrain, pickBotName, runBot } from "./bots";
import { getDifficulty, getWaveSize, isBossWave, pickZombieKind, type Difficulty } from "./difficulty";
import { findSpawnPosition, segmentHitsCircle, type Point } from "./geometry";
import { growthAt } from "./growth";
import type { Magazine } from "./Magazine";
import { Cover, FlowField } from "./obstacles";
import { offerPerks, type PerkRanks } from "./perks";
import { pickPickupKind } from "./pickups";
import type { ScoreSystem } from "./ScoreSystem";
import { Survivor, type Controls } from "./Survivor";

export type { Controls } from "./Survivor";

export interface Zombie extends Point {
  readonly id: number;
  readonly kind: ZombieKind;
  readonly stats: ZombieType;
  readonly speed: number;
  readonly maxHealth: number;
  health: number;
  /** Who it is after. Null when nobody is alive. */
  target: Survivor | null;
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
  readonly id: number;
  /** The survivor who fired it. */
  readonly by: number;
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

/** Dropped by zombies and dead survivors in Arena. Collecting them makes a survivor grow. */
export interface Orb extends Point {
  readonly id: number;
  readonly value: number;
  lifeMs: number;
}

/** Things the view and sound need to react to. `by` is the id of the survivor it is about. */
export type GameEvent =
  | { type: "shoot"; weapon: WeaponId; by: number }
  | { type: "switch"; by: number }
  | { type: "dash"; by: number }
  | { type: "jump"; by: number }
  | { type: "land"; x: number; y: number; by: number }
  | { type: "pickup"; kind: PickupKind; by: number }
  | { type: "reload"; by: number }
  | { type: "orb"; by: number }
  /** Only for a level not reached before in this life. */
  | { type: "levelUp"; level: number; by: number }
  | { type: "combo"; count: number; by: number }
  /** `angle` is the direction the hit came in. */
  | { type: "hurt"; x: number; y: number; angle: number; damage: number; by: number }
  /** Arena only. `killer` is empty when zombies did it. */
  | { type: "died"; x: number; y: number; by: number; name: string; killer: string; killerId: number }
  | { type: "waveStart"; wave: number; isBoss: boolean }
  | { type: "waveCleared"; wave: number; choices: PerkId[] }
  | { type: "bossArrived" }
  | { type: "impact"; x: number; y: number; weapon?: WeaponId }
  | { type: "spit"; x: number; y: number }
  | { type: "charge"; x: number; y: number }
  | { type: "swing"; x: number; y: number }
  | { type: "explosion"; x: number; y: number }
  /** `by` is missing when no survivor caused it. */
  | { type: "hit"; x: number; y: number; zombie: Zombie; damage: number; weapon?: WeaponId; by?: number }
  /** `damage` is 0 when a nuke did it. */
  | { type: "kill"; zombie: Zombie; damage: number; weapon?: WeaponId; by?: number }
  | { type: "gameOver"; isRecord: boolean };

export interface RunOptions {
  /** Computer rivals. */
  bots?: number;
  /** False on the online server, where everyone joins later. */
  hasPlayer?: boolean;
}

/** Part of its walking speed a zombie keeps while swinging. */
const SWING_STEP = 0.6;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** How high a survivor is, from 0 on the ground to 1 at the top of a jump. */
export function jumpHeight({ jumpMs }: { jumpMs: number }): number {
  const left = jumpMs / JUMP.durationMs;
  return 4 * left * (1 - left);
}

/** All game rules for one run. Knows nothing about rendering, input devices or sound. */
export class Simulation {
  /** The one at this screen. */
  player: Survivor;
  /** Everyone in the run, dead or alive. */
  survivors: Survivor[] = [];
  readonly map: GameMap;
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
  private events: GameEvent[] = [];
  private nextId = 1;
  private fieldMs = 0;
  private bossMs: number = ARENA.bossEveryMs;

  constructor(
    private readonly isVisible: (x: number, y: number) => boolean = () => false,
    private readonly random: () => number = Math.random,
    obstacles?: readonly Obstacle[],
    readonly mode: GameMode = "endless",
    { bots = 0, hasPlayer = true }: RunOptions = {}
  ) {
    this.map = MAPS[mode];
    this.cover = new Cover(obstacles ?? this.map.obstacles);
    this.field = new FlowField(this.cover, ZOMBIES.brute.radius, this.map);
    this.bossField = new FlowField(this.cover, ZOMBIES.boss.radius, this.map);
    this.player = new Survivor(this.nextId++, "You", undefined, mode);
    this.player.reset((this.map.left + this.map.right) / 2, (this.map.top + this.map.bottom) / 2);
    if (hasPlayer) this.survivors.push(this.player);
    if (mode === "arena") this.setOrbs(this.player, ARENA.startOrbs);
    else this.events.push({ type: "waveStart", wave: 1, isBoss: false });
    for (let i = 0; i < bots; i++) this.addBot();
  }

  // Shortcuts to the player at this screen.
  get weapon(): WeaponId { return this.player.weapon; }
  get magazines(): Record<WeaponId, Magazine> { return this.player.magazines; }
  get magazine(): Magazine { return this.player.magazine; }
  get perks(): PerkRanks { return this.player.perks; }
  get perkChoices(): PerkId[] { return this.player.perkChoices; }
  get powerUps(): Survivor["powerUps"] { return this.player.powerUps; }
  get score(): ScoreSystem { return this.player.score; }
  get dashCost(): number { return this.player.dashCost; }

  /** Everyone, from most to fewest orbs. The dead come last. */
  get ranking(): Survivor[] {
    return [...this.survivors].sort((a, b) =>
      Number(b.isAlive) - Number(a.isAlive) || b.orbs - a.orbs || a.id - b.id);
  }

  addBot(): Survivor {
    const { random } = this;
    const name = pickBotName(this.survivors.map((other) => other.name), random);
    const character = CHARACTER_ORDER[Math.floor(random() * CHARACTER_ORDER.length)];
    const bot = new Survivor(this.nextId++, name, character, this.mode, newBrain(random));
    this.survivors.push(bot);
    this.enter(bot, botStartOrbs(random));
    return bot;
  }

  /** Adds another person in an online game. */
  addPerson(name: string, character: CharacterId): Survivor {
    const person = new Survivor(this.nextId++, name, character, this.mode);
    this.survivors.push(person);
    this.enter(person);
    return person;
  }

  removeSurvivor(survivor: Survivor): void {
    this.survivors = this.survivors.filter((other) => other !== survivor);
  }

  /** Starts a new life at a quiet place, with a short protection. */
  enter(survivor: Survivor, orbs: number = ARENA.startOrbs): void {
    const { x, y } = this.findQuietPlace(survivor);
    survivor.reset(x, y);
    this.setOrbs(survivor, orbs);
    // Bots that join with more orbs do not get a level-up for each.
    survivor.perksOwed = 0;
    survivor.perkChoices = [];
    survivor.health = survivor.maxHealth;
    survivor.shieldMs = survivor.invulnerableMs = ARENA.shieldMs;
  }

  private findQuietPlace(survivor: Survivor): Point {
    const { left, top, right, bottom } = this.map;
    let best: Point = { x: (left + right) / 2, y: (top + bottom) / 2 };
    let bestSpace = -1;
    const others: Point[] = [...this.zombies, ...this.survivors.filter((other) => other !== survivor && other.isAlive)];
    for (let i = 0; i < 24; i++) {
      const place = {
        x: left + 120 + this.random() * (right - left - 240),
        y: top + 120 + this.random() * (bottom - top - 240)
      };
      if (this.cover.overlaps(place, 60)) continue;
      const space = others.reduce((least, other) => Math.min(least, Math.hypot(other.x - place.x, other.y - place.y)), 5000);
      if (space > bestSpace) [best, bestSpace] = [place, space];
    }
    return best;
  }

  /** Zombies still to kill in this wave. */
  get remaining(): number {
    return this.zombies.length + this.toSpawn + Number(this.bossPending);
  }

  get boss(): Zombie | undefined {
    return this.zombies.find((zombie) => zombie.kind === "boss");
  }

  get dashCooldownTotalMs(): number {
    return this.dashCooldown(this.player);
  }

  private dashCooldown(survivor: Survivor): number {
    if (this.mode === "arena") return ARENA.dashCooldownMs;
    return DASH.cooldownMs * (1 - survivor.perks.dash * PERKS.dash.amount);
  }

  /** Advances the run and returns what happened. `controls` are for the player at this screen. */
  update(deltaMs: number, controls?: Controls): GameEvent[] {
    if (controls) this.player.controls = controls;
    if (!this.isOver) {
      for (const survivor of this.survivors) this.updateSurvivor(survivor, deltaMs);
      this.updateBullets(deltaMs);
      this.updatePickups(deltaMs);
      this.updateOrbs(deltaMs);
      this.updateZombies(deltaMs);
      this.updateSpits(deltaMs);
      if (this.mode === "arena") this.updateHorde(deltaMs);
      else this.updateWave(deltaMs);
    }
    return this.takeEvents();
  }

  takeEvents(): GameEvent[] {
    const { events } = this;
    this.events = [];
    return events;
  }

  private updateSurvivor(survivor: Survivor, deltaMs: number): void {
    const { brain } = survivor;
    if (!survivor.isAlive) {
      if (!brain) return;
      survivor.respawnMs -= deltaMs;
      if (survivor.respawnMs <= 0) this.enter(survivor, botStartOrbs(this.random));
      return;
    }
    if (brain) runBot(this, survivor, brain, deltaMs, this.random);
    survivor.score.tick(deltaMs);
    survivor.powerUps.rapidFire = Math.max(0, survivor.powerUps.rapidFire - deltaMs);
    survivor.powerUps.doubleDamage = Math.max(0, survivor.powerUps.doubleDamage - deltaMs);
    this.move(survivor, deltaMs);
    this.updateWeapon(survivor, deltaMs, survivor.controls.fire);
  }

  reload(survivor = this.player): void {
    if (!this.isOver && survivor.isAlive && survivor.magazine.startReload()) {
      this.events.push({ type: "reload", by: survivor.id });
    }
  }

  selectWeapon(id: WeaponId, survivor = this.player): void {
    if (this.isOver || !survivor.isAlive || id === survivor.weapon) return;
    // An unfinished reload is lost, and starts over when the weapon is taken out again.
    survivor.magazine.cancelReload();
    survivor.weapon = id;
    survivor.switchMs = WEAPON_SWITCH_MS;
    this.events.push({ type: "switch", by: survivor.id });
  }

  /** Moves through the weapon slots, wrapping around at the ends. */
  cycleWeapon(step: 1 | -1): void {
    const count = WEAPON_ORDER.length;
    this.selectWeapon(WEAPON_ORDER[(WEAPON_ORDER.indexOf(this.weapon) + step + count) % count]);
  }

  /** Dashes in the movement direction, or straight back from the aim when standing still. */
  dash(moveX: number, moveY: number, survivor = this.player): void {
    const cost = survivor.dashCost;
    if (this.isOver || !survivor.isAlive || survivor.dashCooldownMs > 0 || survivor.orbs < cost) return;
    this.setOrbs(survivor, survivor.orbs - cost);
    const length = Math.hypot(moveX, moveY);
    survivor.dashX = length > 0 ? moveX / length : -Math.cos(survivor.angle);
    survivor.dashY = length > 0 ? moveY / length : -Math.sin(survivor.angle);
    survivor.dashMs = DASH.durationMs;
    survivor.dashCooldownMs = this.dashCooldown(survivor);
    this.events.push({ type: "dash", by: survivor.id });
  }

  /** Jumps up. Movement in the air stays fully controlled. */
  jump(survivor = this.player): void {
    if (this.isOver || !survivor.isAlive || survivor.jumpCooldownMs > 0) return;
    survivor.jumpMs = JUMP.durationMs;
    survivor.jumpCooldownMs = JUMP.durationMs + JUMP.landingMs;
    this.events.push({ type: "jump", by: survivor.id });
  }

  /** Takes one of the offered perks. Returns false if it was not on offer. */
  choosePerk(id: PerkId, survivor = this.player): boolean {
    if (this.isOver || !survivor.isAlive || !survivor.perkChoices.includes(id)) return false;
    survivor.perkChoices = [];
    const { perks } = survivor;
    perks[id] += 1;
    if (id === "health") {
      survivor.maxHealth += PERKS.health.amount;
      survivor.health += PERKS.health.amount;
    }
    if (id === "magazine" || id === "reload") {
      for (const weapon of WEAPON_ORDER) {
        const { magazineSize, reloadMs } = WEAPONS[weapon];
        survivor.magazines[weapon].upgrade(
          Math.round(magazineSize * (1 + perks.magazine * PERKS.magazine.amount)),
          reloadMs * (1 - PERKS.reload.amount) ** perks.reload
        );
      }
    }
    if (this.mode === "arena") this.offerPerk(survivor);
    // Endless pauses for the choice, so players need a moment to find their bearings.
    else survivor.invulnerableMs = Math.max(survivor.invulnerableMs, PERK_GRACE_MS);
    return true;
  }

  /** In Arena every new level brings a choice, without stopping the fight. */
  private offerPerk(survivor: Survivor): void {
    if (survivor.perksOwed === 0 || survivor.perkChoices.length > 0) return;
    survivor.perksOwed -= 1;
    survivor.perkChoices = offerPerks(survivor.perks, this.random);
  }

  addPickup(kind: PickupKind, x: number, y: number): Pickup {
    const pickup = { id: this.nextId++, kind, x, y, lifeMs: PICKUP_RULES.lifetimeMs };
    this.pickups.push(pickup);
    return pickup;
  }

  addZombie(kind: ZombieKind, x: number, y: number, difficulty = this.difficulty): Zombie {
    const stats = ZOMBIES[kind];
    const returns = kind === "boss" && this.mode === "endless" ? Math.max(0, this.wave / WAVES.bossEvery - 1) : 0;
    const health = Math.round(
      stats.health * difficulty.healthMultiplier * (1 + returns * BOSS.healthPerReturn)
    );
    const zombie: Zombie = {
      id: this.nextId++,
      kind,
      stats,
      x,
      y,
      maxHealth: health,
      health,
      target: this.nearestSurvivor({ x, y }),
      speed: stats.speed * difficulty.speedMultiplier * (0.9 + this.random() * 0.2),
      angle: 0,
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
    zombie.angle = this.angleToTarget(zombie);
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
      this.player.perkChoices = offerPerks(this.perks, this.random);
      this.events.push({ type: "waveCleared", wave: this.wave, choices: this.perkChoices });
    }
  }

  private slide(survivor: Survivor, dx: number, dy: number): void {
    const { left, top, right, bottom } = this.map;
    const { radius } = survivor;
    // Small steps, so a dash in a slow frame cannot pass through a barricade.
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 10));
    for (let i = 0; i < steps; i++) {
      survivor.x = clamp(survivor.x + dx / steps, left + radius, right - radius);
      survivor.y = clamp(survivor.y + dy / steps, top + radius, bottom - radius);
      this.cover.pushOut(survivor, radius, survivor.overBarricades);
    }
  }

  private updateJump(survivor: Survivor, deltaMs: number): void {
    survivor.jumpCooldownMs = Math.max(0, survivor.jumpCooldownMs - deltaMs);
    if (survivor.jumpMs === 0) return;
    survivor.jumpMs = Math.max(0, survivor.jumpMs - deltaMs);
    if (jumpHeight(survivor) >= JUMP.clearHeight) survivor.overBarricades = true;
    if (survivor.jumpMs > 0) return;
    survivor.overBarricades = false;
    // Slides off a barricade when landing on one.
    this.cover.pushOut(survivor, survivor.radius);
    this.events.push({ type: "land", x: survivor.x, y: survivor.y, by: survivor.id });
  }

  /** Movement, aim and timers. Online players also run this themselves, so they never wait for the server to move. */
  move(survivor: Survivor, deltaMs: number): void {
    const { perks, controls: { moveX, moveY, aim } } = survivor;
    this.updateJump(survivor, deltaMs);
    survivor.dashCooldownMs = Math.max(0, survivor.dashCooldownMs - deltaMs);
    // A dash can end partway through a frame. The rest of the frame is normal movement.
    const dashing = Math.min(deltaMs, survivor.dashMs);
    survivor.dashMs -= dashing;
    const dashStep = (DASH.speed * dashing) / 1000;
    this.slide(survivor, survivor.dashX * dashStep, survivor.dashY * dashStep);

    const length = Math.hypot(moveX, moveY);
    survivor.moving = length > 0;
    if (length > 0) {
      // Dividing by the length keeps diagonal movement at the same speed.
      const speed = PLAYER.speed * (1 + perks.speed * PERKS.speed.amount) * growthAt(survivor.level).speed;
      const step = (speed * (deltaMs - dashing)) / 1000 / length;
      this.slide(survivor, moveX * step, moveY * step);
    }
    survivor.angle = Math.atan2(aim.y - survivor.y, aim.x - survivor.x);
    survivor.invulnerableMs = Math.max(0, survivor.invulnerableMs - deltaMs);
    survivor.shieldMs = Math.max(0, survivor.shieldMs - deltaMs);

    survivor.regenMs += deltaMs * perks.regen * PERKS.regen.amount;
    while (survivor.regenMs >= 1000) {
      survivor.regenMs -= 1000;
      survivor.heal(1);
    }
  }

  private updateWeapon(survivor: Survivor, deltaMs: number, fire: boolean): void {
    const { perks, powerUps, magazines, id: by } = survivor;
    const fireRate =
      (1 + perks.fireRate * PERKS.fireRate.amount) *
      (powerUps.rapidFire > 0 ? PICKUP_RULES.rapidFireMultiplier : 1);
    // Every weapon cools down, so switching away and back cannot skip the wait between shots.
    for (const id of WEAPON_ORDER) {
      if (magazines[id].tick(deltaMs, fireRate)) this.events.push({ type: "reload", by });
    }
    survivor.switchMs = Math.max(0, survivor.switchMs - deltaMs);

    if (fire && survivor.switchMs === 0 && survivor.magazine.canFire) {
      survivor.magazine.consume();
      survivor.shieldMs = 0;
      const weapon = WEAPONS[survivor.weapon];
      const damage =
        weapon.bulletDamage *
        (1 + perks.damage * PERKS.damage.amount) *
        growthAt(survivor.level).damage *
        (powerUps.doubleDamage > 0 ? PICKUP_RULES.damageMultiplier : 1);
      for (let i = 0; i < weapon.pellets; i++) {
        // Bullets start at the survivor's center so zombies pressed against them can be hit.
        this.bullets.push({
          id: this.nextId++,
          by,
          weapon: survivor.weapon,
          x: survivor.x,
          y: survivor.y,
          angle: survivor.angle + (this.random() * 2 - 1) * weapon.spreadRadians,
          speed: weapon.bulletSpeed,
          damage,
          height: jumpHeight(survivor),
          lifeMs: weapon.bulletLifetimeMs,
          travelled: 0,
          targetsLeft: weapon.maxTargets,
          hitIds: []
        });
      }
      this.events.push({ type: "shoot", weapon: survivor.weapon, by });
    }
    if (survivor.magazine.ammo === 0) this.reload(survivor);
  }

  private updateBullets(deltaMs: number): void {
    this.bullets = this.bullets.filter((bullet) => {
      const step = (bullet.speed * deltaMs) / 1000;
      const end = {
        x: bullet.x + Math.cos(bullet.angle) * step,
        y: bullet.y + Math.sin(bullet.angle) * step
      };
      const wall = this.cover.firstHit(bullet, end, bullet.height >= JUMP.clearHeight);
      const hits: { body: Zombie | Survivor; t: number }[] = [];
      for (const zombie of this.zombies) {
        if (bullet.hitIds.includes(zombie.id)) continue;
        const t = segmentHitsCircle(bullet, end, zombie, zombie.stats.radius + BULLET_RADIUS);
        if (t !== null && t <= (wall ?? 1)) hits.push({ body: zombie, t });
      }
      for (const survivor of this.survivors) {
        // A shield or a dash lets shots pass.
        if (survivor.id === bullet.by || !survivor.isAlive || survivor.shieldMs > 0 || survivor.dashMs > 0) continue;
        if (bullet.hitIds.includes(survivor.id)) continue;
        const t = segmentHitsCircle(bullet, end, survivor, survivor.radius + BULLET_RADIUS);
        if (t !== null && t <= (wall ?? 1)) hits.push({ body: survivor, t });
      }
      hits.sort((a, b) => a.t - b.t);
      for (const { body, t } of hits) {
        bullet.hitIds.push(body.id);
        const at = { x: bullet.x + (end.x - bullet.x) * t, y: bullet.y + (end.y - bullet.y) * t };
        if (body instanceof Survivor) {
          this.events.push({ type: "impact", ...at, weapon: bullet.weapon });
          this.hurt(body, Math.max(1, Math.round(bullet.damage * ARENA.rivalDamage)), bullet.angle, bullet.by);
        } else this.damageZombie(body, bullet.damage, at, bullet.weapon, bullet.by);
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

  private damageZombie(zombie: Zombie, damage: number, at: Point, weapon?: WeaponId, by?: number): void {
    // An explosion may have killed it earlier in the same frame.
    if (zombie.health <= 0) return;
    zombie.health -= damage;
    if (zombie.health > 0) {
      zombie.flashMs = 70;
      this.events.push({ type: "hit", x: at.x, y: at.y, zombie, damage, weapon, by });
      return;
    }
    this.killZombie(zombie, damage, weapon, by);
    if (zombie.kind === "exploder") this.explode(zombie, by);
    if (zombie.kind === "boss") {
      this.addPickup("health", zombie.x - 30, zombie.y);
      this.addPickup(this.random() < 0.5 ? "rapidFire" : "doubleDamage", zombie.x + 30, zombie.y);
      return;
    }
    if (this.pickups.length < (this.mode === "arena" ? ARENA.maxPickups : PICKUP_RULES.maxOnGround) && this.random() < zombie.stats.dropChance) {
      this.addPickup(pickPickupKind(this.random()), zombie.x, zombie.y);
    }
  }

  private explode(zombie: Zombie, by?: number): void {
    this.removeZombie(zombie);
    this.events.push({ type: "explosion", x: zombie.x, y: zombie.y });
    // Cover protects from the blast.
    const reaches = (target: Point, radius: number) =>
      Math.hypot(target.x - zombie.x, target.y - zombie.y) < EXPLODER.blastRadius + radius &&
      this.cover.isClear(zombie, target);
    for (const other of this.zombies) {
      if (reaches(other, other.stats.radius)) this.damageZombie(other, EXPLODER.zombieDamage, other, undefined, by);
    }
    for (const survivor of this.survivors) {
      if (!survivor.isAlive || !reaches(survivor, 0)) continue;
      this.hurtByZombie(survivor, EXPLODER.playerDamage, Math.atan2(survivor.y - zombie.y, survivor.x - zombie.x));
    }
  }

  private removeZombie(zombie: Zombie): void {
    zombie.health = 0;
    this.zombies = this.zombies.filter((other) => other !== zombie);
  }

  private killZombie(zombie: Zombie, damage = 0, weapon?: WeaponId, by?: number): void {
    this.removeZombie(zombie);
    // In Endless every kill counts for the only player, also those by exploding zombies.
    const killer = this.mode === "endless" ? this.player : this.survivors.find((survivor) => survivor.id === by);
    this.events.push({ type: "kill", zombie, damage, weapon, by });
    if (killer) this.credit(killer, zombie.stats.points);
    if (this.mode === "arena") this.dropOrbs(zombie);
  }

  private credit(survivor: Survivor, points: number): void {
    survivor.score.addKill(points);
    if (survivor.score.combo % COMBO.step > 0) return;
    this.events.push({ type: "combo", count: survivor.score.combo, by: survivor.id });
  }

  private updatePickups(deltaMs: number): void {
    this.pickups = this.pickups.filter((pickup) => {
      pickup.lifeMs -= deltaMs;
      if (pickup.lifeMs <= 0) return false;
      const taker = this.survivors.find((survivor) =>
        survivor.isAlive &&
        Math.hypot(pickup.x - survivor.x, pickup.y - survivor.y) <= survivor.radius + PICKUP_RULES.radius &&
        // Health packs stay on the ground until they are useful.
        (pickup.kind !== "health" || survivor.health < survivor.maxHealth));
      if (!taker) return true;
      this.collect(taker, pickup.kind);
      return false;
    });
  }

  private setOrbs(survivor: Survivor, orbs: number): void {
    survivor.setOrbs(orbs);
    const { level, bestLevel, id } = survivor;
    if (level <= bestLevel) return;
    survivor.bestLevel = level;
    survivor.heal(ARENA.levelUpHeal);
    survivor.perksOwed += level - bestLevel;
    this.offerPerk(survivor);
    this.events.push({ type: "levelUp", level, by: id });
  }

  addOrb(x: number, y: number, value: number): Orb {
    const { radius, lifetimeMs, maxOnGround } = ORBS;
    const orb = {
      id: this.nextId++,
      x: clamp(x, this.map.left + radius, this.map.right - radius),
      y: clamp(y, this.map.top + radius, this.map.bottom - radius),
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

  /** What a dead survivor leaves for the others. */
  private dropPile({ orbs, radius, x, y }: Survivor): void {
    const total = Math.max(3, Math.round(orbs * ARENA.pileShare));
    const count = Math.min(ARENA.pilePieces, total);
    for (let i = 0; i < count; i++) {
      // Spreads evenly over a disc.
      const distance = (radius + 20 + count * 2.5) * Math.sqrt((i + 0.5) / count);
      const angle = i * 2.4;
      const value = Math.floor(((i + 1) * total) / count) - Math.floor((i * total) / count);
      this.addOrb(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance, value);
    }
  }

  private updateOrbs(deltaMs: number): void {
    if (this.orbs.length === 0) return;
    const collected = new Map<Survivor, number>();
    this.orbs = this.orbs.filter((orb) => {
      orb.lifeMs -= deltaMs;
      if (orb.lifeMs <= 0) return false;
      // The closest survivor gets it, measured from their edge.
      let taker: Survivor | null = null;
      let gap: number = ORBS.pullDistance;
      for (const survivor of this.survivors) {
        if (!survivor.isAlive) continue;
        const space = Math.hypot(survivor.x - orb.x, survivor.y - orb.y) - survivor.radius - ORBS.radius;
        if (space <= gap) [taker, gap] = [survivor, space];
      }
      if (!taker) return true;
      const step = (ORBS.pullSpeed * deltaMs) / 1000;
      if (gap <= step) {
        collected.set(taker, (collected.get(taker) ?? 0) + orb.value);
        return false;
      }
      const angle = Math.atan2(taker.y - orb.y, taker.x - orb.x);
      orb.x += Math.cos(angle) * step;
      orb.y += Math.sin(angle) * step;
      return true;
    });
    for (const [survivor, value] of collected) {
      this.events.push({ type: "orb", by: survivor.id });
      this.setOrbs(survivor, survivor.orbs + value);
    }
  }

  private collect(survivor: Survivor, kind: PickupKind): void {
    const { id: by } = survivor;
    this.events.push({ type: "pickup", kind, by });
    if (kind === "health") survivor.heal(PICKUP_RULES.healAmount);
    else if (kind === "nuke") {
      const isFar = ({ x, y }: Point) =>
        this.mode === "arena" && Math.hypot(x - survivor.x, y - survivor.y) > ARENA.nukeRadius;
      for (const zombie of this.zombies) {
        if (isFar(zombie)) continue;
        if (zombie.kind === "boss") this.damageZombie(zombie, BOSS.nukeDamage, zombie, undefined, by);
        else this.killZombie(zombie, 0, undefined, by);
      }
    } else survivor.powerUps[kind] = PICKUP_RULES.powerUpMs;
  }

  private nearestSurvivor(from: Point): Survivor | null {
    let nearest: Survivor | null = null;
    let best = Infinity;
    for (const survivor of this.survivors) {
      if (!survivor.isAlive) continue;
      const distance = Math.hypot(survivor.x - from.x, survivor.y - from.y);
      if (distance < best) [nearest, best] = [survivor, distance];
    }
    return nearest;
  }

  private updateZombies(deltaMs: number): void {
    const alive = this.survivors.filter((survivor) => survivor.isAlive);
    // With many targets one moves to a new cell almost every frame, so find new paths only now and then.
    this.fieldMs -= deltaMs;
    if (alive.length === 1 || this.fieldMs <= 0) {
      this.fieldMs = 160;
      this.field.setTargets(alive);
      if (this.boss) this.bossField.setTargets(alive);
    }
    for (const zombie of this.zombies) {
      if (zombie.health <= 0) continue;
      zombie.flashMs = Math.max(0, zombie.flashMs - deltaMs);
      // Keeps its target through an attack.
      const isBusy = zombie.windupMs > 0 || zombie.swingMs > 0 || zombie.chargeMs > 0;
      if (!isBusy || !zombie.target?.isAlive) zombie.target = this.nearestSurvivor(zombie);
      if (!zombie.target) continue;
      if (!this.swing(zombie, deltaMs) && !this.act(zombie, deltaMs)) this.chase(zombie, deltaMs);
      if (this.isOver) return;
    }
    this.separateZombies();
  }

  /** Whether the zombie could hit the player from where it stands. */
  private canReach(zombie: Zombie, reach: number): boolean {
    const touching = zombie.stats.radius + zombie.target!.radius;
    const distance = this.distanceToTarget(zombie);
    return distance <= touching || (distance <= touching + reach && this.cover.isClear(zombie, zombie.target!));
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
      this.events.push({ type: "swing", x: zombie.x, y: zombie.y });
    }
    if (zombie.kind === "boss") zombie.attackMs = Math.max(0, zombie.attackMs - deltaMs);
    const wasRaised = zombie.swingMs > melee.recoverMs;
    zombie.swingMs = Math.max(0, zombie.swingMs - deltaMs);
    if (wasRaised) {
      // Steps after the player until the hit lands.
      this.chase(zombie, deltaMs * SWING_STEP);
      zombie.angle = this.angleToTarget(zombie);
      if (zombie.swingMs <= melee.recoverMs && this.canReach(zombie, melee.reach)) this.hurtByZombie(zombie.target!, damage, zombie.angle);
    }
    if (zombie.swingMs === 0) zombie.restMs = melee.cooldownMs;
    return true;
  }

  /** Walks towards the player, around any cover in the way. */
  private chase(zombie: Zombie, deltaMs: number): void {
    const target = zombie.target!;
    const { radius } = zombie.stats;
    const distance = this.distanceToTarget(zombie);
    // Stop once touching, so zombies surround the player instead of standing on them.
    const reach = (radius + target.radius) * 0.8;
    if (distance <= reach) {
      zombie.angle = this.angleToTarget(zombie);
      return;
    }
    const goal = (zombie.kind === "boss" ? this.bossField : this.field).next(zombie, radius, target);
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

  private distanceToTarget(zombie: Zombie): number {
    return Math.hypot(zombie.target!.x - zombie.x, zombie.target!.y - zombie.y);
  }

  private angleToTarget(zombie: Zombie): number {
    const { target } = zombie;
    return target ? Math.atan2(target.y - zombie.y, target.x - zombie.x) : zombie.angle;
  }

  /** Counts down the warning. Returns true on the frame it ends. */
  private windupEnds(zombie: Zombie, deltaMs: number): boolean {
    zombie.windupMs = Math.max(0, zombie.windupMs - deltaMs);
    return zombie.windupMs === 0;
  }

  private actSpitter(zombie: Zombie, deltaMs: number): boolean {
    zombie.attackMs = Math.max(0, zombie.attackMs - deltaMs);
    if (zombie.windupMs > 0) {
      zombie.angle = this.angleToTarget(zombie);
      if (this.windupEnds(zombie, deltaMs)) {
        this.spit(zombie, zombie.angle);
        zombie.attackMs = SPITTER.cooldownMs;
      }
      return true;
    }
    if (this.distanceToTarget(zombie) > SPITTER.range) return false;
    if (!this.cover.isClear(zombie, zombie.target!, SPIT.radius)) return false;
    // Keeps its distance and waits for the next shot.
    zombie.angle = this.angleToTarget(zombie);
    if (zombie.attackMs === 0) zombie.windupMs = SPITTER.windupMs;
    return true;
  }

  private actExploder(zombie: Zombie, deltaMs: number): boolean {
    if (zombie.windupMs > 0) {
      if (this.windupEnds(zombie, deltaMs)) this.explode(zombie);
      return true;
    }
    if (this.distanceToTarget(zombie) > EXPLODER.triggerDistance) return false;
    if (!this.cover.isClear(zombie, zombie.target!)) return false;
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
      for (const survivor of this.survivors) {
        const reach = radius + survivor.radius;
        if (!survivor.isAlive || Math.hypot(survivor.x - boss.x, survivor.y - boss.y) >= reach) continue;
        this.hurtByZombie(survivor, boss.stats.damage, boss.angle);
      }
      const atEdge =
        boss.x < this.map.left + radius || boss.y < this.map.top + radius ||
        boss.x > this.map.right - radius || boss.y > this.map.bottom - radius;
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
        this.events.push({ type: "charge", x: boss.x, y: boss.y });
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
    if (boss.attackMs > 0 || this.distanceToTarget(boss) > BOSS.attackRange) return false;
    if (!this.cover.isClear(boss, boss.target!, SPIT.radius)) return false;
    boss.angle = this.angleToTarget(boss);
    boss.windupMs = BOSS.windupMs;
    return true;
  }

  private spit(from: Zombie, angle: number): void {
    this.spits.push({ x: from.x, y: from.y, angle, lifeMs: SPIT.lifetimeMs });
    this.events.push({ type: "spit", x: from.x, y: from.y });
  }

  private updateSpits(deltaMs: number): void {
    const step = (SPIT.speed * deltaMs) / 1000;
    this.spits = this.spits.filter((spit) => {
      if (this.isOver) return true;
      const end = { x: spit.x + Math.cos(spit.angle) * step, y: spit.y + Math.sin(spit.angle) * step };
      const wall = this.cover.firstHit(spit, end);
      for (const survivor of this.survivors) {
        // Dashing goes through it, and it flies under a jump.
        if (!survivor.isAlive || survivor.dashMs > 0 || jumpHeight(survivor) >= JUMP.clearHeight) continue;
        const t = segmentHitsCircle(spit, end, survivor, survivor.radius + SPIT.radius);
        if (t === null || t > (wall ?? 1)) continue;
        this.hurtByZombie(survivor, SPIT.damage, spit.angle);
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
    const { zombies, map } = this;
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
      zombie.x = clamp(zombie.x, map.left + radius, map.right - radius);
      zombie.y = clamp(zombie.y, map.top + radius, map.bottom - radius);
      this.cover.pushOut(zombie, radius);
    }
  }

  /** Being hit by a zombie gives a moment of safety, so a crowd cannot kill in one blow. */
  private hurtByZombie(survivor: Survivor, damage: number, angle: number): void {
    if (survivor.invulnerableMs > 0 || survivor.dashMs > 0) return;
    survivor.invulnerableMs = PLAYER.invulnerabilityMs;
    this.hurt(survivor, damage, angle);
  }

  private hurt(survivor: Survivor, damage: number, angle: number, byId = 0): void {
    if (!survivor.isAlive) return;
    survivor.health = Math.max(0, survivor.health - damage);
    if (byId > 0) survivor.lastHitBy = byId;
    const { x, y, id: by, name } = survivor;
    this.events.push({ type: "hurt", x, y, angle, damage, by });
    if (survivor.isAlive) return;
    if (this.mode === "endless") {
      this.isOver = true;
      this.events.push({ type: "gameOver", isRecord: survivor.score.finish() });
      return;
    }
    const killer = this.survivors.find((other) => other.id === byId);
    if (killer) this.credit(killer, ARENA.rivalPoints + ARENA.rivalPointsPerLevel * survivor.level);
    this.events.push({ type: "died", x, y, by, name, killer: killer?.name ?? "", killerId: killer?.id ?? 0 });
    this.dropPile(survivor);
    survivor.respawnMs = ARENA.botRespawnMs;
  }

  /** Arena: zombies never stop coming, and are tougher around survivors of a high level. */
  private updateHorde(deltaMs: number): void {
    this.bossMs -= deltaMs;
    this.untilSpawnMs -= deltaMs;
    if (this.untilSpawnMs > 0) return;
    this.untilSpawnMs += ARENA.spawnIntervalMs;
    const alive = this.survivors.filter((survivor) => survivor.isAlive);
    if (alive.length === 0) return;
    const wantsBoss = this.bossMs <= 0 && !this.boss;
    if (!wantsBoss && this.zombies.length >= ARENA.maxZombies) return;
    const near = alive[Math.floor(this.random() * alive.length)];
    const wave = 1 + Math.floor((near.level - 1) * ARENA.wavePerLevel);
    const position = this.findSpawn(near);
    if (!position) return;
    if (wantsBoss) {
      this.bossMs = ARENA.bossEveryMs;
      this.events.push({ type: "bossArrived" });
    }
    this.addZombie(wantsBoss ? "boss" : pickZombieKind(wave, this.random()), position.x, position.y, getDifficulty(wave));
  }

  private findSpawn(near: Point): Point | null {
    return findSpawnPosition(near, this.isVisible, this.random, (point) =>
      this.cover.overlaps(point, ZOMBIES.boss.radius), this.map);
  }

  private updateSpawning(deltaMs: number): void {
    this.untilSpawnMs -= deltaMs;
    if (this.isOver || this.untilSpawnMs > 0) return;
    this.untilSpawnMs = this.difficulty.spawnIntervalMs;
    if (this.zombies.length >= this.difficulty.maxAlive) return;
    const position = this.findSpawn(this.player);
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
