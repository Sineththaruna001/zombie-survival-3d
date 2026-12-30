import * as THREE from "three";
import { ARENA, SPAWN, UNITS_PER_METRE, ZOMBIES, type ZombieKind } from "../config/gameConfig";
import type { Zombie } from "../sim/Simulation";
import { AnimatedCrowd, type Pose } from "./AnimatedCrowd";
import type { Models, ZombieModelName } from "./models";
import { toX, toZ } from "./space";

interface Look {
  model: ZombieModelName;
  /** Standing height in metres. */
  height: number;
  /** Makes a body wider without making it taller. */
  width?: number;
  move: string;
  /** Metres walked in one loop of the movement animation, so feet do not slide. */
  stride: number;
  attack: string;
  /** The swing at the player, and how far into it (0 to 1) the hand lands. */
  swing?: { clip: string; hitAt: number };
  tint?: number;
  tintAmount?: number;
}

const PUNCH = { clip: "Punch", hitAt: 0.48 };
const BIG_PUNCH = { clip: "Punch", hitAt: 0.36 };

/** The runner has no arms, so it leaps at the player instead of punching. */
const LOOKS: Record<ZombieKind, Look> = {
  walker: { model: "zombie-basic", height: 1.65, move: "Walk", stride: 1.85, attack: "Punch", swing: PUNCH },
  runner: { model: "zombie-ribcage", height: 1.4, move: "Run", stride: 2.4, attack: "Run" },
  spitter: { model: "zombie-chubby", height: 1.7, move: "Walk", stride: 1.8, attack: "Idle_Attack", swing: PUNCH },
  brute: { model: "zombie-arm", height: 2.25, move: "Walk", stride: 2.4, attack: "Punch", swing: BIG_PUNCH },
  exploder: {
    model: "zombie-basic", height: 1.5, width: 1.45, move: "Run_Arms", stride: 2.55, attack: "Idle_Attack",
    tint: 0xff6a1a, tintAmount: 0.65
  },
  boss: {
    model: "zombie-arm", height: 4, move: "Walk", stride: 3.9, attack: "Punch", swing: BIG_PUNCH,
    tint: 0x9a0c18, tintAmount: 0.82
  }
};
const CHARGE = "Run_Attack";
/** Time to blend from walking into a swing. */
const BLEND_MS = 110;
const FLASH = new THREE.Color(0xffffff);
/** Blinks before a special attack. */
const WARNING = new THREE.Color(0xff5a1f);
const CORPSE_MS = 2600;
const MAX_CORPSES = 60;

const SIDEWAYS = new THREE.Vector3(1, 0, 0);
const UPRIGHT = { forward: 0, lean: 0 };

interface Motion {
  x: number;
  y: number;
  /** Position in the movement loop, counted in loops. */
  loops: number;
  /** Smoothed speed in metres per second. */
  speed: number;
  windupTotalMs: number;
  seen: boolean;
}

interface Corpse {
  zombie: Zombie;
  ageMs: number;
}

/** Draws the whole horde with one draw call per model, however many zombies there are. */
export class HordeView {
  readonly group = new THREE.Group();
  private readonly crowds = new Map<ZombieModelName, AnimatedCrowd>();
  private readonly motions = new Map<number, Motion>();
  private corpses: Corpse[] = [];
  private timeMs = 0;

  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly leaning = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly tint = new THREE.Color();

  constructor(models: Models) {
    for (const name of Object.keys(models.zombies) as ZombieModelName[]) {
      const looks = Object.entries(LOOKS).filter(([, look]) => look.model === name);
      const clips = looks.flatMap(([, look]) => [look.move, look.attack, ...(look.swing ? [look.swing.clip] : [])]);
      if (looks.some(([kind]) => kind === "boss")) clips.push(CHARGE);
      const crowd = new AnimatedCrowd(models.zombies[name], [...clips, "Idle", "Death"], Math.max(SPAWN.maxAlive, ARENA.maxZombies) + MAX_CORPSES + 1);
      this.crowds.set(name, crowd);
      this.group.add(crowd.mesh);
    }
  }

  clear(): void {
    this.corpses = [];
    this.motions.clear();
  }

  addCorpse(zombie: Zombie): void {
    // Exploders leave nothing behind.
    if (zombie.kind === "exploder") return;
    this.corpses.push({ zombie, ageMs: 0 });
    if (this.corpses.length > MAX_CORPSES) this.corpses.shift();
  }

  update(zombies: readonly Zombie[], deltaMs: number): void {
    this.timeMs += deltaMs;
    for (const crowd of this.crowds.values()) crowd.begin();
    for (const motion of this.motions.values()) motion.seen = false;
    for (const zombie of zombies) this.drawAlive(zombie, deltaMs);
    for (const [id, motion] of this.motions) if (!motion.seen) this.motions.delete(id);

    this.corpses = this.corpses.filter((corpse) => (corpse.ageMs += deltaMs) < CORPSE_MS);
    for (const { zombie, ageMs } of this.corpses) {
      const sink = Math.max(0, (ageMs - 1700) / (CORPSE_MS - 1700));
      const seconds = this.crowd(zombie).seconds("Death");
      this.draw(zombie, "Death", ageMs / 1000 / seconds, -sink * 0.9);
    }
    for (const crowd of this.crowds.values()) crowd.end();
  }

