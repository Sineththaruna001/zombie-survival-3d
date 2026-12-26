import * as THREE from "three";
import { SPAWN, type ZombieKind } from "../config/gameConfig";
import type { Zombie } from "../sim/Simulation";
import { toX, toZ } from "./space";

interface Look {
  scale: number;
  skin: number;
  clothes: number;
  pace: number;
  /** Makes a body wider without making it taller. */
  width?: number;
}

const LOOKS: Record<ZombieKind, Look> = {
  walker: { scale: 1, skin: 0x7fae4e, clothes: 0x4a5c74, pace: 5 },
  runner: { scale: 0.88, skin: 0xb9c955, clothes: 0x8a3b3b, pace: 13 },
  brute: { scale: 1.55, skin: 0x5d9455, clothes: 0x574069, pace: 3.5 },
  spitter: { scale: 1, skin: 0xa6f02c, clothes: 0x1f6b5c, pace: 4 },
  exploder: { scale: 0.95, skin: 0xff9a3c, clothes: 0xb8401a, pace: 9, width: 1.5 },
  boss: { scale: 2.7, skin: 0xa33d3d, clothes: 0x2b2030, pace: 3 }
};
const FLASH = new THREE.Color(0xffffff);
/** Blinks before a special attack. */
const WARNING = new THREE.Color(0xff5a1f);
const FALL_MS = 260;
const CORPSE_MS = 1500;
const CAPACITY = SPAWN.maxAlive + 60;

/** A body part drawn for every zombie with one draw call. */
interface Part {
  mesh: THREE.InstancedMesh;
  color: "skin" | "clothes" | "none";
  /** Joint position on a 1.8 m tall body. */
  joint: THREE.Vector3;
  swing: number;
}

interface Corpse {
  zombie: Zombie;
  ageMs: number;
}

/**
 * Draws the whole horde with instancing: the number of draw calls stays the same
 * whether there is 1 zombie or 70.
 */
export class HordeView {
  readonly group = new THREE.Group();
  private readonly parts: Part[] = [];
  private corpses: Corpse[] = [];
  private timeMs = 0;
  private slot = 0;

  private readonly base = new THREE.Matrix4();
  private readonly local = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();

  constructor() {
    const body = () => new THREE.MeshLambertMaterial();
    const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) =>
      new THREE.BoxGeometry(w, h, d).translate(x, y, z);

    // Bodies face +X. Each geometry is offset so that it rotates around its joint.
    this.addPart(box(0.34, 0.75, 0.62), body(), "clothes", [0, 1.13, 0], 0);
    this.addPart(new THREE.IcosahedronGeometry(0.24, 1), body(), "skin", [0.06, 1.68, 0], 0);
    for (const side of [-1, 1]) {
      this.addPart(box(0.24, 0.8, 0.24, 0, -0.4, 0), body(), "clothes", [0, 0.8, side * 0.17], side * 0.55);
      this.addPart(box(0.66, 0.16, 0.16, 0.33, 0, 0), body(), "skin", [0.08, 1.36, side * 0.36], side * 0.16);
      this.addPart(
        box(0.06, 0.07, 0.07),
        new THREE.MeshBasicMaterial({ color: 0xff3020 }),
        "none",
        [0.27, 1.72, side * 0.09],
        0
      );
    }
  }

  clear(): void {
    this.corpses = [];
  }

  addCorpse(zombie: Zombie): void {
    // Exploders leave nothing behind.
    if (zombie.kind === "exploder") return;
    this.corpses.push({ zombie, ageMs: 0 });
    if (this.corpses.length > CAPACITY - SPAWN.maxAlive) this.corpses.shift();
  }

  update(zombies: readonly Zombie[], deltaMs: number): void {
    this.timeMs += deltaMs;
    this.slot = 0;
    for (const zombie of zombies) this.draw(zombie, 0, 0);

    this.corpses = this.corpses.filter((corpse) => (corpse.ageMs += deltaMs) < CORPSE_MS);
    for (const { zombie, ageMs } of this.corpses) {
      const sink = Math.max(0, (ageMs - 900) / (CORPSE_MS - 900));
      this.draw(zombie, Math.min(1, ageMs / FALL_MS), sink);
    }

    for (const { mesh } of this.parts) {
      mesh.count = this.slot;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private addPart(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    color: Part["color"],
    joint: [number, number, number],
    swing: number
  ): void {
    const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = color !== "none";
    mesh.receiveShadow = color !== "none";
    // Instances move every frame, so the automatic bounds would be out of date.
    mesh.frustumCulled = false;
    if (color !== "none") {
      for (let i = 0; i < CAPACITY; i++) mesh.setColorAt(i, FLASH);
    }
    mesh.count = 0;
    this.group.add(mesh);
    this.parts.push({ mesh, color, joint: new THREE.Vector3(...joint), swing });
  }

  /** `fall` goes from 0 (standing) to 1 (on its back), `sink` from 0 to 1 (underground). */
  private draw(zombie: Zombie, fall: number, sink: number): void {
    if (this.slot >= CAPACITY) return;
    const look = LOOKS[zombie.kind];
    const phase = (this.timeMs / 1000) * look.pace + zombie.id * 1.7;
    const alive = fall === 0;
    const width = look.scale * (look.width ?? 1);
    let tint: THREE.Color | null = null;
    if (alive && zombie.flashMs > 0) tint = FLASH;
    else if (alive && Math.floor(zombie.windupMs / 90) % 2 === 1) tint = WARNING;

    this.position.set(toX(zombie.x), fall * 0.18 - sink * 0.9, toZ(zombie.y));
    // Turn towards the target first, then tip backwards. Swaying makes the walk look unsteady.
    this.euler.set(alive ? Math.sin(phase) * 0.07 : 0, -zombie.angle, (fall * Math.PI) / 2, "YZX");
    this.rotation.setFromEuler(this.euler);
    this.base.compose(this.position, this.rotation, this.scale.set(width, look.scale, width));

    for (const { mesh, color, joint, swing } of this.parts) {
      this.euler.set(0, 0, alive ? Math.sin(phase) * swing : 0);
      this.local.makeRotationFromEuler(this.euler).setPosition(joint);
      mesh.setMatrixAt(this.slot, this.local.premultiply(this.base));
      if (color !== "none") {
        mesh.setColorAt(this.slot, tint ?? this.color.setHex(look[color]));
      }
    }
    this.slot++;
  }
}
