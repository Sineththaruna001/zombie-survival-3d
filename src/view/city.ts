import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { UNITS_PER_METRE, type CarModel, type Obstacle } from "../config/gameConfig";
import { MAPS, type GameMap } from "../config/maps";
import { createCars, type CarPlacement } from "./cars";
import { seeded } from "./GroundView";
import { placeProp, type Models, type Placement, type PropName } from "./models";
import { toX, toZ } from "./space";

/** Where the barriers stand, in metres from the middle. */
function edges({ left, right, top, bottom }: GameMap): [number, number] {
  return [(right - left) / 2 / UNITS_PER_METRE + 0.4, (bottom - top) / 2 / UNITS_PER_METRE + 0.4];
}

/** How much longer the sides are than those of the Endless map. Things along them are spread out to match. */
function stretch(map: GameMap): [number, number] {
  const [x, z] = edges(map);
  const [baseX, baseZ] = edges(MAPS.endless);
  return [x / baseX, z / baseZ];
}

/** The roads that leave the map on each side, in metres from the middle. */
function roads(gap: number, edge: number): number[] {
  return [-1, 0, 1].map((i) => (i * gap) / UNITS_PER_METRE).filter((at) => Math.abs(at) < edge);
}

/** Street lamps stand behind the barriers and lean over them. */
function lamps(map: GameMap): Placement[] {
  const [EDGE_X, EDGE_Z] = edges(map);
  const [sx, sz] = stretch(map);
  return [
  { x: -6, z: -EDGE_Z - 1.2, turn: 0 }, { x: 12, z: -EDGE_Z - 1.2, turn: 0 }, { x: -30, z: -EDGE_Z - 1.2, turn: 0 },
  { x: -EDGE_X - 1.2, z: -7, turn: Math.PI / 2 }, { x: -EDGE_X - 1.2, z: 12, turn: Math.PI / 2 },
  { x: EDGE_X + 1.2, z: -8, turn: -Math.PI / 2 }, { x: EDGE_X + 1.2, z: 9, turn: -Math.PI / 2 }
  ].map(({ x, z, turn }) => (turn === 0 ? { x: x * sx, z, turn } : { x, z: z * sz, turn }));
}
/** Where the bulb of each lamp is. */
export const lampBulbs = (map: GameMap): THREE.Vector3[] => lamps(map).map(({ x, z, turn }) =>
  new THREE.Vector3(x + Math.sin(turn) * 1.1, 6.25, z + Math.cos(turn) * 1.1));

function box(w: number, h: number, d: number, x: number, y: number, z: number, turn = 0): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(w, h, d);
  geometry.rotateY(turn);
  geometry.translate(x, y, z);
  return geometry;
}

function addMerged(
  parent: THREE.Object3D,
  parts: THREE.BufferGeometry[],
  material: THREE.Material,
  shadows = true
): void {
  const mesh = new THREE.Mesh(mergeGeometries(parts), material);
  mesh.castShadow = shadows;
  mesh.receiveShadow = true;
  parent.add(mesh);
}

/** Builds everything tall around the play area. The ground is in GroundView. */
export function createCity({ props, cars }: Models, map: GameMap): THREE.Group {
  const city = new THREE.Group();
  const random = seeded(7);
  const between = (min: number, max: number) => min + random() * (max - min);
  const lambert = (color: number) => new THREE.MeshLambertMaterial({ color });

  // Concrete barriers mark the edge of the play area.
  const barriers: THREE.BufferGeometry[] = [];
  const [edgeX, edgeZ] = edges(map);
  for (let x = -edgeX + 1.2; x < edgeX; x += 2.5) {
    for (const s of [-1, 1]) barriers.push(box(2.3, 0.9, 0.45, x, 0.45, s * edgeZ, between(-0.05, 0.05)));
  }
  for (let z = -edgeZ + 1.2; z < edgeZ; z += 2.5) {
    for (const s of [-1, 1]) barriers.push(box(0.45, 0.9, 2.3, s * edgeX, 0.45, z, between(-0.05, 0.05)));
  }
  addMerged(city, barriers, lambert(0x8a8f8a));

  addScenery(city, props, cars, map);
  addBuildings(city, map, between);
  return city;
}

/** Abandoned cars block the four road exits, with containers and litter behind the barriers. */
function addScenery(
  city: THREE.Group,
  props: THREE.Object3D,
  cars: THREE.Object3D,
  map: GameMap
): void {
  const [edgeX, edgeZ] = edges(map);
  const [sx, sz] = stretch(map);
  const roadsX = roads(map.roadGapX, edgeX);
  const roadsZ = roads(map.roadGapY, edgeZ);
  const north = (x: number, z: number, turn: number) => roadsX.map((road) => ({ x: road + x, z, turn }));
  const side = (x: number, z: number, turn: number) => roadsZ.map((road) => ({ x, z: road + z, turn }));
  const add = (name: PropName, places: [number, number, number][]) =>
    city.add(placeProp(props, name, places.map(([x, z, turn]) => (Math.abs(z) > edgeZ ? { x: x * sx, z, turn } : { x, z: z * sz, turn }))));
  city.add(createCars(cars, {
    truck: [...north(-1.7, -edgeZ - 3.6, 0.35), ...side(edgeX + 3.6, -0.8, 1.9)],
    sedan: [...north(2.2, -edgeZ - 3.4, 2.7), ...side(-edgeX - 3.6, 0.9, 1.25)],
    crossover: [...north(-1.9, edgeZ + 3.2, 1.1), ...north(2.7, edgeZ + 3.8, 2.2)]
  }));
  add("Container_Red", [[-15, -edgeZ - 2.6, Math.PI], [24, -edgeZ - 2.6, 0.1], [edgeX + 2.8, 14, Math.PI / 2]]);
  add("Container_Green", [[-21.5, -edgeZ - 2.7, 0], [-edgeX - 2.8, -15, Math.PI / 2], [edgeX + 2.8, -17, 1.5]]);
  city.add(placeProp(props, "StreetLights", lamps(map)));
  const bulbs = lampBulbs(map).map(({ x, y, z }) => new THREE.SphereGeometry(0.2, 10, 6).scale(1, 0.4, 1).translate(x, y, z));
  city.add(new THREE.Mesh(mergeGeometries(bulbs), new THREE.MeshBasicMaterial({ color: 0xffdca6 })));
  add("FireHydrant", [[6.5, -edgeZ - 1.1, 0], [-edgeX - 1.1, 6, 1.5], [edgeX + 1.2, 19, -1.5]]);
  add("TrashBag_2", [[8, -edgeZ - 1.3, 0.4], [-11, -edgeZ - 1.3, 2], [edgeX + 1.4, 5, 1], [-edgeX - 1.4, -9, 4]]);
  add("Barrel", [[17, -edgeZ - 1.4, 0], [18, -edgeZ - 1.7, 1], [-edgeX - 1.4, 17, 0], [edgeX + 1.4, -11, 0]]);
  add("Wheels_Stack", [[-9, -edgeZ - 1.4, 0], [edgeX + 1.4, -4, 1], [-edgeX - 1.4, -20, 2]]);
}

