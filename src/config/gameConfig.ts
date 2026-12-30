/**
 * All gameplay tuning values live here. Times are ms, speeds units/s, distances units.
 * The simulation is flat (x, y). The view turns it into 3D metres using UNITS_PER_METRE.
 */
export const UNITS_PER_METRE = 32;

export const WORLD = { width: 2400, height: 1800 } as const;

export const PLAYER = {
  speed: 240,
  maxHealth: 100,
  radius: 17,
  invulnerabilityMs: 600
} as const;

/** A quick burst of movement. The player cannot be hurt during it. */
export const DASH = { speed: 950, durationMs: 160, cooldownMs: 2500 } as const;

/**
 * Clears barricades and spit, but not cars. Zombies and explosions still hurt.
 * Heights are parts of the full jump, from 0 to 1.
 */
export const JUMP = { durationMs: 650, landingMs: 200, heightMetres: 1.7, clearHeight: 0.4 } as const;

export interface WeaponType {
  name: string;
  fireIntervalMs: number;
  bulletSpeed: number;
  bulletDamage: number;
  bulletLifetimeMs: number;
  spreadRadians: number;
  /** Bullets per shot. One shot always uses one round. */
  pellets: number;
  /** How many zombies one bullet can hit. */
  maxTargets: number;
  magazineSize: number;
  reloadMs: number;
}

export type WeaponId = "pistol" | "shotgun" | "smg" | "rifle";

/** In slot order: the first weapon is key 1. */
export const WEAPONS: Record<WeaponId, WeaponType> = {
  pistol: {
    name: "Space Gun", fireIntervalMs: 160, bulletSpeed: 760, bulletDamage: 25, bulletLifetimeMs: 900,
    spreadRadians: 0.04, pellets: 1, maxTargets: 1, magazineSize: 24, reloadMs: 1200
  },
  shotgun: {
    name: "Ice Gun", fireIntervalMs: 750, bulletSpeed: 760, bulletDamage: 16, bulletLifetimeMs: 420,
    spreadRadians: 0.22, pellets: 7, maxTargets: 1, magazineSize: 6, reloadMs: 1700
  },
  smg: {
    name: "Stylized Gun", fireIntervalMs: 75, bulletSpeed: 760, bulletDamage: 14, bulletLifetimeMs: 650,
    spreadRadians: 0.11, pellets: 1, maxTargets: 1, magazineSize: 40, reloadMs: 1500
  },
  rifle: {
    name: "Ray Gun", fireIntervalMs: 650, bulletSpeed: 1250, bulletDamage: 80, bulletLifetimeMs: 900,
    spreadRadians: 0.01, pellets: 1, maxTargets: 4, magazineSize: 8, reloadMs: 1800
  }
};

export const WEAPON_ORDER = Object.keys(WEAPONS) as WeaponId[];
export const BULLET_RADIUS = 4;
/** Pause before a weapon can fire after switching to it. */
export const WEAPON_SWITCH_MS = 200;

export type PickupKind = "health" | "rapidFire" | "doubleDamage" | "nuke";

/** Weights set how often each kind is chosen when a zombie drops something. */
export const PICKUPS: Record<PickupKind, { name: string; weight: number }> = {
  health: { name: "Health pack", weight: 45 },
  rapidFire: { name: "Rapid fire", weight: 25 },
  doubleDamage: { name: "Double damage", weight: 25 },
  nuke: { name: "Nuke", weight: 5 }
};

export const PICKUP_RULES = {
  radius: 24,
  lifetimeMs: 12_000,
  maxOnGround: 8,
  healAmount: 30,
  powerUpMs: 8000,
  rapidFireMultiplier: 2,
  damageMultiplier: 2
} as const;

export type PerkId = "damage" | "fireRate" | "reload" | "magazine" | "health" | "regen" | "speed" | "dash";

/** Offered after each wave. `amount` is the bonus per rank (a fraction, health points or a rate). */
export const PERKS: Record<PerkId, { name: string; description: string; maxRank: number; amount: number }> = {
  damage: { name: "Hollow points", description: "+15% damage", maxRank: 5, amount: 0.15 },
  fireRate: { name: "Light trigger", description: "+12% fire rate", maxRank: 3, amount: 0.12 },
  reload: { name: "Fast hands", description: "20% shorter reloads", maxRank: 3, amount: 0.2 },
  magazine: { name: "Extended mags", description: "+30% magazine size", maxRank: 3, amount: 0.3 },
  health: { name: "Body armor", description: "+25 max health, and heal 25", maxRank: 4, amount: 25 },
  regen: { name: "Second wind", description: "Recover 1 health every 2 seconds", maxRank: 3, amount: 0.5 },
  speed: { name: "Running shoes", description: "+8% movement speed", maxRank: 3, amount: 0.08 },
  dash: { name: "Adrenaline", description: "20% shorter dash cooldown", maxRank: 3, amount: 0.2 }
};