  private crowd(zombie: Zombie): AnimatedCrowd {
    return this.crowds.get(LOOKS[zombie.kind].model)!;
  }

  private drawAlive(zombie: Zombie, deltaMs: number): void {
    const look = LOOKS[zombie.kind];
    let motion = this.motions.get(zombie.id);
    if (!motion) {
      // Starting at different points keeps a group from walking in step.
      motion = { x: zombie.x, y: zombie.y, loops: zombie.id * 0.37, speed: 0, windupTotalMs: 0, seen: true };
      this.motions.set(zombie.id, motion);
    }
    motion.seen = true;
    if (deltaMs > 0) {
      const metres = Math.hypot(zombie.x - motion.x, zombie.y - motion.y) / UNITS_PER_METRE;
      motion.loops += metres / look.stride;
      const blend = 1 - Math.exp(-deltaMs / 90);
      motion.speed += (metres / (deltaMs / 1000) - motion.speed) * blend;
      motion.x = zombie.x;
      motion.y = zombie.y;
    }
    motion.windupTotalMs = zombie.windupMs > 0 ? Math.max(motion.windupTotalMs, zombie.windupMs) : 0;

    if (zombie.windupMs > 0) this.draw(zombie, look.attack, 1 - zombie.windupMs / motion.windupTotalMs, 0);
    else if (zombie.swingMs > 0) this.drawSwing(zombie, motion);
    else if (zombie.chargeMs > 0) this.draw(zombie, CHARGE, motion.loops % 1, 0);
    else if (motion.speed > 0.35) this.draw(zombie, look.move, motion.loops % 1, 0);
    else {
      const seconds = this.crowd(zombie).seconds("Idle");
      this.draw(zombie, "Idle", (this.timeMs / 1000 / seconds + zombie.id * 0.37) % 1, 0);
    }
  }

  /** Matches the moment the hand lands to the moment the rules check for a hit. */
  private drawSwing(zombie: Zombie, motion: Motion): void {
    const look = LOOKS[zombie.kind];
    const { hitMs, recoverMs } = ZOMBIES[zombie.kind].melee!;
    const elapsed = hitMs + recoverMs - zombie.swingMs;
    const before = Math.min(1, elapsed / hitMs);
    const after = Math.max(0, (elapsed - hitMs) / recoverMs);
    // Leans in with the blow, then falls back.
    const thrust = before < 1 ? before ** 3 : (1 - after) ** 2;
    if (!look.swing) {
      const hop = before < 1 ? Math.sin(before * Math.PI * 0.75) : Math.SQRT1_2 * (1 - after) ** 3;
      this.draw(zombie, look.move, motion.loops % 1, hop * 0.5, { forward: thrust * 0.45, lean: thrust * 0.75 });
      return;
    }
    const { clip, hitAt } = look.swing;
    const progress = after > 0 ? hitAt + after * (1 - hitAt) : before * hitAt;
    const walking = { clip: look.move, progress: motion.loops % 1, left: 1 - elapsed / BLEND_MS };
    this.draw(zombie, clip, progress, 0, { forward: thrust * look.height * 0.12, lean: thrust * 0.16 }, walking);
  }

  private draw(
    zombie: Zombie,
    clip: string,
    progress: number,
    y: number,
    { forward, lean }: { forward: number; lean: number } = UPRIGHT,
    before?: Pose
  ): void {
    const look = LOOKS[zombie.kind];
    const crowd = this.crowd(zombie);
    const size = look.height / crowd.height;
    const width = size * (look.width ?? 1);
    this.position.set(
      toX(zombie.x) + Math.cos(zombie.angle) * forward, y, toZ(zombie.y) + Math.sin(zombie.angle) * forward
    );
    // Models face +Z, and angle 0 in the simulation is +X.
    this.rotation.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.PI / 2 - zombie.angle);
    if (lean !== 0) this.rotation.multiply(this.leaning.setFromAxisAngle(SIDEWAYS, lean));
    this.matrix.compose(this.position, this.rotation, this.scale.set(width, size, width));

    const alive = zombie.health > 0;
    if (alive && zombie.flashMs > 0) crowd.add(this.matrix, clip, progress, FLASH, 0.8, before);
    else if (alive && Math.floor(zombie.windupMs / 90) % 2 === 1) crowd.add(this.matrix, clip, progress, WARNING, 0.8);
    else crowd.add(this.matrix, clip, progress, this.tint.setHex(look.tint ?? 0), look.tintAmount ?? 0, before);
  }
}
