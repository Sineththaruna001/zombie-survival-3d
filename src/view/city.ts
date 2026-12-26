import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { UNITS_PER_METRE, type Obstacle } from "../config/gameConfig";
import { toX, toZ, WORLD_DEPTH, WORLD_WIDTH } from "./space";

const ROAD = 5.5;

/** Small seeded generator, so the city looks the same every time. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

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

/** Builds the abandoned city: ground and roads inside the play area, everything tall outside it. */
export function createCity(): THREE.Group {
  const city = new THREE.Group();
  const random = seeded(7);
  const between = (min: number, max: number) => min + random() * (max - min);
  const lambert = (color: number) => new THREE.MeshLambertMaterial({ color });

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(260, 240), lambert(0x34503a));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  city.add(ground);

  addMerged(
    city,
    [box(ROAD, 0.04, 200, 0, 0, 0), box(220, 0.04, ROAD, 0, 0.002, 0)],
    lambert(0x3a3f43),
    false
  );

  const dashes: THREE.BufferGeometry[] = [];
  for (let i = 5; i < 60; i += 3) {
    for (const s of [-1, 1]) {
      dashes.push(box(0.18, 0.02, 1.3, 0, 0.03, s * i), box(1.3, 0.02, 0.18, s * i, 0.03, 0));
    }
  }
  addMerged(city, dashes, lambert(0xa89343), false);

  // Flat litter only: anything tall in the play area must be a real obstacle (see createObstacles).
  const litter: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 260; i++) {
    const size = between(0.1, 0.4);
    litter.push(
      box(size, 0.05, size * between(0.4, 1),
        between(-WORLD_WIDTH / 2, WORLD_WIDTH / 2), 0.04, between(-WORLD_DEPTH / 2, WORLD_DEPTH / 2),
        between(0, 3))
    );
  }
  addMerged(city, litter, lambert(0x59605a), false);

  // Concrete barriers mark the edge of the play area.
  const barriers: THREE.BufferGeometry[] = [];
  const edgeX = WORLD_WIDTH / 2 + 0.4;
  const edgeZ = WORLD_DEPTH / 2 + 0.4;
  for (let x = -edgeX + 1.2; x < edgeX; x += 2.5) {
    for (const s of [-1, 1]) barriers.push(box(2.3, 0.9, 0.45, x, 0.45, s * edgeZ, between(-0.05, 0.05)));
  }
  for (let z = -edgeZ + 1.2; z < edgeZ; z += 2.5) {
    for (const s of [-1, 1]) barriers.push(box(0.45, 0.9, 2.3, s * edgeX, 0.45, z, between(-0.05, 0.05)));
  }
  addMerged(city, barriers, lambert(0x8a8f8a));

  addCars(city, edgeX, edgeZ);
  addBuildings(city, edgeX, edgeZ, between);
  return city;
}

/** Wrecked cars block the four road exits. */
function addCars(city: THREE.Group, edgeX: number, edgeZ: number): void {
  const places: [number, number, number, number][] = [
    [-1.4, -edgeZ - 2.2, 0.3, 0x7d3328], [1.6, -edgeZ - 3, 1.9, 0x3d5870],
    [-1.3, edgeZ + 2.4, 2.8, 0x6d6a4a], [1.5, edgeZ + 2.9, 0.5, 0x7d3328],
    [-edgeX - 2.6, 0.9, 1.2, 0x3d5870], [edgeX + 2.6, -0.8, 1.9, 0x6d6a4a]
  ];
  for (const [x, z, turn, color] of places) city.add(createCar(x, z, turn, color));
}

/** 4 metres long and 1.8 wide. */
function createCar(x: number, z: number, turn: number, color: number): THREE.Group {
  const car = new THREE.Group();
  addMerged(car, [box(4, 0.7, 1.8, 0, 0.7, 0)], new THREE.MeshLambertMaterial({ color }));
  addMerged(
    car,
    [
      box(2, 0.6, 1.6, -0.2, 1.3, 0),
      ...[-1.25, 1.25].flatMap((wx) => [-0.75, 0.75].map((wz) => box(0.7, 0.7, 0.3, wx, 0.35, wz)))
    ],
    new THREE.MeshLambertMaterial({ color: 0x1b1f22 })
  );
  car.position.set(x, 0, z);
  car.rotation.y = turn;
  return car;
}

/** Draws the cars and barricades of the simulation at their exact size and place. */
export function createObstacles(obstacles: readonly Obstacle[]): THREE.Group {
  const group = new THREE.Group();
  const colors = [0x9a4132, 0x4a6f8f, 0x8a8553, 0x6b7378];
  const concrete: THREE.BufferGeometry[] = [];
  const stripes: THREE.BufferGeometry[] = [];
  obstacles.forEach((o, i) => {
    const x = toX(o.x);
    const z = toZ(o.y);
    if (o.kind === "car") {
      // Facing either way along its length, so they look less alike.
      const turn = (o.width > o.height ? 0 : Math.PI / 2) + (i % 2) * Math.PI;
      group.add(createCar(x, z, turn, colors[i % colors.length]));
      return;
    }
    const w = o.width / UNITS_PER_METRE;
    const d = o.height / UNITS_PER_METRE;
    concrete.push(box(w, 1.1, d, x, 0.55, z));
    stripes.push(box(w, 0.25, d, x, 1.225, z));
  });
  if (concrete.length > 0) {
    addMerged(group, concrete, new THREE.MeshLambertMaterial({ color: 0x8a8f8a }));
    addMerged(group, stripes, new THREE.MeshLambertMaterial({ color: 0xe0862a }));
  }
  return group;
}

function addBuildings(
  city: THREE.Group,
  edgeX: number,
  edgeZ: number,
  between: (min: number, max: number) => number
): void {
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
    if (Math.abs(x + 1) < 7) continue;
    add(x, -edgeZ - between(9, 11), between(7, 9), between(8, 22), between(8, 10));
  }
  for (let z = -edgeZ; z < edgeZ - 4; z += 10) {
    if (Math.abs(z) < 7) continue;
    for (const s of [-1, 1]) {
      add(s * (edgeX + between(9, 11)), z, between(8, 10), between(7, 18), between(7, 9));
    }
  }

  const { map, lights } = createWindowTextures();
  addMerged(
    city,
    parts,
    new THREE.MeshLambertMaterial({ map, emissiveMap: lights, emissive: 0xffffff, emissiveIntensity: 0.8 })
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
