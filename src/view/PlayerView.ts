import * as THREE from "three";
import { JUMP, type WeaponId } from "../config/gameConfig";
import { jumpHeight, type PlayerState } from "../sim/Simulation";
import { toLambert, type Models } from "./models";
import { GUN_HEIGHT, toX, toZ } from "./space";

const FLASH_MS = 45;
const HEIGHT = 1.85;
const HURT_MS = 320;
const HURT_RED = new THREE.Color(0xd01408);
/** The middle of each muzzle, in metres from the grip (up, forward), and the size of its flash. */
const GUNS: Record<WeaponId, { muzzle: [number, number]; flash: number }> = {
  pistol: { muzzle: [0.21, 0.48], flash: 0.9 },
  shotgun: { muzzle: [0.34, 0.56], flash: 1.7 },
  smg: { muzzle: [0.18, 0.79], flash: 0.8 },
  rifle: { muzzle: [-0.02, 1.03], flash: 1.3 }
};

/** The survivor, their gun, flashlight and muzzle flash. */
export class PlayerView {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly guns = new Map<WeaponId, THREE.Object3D>();
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private current = "";
  private readonly muzzleLight = new THREE.PointLight(0xffb347, 0, 9);
  private readonly model: THREE.Object3D;
  private readonly muzzleFlash: THREE.Mesh;
  private flashMs = 0;
  private hurtMs = 0;
  private readonly hurtAxis = new THREE.Vector3();
  private readonly materials: THREE.MeshLambertMaterial[] = [];
  private lastX = 0;
  private lastY = 0;

