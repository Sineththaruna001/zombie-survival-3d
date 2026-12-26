import * as THREE from "three";
import { BOSS, EXPLODER, SPIT, UNITS_PER_METRE, ZOMBIES } from "../config/gameConfig";
import type { Spit, Zombie } from "../sim/Simulation";
import { GUN_HEIGHT, toX, toZ } from "./space";

const MAX_SPITS = 80;
const MAX_FUSES = 24;
const MAX_BLASTS = 10;
const BLAST_MS = 380;
const BLAST_RADIUS = EXPLODER.blastRadius / UNITS_PER_METRE;

interface Blast {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  ageMs: number;
}

/** Everything the player must dodge: spit, fuse circles, explosions and the boss's charge path. */
export class ThreatsView {
  readonly group = new THREE.Group();
  private readonly spits: THREE.InstancedMesh;
  private readonly fuses: THREE.InstancedMesh;
  private readonly lane: THREE.Mesh;
  private readonly blasts: Blast[] = [];
  private nextBlast = 0;
  private readonly dummy = new THREE.Object3D();

  constructor() {
    const warning = () =>
      new THREE.MeshBasicMaterial({ color: 0xff4a2a, transparent: true, opacity: 0.32, depthWrite: false });
    this.spits = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry((SPIT.radius / UNITS_PER_METRE) * 1.1, 1),
      new THREE.MeshBasicMaterial({ color: 0xb6ff3c }),
      MAX_SPITS
    );
    this.fuses = new THREE.InstancedMesh(
      new THREE.CircleGeometry(BLAST_RADIUS, 32).rotateX(-Math.PI / 2),
      warning(),
      MAX_FUSES
    );
    for (const mesh of [this.spits, this.fuses]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
    }

    const length = (BOSS.chargeSpeed * BOSS.chargeMs) / 1000 / UNITS_PER_METRE;
    const width = (ZOMBIES.boss.radius * 2) / UNITS_PER_METRE;
    this.lane = new THREE.Mesh(
      new THREE.PlaneGeometry(length, width).rotateX(-Math.PI / 2).translate(length / 2, 0, 0),
      warning()
    );
    this.lane.visible = false;
    this.group.add(this.spits, this.fuses, this.lane);

    const sphere = new THREE.IcosahedronGeometry(BLAST_RADIUS, 2);
    for (let i = 0; i < MAX_BLASTS; i++) {
      const material = new THREE.MeshBasicMaterial({ color: 0xffa02e, transparent: true, depthWrite: false });
      const mesh = new THREE.Mesh(sphere, material);
      mesh.visible = false;
      this.group.add(mesh);
      this.blasts.push({ mesh, ageMs: BLAST_MS });
    }
  }

  clear(): void {
    for (const blast of this.blasts) blast.ageMs = BLAST_MS;
  }

  explode(x: number, y: number): void {
    const blast = this.blasts[this.nextBlast];
    this.nextBlast = (this.nextBlast + 1) % MAX_BLASTS;
    blast.ageMs = 0;
    blast.mesh.position.set(toX(x), 0.4, toZ(y));
  }

  update(spits: readonly Spit[], zombies: readonly Zombie[], deltaMs: number): void {
    const { dummy } = this;
    this.spits.count = Math.min(spits.length, MAX_SPITS);
    for (let i = 0; i < this.spits.count; i++) {
      dummy.position.set(toX(spits[i].x), GUN_HEIGHT, toZ(spits[i].y));
      dummy.updateMatrix();
      this.spits.setMatrixAt(i, dummy.matrix);
    }
    this.spits.instanceMatrix.needsUpdate = true;

    let fuses = 0;
    this.lane.visible = false;
    for (const zombie of zombies) {
      if (zombie.windupMs === 0) continue;
      if (zombie.kind === "exploder" && fuses < MAX_FUSES) {
        dummy.position.set(toX(zombie.x), 0.11 + fuses * 0.001, toZ(zombie.y));
        dummy.updateMatrix();
        this.fuses.setMatrixAt(fuses++, dummy.matrix);
      }
      if (zombie.kind === "boss" && zombie.attack === "charge") {
        this.lane.visible = true;
        this.lane.position.set(toX(zombie.x), 0.1, toZ(zombie.y));
        this.lane.rotation.y = -zombie.angle;
      }
    }
    this.fuses.count = fuses;
    this.fuses.instanceMatrix.needsUpdate = true;

    for (const blast of this.blasts) {
      blast.ageMs = Math.min(BLAST_MS, blast.ageMs + deltaMs);
      const progress = blast.ageMs / BLAST_MS;
      blast.mesh.visible = progress < 1;
      blast.mesh.scale.setScalar(0.25 + 0.75 * Math.sqrt(progress));
      blast.mesh.material.opacity = 0.85 * (1 - progress);
    }
  }
}
