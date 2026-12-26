import * as THREE from "three";
import { JUMP } from "../config/gameConfig";
import type { Bullet } from "../sim/Simulation";
import { GUN_HEIGHT, toX, toZ } from "./space";

const MAX_BULLETS = 100;
const MAX_DROPS = 220;
const MAX_STAINS = 70;
const MAX_SCORCHES = 30;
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

/** Flat marks on the ground. The oldest one is replaced when all are used. */
interface Marks {
  mesh: THREE.InstancedMesh;
  max: number;
  height: number;
  next: number;
}

/** White is where the mark shows. */
function drawSplat(context: CanvasRenderingContext2D): void {
  context.fillStyle = "#fff";
  const dot = (angle: number, distance: number, radius: number) => {
    context.beginPath();
    context.arc(64 + Math.cos(angle) * distance, 64 + Math.sin(angle) * distance, radius, 0, Math.PI * 2);
    context.fill();
  };
  dot(0, 0, 27);
  for (let i = 0; i < 26; i++) {
    const far = (i * 0.37) % 1;
    dot(i * 2.4, 22 + far * 34, 11 - far * 9);
  }
}

function drawBurn(context: CanvasRenderingContext2D): void {
  const fade = context.createRadialGradient(64, 64, 6, 64, 64, 60);
  fade.addColorStop(0, "rgba(255,255,255,0.95)");
  fade.addColorStop(0.45, "rgba(255,255,255,0.6)");
  fade.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = fade;
  // Uneven rays, as soot is thrown outwards.
  for (let i = 0; i < 34; i++) {
    const angle = i * 2.4;
    const reach = 30 + ((i * 0.61) % 1) * 32;
    context.globalAlpha = 0.4;
    context.beginPath();
    context.moveTo(64, 64);
    context.arc(64, 64, reach, angle, angle + 0.5);
    context.fill();
  }
  context.globalAlpha = 1;
}

/** Tracers, blood, dust and ground stains. All instanced, with fixed limits. */
export class EffectsView {
  readonly group = new THREE.Group();
  private readonly tracers: THREE.InstancedMesh;
  private readonly particles: THREE.InstancedMesh;
  private readonly stains: Marks;
  private readonly scorches: Marks;
  private drops: Drop[] = [];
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
    this.scorches = this.marks(MAX_SCORCHES, 0x0b0a09, 0.85, 0.05, drawBurn);
    this.stains = this.marks(MAX_STAINS, 0x4a100b, 0.85, 0.075, drawSplat);
  }

  clear(): void {
    this.drops = [];
    for (const marks of [this.stains, this.scorches]) marks.next = marks.mesh.count = 0;
  }

  bleed(x: number, y: number, amount: number): void {
    this.scatter(x, y, amount, GUN_HEIGHT, BLOOD);
  }

  kickUpDust(x: number, y: number, amount = 2): void {
    this.scatter(x, y, amount, 0.2, DUST);
  }

  spark(x: number, y: number): void {
    this.scatter(x, y, 3, GUN_HEIGHT, SPARK);
  }

  explode(x: number, y: number): void {
    this.scatter(x, y, 22, 0.8, EMBER);
    this.mark(this.scorches, x, y, 3.6 + Math.random() * 1.2, 1);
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
    this.mark(this.stains, x, y, 1.3 + Math.random() * 1.1, 0.7 + Math.random() * 0.3);
  }

  /** Marks stay until the run ends, or until newer ones need their place. */
  private mark(marks: Marks, x: number, y: number, size: number, squash: number): void {
    const { dummy } = this;
    const { mesh, max, height, next } = marks;
    dummy.position.set(toX(x), height + next * 0.0002, toZ(y));
    dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
    dummy.scale.set(size, 1, size * squash);
    dummy.updateMatrix();
    mesh.setMatrixAt(next, dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = Math.max(mesh.count, next + 1);
    marks.next = (next + 1) % max;
  }

  update(bullets: readonly Bullet[], deltaMs: number): void {
    const { dummy } = this;
    dummy.scale.setScalar(1);

    let count = 0;
    for (const bullet of bullets) {
      if (count >= MAX_BULLETS || bullet.travelled < HIDDEN_DISTANCE) continue;
      // Shots from the air come down to the height of the zombies.
      const drop = bullet.height * JUMP.heightMetres * Math.max(0, 1 - bullet.travelled / 260);
      dummy.position.set(toX(bullet.x), GUN_HEIGHT + 0.06 + drop, toZ(bullet.y));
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

  private marks(max: number, color: number, opacity: number, height: number, draw: (c: CanvasRenderingContext2D) => void): Marks {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D is unavailable");
    context.fillRect(0, 0, 128, 128);
    draw(context);
    const alphaMap = new THREE.CanvasTexture(canvas);
    const material = new THREE.MeshLambertMaterial({ color, opacity, alphaMap, transparent: true, depthWrite: false });
    return { mesh: this.instanced(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material, max), max, height, next: 0 };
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
