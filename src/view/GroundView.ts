import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { UNITS_PER_METRE } from "../config/gameConfig";
import type { GameMap } from "../config/maps";
import {
  DETAIL_FRAGMENT, FULLSCREEN_VERTEX, GROUND_COLOR, GROUND_WATER, MIST_FRAGMENT, MIST_VERTEX, STREET_FRAGMENT
} from "./groundShaders";
import { createGlow } from "./glow";
import { toX, toZ } from "./space";

const ROAD_HALF = 2.75;
/** The painted area reaches this much further than the map. Beyond it the picture is mirrored, far away in the fog. */
const MARGIN = 1.365;
/** Per square metre. */
const TUFTS = 0.62;
const STONES = 0.057;
const MAX_TUFTS = 5200;

/** The street, the grass, the light of the street lamps and the mist. Nothing here affects the rules. */
export class GroundView {
  readonly group = new THREE.Group();
  private readonly street: THREE.WebGLRenderTarget;
  private readonly detail: THREE.WebGLRenderTarget;
  private readonly drift = { value: new THREE.Vector2() };
  private readonly mist: THREE.ShaderMaterial;
  /** Size of the map, and of the painted area, in metres. */
  private readonly width: number;
  private readonly depth: number;
  private readonly painted: THREE.Vector2;

