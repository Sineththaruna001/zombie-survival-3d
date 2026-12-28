import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { toLambert } from "./models";

const HEIGHT = 1.85;
/** Smaller than the models, so big guns do not hide the face. */
const GUN_SCALE = 0.8;
/** Keeps dark clothes visible on the dark street. */
const BRIGHTNESS = 1.7;
const HURT_RED = new THREE.Color(0xd01408);

/** One person the player can be, with their animations. */
export class CharacterModel {
  readonly model: THREE.Object3D;
  /** Where the guns are held, in metres. */
  readonly grip: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly materials: THREE.MeshLambertMaterial[] = [];
  private current = "";

  constructor({ scene, animations }: GLTF) {
    this.model = scene;
    const bounds = new THREE.Box3().setFromObject(scene);
    scene.scale.setScalar(HEIGHT / bounds.max.y);
    // The model faces +Z, and angle 0 in the simulation is +X.
    scene.rotation.y = Math.PI / 2;
    scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const material = toLambert(child.material);
      material.color.multiplyScalar(BRIGHTNESS);
      child.material = material;
      this.materials.push(material);
      child.castShadow = child.receiveShadow = true;
      // The pose moves outside the bounds of the resting model.
      child.frustumCulled = false;
    });

    const grip = scene.getObjectByName("Grip");
    if (!grip) throw new Error("The character has no grip for the guns");
    // The guns are in metres, but the hand is scaled with the character.
    grip.scale.setScalar(GUN_SCALE / scene.scale.x);
    this.grip = grip;

    this.mixer = new THREE.AnimationMixer(scene);
    // The flinch is added on top of whatever the player is doing.
    const flinch = animations.find(({ name }) => name === "HitReact")!;
    THREE.AnimationUtils.makeClipAdditive(flinch);
    for (const clip of animations) this.actions.set(clip.name, this.mixer.clipAction(clip));
    const death = this.actions.get("Death")!;
    death.setLoop(THREE.LoopOnce, 1);
    death.clampWhenFinished = true;
    this.actions.get("HitReact")!.setLoop(THREE.LoopOnce, 1);
  }

  play(name: string, speed = 1): void {
    const action = this.actions.get(name)!;
    action.timeScale = speed;
    if (this.current === name) return;
    this.actions.get(this.current)?.fadeOut(0.12);
    // reset() keeps the speed.
    action.reset().fadeIn(this.current ? 0.12 : 0).play();
    this.current = name;
  }

  flinch(): void {
    this.actions.get("HitReact")!.reset().play();
  }

  stopFlinch(): void {
    this.actions.get("HitReact")!.stop();
  }

  /** `pain` from 0 to 1 turns the character red. */
  update(deltaMs: number, pain: number): void {
    this.mixer.update(deltaMs / 1000);
    for (const material of this.materials) material.emissive.copy(HURT_RED).multiplyScalar(pain * 0.75);
  }
}