/** Draws the cars and barricades of the simulation at their exact size and place. */
export function createObstacles(obstacles: readonly Obstacle[], { props, cars }: Models): THREE.Group {
  const group = new THREE.Group();
  const parked: Record<CarModel, CarPlacement[]> = { truck: [], sedan: [], crossover: [] };
  const barriers: Placement[] = [];
  obstacles.forEach((o, i) => {
    const alongX = o.width > o.height;
    const x = toX(o.x);
    const z = toZ(o.y);
    const length = Math.max(o.width, o.height) / UNITS_PER_METRE;
    const depth = Math.min(o.width, o.height) / UNITS_PER_METRE;
    if (o.model) {
      // Facing either way along its length, so they look less alike.
      const turn = (alongX ? Math.PI / 2 : 0) + (i % 4 < 2 ? Math.PI : 0);
      parked[o.model].push({ x, z, turn });
      return;
    }
    const count = 3;
    for (let part = 0; part < count; part++) {
      const offset = ((part + 0.5) / count - 0.5) * length;
      barriers.push({
        x: x + (alongX ? offset : 0),
        z: z + (alongX ? 0 : offset),
        turn: alongX ? 0 : Math.PI / 2,
        size: [length / count - 0.03, 1.3, depth]
      });
    }
  });
  group.add(createCars(cars, parked));
  if (barriers.length > 0) group.add(placeProp(props, "PlasticBarrier", barriers));
  return group;
}

function addBuildings(
  city: THREE.Group,
  map: GameMap,
  between: (min: number, max: number) => number
): void {
  const [edgeX, edgeZ] = edges(map);
  const isRoad = (at: number, list: number[]) => list.some((road) => Math.abs(at - road) < 7);
  const parts: THREE.BufferGeometry[] = [];
  const add = (x: number, z: number, w: number, h: number, d: number) => {
    const geometry = box(w, h, d, x, h / 2, z);
    // Scale the window texture to the wall size. One tile covers 12 metres.
    const uv = geometry.attributes.uv;
    const normal = geometry.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      if (Math.abs(normal.getY(i)) > 0.5) uv.setXY(i, 0, 0);
      else uv.setXY(i, (uv.getX(i) * (Math.abs(normal.getX(i)) > 0.5 ? d : w)) / 12, (uv.getY(i) * h) / 12);
    }
    parts.push(geometry);
  };

  // The side nearest the camera stays empty, because buildings there would hide the player.
  for (let x = -edgeX - 8; x < edgeX + 8; x += 10) {
    if (isRoad(x + 1, roads(map.roadGapX, edgeX))) continue;
    add(x, -edgeZ - between(9, 11), between(7, 9), between(8, 22), between(8, 10));
  }
  for (let z = -edgeZ; z < edgeZ - 4; z += 10) {
    if (isRoad(z, roads(map.roadGapY, edgeZ))) continue;
    for (const s of [-1, 1]) {
      add(s * (edgeX + between(9, 11)), z, between(8, 10), between(7, 18), between(7, 9));
    }
  }

  const { map: walls, lights } = createWindowTextures();
  addMerged(
    city,
    parts,
    new THREE.MeshLambertMaterial({ map: walls, emissiveMap: lights, emissive: 0xffffff, emissiveIntensity: 0.8 })
  );
}

function createWindowTextures(): { map: THREE.Texture; lights: THREE.Texture } {
  const random = seeded(21);
  const make = (background: string) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D is unavailable");
    context.fillStyle = background;
    context.fillRect(0, 0, 256, 256);
    return { canvas, context };
  };
  const wall = make("#5b6163");
  const light = make("#000000");
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) {
      const x = column * 64 + 16;
      const y = row * 64 + 14;
      wall.context.fillStyle = "#1d2529";
      wall.context.fillRect(x, y, 32, 36);
      if (random() < 0.14) {
        light.context.fillStyle = "#c98a3a";
        light.context.fillRect(x, y, 32, 36);
      }
    }
  }
  const texture = (canvas: HTMLCanvasElement) => {
    const result = new THREE.CanvasTexture(canvas);
    result.wrapS = result.wrapT = THREE.RepeatWrapping;
    result.colorSpace = THREE.SRGBColorSpace;
    result.anisotropy = 4;
    return result;
  };
  return { map: texture(wall.canvas), lights: texture(light.canvas) };
}