  /** `lamps` are the places of the bulbs of the street lamps. */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly map: GameMap,
    lamps: readonly THREE.Vector3[]
  ) {
    this.width = (map.right - map.left) / UNITS_PER_METRE;
    this.depth = (map.bottom - map.top) / UNITS_PER_METRE;
    this.painted = new THREE.Vector2(this.width * MARGIN, this.depth * MARGIN);
    const { maxTextureSize } = renderer.capabilities;
    const width = Math.min(4096, maxTextureSize);
    this.street = paintTarget(width, Math.round((width * this.depth) / this.width), THREE.MirroredRepeatWrapping);
    this.detail = paintTarget(1024, 1024, THREE.RepeatWrapping);
    this.paint();
    // The browser forgets painted textures when the graphics driver restarts.
    renderer.domElement.addEventListener("webglcontextrestored", () => this.paint());

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(260, 240).rotateX(-Math.PI / 2), this.material(lamps));
    ground.receiveShadow = true;
    this.mist = new THREE.ShaderMaterial({
      vertexShader: MIST_VERTEX,
      fragmentShader: MIST_FRAGMENT,
      uniforms: { detailMap: { value: this.detail.texture }, time: { value: 0 }, focus: { value: new THREE.Vector2() } },
      transparent: true,
      depthWrite: false
    });
    const mist = new THREE.Mesh(new THREE.PlaneGeometry(this.width + 35, this.depth + 34).rotateX(-Math.PI / 2), this.mist);
    mist.position.y = 0.4;
    // Drawn after the marks on the ground.
    mist.renderOrder = 1;
    const pools = createGlow("pool", lamps.map(({ x, z }) => ({ x, z, turn: 0, width: 13, length: 13 })), 0xffb765, 0.5);
    this.group.add(ground, pools, this.createTufts(), this.createRubble(), mist);
  }

  update(deltaMs: number, focus: THREE.Vector3, calm: boolean): void {
    this.mist.uniforms.focus.value.set(focus.x, focus.z);
    if (calm) return;
    const seconds = deltaMs / 1000;
    this.mist.uniforms.time.value += seconds;
    this.drift.value.x += seconds * 0.012;
    this.drift.value.y += seconds * 0.008;
  }

  private material(lamps: readonly THREE.Vector3[]): THREE.Material {
    const material = new THREE.MeshLambertMaterial();
    material.defines = { LAMPS: lamps.length };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        streetMap: { value: this.street.texture },
        detailMap: { value: this.detail.texture },
        streetSize: { value: this.painted },
        lamps: { value: lamps },
        drift: this.drift
      });
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vGround;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvGround = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
          varying vec3 vGround;
          uniform sampler2D streetMap;
          uniform sampler2D detailMap;
          uniform vec2 streetSize;
          uniform vec2 drift;
          uniform vec3 lamps[LAMPS];`)
        .replace("#include <map_fragment>", GROUND_COLOR)
        .replace("#include <opaque_fragment>", `${GROUND_WATER}\n#include <opaque_fragment>`);
    };
    return material;
  }

  /** Runs the slow painting shaders once and keeps the result. */
  private paint(): void {
    const cars = this.map.obstacles.filter((o) => o.kind === "car").map((o) =>
      new THREE.Vector4(toX(o.x), toZ(o.y), o.width / 2 / UNITS_PER_METRE, o.height / 2 / UNITS_PER_METRE));
    this.run(this.detail, DETAIL_FRAGMENT, {}, {});
    this.run(this.street, STREET_FRAGMENT, { CARS: cars.length, ROAD_HALF }, {
      size: { value: this.painted },
      arena: { value: new THREE.Vector2(this.width / 2 + 0.4, this.depth / 2 + 0.4) },
      roadGap: { value: new THREE.Vector2(this.map.roadGapX, this.map.roadGapY).divideScalar(UNITS_PER_METRE) },
      cars: { value: cars }
    });
  }

  private run(
    target: THREE.WebGLRenderTarget,
    fragmentShader: string,
    defines: Record<string, number>,
    uniforms: Record<string, THREE.IUniform>
  ): void {
    const material = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX, fragmentShader, defines, uniforms,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    const camera = new THREE.Camera();
    this.renderer.setRenderTarget(target);
    this.renderer.render(quad, camera);
    this.renderer.setRenderTarget(null);
    quad.geometry.dispose();
    material.dispose();
  }

  private createTufts(): THREE.InstancedMesh {
    const random = seeded(11);
    const most = Math.min(MAX_TUFTS, Math.round(this.width * this.depth * TUFTS));
    const gapX = this.map.roadGapX / UNITS_PER_METRE;
    const gapZ = this.map.roadGapY / UNITS_PER_METRE;
    const blades: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 7; i++) {
      const height = 0.6 + random() * 0.4;
      const blade = new THREE.BufferGeometry();
      blade.setAttribute("position", new THREE.Float32BufferAttribute(
        [-0.05, 0, 0, 0.05, 0, 0, 0.035, height * 0.6, 0.12, 0.035, height * 0.6, 0.12, -0.035, height * 0.6, 0.12, -0.05, 0, 0,
          -0.035, height * 0.6, 0.12, 0.035, height * 0.6, 0.12, 0, height, 0.34], 3));
      // Lit like the ground, and darker near the roots.
      blade.setAttribute("normal", new THREE.Float32BufferAttribute(Array.from({ length: 9 }, () => [0, 1, 0]).flat(), 3));
      blade.setAttribute("color", new THREE.Float32BufferAttribute(
        [0.35, 0.35, 0.8, 0.8, 0.8, 0.35, 0.8, 0.8, 1.15].flatMap((v) => [v, v, v]), 3));
      blades.push(blade.translate(0, 0, 0.06).rotateY(i * 2.4 + random()));
    }
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    // Both sides of a blade are lit from above.
    material.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;");
    };
    const mesh = new THREE.InstancedMesh(mergeGeometries(blades), material, most);
    mesh.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const [green, dry] = [new THREE.Color(0x3f5a2c), new THREE.Color(0x857a45)];
    let count = 0;
    for (let i = 0; i < most * 6 && count < most; i++) {
      const x = (random() - 0.5) * this.width;
      const z = (random() - 0.5) * this.depth;
      const fromRoad = Math.min(Math.abs(x - Math.round(x / gapX) * gapX), Math.abs(z - Math.round(z / gapZ) * gapZ)) - ROAD_HALF;
      // They grow in groups. A few survive on the pavement and in the road.
      const group = Math.sin(x * 0.7 + Math.sin(z * 0.45) * 2) + Math.sin(z * 0.8 + Math.sin(x * 0.5) * 2);
      if (fromRoad < 2 ? random() > 0.03 : group < 0.2 && random() > 0.12) continue;
      if (this.map.obstacles.some((o) => Math.abs(toX(o.x) - x) < o.width / 2 / UNITS_PER_METRE && Math.abs(toZ(o.y) - z) < o.height / 2 / UNITS_PER_METRE)) continue;
      const size = (fromRoad < 2 ? 0.18 : 0.24) + random() * 0.2;
      dummy.position.set(x, 0, z);
      dummy.rotation.y = random() * 6.3;
      dummy.scale.set(size * 1.3, size, size * 1.3);
      dummy.updateMatrix();
      mesh.setMatrixAt(count, dummy.matrix);
      mesh.setColorAt(count++, color.lerpColors(green, dry, random()));
    }
    mesh.count = count;
    mesh.computeBoundingSphere();
    return mesh;
  }

  /** Flat pieces only: anything tall in the play area must be a real obstacle. */
  private createRubble(): THREE.Mesh {
    const random = seeded(7);
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < this.width * this.depth * STONES; i++) {
      const size = 0.05 + random() * 0.13;
      const stone = new THREE.DodecahedronGeometry(size, 0).scale(1, 0.45, 0.8).rotateY(random() * 3);
      parts.push(stone.translate((random() - 0.5) * this.width, size * 0.2, (random() - 0.5) * this.depth));
    }
    const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ color: 0x6b6a64 }));
    mesh.receiveShadow = true;
    return mesh;
  }
}

function paintTarget(width: number, height: number, wrap: THREE.Wrapping): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(width, height, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    wrapS: wrap,
    wrapT: wrap,
    anisotropy: 8
  });
}

/** Small seeded generator, so the city looks the same every time. */
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
