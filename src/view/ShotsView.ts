import * as THREE from "three";
import { JUMP, UNITS_PER_METRE, type WeaponId } from "../config/gameConfig";
import type { Bullet } from "../sim/Simulation";
import { GUN_HEIGHT, toX, toZ } from "./space";

/** Bullets start at the player's center, so shots are drawn from the muzzle and join the real path after this many metres. */
const JOIN_DISTANCE = 5;
const MAX_FLARES = 320;
/** Lightning behind the head of a ray, in metres. */
const RAY_LENGTH = 11;
const RAY_STEP = 0.55;
const RAY_FADE_MS = 170;
/** How often the lightning changes shape. */
const FLICKER_MS = 40;

type Shape = "glow" | "ring" | "streak";
const LIMITS: Record<Shape, number> = { glow: 420, ring: 160, streak: 420 };

const ORANGE = new THREE.Color(0xff6a1a);
const BLUE = new THREE.Color(0x3f8cff);
const FROST = new THREE.Color(0x86d8ff);
const MIST = new THREE.Color(0x3d7596);
const CYAN = new THREE.Color(0x27e6e0);
const YELLOW = new THREE.Color(0xffc040);
const VIOLET = new THREE.Color(0x8a7bff);
const WHITE = new THREE.Color(0xe8f4ff);

/** The color each gun throws on its surroundings. */
export const SHOT_COLORS: Record<WeaponId, THREE.Color> = { pistol: ORANGE, shotgun: FROST, smg: CYAN, rifle: VIOLET };

/** A short-lived piece of light. */
interface Flare {
  shape: Shape;
  color: THREE.Color;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  /** Size in metres at the start and the end. */
  from: number;
  to: number;
  ageMs: number;
  lifeMs: number;
}

/** Where a shot left the gun. */
interface Origin {
  /** How far the muzzle is along the path, in metres. */
  start: number;
  /** How far the muzzle is from the path. */
  offset: THREE.Vector3;
}

interface Ray {
  angle: number;
  /** The end of the lightning, and how far it reaches back. */
  head: THREE.Vector3;
  length: number;
  /** Metres from the muzzle to the head. */
  flown: number;
  offset: THREE.Vector3;
  fadeMs: number;
  /** Gives each ray its own shape. */
  seed: number;
}

/** What the guns fire: energy rings, ice, laser bolts and lightning. */
export class ShotsView {
  readonly group = new THREE.Group();
  private readonly meshes: Record<Shape, THREE.InstancedMesh>;
  private flares: Flare[] = [];
  private readonly rays = new Map<Bullet, Ray>();
  private readonly origins = new WeakMap<Bullet, Origin>();
  /** Where each survivor last fired from. */
  private readonly muzzles = new Map<number, THREE.Vector3>();
  private readonly dummy = new THREE.Object3D();
  private readonly tint = new THREE.Color();
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly joint = new THREE.Vector3();
  private timeMs = 0;

  constructor() {
    this.meshes = {
      glow: this.instanced("glow", new THREE.PlaneGeometry(1, 1), glowTexture()),
      ring: this.instanced("ring", new THREE.TorusGeometry(0.5, 0.055, 5, 18)),
      // Pointed at both ends, along Z.
      streak: this.instanced("streak", new THREE.OctahedronGeometry(0.5))
    };
  }

  clear(): void {
    this.flares = [];
    this.rays.clear();
    this.muzzles.clear();
  }

  /** The burst of light at the muzzle. */
  fire(weapon: WeaponId, muzzle: THREE.Vector3, angle: number, by: number): void {
    this.muzzles.set(by, muzzle);
    const push = (speed: number, spread = 0) => {
      const turn = angle + (Math.random() - 0.5) * spread;
      return new THREE.Vector3(Math.cos(turn) * speed, (Math.random() - 0.3) * spread, Math.sin(turn) * speed);
    };
    switch (weapon) {
      case "pistol":
        this.flare("glow", BLUE, muzzle, 0.9, 0.3, 90);
        this.flare("ring", ORANGE, muzzle, 0.2, 0.95, 170, push(2.5));
        break;
      case "shotgun":
        this.flare("glow", FROST, muzzle, 1.5, 0.6, 110);
        for (let i = 0; i < 12; i++) this.flare("glow", MIST, muzzle, 0.35, 1.5, 380 + i * 25, push(2 + i * 0.75, 0.9));
        for (let i = 0; i < 5; i++) this.flare("streak", WHITE, muzzle, 0.22, 0.05, 260, push(5 + i, 1.3));
        break;
      case "smg":
        this.flare("glow", CYAN, muzzle, 0.7, 0.3, 55);
        this.flare("streak", YELLOW, muzzle, 0.3, 0.1, 60, push(3, 2.4));
        break;
      case "rifle":
        this.flare("glow", VIOLET, muzzle, 2, 0.5, 170);
        this.flare("glow", WHITE, muzzle, 0.8, 0.2, 110);
        for (let i = 0; i < 9; i++) this.flare("streak", VIOLET, muzzle, 0.5, 0.1, 110 + i * 14, push(6 + Math.random() * 4, 2.6));
        break;
    }
  }

