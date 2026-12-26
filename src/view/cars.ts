import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { CarModel } from "../config/gameConfig";

/** Where a car stands. A turn of 0 faces +Z. */
export interface CarPlacement {
  x: number;
  z: number;
  turn: number;
}

type Layer = "paint" | "detail" | "light";
type Parts = Record<Layer, THREE.BufferGeometry[]>;

const GLASS = 0x11181d;
const TRIM = 0x1c1f21;
const TIRE = 0x131415;
const RIM = 0x6d7377;
const HEADLIGHT = 0xf4f8ff;
const TAILLIGHT = 0xff2a1a;

/**
 * One slice across the car, at `z` metres from its middle. The points give x and y on the
 * right side, from the sill up to the roof edge. The left side is mirrored.
 */
interface Slice {
  z: number;
  points: [number, number][];
}

/** Stretches a skin over the slices. `pick` gives the color of a panel, or null for paint. */
function addBody(
  parts: Parts,
  slices: readonly Slice[],
  pick: (slice: number, panel: number) => number | null
): void {
  const rings = slices.map(({ z, points }) => {
    const [, bottom] = points[0];
    const [, top] = points[points.length - 1];
    const half: [number, number][] = [[0, bottom], ...points, [0, top]];
    return half.map(([x, y]) => new THREE.Vector3(x, y, z));
  });
  const middle = new THREE.Vector3();
  const triangles = new Map<number | null, number[]>();
  const add = (color: number | null, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const normal = b.clone().sub(a).cross(c.clone().sub(a));
    if (normal.lengthSq() < 1e-12) return;
    // Every panel must face away from the inside of the car.
    const center = a.clone().add(b).add(c).divideScalar(3);
    const outward = normal.dot(center.sub(middle)) > 0;
    const list = triangles.get(color) ?? [];
    triangles.set(color, list);
    for (const side of [1, -1]) {
      const order = outward === side > 0 ? [a, b, c] : [a, c, b];
      for (const p of order) list.push(p.x * side, p.y, p.z);
    }
  };
  for (let i = 0; i + 1 < rings.length; i++) {
    const [bottom, top] = [rings[i][0], rings[i][rings[i].length - 1]];
    // The inside of this stretch of the car.
    middle.addVectors(bottom, top).add(rings[i + 1][0]).add(rings[i + 1][rings[i + 1].length - 1]).divideScalar(4);
    for (let j = 0; j + 1 < rings[i].length; j++) {
      const color = pick(i, j);
      add(color, rings[i][j], rings[i + 1][j], rings[i + 1][j + 1]);
      add(color, rings[i][j], rings[i + 1][j + 1], rings[i][j + 1]);
    }
  }
  middle.set(0, 0.7, 0);
  for (const ring of [rings[0], rings[rings.length - 1]]) {
    for (let j = 1; j + 1 < ring.length; j++) add(j === 1 ? TRIM : null, ring[0], ring[j], ring[j + 1]);
  }
  for (const [color, points] of triangles) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    geometry.computeVertexNormals();
    addPart(parts, color === null ? "paint" : "detail", geometry, color ?? 0xffffff);
  }
}