  constructor({ survivor, guns }: Models) {
    const model = survivor.scene;
    const bounds = new THREE.Box3().setFromObject(model);
    model.scale.setScalar(HEIGHT / bounds.max.y);
    // The model faces +Z, and angle 0 in the simulation is +X.
    model.rotation.y = Math.PI / 2;
    model.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const material = toLambert(child.material);
      child.material = material;
      this.materials.push(material);
      child.castShadow = child.receiveShadow = true;
      // The pose moves outside the bounds of the resting model.
      child.frustumCulled = false;
    });
    this.body.add(model);
    this.model = model;

    const grip = model.getObjectByName("Grip");
    if (!grip) throw new Error("The survivor has no grip for the guns");
    // The guns are in metres, but the hand is scaled with the survivor.
    grip.scale.setScalar(1 / model.scale.x);
    for (const id of Object.keys(GUNS) as WeaponId[]) {
      const gun = guns.getObjectByName(id);
      if (!gun) throw new Error(`Missing gun ${id}`);
      gun.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        child.castShadow = !(child.material as THREE.Material).transparent;
        child.receiveShadow = true;
        child.frustumCulled = false;
      });
      grip.add(gun);
      this.guns.set(id, gun);
    }
    this.mixer = new THREE.AnimationMixer(model);
    // The flinch is added on top of whatever the player is doing.
    const flinch = survivor.animations.find(({ name }) => name === "HitReact")!;
    THREE.AnimationUtils.makeClipAdditive(flinch);
    for (const clip of survivor.animations) this.actions.set(clip.name, this.mixer.clipAction(clip));
    const death = this.actions.get("Death")!;
    death.setLoop(THREE.LoopOnce, 1);
    death.clampWhenFinished = true;
    this.actions.get("HitReact")!.setLoop(THREE.LoopOnce, 1);

    this.muzzleFlash = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.17),
      new THREE.MeshBasicMaterial({ color: 0xffdc80 })
    );
    this.muzzleFlash.visible = false;
    this.muzzleLight.position.set(1.4, GUN_HEIGHT + 0.4, 0);

    const flashlight = new THREE.SpotLight(0xfff1cf, 140, 22, 0.42, 0.6, 1.6);
    flashlight.position.set(0.5, 1.6, 0);
    flashlight.target.position.set(8, 0.4, 0);
    this.body.add(this.muzzleLight, flashlight, flashlight.target);

    this.group.add(this.body);
    this.setWeapon("pistol");
    this.play("Idle_Gun");
  }

  setWeapon(id: WeaponId): void {
    const gun = this.guns.get(id)!;
    if (this.muzzleFlash.parent === gun) return;
    for (const each of this.guns.values()) each.visible = each === gun;
    // The flash is attached to the gun, so it stays at the muzzle while the arms move.
    const { muzzle: [up, forward], flash } = GUNS[id];
    gun.add(this.muzzleFlash);
    this.muzzleFlash.position.set(0, up, forward + 0.1 * flash);
    this.muzzleFlash.scale.set(flash, flash, flash * 1.8);
  }

  /** Lasts until the next setWeapon. Drawing every gun once while loading avoids a stutter when first switching. */
  showAllGuns(): void {
    for (const gun of this.guns.values()) gun.visible = true;
    this.muzzleFlash.removeFromParent();
  }

  shoot(): void {
    this.flashMs = FLASH_MS;
    this.muzzleFlash.rotation.z = Math.random() * Math.PI;
  }

  /** Flinches and is knocked back. `angle` is the direction of the blow in the simulation. */
  hurt(angle: number): void {
    this.hurtMs = HURT_MS;
    // Tips over away from the blow.
    this.hurtAxis.set(Math.sin(angle), 0, -Math.cos(angle));
    this.actions.get("HitReact")!.reset().play();
  }

  /** Forgets the last hit when a new run starts. */
  reset(): void {
    this.hurtMs = 0;
    this.actions.get("HitReact")!.stop();
  }

  update(player: PlayerState, isOver: boolean, deltaMs: number): void {
    this.group.position.set(toX(player.x), 0, toZ(player.y));
    this.body.rotation.y = -player.angle;
    // The rules stop when the player dies, so someone who died in the air still has to fall.
    this.body.position.y = isOver
      ? Math.max(0, this.body.position.y - (deltaMs / 1000) * 6)
      : jumpHeight(player) * JUMP.heightMetres;

    // Running away from the aim plays the steps backwards.
    const forward =
      (player.x - this.lastX) * Math.cos(player.angle) + (player.y - this.lastY) * Math.sin(player.angle);
    this.lastX = player.x;
    this.lastY = player.y;
    if (isOver) this.play("Death");
    else if (player.dashMs > 0 || player.jumpMs > 0) this.play("Jump_Idle");
    else if (player.moving) {
      this.play("Run_Gun");
      if (deltaMs > 0) this.actions.get("Run_Gun")!.timeScale = forward < -0.2 ? -1.25 : 1.25;
    } else this.play("Idle_Gun");
    this.mixer.update(deltaMs / 1000);

    this.hurtMs = Math.max(0, this.hurtMs - deltaMs);
    const pain = this.hurtMs / HURT_MS;
    // Rises fast and settles slowly.
    this.group.quaternion.setFromAxisAngle(this.hurtAxis, isOver ? 0 : Math.sin(pain ** 2 * Math.PI) * 0.3);
    for (const material of this.materials) material.emissive.copy(HURT_RED).multiplyScalar(pain * 0.75);

    this.flashMs = Math.max(0, this.flashMs - deltaMs);
    this.muzzleFlash.visible = this.flashMs > 0;
    this.muzzleLight.intensity = this.flashMs > 0 ? 40 : 0;

    // Blink while briefly immune, after the flinch has been seen. The lights must stay on: when their number
    // changes, every material is rebuilt and the game stutters.
    this.model.visible = isOver || pain > 0 || Math.floor(player.invulnerableMs / 80) % 2 === 0;
  }

  private play(name: string): void {
    if (this.current === name) return;
    this.actions.get(this.current)?.fadeOut(0.12);
    this.actions.get(name)!.reset().fadeIn(this.current ? 0.12 : 0).play();
    this.current = name;
  }
}