  /** Where a shot lands on something. */
  impact(weapon: WeaponId, x: number, y: number): void {
    const at = this.joint.set(toX(x), GUN_HEIGHT, toZ(y));
    const scatter = (speed: number) => {
      const turn = Math.random() * Math.PI * 2;
      return new THREE.Vector3(Math.cos(turn) * speed, Math.random() * speed * 0.7, Math.sin(turn) * speed);
    };
    switch (weapon) {
      case "pistol":
        this.flare("ring", ORANGE, at, 0.2, 1.3, 220);
        this.flare("glow", BLUE, at, 0.9, 0.2, 160);
        break;
      case "shotgun":
        this.flare("glow", MIST, at, 0.5, 1.5, 420);
        for (let i = 0; i < 3; i++) this.flare("streak", WHITE, at, 0.24, 0.04, 330, scatter(3.2));
        break;
      case "smg":
        this.flare("glow", CYAN, at, 0.65, 0.15, 110);
        this.flare("streak", CYAN, at, 0.28, 0.05, 140, scatter(4));
        break;
      case "rifle":
        this.flare("glow", VIOLET, at, 1.9, 0.4, 240);
        for (let i = 0; i < 8; i++) this.flare("streak", i % 2 ? WHITE : VIOLET, at, 0.55, 0.06, 240, scatter(6));
        break;
    }
  }

  update(bullets: readonly Bullet[], camera: THREE.Camera, deltaMs: number): void {
    this.timeMs += deltaMs;
    for (const mesh of Object.values(this.meshes)) mesh.count = 0;

    for (const bullet of bullets) {
      const { start, offset } = this.originOf(bullet);
      const flown = bullet.travelled / UNITS_PER_METRE - start;
      if (flown < 0) continue;
      // Shots from the air come down to the height of the zombies.
      const drop = bullet.height * JUMP.heightMetres * Math.max(0, 1 - bullet.travelled / 260);
      const at = this.to.set(toX(bullet.x), GUN_HEIGHT + 0.06 + drop, toZ(bullet.y));
      if (bullet.weapon === "rifle") {
        const length = Math.min(RAY_LENGTH, flown);
        this.rays.set(bullet, {
          angle: bullet.angle, head: at.clone(), length, flown, offset, fadeMs: RAY_FADE_MS,
          seed: this.rays.get(bullet)?.seed ?? Math.random() * 100
        });
      } else this.drawBullet(bullet, at.addScaledVector(offset, toMuzzle(flown)), camera);
    }

    const flying = new Set(bullets);
    for (const [bullet, ray] of this.rays) {
      if (!flying.has(bullet) && (ray.fadeMs -= deltaMs) <= 0) this.rays.delete(bullet);
      else this.drawRay(ray, camera);
    }

    this.flares = this.flares.filter((flare) => (flare.ageMs += deltaMs) < flare.lifeMs);
    for (const flare of this.flares) {
      flare.position.addScaledVector(flare.velocity, deltaMs / 1000);
      const age = flare.ageMs / flare.lifeMs;
      const size = flare.from + (flare.to - flare.from) * age;
      const flat = flare.shape === "streak" ? 0.16 : 1;
      this.aim(flare.velocity);
      this.put(flare.shape, flare.position, [size * flat, size * flat, size], flare.color, 1 - age, camera);
    }

    for (const mesh of Object.values(this.meshes)) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  }

  /** The bullet's first frame comes right after its gun was fired. */
  private originOf(bullet: Bullet): Origin {
    let origin = this.origins.get(bullet);
    if (!origin) {
      const flown = bullet.travelled / UNITS_PER_METRE;
      const forward = new THREE.Vector3(Math.cos(bullet.angle), 0, Math.sin(bullet.angle));
      const center = new THREE.Vector3(toX(bullet.x), GUN_HEIGHT + 0.06 + bullet.height * JUMP.heightMetres, toZ(bullet.y));
      const from = center.addScaledVector(forward, -flown);
      const offset = (this.muzzles.get(bullet.by) ?? from).clone().sub(from);
      const start = offset.dot(forward);
      origin = { start, offset: offset.addScaledVector(forward, -start) };
      this.origins.set(bullet, origin);
    }
    return origin;
  }

  private drawBullet({ weapon, angle, travelled }: Bullet, at: THREE.Vector3, camera: THREE.Camera): void {
    const forward = this.joint.set(Math.cos(angle), 0, Math.sin(angle));
    this.aim(forward);
    switch (weapon) {
      case "pistol":
        this.put("glow", at, [0.75, 0.75, 1], BLUE, 1, camera);
        this.put("glow", at, [0.3, 0.3, 1], WHITE, 1, camera);
        // Rings follow the ball, like the ones around the barrel.
        for (let i = 0; i < 3; i++) {
          const size = 0.46 - i * 0.09 + Math.sin(travelled * 0.06 + i) * 0.05;
          this.put("ring", at.addScaledVector(forward, -0.2), [size, size, size], ORANGE, 1 - i * 0.22, camera);
        }
        break;
      case "shotgun":
        this.put("streak", at, [0.13, 0.13, 0.55], WHITE, 0.95, camera);
        this.put("glow", at, [0.5, 0.5, 1], FROST, 0.6, camera);
        break;
      case "smg":
        this.put("streak", at, [0.13, 0.13, 1.15], CYAN, 1, camera);
        this.put("streak", at, [0.06, 0.06, 0.8], WHITE, 1, camera);
        this.put("glow", at, [0.6, 0.6, 1], CYAN, 0.55, camera);
        break;
    }
  }

