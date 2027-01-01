import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { CHARACTER_ORDER, type CharacterId } from "../config/gameConfig";

const ZOMBIE_MODELS = ["zombie-basic", "zombie-ribcage", "zombie-chubby", "zombie-arm"] as const;
export type ZombieModelName = (typeof ZOMBIE_MODELS)[number];

export interface Models {
  characters: Record<CharacterId, GLTF>;
  props: THREE.Object3D;
  cars: THREE.Object3D;
  /** One child per weapon, named after it. The grip is at 0. */
  guns: THREE.Object3D;
  zombies: Record<ZombieModelName, GLTF>;
}

/** Loads everything in public/assets/models. Models face +Z and are measured in metres. */
export async function loadModels(): Promise<Models> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const load = (name: string) => loader.loadAsync(`${import.meta.env.BASE_URL}assets/models/${name}.glb`);
  const [props, cars, guns, characters, zombies] = await Promise.all([
    load("props"),
    load("cars"),
    load("guns"),
    Promise.all(CHARACTER_ORDER.map((id) => load(`character-${id}`))),
    Promise.all(ZOMBIE_MODELS.map(load))
  ]);
  return {
    characters: Object.fromEntries(CHARACTER_ORDER.map((id, i) => [id, characters[i]])) as Models["characters"],
    props: props.scene,
    cars: cars.scene,
    guns: guns.scene,
    zombies: Object.fromEntries(ZOMBIE_MODELS.map((name, i) => [name, zombies[i]])) as Models["zombies"]
  };
}

/** Cheaper to light than the material in the file, and matches the rest of the scene. */
export function toLambert(material: THREE.Material | THREE.Material[]): THREE.MeshLambertMaterial {
  const { color, map } = (Array.isArray(material) ? material[0] : material) as THREE.MeshStandardMaterial;
  return new THREE.MeshLambertMaterial({ color, map });
}

export type PropName =
  | "PlasticBarrier" | "Container_Red"
  | "Container_Green" | "StreetLights" | "FireHydrant" | "TrashBag_2" | "Barrel" | "Wheels_Stack"
  | "TrafficCone_2";

export interface Placement {
  x: number;
  z: number;
  /** Rotation in radians. 0 faces +Z. */
  turn: number;
  /** Stretches the model to this width (x), height (y) and length (z) in metres. */
  size?: [number, number, number];
}

/** Draws one prop in many places with one draw call per material. */
export function placeProp(props: THREE.Object3D, name: PropName, places: readonly Placement[]): THREE.Group {
  const group = new THREE.Group();
  const meshes: THREE.Mesh[] = [];
  props.updateMatrixWorld(true);
  for (const node of props.children) {
    if (node.name !== name && !node.name.startsWith(`${name}_`)) continue;
    node.traverse((child) => {
      if (child instanceof THREE.Mesh) meshes.push(child);
    });
  }
  if (meshes.length === 0) throw new Error(`Missing prop ${name}`);

  const bounds = new THREE.Box3();
  const geometries = meshes.map((mesh) => {
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    geometry.computeBoundingBox();
    bounds.union(geometry.boundingBox!);
    return geometry;
  });
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());

  const dummy = new THREE.Object3D();
  meshes.forEach((mesh, i) => {
    // Stand on the ground, centered on the given place.
    geometries[i].translate(-center.x, -bounds.min.y, -center.z);
    const instances = new THREE.InstancedMesh(geometries[i], toLambert(mesh.material), places.length);
    instances.castShadow = instances.receiveShadow = true;
    places.forEach((place, slot) => {
      dummy.position.set(place.x, 0, place.z);
      dummy.rotation.y = place.turn;
      if (place.size) dummy.scale.fromArray(place.size).divide(size);
      else dummy.scale.setScalar(1);
      dummy.updateMatrix();
      instances.setMatrixAt(slot, dummy.matrix);
    });
    instances.computeBoundingSphere();
    group.add(instances);
  });
  return group;
}
