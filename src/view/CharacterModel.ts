import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

/**
 * In metres. Taller and broader than a real person, because the zombies have big cartoon heads and bodies and
 * would make a lifelike player look tiny from above.
 */
export const CHARACTER_HEIGHT = 2.25;
const CHARACTER_WIDTH = 1.12;
/** Smaller than the models, so big guns do not hide the face. */
const GUN_SCALE = 0.95;
/** Keeps dark clothes visible on the dark street. */
const BRIGHTNESS = 1.7;
/** Enough for leather, glass and metal to shine without making cloth look wet. */
const REFLECTIONS = 0.7;
/** Deepens folds, straps and stitches, which are small on screen. */
const RELIEF = 1.7;
/** Full metal is almost black under a night sky. */
const METAL = 0.45;
const HURT_RED = new THREE.Color(0xd01408);

/** One person the player can be, with their animations. */
export class CharacterModel {
  readonly model: THREE.Object3D;
  /** Where the guns are held, in metres. */
  readonly grip: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly materials: THREE.MeshStandardMaterial[] = [];
  private current = "";

  /** Copies the model, so several survivors can look the same. */
  constructor({ scene: original, animations }: GLTF) {
    const scene = clone(original);
    this.model = scene;
    const bounds = new THREE.Box3().setFromObject(scene);
    const size = CHARACTER_HEIGHT / bounds.max.y;
    scene.scale.set(size * CHARACTER_WIDTH, size, size * CHARACTER_WIDTH);
    // The model faces +Z, and angle 0 in the simulation is +X.
    scene.rotation.y = Math.PI / 2;
    scene.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      // Keeps the full material, unlike the zombies: only a few characters are drawn at a time.
      const material = (child.material as THREE.MeshStandardMaterial).clone();
      child.material = material;
      material.color.multiplyScalar(BRIGHTNESS);
      material.envMapIntensity = REFLECTIONS;
      material.normalScale.multiplyScalar(RELIEF);
      material.metalness *= METAL;
      addEdgeLight(material);
      for (const map of [material.map, material.normalMap, material.roughnessMap]) if (map) map.anisotropy = 8;
      this.materials.push(material);
      child.castShadow = child.receiveShadow = true;
      // The pose moves outside the bounds of the resting model.
      child.frustumCulled = false;
    });

    const grip = scene.getObjectByName("Grip");
    if (!grip) throw new Error("The character has no grip for the guns");
    // The guns are in metres, but the hand is scaled with the character.
    grip.scale.setScalar(GUN_SCALE / size);
    this.grip = grip;

    this.mixer = new THREE.AnimationMixer(scene);
    // The flinch is added on top of whatever the player is doing.
    for (const clip of animations) {
      const own = clip.name === "HitReact" ? THREE.AnimationUtils.makeClipAdditive(clip.clone()) : clip;
      this.actions.set(clip.name, this.mixer.clipAction(own));
    }
    const death = this.actions.get("Death")!;
    death.setLoop(THREE.LoopOnce, 1);
    death.clampWhenFinished = true;
    this.actions.get("HitReact")!.setLoop(THREE.LoopOnce, 1);
  }

  dispose(): void {
    this.mixer.stopAllAction();
    for (const material of this.materials) material.dispose();
    this.model.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh) child.skeleton.dispose();
    });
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

/** A soft cool light along the outline, strongest from above, so the shape stands out from the dark street. */
function addEdgeLight(material: THREE.MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      float edge = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.5);
      float fromAbove = saturate(0.45 + 0.55 * dot(normal, normalize(viewMatrix[1].xyz)));
      totalEmissiveRadiance += vec3(0.5, 0.68, 0.85) * (edge * fromAbove * 0.5) * (0.25 + diffuseColor.rgb);`);
  };
}