  /** Two jagged bolts that meet at the head. */
  private drawRay({ angle, head, length, flown, offset, fadeMs, seed }: Ray, camera: THREE.Camera): void {
    const strength = fadeMs / RAY_FADE_MS;
    const steps = Math.ceil(length / RAY_STEP);
    const shape = Math.floor(this.timeMs / FLICKER_MS) * 7.3 + seed;
    const jag = (n: number) => {
      const value = Math.sin(n * 127.1 + shape * 311.7) * 43758.5453;
      return (value - Math.floor(value) - 0.5) * 2;
    };
    const tip = head.clone().addScaledVector(offset, toMuzzle(flown));
    this.put("glow", tip, [1.1, 1.1, 1], VIOLET, strength, camera);
    for (let bolt = 0; bolt < 2; bolt++) {
      const color = bolt === 0 ? WHITE : VIOLET;
      const width = bolt === 0 ? 0.11 : 0.09;
      const sway = bolt === 0 ? 0.17 : 0.4;
      this.from.copy(tip);
      for (let i = 1; i <= steps; i++) {
        const back = Math.min(length, i * RAY_STEP);
        const side = i === steps ? 0 : jag(i + bolt * 50) * sway;
        this.to.set(
          head.x - Math.cos(angle) * back - Math.sin(angle) * side,
          head.y + (i === steps ? 0 : jag(i + bolt * 50 + 25) * sway * 0.6),
          head.z - Math.sin(angle) * back + Math.cos(angle) * side
        ).addScaledVector(offset, toMuzzle(flown - back));
        const middle = this.joint.addVectors(this.from, this.to).multiplyScalar(0.5);
        const gap = this.from.distanceTo(this.to);
        // The tail is dimmer than the head.
        const light = strength * (1 - (back / RAY_LENGTH) * 0.6);
        if (bolt === 0) this.put("glow", middle, [0.85, 0.85, 1], VIOLET, light * 0.45, camera);
        this.aim(this.from.subVectors(this.to, this.from));
        // Slightly longer than the gap, because the ends are thin.
        this.put("streak", middle, [width, width, gap * 1.5], color, light, camera);
        this.from.copy(this.to);
      }
    }
  }

  private flare(shape: Shape, color: THREE.Color, at: THREE.Vector3, from: number, to: number, lifeMs: number, velocity = new THREE.Vector3()): void {
    if (this.flares.length >= MAX_FLARES) this.flares.shift();
    this.flares.push({ shape, color, position: at.clone(), velocity, from, to, ageMs: 0, lifeMs });
  }

  /** Points the next shape along a direction. Without one, rings lie flat. */
  private aim(direction: THREE.Vector3): void {
    const { dummy } = this;
    dummy.position.set(0, 0, 0);
    if (direction.lengthSq() < 1e-6) dummy.rotation.set(-Math.PI / 2, 0, 0);
    else dummy.lookAt(direction);
  }

  private put(shape: Shape, at: THREE.Vector3, size: [number, number, number], color: THREE.Color, light: number, camera: THREE.Camera): void {
    const mesh = this.meshes[shape];
    if (mesh.count >= LIMITS[shape]) return;
    const { dummy } = this;
    dummy.position.copy(at);
    dummy.scale.fromArray(size);
    // Glows always face the camera.
    dummy.matrix.compose(dummy.position, shape === "glow" ? camera.quaternion : dummy.quaternion, dummy.scale);
    mesh.setMatrixAt(mesh.count, dummy.matrix);
    mesh.setColorAt(mesh.count, this.tint.copy(color).multiplyScalar(light));
    mesh.count++;
  }

  private instanced(shape: Shape, geometry: THREE.BufferGeometry, map: THREE.Texture | null = null): THREE.InstancedMesh {
    // Light adds up, so fading out means getting darker.
    const material = new THREE.MeshBasicMaterial({
      map, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false
    });
    const mesh = new THREE.InstancedMesh(geometry, material, LIMITS[shape]);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, WHITE);
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.group.add(mesh);
    return mesh;
  }
}

/** 1 at the muzzle, 0 once the shot has joined its real path. */
function toMuzzle(flown: number): number {
  return 1 - THREE.MathUtils.smoothstep(flown, 0, JOIN_DISTANCE);
}

export function glowTexture(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const fade = context.createRadialGradient(32, 32, 0, 32, 32, 32);
  fade.addColorStop(0, "rgba(255,255,255,1)");
  fade.addColorStop(0.3, "rgba(255,255,255,0.45)");
  fade.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = fade;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}