/** Arena dashes cost orbs instead of time. */
export const ARENA_DASH_PERK = "20% cheaper dashes";

export const PERK_CHOICES = 3;
/** Short immunity after choosing a perk, to find your bearings again. */
export const PERK_GRACE_MS = 800;

/** A swing at the player. It only hurts if the player is still in reach when it lands. */
export interface Melee {
  /** From the start of the swing until it lands. This is the time to get away. */
  hitMs: number;
  /** From the hit until the zombie can move again. */
  recoverMs: number;
  /** Pause before the next swing. */
  cooldownMs: number;
  /** How far past touching distance it reaches. */
  reach: number;
}

export interface ZombieType {
  health: number;
  speed: number;
  damage: number;
  points: number;
  radius: number;
  /** Chance from 0 to 1 of leaving a pickup when shot. */
  dropChance: number;
  /** Missing for zombies that only have special attacks. */
  melee?: Melee;
}

export type ZombieKind = "walker" | "runner" | "brute" | "spitter" | "exploder" | "boss";

export const ZOMBIES: Record<ZombieKind, ZombieType> = {
  walker: {
    health: 50, speed: 85, damage: 10, points: 10, radius: 16, dropChance: 0.08,
    melee: { hitMs: 330, recoverMs: 420, cooldownMs: 250, reach: 16 }
  },
  runner: {
    health: 25, speed: 160, damage: 8, points: 15, radius: 13, dropChance: 0.1,
    melee: { hitMs: 240, recoverMs: 300, cooldownMs: 250, reach: 14 }
  },
  brute: {
    health: 200, speed: 60, damage: 25, points: 50, radius: 25, dropChance: 0.4,
    melee: { hitMs: 450, recoverMs: 550, cooldownMs: 300, reach: 20 }
  },
  spitter: {
    health: 40, speed: 75, damage: 8, points: 25, radius: 16, dropChance: 0.12,
    melee: { hitMs: 330, recoverMs: 420, cooldownMs: 400, reach: 16 }
  },
  /** Hurts only by exploding. */
  exploder: { health: 35, speed: 125, damage: 0, points: 20, radius: 18, dropChance: 0.1 },
  /** Always drops a health pack and a power-up. */
  boss: {
    health: 1500, speed: 70, damage: 35, points: 500, radius: 44, dropChance: 1,
    melee: { hitMs: 500, recoverMs: 500, cooldownMs: 500, reach: 34 }
  }
};

export const SPIT = { radius: 8, speed: 300, damage: 12, lifetimeMs: 2000 } as const;

export const SPITTER = { range: 260, windupMs: 450, cooldownMs: 2200 } as const;

export const EXPLODER = {
  /** Lights its fuse this close to the player. */
  triggerDistance: 62,
  fuseMs: 650,
  blastRadius: 95,
  playerDamage: 30,
  zombieDamage: 60
} as const;

export const BOSS = {
  name: "The Butcher",
  attackRange: 520,
  windupMs: 800,
  cooldownMs: 3200,
  chargeSpeed: 440,
  chargeMs: 850,
  /** Longer when a charge ends in a wall, so luring it into cover pays off. */
  recoverMs: 400,
  crashStunMs: 1800,
  volleySize: 7,
  volleySpread: 1.1,
  /** Extra health each time it returns, as a fraction. */
  healthPerReturn: 0.5,
  /** A nuke hurts the boss but does not kill it outright. */
  nukeDamage: 600
} as const;

/** Length and width of each car, in world units. */
export const CARS = {
  truck: { length: 182, width: 70 },
  sedan: { length: 151, width: 66 },
  crossover: { length: 151, width: 68 }
} as const;
export type CarModel = keyof typeof CARS;

export interface Obstacle {
  kind: "car" | "barricade";
  /** Only for cars. */
  model?: CarModel;
  /** Center. */
  x: number;
  y: number;
  width: number;
  height: number;
}

const car = (model: CarModel, x: number, y: number, upright = false): Obstacle => {
  const { length, width } = CARS[model];
  return { kind: "car", model, x, y, width: upright ? width : length, height: upright ? length : width };
};
const barricade = (x: number, y: number, upright = false): Obstacle =>
  ({ kind: "barricade", x, y, width: upright ? 22 : 96, height: upright ? 96 : 22 });

/** Blocks movement, bullets and explosions. Gaps must be at least 100 wide, so the boss fits. */
export const OBSTACLES: readonly Obstacle[] = [
  car("truck", 860, 700), car("sedan", 1540, 660, true), car("crossover", 1500, 1130), car("sedan", 900, 1180, true),
  car("crossover", 1200, 420), car("truck", 1210, 1420), car("sedan", 520, 900, true), car("truck", 1890, 920, true),
  car("truck", 400, 400), car("crossover", 2010, 420, true), car("crossover", 380, 1420, true), car("sedan", 2000, 1390),
  barricade(700, 520), barricade(1720, 480, true), barricade(1700, 1290), barricade(680, 1350, true),
  barricade(700, 980, true), barricade(1700, 800, true), barricade(1000, 220), barricade(1420, 1620),
  barricade(230, 900, true), barricade(2170, 960, true), barricade(1400, 250), barricade(960, 1600)
];

