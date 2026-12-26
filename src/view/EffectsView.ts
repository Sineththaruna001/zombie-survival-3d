import * as THREE from "three";
import type { Bullet } from "../sim/Simulation";
import { GUN_HEIGHT, toX, toZ } from "./space";

const MAX_BULLETS = 100;
const MAX_DROPS = 220;
const MAX_STAINS = 70;
/** Bullets start inside the player, so they stay hidden until they pass the muzzle. */
const HIDDEN_DISTANCE = 34;

interface Drop {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  color: THREE.Color;
}

const BLOOD = new THREE.Color(0xa01c12);
const DUST = new THREE.Color(0xb9b39d);
const SPARK = new THREE.Color(0xffd27a);
const EMBER = new THREE.Color(0xff7a1f);

/** Tracers, blood, dust and ground stains. All instanced, with fixed limits. */
export class EffectsView {
  readonly group = new THREE.Group();
  private readonly tracers: THREE.InstancedMesh;
  private readonly particles: THREE.InstancedMesh;
  private readonly stains: THREE.InstancedMesh;
  private drops: Drop[] = [];
  private nextStain = 0;
  private readonly dummy = new THREE.Object3D();

  constructor() {
    this.tracers = this.instanced(
      new THREE.BoxGeometry(0.75, 0.07, 0.07),
      new THREE.MeshBasicMaterial({ color: 0xffe08a }),
      MAX_BULLETS
    );
    this.particles = this.instanced(
      new THREE.BoxGeometry(0.11, 0.11, 0.11),
      new THREE.MeshLambertMaterial(),
      MAX_DROPS
    );
    this.stains = this.instanced(
      new THREE.CircleGeometry(0.55, 10).rotateX(-Math.PI / 2),
      new THREE.MeshLambertMaterial({ color: 0x4a100b, transparent: true, opacity: 0.75, depthWrite: false }),
      MAX_STAINS
    );
  }

  clear(): void {
    this.drops = [];
    this.stains.count = 0;
    this.nextStain = 0;
  }

  bleed(x: number, y: number, amount: number): void {
    this.scatter(x, y, amount, GUN_HEIGHT, BLOOD);
  }

  kickUpDust(x: number, y: number): void {
    this.scatter(x, y, 2, 0.2, DUST);
  }

  spark(x: number, y: number): void {
    this.scatter(x, y, 3, GUN_HEIGHT, SPARK);
  }

  explode(x: number, y: number): void {
    this.scatter(x, y, 22, 0.8, EMBER);
  }

  private scatter(x: number, y: number, amount: number, height: number, color: THREE.Color): void {
    for (let i = 0; i < amount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1 + Math.random() * 3.5;
      this.drops.push({
        position: new THREE.Vector3(toX(x), height, toZ(y)),
        velocity: new THREE.Vector3(Math.cos(angle) * speed, 1 + Math.random() * 3, Math.sin(angle) * speed),
        life: 0.7,
        color
      });
    }
    if (this.drops.length > MAX_DROPS) this.drops.splice(0, this.drops.length - MAX_DROPS);
  }

  stain(x: number, y: number): void {
    const { dummy } = this;
    dummy.position.set(toX(x), 0.075 + this.nextStain * 0.0002, toZ(y));
    dummy.rotation.set(0, Math.random() * Math.PI, 0);
    dummy.scale.set(0.8 + Math.random() * 0.8, 1, 0.6 + Math.random() * 0.6);
    dummy.updateMatrix();
    this.stains.setMatrixAt(this.nextStain, dummy.matrix);
    this.stains.instanceMatrix.needsUpdate = true;
    this.stains.count = Math.max(this.stains.count, this.nextStain + 1);
    this.nextStain = (this.nextStain + 1) % MAX_STAINS;
  }

  update(bullets: readonly Bullet[], deltaMs: number): void {
    const { dummy } = this;
    dummy.scale.setScalar(1);

    let count = 0;
    for (const bullet of bullets) {
      if (count >= MAX_BULLETS || bullet.travelled < HIDDEN_DISTANCE) continue;
      dummy.position.set(toX(bullet.x), GUN_HEIGHT + 0.06, toZ(bullet.y));
      dummy.rotation.set(0, -bullet.angle, 0);
      dummy.updateMatrix();
      this.tracers.setMatrixAt(count++, dummy.matrix);
    }
    this.tracers.count = count;
    this.tracers.instanceMatrix.needsUpdate = true;

    const seconds = deltaMs / 1000;
    this.drops = this.drops.filter((drop) => (drop.life -= seconds) > 0);
    this.drops.forEach((drop, i) => {
      drop.velocity.y -= 12 * seconds;
      drop.position.addScaledVector(drop.velocity, seconds);
      if (drop.position.y < 0.08) {
        drop.position.y = 0.08;
        drop.velocity.set(0, 0, 0);
      }
      dummy.position.copy(drop.position);
      dummy.rotation.set(drop.life * 9, drop.life * 7, 0);
      dummy.scale.setScalar(Math.min(1, drop.life * 3));
      dummy.updateMatrix();
      this.particles.setMatrixAt(i, dummy.matrix);
      this.particles.setColorAt(i, drop.color);
    });
    this.particles.count = this.drops.length;
    this.particles.instanceMatrix.needsUpdate = true;
    if (this.particles.instanceColor) this.particles.instanceColor.needsUpdate = true;
  }

  private instanced(geometry: THREE.BufferGeometry, material: THREE.Material, max: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, max);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.group.add(mesh);
    return mesh;
  }
}
