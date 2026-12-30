import * as THREE from "three";
import { CHARACTER_ORDER, JUMP, type CharacterId, type WeaponId } from "../config/gameConfig";
import { jumpHeight } from "../sim/Simulation";
import type { Survivor } from "../sim/Survivor";
import { CharacterModel } from "./CharacterModel";
import type { Models } from "./models";
import { SHOT_COLORS } from "./ShotsView";
import { GUN_HEIGHT, toX, toZ } from "./space";

const FLASH_MS = 70;
const HURT_MS = 320;
/** A dead rival lies this long before disappearing. */
const CORPSE_MS = 2600;
/** The middle of each muzzle, in metres from the grip (up, forward). */
const MUZZLES: Record<WeaponId, [number, number]> = {
  pistol: [0.21, 0.48],
  shotgun: [0.34, 0.56],
  smg: [0.18, 0.79],
  rifle: [-0.02, 1.03]
};

/** One survivor and their gun. The one at this screen also has a flashlight. */
export class PlayerView {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly guns = new Map<WeaponId, THREE.Object3D>();
  private readonly characters: Map<CharacterId, CharacterModel>;
  private character: CharacterModel;
  private readonly muzzleLight = new THREE.PointLight(0xffffff, 0, 9);
  private readonly muzzle = new THREE.Object3D();
  private flashMs = 0;
  private hurtMs = 0;
  private deadMs = 0;
  private readonly hurtAxis = new THREE.Vector3();
  private size = 1;
  private lastX = 0;
  private lastY = 0;

  /** `ids` are the characters this survivor can turn into. */
  constructor({ characters, guns: originals }: Models, ids: readonly CharacterId[] = CHARACTER_ORDER, private readonly isLit = true) {
    const guns = originals.clone();
    this.characters = new Map(ids.map((id) => [id, new CharacterModel(characters[id])]));
    for (const { model } of this.characters.values()) this.body.add(model);
    this.character = this.characters.get(ids[0])!;

    for (const id of Object.keys(MUZZLES) as WeaponId[]) {
      const gun = guns.getObjectByName(id);
      if (!gun) throw new Error(`Missing gun ${id}`);
      gun.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        child.castShadow = !(child.material as THREE.Material).transparent;
        child.receiveShadow = true;
        child.frustumCulled = false;
      });
      this.guns.set(id, gun);
    }

    this.group.add(this.body);
    this.setCharacter(ids[0]);
    this.setWeapon("pistol");
    if (!isLit) return;
    this.muzzleLight.position.set(1.4, GUN_HEIGHT + 0.4, 0);

    const flashlight = new THREE.SpotLight(0xfff1cf, 140, 22, 0.42, 0.6, 1.6);
    flashlight.position.set(0.5, 1.6, 0);
    flashlight.target.position.set(8, 0.4, 0);
    this.body.add(this.muzzleLight, flashlight, flashlight.target);
  }

  dispose(): void {
    for (const character of this.characters.values()) character.dispose();
  }

  /** Hands the guns over to another character. */
  setCharacter(id: CharacterId): void {
    this.character = this.characters.get(id)!;
    for (const each of this.characters.values()) each.model.visible = each === this.character;
    this.character.grip.add(...this.guns.values());
  }

  setWeapon(id: WeaponId): void {
    const gun = this.guns.get(id)!;
    if (this.muzzle.parent === gun) return;
    for (const each of this.guns.values()) each.visible = each === gun;
    // Attached to the gun, so it moves with the arms.
    gun.add(this.muzzle);
    this.muzzle.position.set(0, ...MUZZLES[id]);
    this.muzzleLight.color.copy(SHOT_COLORS[id]);
  }

  /**
   * Lasts until the next setCharacter and setWeapon. Drawing everything once while loading avoids a stutter
   * when first switching.
   */
  showAll(): void {
    for (const { model } of this.characters.values()) model.visible = true;
    for (const gun of this.guns.values()) gun.visible = true;
    this.muzzle.removeFromParent();
  }

  get angle(): number {
    return -this.body.rotation.y;
  }

  /** Lights up the surroundings and returns where the muzzle is. */
  shoot(): THREE.Vector3 {
    this.flashMs = FLASH_MS;
    return this.muzzle.getWorldPosition(new THREE.Vector3());
  }

  /** Flinches and is knocked back. `angle` is the direction of the blow in the simulation. */
  hurt(angle: number): void {
    this.hurtMs = HURT_MS;
    // Tips over away from the blow.
    this.hurtAxis.set(Math.sin(angle), 0, -Math.cos(angle));
    this.character.flinch();
  }

  /** Forgets the last hit when a new run starts. */
  reset(): void {
    this.hurtMs = 0;
    this.size = 1;
    this.character.stopFlinch();
  }

  /** Unarmed players stand relaxed, without a gun. */
  update(player: Survivor, isOver: boolean, deltaMs: number, isArmed = true): void {
    this.group.position.set(toX(player.x), 0, toZ(player.y));
    this.body.rotation.y = -player.angle;
    this.size += (player.size - this.size) * (1 - Math.exp(-deltaMs / 180));
    this.body.scale.setScalar(this.size);
    // The rules stop when the player dies, so someone who died in the air still has to fall.
    this.body.position.y = isOver
      ? Math.max(0, this.body.position.y - (deltaMs / 1000) * 6)
      : jumpHeight(player) * JUMP.heightMetres;

    // Running away from the aim plays the steps backwards.
    const forward =
      (player.x - this.lastX) * Math.cos(player.angle) + (player.y - this.lastY) * Math.sin(player.angle);
    this.lastX = player.x;
    this.lastY = player.y;
    const { character } = this;
    this.deadMs = isOver ? this.deadMs + deltaMs : 0;
    if (!this.group.visible) return;
    character.grip.visible = isArmed;
    if (!isArmed) character.play("Idle");
    else if (isOver) character.play("Death");
    else if (player.dashMs > 0 || player.jumpMs > 0) character.play("Jump_Idle");
    else if (player.moving) character.play("Run_Gun", forward < -0.2 ? -1.25 : 1.25);
    else character.play("Idle_Gun");

    this.hurtMs = Math.max(0, this.hurtMs - deltaMs);
    const pain = this.hurtMs / HURT_MS;
    // Rises fast and settles slowly.
    this.group.quaternion.setFromAxisAngle(this.hurtAxis, isOver ? 0 : Math.sin(pain ** 2 * Math.PI) * 0.3);
    character.update(deltaMs, pain);

    this.flashMs = Math.max(0, this.flashMs - deltaMs);
    this.muzzleLight.intensity = 40 * (this.flashMs / FLASH_MS);

    // Blink while briefly immune, after the flinch has been seen. The lights must stay on: when their number
    // changes, every material is rebuilt and the game stutters.
    if (!this.isLit && this.deadMs > CORPSE_MS) character.model.visible = false;
    else character.model.visible = isOver || pain > 0 || Math.floor(player.invulnerableMs / 80) % 2 === 0;
  }
}
