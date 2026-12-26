import * as THREE from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { toLambert } from "./models";

const FPS = 24;
/** Each bone takes three pixels: the top three rows of its matrix. */
const PIXELS_PER_BONE = 3;

interface Clip {
  firstRow: number;
  /** Number of steps between frames. */
  steps: number;
  seconds: number;
}

/** An earlier pose that is still fading out. `left` goes from 1 to 0. */
export interface Pose {
  clip: string;
  progress: number;
  left: number;
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 skinIndex;
attribute vec4 skinWeight;
attribute vec3 crowdFrame;
attribute vec4 crowdTint;
varying vec4 vCrowdTint;
uniform highp sampler2D boneMap;
mat4 crowdPose;

mat4 readBone(float bone, float row) {
  int x = int(bone) * ${PIXELS_PER_BONE};
  int y = int(row);
  return transpose(mat4(
    texelFetch(boneMap, ivec2(x, y), 0),
    texelFetch(boneMap, ivec2(x + 1, y), 0),
    texelFetch(boneMap, ivec2(x + 2, y), 0),
    vec4(0.0, 0.0, 0.0, 1.0)
  ));
}

mat4 readPose(float row) {
  return skinWeight.x * readBone(skinIndex.x, row) + skinWeight.y * readBone(skinIndex.y, row)
    + skinWeight.z * readBone(skinIndex.z, row) + skinWeight.w * readBone(skinIndex.w, row);
}
`;

/**
 * Draws many copies of one animated model with a single draw call. Every animation is worked
 * out once at the start and stored in a texture, and the graphics card reads the pose from it.
 */
export class AnimatedCrowd {
  readonly mesh: THREE.InstancedMesh;
  /** Height of the model in metres when standing. */
  readonly height: number;
  private readonly clips = new Map<string, Clip>();
  private readonly frames: THREE.InstancedBufferAttribute;
  private readonly tints: THREE.InstancedBufferAttribute;

  constructor({ scene, animations }: GLTF, clipNames: readonly string[], private readonly capacity: number) {
    const parts: THREE.SkinnedMesh[] = [];
    scene.traverse((child) => {
      if (child instanceof THREE.SkinnedMesh) parts.push(child);
    });
    const boneMap = this.bake(scene, animations, parts[0].skeleton, clipNames);

    const geometry = mergeGeometries(parts.map(({ geometry: source }) => {
      const copy = new THREE.BufferGeometry();
      copy.setIndex(source.index);
      for (const name of ["position", "normal", "uv", "skinIndex", "skinWeight"]) {
        const from = source.getAttribute(name);
        const to = new THREE.Float32BufferAttribute(from.count * from.itemSize, from.itemSize);
        for (let i = 0; i < from.count; i++) {
          for (let c = 0; c < from.itemSize; c++) to.setComponent(i, c, from.getComponent(i, c));
        }
        copy.setAttribute(name, to);
      }
      return copy;
    }));
    geometry.computeBoundingBox();
    this.height = geometry.boundingBox!.max.y;
    this.frames = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.tints = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    geometry.setAttribute("crowdFrame", this.frames);
    geometry.setAttribute("crowdTint", this.tints);

    const material = toLambert(parts[0].material);
    const depthMaterial = new THREE.MeshDepthMaterial();
    for (const each of [material, depthMaterial]) this.patch(each, boneMap);
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.customDepthMaterial = depthMaterial;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    // Instances move every frame, so the automatic bounds would be out of date.
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    for (const attribute of [this.mesh.instanceMatrix, this.frames, this.tints]) {
      attribute.setUsage(THREE.DynamicDrawUsage);
    }
  }

  seconds(clip: string): number {
    return this.clip(clip).seconds;
  }

  begin(): void {
    this.mesh.count = 0;
  }

  /** `progress` runs from 0 at the start of the clip to 1 at the end. */
  add(
    matrix: THREE.Matrix4,
    clip: string,
    progress: number,
    tint: THREE.Color,
    tintAmount: number,
    before?: Pose
  ): void {
    const slot = this.mesh.count;
    if (slot >= this.capacity) return;
    const { firstRow, steps } = this.clip(clip);
    const frame = Math.min(1, Math.max(0, progress)) * steps;
    if (before && before.left > 0) {
      const old = this.clip(before.clip);
      const oldFrame = old.firstRow + Math.round(Math.min(1, Math.max(0, before.progress)) * old.steps);
      this.frames.setXYZ(slot, oldFrame, firstRow + Math.round(frame), 1 - before.left);
    } else {
      const from = Math.min(steps - 1, Math.floor(frame));
      this.frames.setXYZ(slot, firstRow + from, firstRow + from + 1, frame - from);
    }
    this.tints.setXYZW(slot, tint.r, tint.g, tint.b, tintAmount);
    this.mesh.setMatrixAt(slot, matrix);
    this.mesh.count++;
  }

  end(): void {
    for (const attribute of [this.mesh.instanceMatrix, this.frames, this.tints]) attribute.needsUpdate = true;
  }

  private clip(name: string): Clip {
    const clip = this.clips.get(name);
    if (!clip) throw new Error(`Missing animation ${name}`);
    return clip;
  }

  private bake(
    scene: THREE.Object3D,
    animations: THREE.AnimationClip[],
    skeleton: THREE.Skeleton,
    clipNames: readonly string[]
  ): THREE.DataTexture {
    const width = skeleton.bones.length * PIXELS_PER_BONE;
    const rows: number[] = [];
    const mixer = new THREE.AnimationMixer(scene);
    for (const name of new Set(clipNames)) {
      const animation = THREE.AnimationClip.findByName(animations, name);
      if (!animation) throw new Error(`Missing animation ${name}`);
      const steps = Math.max(1, Math.round(animation.duration * FPS));
      this.clips.set(name, { firstRow: rows.length / (width * 4), steps, seconds: animation.duration });
      mixer.stopAllAction();
      const action = mixer.clipAction(animation);
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
      for (let i = 0; i <= steps; i++) {
        mixer.setTime((i / steps) * animation.duration);
        scene.updateMatrixWorld(true);
        skeleton.update();
        const m = skeleton.boneMatrices!;
        for (let bone = 0; bone < skeleton.bones.length; bone++) {
          for (let row = 0; row < PIXELS_PER_BONE; row++) {
            for (let column = 0; column < 4; column++) rows.push(m[bone * 16 + column * 4 + row]);
          }
        }
      }
    }
    const texture = new THREE.DataTexture(
      new Float32Array(rows), width, rows.length / (width * 4), THREE.RGBAFormat, THREE.FloatType
    );
    texture.needsUpdate = true;
    return texture;
  }

  /** Adds the pose and tint to one of Three.js's own materials, so lights and shadows keep working. */
  private patch(material: THREE.Material, boneMap: THREE.DataTexture): void {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.boneMap = { value: boneMap };
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${VERTEX_HEAD}`)
        .replace("#include <uv_vertex>", `#include <uv_vertex>
          crowdPose = readPose(crowdFrame.x) * (1.0 - crowdFrame.z) + readPose(crowdFrame.y) * crowdFrame.z;
          vCrowdTint = crowdTint;`)
        .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>
          objectNormal = mat3(crowdPose) * objectNormal;`)
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          transformed = (crowdPose * vec4(transformed, 1.0)).xyz;`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec4 vCrowdTint;")
        .replace("#include <color_fragment>", `#include <color_fragment>
          diffuseColor.rgb = mix(diffuseColor.rgb, vCrowdTint.rgb, vCrowdTint.a);`);
    };
    material.customProgramCacheKey = () => "crowd";
  }
}