/** Kills in quick succession multiply the points of the next ones. */
export const COMBO = {
  /** Time to get the next kill. */
  windowMs: 3000,
  /** The multiplier grows each time this many kills are reached. */
  step: 10,
  bonusPerStep: 0.5,
  maxMultiplier: 3
} as const;

/** Below this share of health the game warns the player. */
export const LOW_HEALTH = 0.3;

export const WAVES = {
  startSize: 10,
  sizePerWave: 4,
  maxSize: 90,
  bossEvery: 5,
  bossWaveSize: 0.5,
  breakMs: 6000,
  /** Pause between the announcement and the first zombie. */
  firstSpawnMs: 800
} as const;

export const SPAWN = {
  startIntervalMs: 1500,
  minIntervalMs: 350,
  startMaxAlive: 12,
  maxAlive: 70,
  /** Zombies appear at the nearest hidden spot between these distances from the player. */
  minDistance: 420,
  maxDistance: 1200
} as const;

export const DIFFICULTY = {
  speedPerWave: 0.04,
  maxSpeedMultiplier: 1.4,
  healthPerWave: 0.08
} as const;

export type CharacterId = "alan" | "nora" | "hazmat" | "striker";

/** Who the player can be. They only look different. */
export const CHARACTERS: Record<CharacterId, { name: string }> = {
  alan: { name: "Alan" },
  nora: { name: "Nora" },
  hazmat: { name: "Hazmat" },
  striker: { name: "Striker" }
};

export const CHARACTER_ORDER = Object.keys(CHARACTERS) as CharacterId[];

/** Endless is the classic game. In Arena, rivals fight over the orbs that zombies drop, and grow. */
export type GameMode = "endless" | "arena";

export const ARENA = {
  startOrbs: 6,
  /** Level 2 needs this many orbs. The curve makes every further level cost more. */
  orbsPerLevel: 10,
  levelCurve: 1.5,
  maxLevel: 20,
  sizePerLevel: 0.055,
  healthPerLevel: 10,
  damagePerLevel: 0.05,
  /** Big players are slower, so growing has a price. */
  slowerPerLevel: 0.015,
  /** Healed when reaching a level for the first time in a run. */
  levelUpHeal: 20,
  /** Orbs spent on a dash at level 1. It costs one more at each level. */
  dashCost: 3,
  /** Pause between dashes, so players with many orbs cannot stay unhurt forever. */
  dashCooldownMs: 500,
  /** Computer rivals in a game alone. Online they fill the places nobody has taken. */
  bots: 8,
  /** Rivals start with up to this many extra orbs. */
  botStartOrbs: 60,
  /** Shots do this share of their damage to other survivors, so fights last long enough to escape. */
  rivalDamage: 0.22,
  /** Points for defeating a survivor, and more for each of their levels. */
  rivalPoints: 50,
  rivalPointsPerLevel: 15,
  /** Share of the orbs a dead survivor leaves behind, in this many pieces at most. */
  pileShare: 0.7,
  pilePieces: 30,
  shieldMs: 2500,
  botRespawnMs: 4000,
  /** Zombies keep coming, up to this many on the whole map. */
  maxZombies: 90,
  spawnIntervalMs: 130,
  /** Zombies near a survivor are as dangerous as in the wave of their level times this. */
  wavePerLevel: 0.75,
  bossEveryMs: 100_000,
  maxPickups: 14,
  /** A nuke clears zombies this close. */
  nukeRadius: 900
} as const;

export const BOT_NAMES = [
  "Rook", "Juno", "Viper", "Moss", "Pixel", "Echo", "Bishop", "Nova", "Diesel", "Wren", "Fang", "Sable", "Tango",
  "Comet", "Ash", "Raven", "Bolt", "Clover", "Grit", "Onyx", "Pepper", "Quill", "Rusty", "Storm"
] as const;

export const ORBS = {
  /** Orbs dropped by each zombie. */
  drops: { walker: 1, runner: 1, spitter: 2, exploder: 2, brute: 5, boss: 30 } satisfies Record<ZombieKind, number>,
  /** Large drops fall as fewer, bigger orbs of this value. */
  bigValue: 5,
  bigFrom: 10,
  radius: 10,
  /** Orbs slide to the player from this far past their edge. */
  pullDistance: 95,
  pullSpeed: 460,
  lifetimeMs: 30_000,
  maxOnGround: 400
} as const;

export const STORAGE_KEYS = {
  character: "zombie-survival-3d.character",
  name: "zombie-survival-3d.name",
  highScore: "zombie-survival-3d.highScore",
  arenaHighScore: "zombie-survival-3d.arenaHighScore",
  muted: "zombie-survival-3d.muted",
  musicOff: "zombie-survival-3d.musicOff"
} as const;
