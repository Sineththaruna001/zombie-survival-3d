import * as THREE from "three";
import type { WeaponId } from "../config/gameConfig";
import type { PlayerState } from "../sim/Simulation";
import { GUN_HEIGHT, toX, toZ } from "./space";

const FLASH_MS = 45;

/** Barrel size in metres, measured from the player's hands. */
const GUN_START = 0.22;
const GUNS: Record<WeaponId, { length: number; thickness: number; color: number; flash: number }> = {
  pistol: { length: 0.6, thickness: 0.12, color: 0x15181b, flash: 0.9 },
  shotgun: { length: 0.95, thickness: 0.18, color: 0x6b4423, flash: 1.7 },
  smg: { length: 0.72, thickness: 0.16, color: 0x3c4654, flash: 0.8 },
  rifle: { length: 1.3, thickness: 0.11, color: 0x4d5a34, flash: 1.3 }
};

/** The survivor, their gun, flashlight and muzzle flash. */
export class PlayerView {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly legs: THREE.Mesh[] = [];
  private readonly gun = new THREE.Group();
  private readonly barrel: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
  private readonly muzzleLight = new THREE.PointLight(0xffb347, 0, 9);
  private readonly muzzleFlash: THREE.Mesh;
  private flashMs = 0;
  private walkMs = 0;
  private fall = 0;

  constructor() {
    const material = (color: number) => new THREE.MeshLambertMaterial({ color });
    const box = (
      parent: THREE.Object3D,
      color: number,
      size: [number, number, number],
      at: [number, number, number]
    ) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material(color));
      mesh.position.set(...at);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Faces +X, like the zombies.
    box(this.body, 0x2f8fe0, [0.36, 0.72, 0.6], [0, 1.14, 0]);
    box(this.body, 0x28333d, [0.22, 0.52, 0.44], [-0.27, 1.18, 0]);
    const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), material(0xe0b08c));
    head.position.set(0.02, 1.68, 0);
    head.castShadow = true;
    this.body.add(head);
    box(this.body, 0x1d5f9c, [0.44, 0.12, 0.42], [0.02, 1.86, 0]);
    box(this.body, 0x1d5f9c, [0.22, 0.05, 0.38], [0.3, 1.82, 0]);
    for (const side of [-1, 1]) {
      const leg = box(this.body, 0x3a4450, [0.24, 0.8, 0.24], [0, 0.8, side * 0.16]);
      leg.geometry.translate(0, -0.4, 0);
      this.legs.push(leg);
      const arm = box(this.body, 0x2f8fe0, [0.55, 0.15, 0.15], [0.28, 1.27, side * 0.24]);
      arm.rotation.y = side * 0.38;
    }

    this.barrel = box(this.gun, 0x15181b, [1, 1, 1], [0, GUN_HEIGHT + 0.06, 0]);
    box(this.gun, 0x15181b, [0.12, 0.26, 0.08], [0.5, GUN_HEIGHT - 0.1, 0]);
    this.muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.2),
      new THREE.MeshBasicMaterial({ color: 0xffdc80 })
    );
    this.muzzleFlash.position.y = GUN_HEIGHT + 0.06;
    this.muzzleFlash.visible = false;
    this.muzzleLight.position.set(1.4, GUN_HEIGHT + 0.4, 0);
    this.gun.add(this.muzzleFlash, this.muzzleLight);
    this.body.add(this.gun);

    const flashlight = new THREE.SpotLight(0xfff1cf, 140, 22, 0.42, 0.6, 1.6);
    flashlight.position.set(0.5, 1.6, 0);
    flashlight.target.position.set(8, 0.4, 0);
    this.body.add(flashlight, flashlight.target);

    this.group.add(this.body);
    this.setWeapon("pistol");
  }

  setWeapon(id: WeaponId): void {
    const { length, thickness, color, flash } = GUNS[id];
    this.barrel.scale.set(length, thickness, thickness * 0.8);
    this.barrel.position.x = GUN_START + length / 2;
    this.barrel.material.color.setHex(color);
    this.muzzleFlash.scale.set(1.8 * flash, flash, flash);
    this.muzzleFlash.position.x = GUN_START + length + 0.18;
    this.muzzleLight.position.x = GUN_START + length + 0.3;
  }

  shoot(): void {
    this.flashMs = FLASH_MS;
    this.muzzleFlash.rotation.x = Math.random() * Math.PI;
  }

  update(player: PlayerState, isOver: boolean, deltaMs: number): void {
    this.group.position.set(toX(player.x), 0, toZ(player.y));
    this.fall = isOver ? Math.min(1, this.fall + deltaMs / 350) : 0;
    this.body.rotation.set(0, -player.angle, (this.fall * Math.PI) / 2, "YZX");
    // Crouch during a dash.
    this.body.scale.y = player.dashMs > 0 ? 0.8 : 1;
    this.body.position.y = this.fall * 0.2;

    this.walkMs = player.moving && !isOver ? this.walkMs + deltaMs : 0;
    const stride = Math.sin(this.walkMs / 75) * 0.7;
    this.legs[0].rotation.z = stride;
    this.legs[1].rotation.z = -stride;

    this.flashMs = Math.max(0, this.flashMs - deltaMs);
    this.muzzleFlash.visible = this.flashMs > 0;
    this.muzzleLight.intensity = this.flashMs > 0 ? 40 : 0;
    this.gun.position.x = this.flashMs > 0 ? -0.08 : 0;

    // Blink while briefly immune after a hit.
    this.body.visible = isOver || Math.floor(player.invulnerableMs / 80) % 2 === 0;
  }
}