function addPart(parts: Parts, layer: Layer, source: THREE.BufferGeometry, hex: number): void {
  const geometry = source.index ? source.toNonIndexed() : source;
  geometry.deleteAttribute("uv");
  const color = new THREE.Color(hex);
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    // Dirt gathers near the ground.
    const clean = layer === "light" ? 1 : THREE.MathUtils.clamp(0.5 + position.getY(i) * 0.6, 0.5, 1);
    colors.set([color.r * clean, color.g * clean, color.b * clean], i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  parts[layer].push(geometry);
}

/** The same box on both sides of the car. `turn` swings it back along the corner. */
function addPair(
  parts: Parts,
  layer: Layer,
  color: number,
  [w, h, d]: [number, number, number],
  [x, y, z]: [number, number, number],
  turn = 0
): void {
  for (const side of [1, -1]) {
    const box = new THREE.BoxGeometry(w, h, d);
    box.rotateY(turn * side);
    box.translate(x * side, y, z);
    addPart(parts, layer, box, color);
  }
}

function addWheels(parts: Parts, radius: number, x: number, axles: readonly number[], sides: number): void {
  const cylinder = (r: number, width: number, outer: number, z: number, y: number, side: number, color: number) => {
    const geometry = new THREE.CylinderGeometry(r, r, width, sides);
    geometry.rotateZ(Math.PI / 2);
    geometry.translate(side * (outer - width / 2), y, z);
    addPart(parts, "detail", geometry, color);
  };
  for (const z of axles) {
    for (const side of [1, -1]) {
      cylinder(radius * 1.17, 0.3, x, z, radius * 1.04, side, TRIM);
      cylinder(radius, 0.26, x + 0.03, z, radius, side, TIRE);
      cylinder(radius * 0.66, 0.05, x + 0.045, z, radius, side, RIM);
    }
  }
}

const newParts = (): Parts => ({ paint: [], detail: [], light: [] });

/** Pickup made of flat steel sheets: one straight line up to the peak, one down to the tail. */
function buildTruck(): Parts {
  const parts = newParts();
  const PEAK = 0.35;
  const roof = (z: number) => (z > PEAK ? 1.79 - (z - PEAK) * 0.29 : 1.79 - (PEAK - z) * 0.155);
  const slice = (z: number, sill = 0.42): Slice => {
    const top = roof(z);
    const belt = Math.min(1.14 + (2.8 - z) * 0.015, top - 0.03);
    // The sides lean in above the belt line.
    const lean = (y: number) => 1.0 - (y - belt) * 0.42;
    const glassTop = Math.max(belt + 0.01, top - 0.09);
    return { z, points: [[0.94, sill], [0.98, sill + 0.2], [1.0, belt], [lean(glassTop), glassTop], [lean(top) - 0.03, top]] };
  };
  const slices = [2.8, 2.55, 1.72, 1.2, 0.42, 0.3, -0.3, -0.38, -1.0, -1.1, -2.7, -2.8]
    .map((z) => slice(z, Math.abs(z) > 2.7 ? 0.55 : 0.42));
  addBody(parts, slices, (i, panel) => {
    if (panel <= 1) return TRIM;
    if (panel === 3) return i === 3 || i === 5 || i === 7 ? GLASS : i === 2 ? GLASS : null;
    if (panel !== 5) return null;
    if (i === 2 || i === 3 || (i >= 5 && i <= 7)) return GLASS;
    return i === 9 ? 0x2a2d2f : null; // The bed cover.
  });
  // Angular black wheel arches.
  addWheels(parts, 0.44, 1.04, [1.82, -1.82], 8);
  addPair(parts, "detail", TRIM, [0.2, 0.13, 0.12], [1.02, 1.2, 1.35]);
  const bar = (color: number, z: number, y: number, h: number) => {
    addPart(parts, "light", new THREE.BoxGeometry(1.94, h, 0.05).translate(0, y, z), color);
  };
  bar(HEADLIGHT, 2.8, 1.04, 0.05);
  bar(TAILLIGHT, -2.8, 1.2, 0.05);
  return parts;
}

interface CarShape {
  /** Height of the roof. The bonnet and boot scale less than the roof does. */
  height: number;
  halfWidth: number;
  /** Raises the whole body. */
  lift: number;
  wheel: number;
  /** Height of the boot lid, and where the rear window ends. */
  boot: number;
  rearGlassEnd: number;
}

/** Smooth electric car with a glass roof and no grille. */
function buildCar({ height, halfWidth: w, lift, wheel, boot, rearGlassEnd }: CarShape): Parts {
  const parts = newParts();
  const L = 2.36;
  // z, width, shoulder height, roof height, half width of the roof.
  const outline: [number, number, number, number, number][] = [
    [L, 0.62, 0.5, 0.56, 0.45],
    [L - 0.14, 0.84, 0.58, 0.67, 0.58],
    [L - 0.5, 0.96, 0.68, 0.79, 0.68],
    [1.1, 1, 0.81, 0.93, 0.74],
    [0.35, 1, 0.86, height - lift - 0.05, 0.6],
    [0.2, 1, 0.86, height - lift - 0.01, 0.59],
    [-0.28, 1, 0.87, height - lift, 0.59],
    [-0.38, 1, 0.87, height - lift - 0.005, 0.59],
    [-0.95, 1, 0.89, height - lift - 0.07, 0.57],
    [-1.05, 1, 0.9, height - lift - 0.1, 0.56],
    [rearGlassEnd, 0.98, 0.92, boot + 0.03, 0.62],
    [-L + 0.16, 0.92, 0.86, boot, 0.66],
    [-L, 0.76, 0.72, boot - 0.1, 0.56]
  ];
  const slices = outline.map(([z, wide, shoulder, top, roofHalf]): Slice => {
    const x = w * wide;
    const s = Math.min(shoulder, top - 0.04) + lift;
    const t = top + lift;
    const end = Math.abs(z) > L - 0.05 ? 0.1 : 0;
    const nearTop = (k: number) => THREE.MathUtils.lerp(x * 0.95, roofHalf, k);
    return {
      z,
      points: [
        [x * 0.93, 0.2 + lift + end],
        [x * 0.99, 0.34 + lift + end * 0.5],
        [x, (s + 0.34 + lift) / 2],
        [x * 0.95, s],
        [nearTop(0.86), THREE.MathUtils.lerp(s, t, 0.86)],
        [roofHalf, t]
      ]
    };
  });
  addBody(parts, slices, (i, panel) => {
    if (panel <= 1) return TRIM;
    // Side windows, with a painted pillar between them.
    if (panel === 4) return (i >= 3 && i <= 5) || i === 7 || i === 8 ? GLASS : null;
    if (panel === 6) return i >= 3 && i <= 9 && i !== 4 ? GLASS : null;
    return null;
  });
  addWheels(parts, wheel, w + 0.005, [1.44, -1.44], 14);
  addPair(parts, "paint", 0xffffff, [0.17, 0.12, 0.13], [w + 0.04, 0.93 + lift, 0.78]);
  addPair(parts, "light", HEADLIGHT, [0.26, 0.07, 0.06], [w * 0.7, 0.55 + lift, L - 0.07], 0.6);
  addPair(parts, "light", TAILLIGHT, [0.36, 0.06, 0.05], [w * 0.46, boot - 0.17 + lift, -L]);
  return parts;
}

const BUILD: Record<CarModel, () => Parts> = {
  truck: buildTruck,
  sedan: () => buildCar({ height: 1.44, halfWidth: 0.925, lift: 0, wheel: 0.34, boot: 0.99, rearGlassEnd: -1.85 }),
  crossover: () => buildCar({ height: 1.62, halfWidth: 0.96, lift: 0.08, wheel: 0.37, boot: 1.04, rearGlassEnd: -2.02 })
};

/** White, black, red, blue and grey. The truck is always bare steel. */
const PAINT = [0xd5d8d8, 0x9c1c20, 0x24282c, 0x214a86, 0x6f777c];
const STEEL = [0x9ba1a3, 0x8b9193];

/** Draws all cars with three draw calls per model. */
export function createCars(places: Record<CarModel, readonly CarPlacement[]>): THREE.Group {
  const group = new THREE.Group();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let painted = 0;
  for (const model of Object.keys(BUILD) as CarModel[]) {
    const list = places[model];
    if (list.length === 0) continue;
    const parts = BUILD[model]();
    const colors = list.map((_, i) => (model === "truck" ? STEEL[i % STEEL.length] : PAINT[painted++ % PAINT.length]));
    for (const layer of ["paint", "detail", "light"] as const) {
      const material = layer === "light"
        ? new THREE.MeshBasicMaterial({ vertexColors: true })
        : new THREE.MeshLambertMaterial({ vertexColors: true });
      const mesh = new THREE.InstancedMesh(mergeGeometries(parts[layer]), material, list.length);
      mesh.castShadow = mesh.receiveShadow = layer !== "light";
      list.forEach(({ x, z, turn }, i) => {
        dummy.position.set(x, 0, z);
        dummy.rotation.y = turn;
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (layer === "paint") mesh.setColorAt(i, color.setHex(colors[i]));
        // Most batteries are dead. One car in three still has its lights on.
        if (layer === "light") mesh.setColorAt(i, color.setScalar(i % 3 === 0 ? 1 : 0.22));
      });
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }
  return group;
}
