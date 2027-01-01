import * as THREE from "three";
import { ORBS } from "../config/gameConfig";
import type { Orb } from "../sim/Simulation";
import { glowTexture } from "./ShotsView";
import { toX, toZ } from "./space";

const SMALL = new THREE.Color(0x2fe6b0);
const BIG = new THREE.Color(0xffb52e);
/** Orbs grow out of the zombie, and shrink for a while before they disappear. */
const APPEAR_MS = 220;
const FADE_MS = 4000;

/** Glowing orbs on the ground. */
export class OrbsView {
  readonly group = new THREE.Group();
  private readonly cores: THREE.InstancedMesh;
  private readonly glows: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly tint = new THREE.Color();
  private timeMs = 0;

  constructor() {
    const core = new THREE.MeshBasicMaterial({ fog: false });
    const glow = new THREE.MeshBasicMaterial({
      map: glowTexture(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false
    });
    this.cores = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), core, ORBS.maxOnGround);
    this.glows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), glow, ORBS.maxOnGround);
    for (const mesh of [this.cores, this.glows]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, SMALL);
      mesh.frustumCulled = false;
      mesh.count = 0;
    }
    this.group.add(this.cores, this.glows);
  }

  update(orbs: readonly Orb[], camera: THREE.Camera, deltaMs: number): void {
    this.timeMs += deltaMs;
    const { dummy, cores, glows } = this;
    cores.count = glows.count = Math.min(orbs.length, ORBS.maxOnGround);
    for (let i = 0; i < cores.count; i++) {
      const { id, x, y, value, lifeMs } = orbs[i];
      const isBig = value > 1;
      const scale = Math.min(1, (ORBS.lifetimeMs - lifeMs) / APPEAR_MS, 0.25 + lifeMs / FADE_MS);
      const color = isBig ? BIG : SMALL;
      dummy.position.set(toX(x), 0.42 + Math.sin(this.timeMs / 300 + id * 1.7) * 0.08, toZ(y));
      dummy.quaternion.identity();
      dummy.scale.setScalar(scale * (isBig ? 0.25 : 0.15));
      dummy.updateMatrix();
      cores.setMatrixAt(i, dummy.matrix);
      // Almost white, so it looks bright inside its glow.
      cores.setColorAt(i, this.tint.copy(color).lerp(WHITE, 0.45));
      dummy.quaternion.copy(camera.quaternion);
      dummy.scale.setScalar(scale * (isBig ? 1.9 : 1.15));
      dummy.updateMatrix();
      glows.setMatrixAt(i, dummy.matrix);
      glows.setColorAt(i, this.tint.copy(color).multiplyScalar(0.8 + Math.sin(this.timeMs / 220 + id) * 0.15));
    }
    for (const mesh of [cores, glows]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  }
}

const WHITE = new THREE.Color(0xffffff);
