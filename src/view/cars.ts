import * as THREE from "three";
import { CARS, UNITS_PER_METRE, type CarModel } from "../config/gameConfig";
import { createGlow, type GlowPlace } from "./glow";

/** Where a car stands. A turn of 0 faces +Z. */
export interface CarPlacement {
  x: number;
  z: number;
  turn: number;
}

/** The truck is always bare steel. */
const STEEL = [0xb4b9bb, 0xa3a9ab];
const PAINT = [0xd2d5d6, 0xa50f16, 0x15181b, 0x123f86, 0x3c4348];

/** Draws all cars with two draw calls per model. The models come from scripts/build-cars.mjs. */
export function createCars(cars: THREE.Object3D, places: Record<CarModel, readonly CarPlacement[]>): THREE.Group {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const beams: GlowPlace[] = [];
  let painted = 0;
  for (const model of Object.keys(CARS) as CarModel[]) {
    const list = places[model];
    if (list.length === 0) continue;
    const add = (part: "body" | "trim"): THREE.InstancedMesh => {
      const source = cars.getObjectByName(`${model}_${part}`);
      if (!(source instanceof THREE.Mesh)) throw new Error(`Missing car ${model}`);
      const material = source.material as THREE.MeshStandardMaterial;
      const mesh = new THREE.InstancedMesh(source.geometry.clone(), part === "body" ? toPaint(material) : material, list.length);
      mesh.castShadow = mesh.receiveShadow = true;
      list.forEach(({ x, z, turn }, i) => {
        dummy.position.set(x, 0, z);
        dummy.rotation.y = turn;
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      mesh.computeBoundingSphere();
      group.add(mesh);
      return mesh;
    };
    const body = add("body");
    list.forEach((_, i) => {
      const paint = model === "truck" ? STEEL[i % STEEL.length] : PAINT[painted++ % PAINT.length];
      body.setColorAt(i, color.setHex(paint));
    });
    // Most batteries are dead. One car in three still has its lights on.
    const isLit = (i: number) => i % 3 === 0;
    const lamp = Float32Array.from(list, (_, i) => (isLit(i) ? 1 : 0));
    list.filter((_, i) => isLit(i)).forEach(({ x, z, turn }) => {
      const reach = CARS[model].length / 2 / UNITS_PER_METRE + 3.4;
      beams.push({ x: x + Math.sin(turn) * reach, z: z + Math.cos(turn) * reach, turn, width: 5, length: 7 });
    });
    body.geometry.setAttribute("lamp", new THREE.InstancedBufferAttribute(lamp, 1));
    add("trim");
  }
  if (beams.length > 0) group.add(createGlow("beams", beams, 0xdfe9ff, 0.42));
  return group;
}

/** Paints only the painted parts in the car's own color, and lets each car switch its lights off. */
function toPaint(source: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const material = source.clone();
  for (const map of [material.map, material.roughnessMap, material.emissiveMap]) if (map) map.anisotropy = 4;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float lamp;\nvarying float vLamp;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLamp = lamp;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vLamp;")
      .replace("#include <color_fragment>", `vec3 unpainted = diffuseColor.rgb;
        diffuseColor.rgb = vec3(texture2D(roughnessMap, vRoughnessMapUv).r);
        #include <color_fragment>
        diffuseColor.rgb += unpainted;`)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vLamp;");
  };
  return material;
}

/** Call before createCars. The models then reflect a night sky with a bright patch of cloud, and lamps along the street. */
export function addReflections(renderer: THREE.WebGLRenderer, models: readonly THREE.Object3D[]): void {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x26333f);
  const panel = (hex: number, strength: number, size: [number, number], at: [number, number, number]) => {
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(strength), side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...size), material);
    mesh.position.set(...at);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  panel(0xc4d6ea, 3.2, [9, 3.5], [-5, 9, -4]);
  panel(0x9db4cc, 1.6, [14, 5], [6, 9, -9]);
  panel(0xffc27a, 5, [1.2, 1.2], [9, 4, 3]);
  panel(0xffc27a, 5, [1.2, 1.2], [-9, 4, 5]);
  panel(0x18201a, 1, [60, 60], [0, -4, 0.01]);
  const generator = new THREE.PMREMGenerator(renderer);
  const { texture } = generator.fromScene(scene, 0.02);
  generator.dispose();
  for (const model of models) {
    model.traverse((node) => {
      if (node instanceof THREE.Mesh) (node.material as THREE.MeshStandardMaterial).envMap = texture;
    });
  }
}
