/**
 * Makes public/assets/models/cars.glb. Run it with `npm run build:cars` after changing a car.
 *
 * A body is a grid of points: cross-sections from front to back, each from the middle of the floor
 * up to the middle of the roof. The left side mirrors the right. Windows, lights and door lines are
 * painted into textures by their real position on the car, in metres. +Z is forward.
 *
 * Textures: "color" is everything that is not paint, "surface" holds how much paint shows (red),
 * roughness (green) and metal (blue), and "glow" is the lights.
 */
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import * as THREE from "three";
import { mergeGeometries, mergeVertices, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

const TEXTURE = [1024, 512];
const clamp = (v, low = 0, high = 1) => Math.min(high, Math.max(low, v));
const mix = (a, b, t) => a + (b - a) * t;

/** Smooth curve through [z, value] pairs that never overshoots them. */
function curve(points, smooth = true) {
  const p = [...points].sort((a, b) => a[0] - b[0]);
  const slope = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]));
  const tangent = p.map((_, i) => {
    const [a, b] = [slope[i - 1], slope[i]];
    if (a === undefined || b === undefined) return a ?? b;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return (z) => {
    if (z <= p[0][0]) return p[0][1];
    if (z >= p.at(-1)[0]) return p.at(-1)[1];
    const i = p.findIndex((q) => q[0] > z) - 1;
    const h = p[i + 1][0] - p[i][0];
    const t = (z - p[i][0]) / h;
    if (!smooth) return mix(p[i][1], p[i + 1][1], t);
    const [t2, t3] = [t * t, t * t * t];
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * tangent[i]
      + (3 * t2 - 2 * t3) * p[i + 1][1] + (t3 - t2) * h * tangent[i + 1];
  };
}

/** Distance to the edge of a polygon, negative inside. */
function polygon(points) {
  return (x, y) => {
    let best = Infinity;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[j];
      best = Math.min(best, toSegment(x, y, ax, ay, bx, by));
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return inside ? -best : best;
  };
}
function toSegment(x, y, ax, ay, bx, by) {
  const [dx, dy] = [bx - ax, by - ay];
  const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}
function line(points) {
  return (x, y) => {
    let best = Infinity;
    for (let i = 1; i < points.length; i++) best = Math.min(best, toSegment(x, y, ...points[i - 1], ...points[i]));
    return best;
  };
}

/** Smooth random blotches, 0 to 1. */
function noise(x, y) {
  const at = (i, j) => {
    const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return v - Math.floor(v);
  };
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const ease = (t) => t * t * (3 - 2 * t);
  const [u, v] = [ease(x - i), ease(y - j)];
  return mix(mix(at(i, j), at(i + 1, j), u), mix(at(i, j + 1), at(i + 1, j + 1), u), v);
}

// ---------------------------------------------------------------- Shapes

/** Station positions, closer together around the wheels, where the arches are cut. */
function stations(front, back, axles, arch) {
  const list = [];
  for (let z = front; z > back + 0.02;) {
    list.push(z);
    const nearArch = axles.some((a) => Math.abs(z - a) < arch + 0.06);
    const nearEnd = Math.min(front - z, z - back) < 0.25;
    z -= nearArch ? 0.045 : nearEnd ? 0.05 : 0.11;
  }
  return [...list, back];
}

function smoothRing(points, steps) {
  const path = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, "centripetal");
  const count = (points.length - 1) * steps;
  return Array.from({ length: count + 1 }, (_, i) => {
    const { x, y } = path.getPoint(i / count);
    return [Math.max(0, x), y];
  });
}

function sharpRing(points, steps) {
  const ring = [points[0]];
  for (let i = 1; i < points.length; i++) {
    for (let k = 1; k <= steps[i - 1]; k++) {
      ring.push([0, 1].map((axis) => mix(points[i - 1][axis], points[i][axis], k / steps[i - 1])));
    }
  }
  return ring;
}

/** Closes the front and back by shrinking the last ring towards the middle. */
function closeEnds(rings, bulge) {
  const cap = (ring, side) => [0.93, 0.8, 0.6, 0.35, 0].map((k) =>
    ring.map(([x, y, z]) => [x * k, y, z + side * bulge * Math.sqrt(1 - k * k)]));
  return [...cap(rings[0], 1).reverse(), ...rings, ...cap(rings.at(-1), -1)];
}

function roundedCar(c) {
  const f = Object.fromEntries(["top", "belt", "half", "floor", "roof", "drop"].map((k) => [k, curve(c[k])]));
  const front = c.top[0][0];
  const back = c.top.at(-1)[0];
  const rings = stations(front, back, c.axles, c.arch).map((z) => {
    const [w, floor, top, rail] = [f.half(z), f.floor(z), f.top(z), f.roof(z)];
    const railY = top - f.drop(z);
    const belt = Math.min(f.belt(z), railY - 0.012);
    return smoothRing([
      [0, floor], [w * 0.55, floor], [w * 0.92, floor + 0.01], [w * 0.985, floor + 0.13],
      [w, mix(floor, belt, 0.55)], [w * 0.975, belt - 0.07], [mix(w * 0.93, rail, 0.08), belt],
      [mix(w * 0.93, rail, 0.62), mix(belt, railY, 0.6)], [rail, railY], [rail * 0.62, mix(railY, top, 0.72)], [0, top]
    ], 3).map(([x, y]) => [x, y, z]);
  });
  return { rings: closeEnds(rings, 0.045), f };
}

const truckTop = (z) => (z > 0.35 ? 1.79 - (z - 0.35) * 0.29 : 1.79 - (0.35 - z) * 0.155);
const truckBelt = (z) => Math.min(1.13 + (2.8 - z) * 0.015, truckTop(z) - 0.03);
const truckSide = (z, y) => 1 - (y - truckBelt(z)) * 0.42;
function truck(c) {
  const list = [...stations(2.8, -2.8, c.axles, c.arch), 0.35].sort((a, b) => b - a);
  const rings = list.map((z) => {
    const top = truckTop(z);
    const belt = truckBelt(z);
    const floor = curve([[2.8, 0.6], [2.35, 0.42], [-2.4, 0.42], [-2.8, 0.62]], false)(z);
    const edge = truckSide(z, top) - 0.015;
    const width = curve([[2.8, 0.95], [2.45, 1], [-2.6, 1], [-2.8, 0.98]], false)(z);
    return sharpRing(
      [[0, floor], [0.92, floor], [0.98, floor + 0.12], [1, belt], [edge, top - 0.02], [edge - 0.03, top], [0, top]],
      [2, 1, 6, 3, 1, 3]
    ).map(([x, y]) => [x * width, y, z]);
  });
  const cap = (ring, side) => [0.5, 0].map((k) => ring.map(([x, y, z]) => [x * k, y, z + side * 0.05 * (1 - k)]));
  return [...cap(rings[0], 1).reverse(), ...rings, ...cap(rings.at(-1), -1)];
}

// ---------------------------------------------------------------- Mesh

function spread(count, size) {
  const at = [0];
  for (let i = 1; i < count; i++) at.push(at[i - 1] + size(i));
  return at.map((v) => v / at.at(-1));
}

/** Where every grid line falls on the texture, following real sizes so nothing is stretched much. */
function chart(rings) {
  const gap = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const widest = (n, pair) => Math.max(...Array.from({ length: n }, (_, k) => gap(...pair(k))));
  return {
    s: spread(rings.length, (i) => widest(rings[0].length, (j) => [rings[i][j], rings[i - 1][j]]) + 0.005),
    u: spread(rings[0].length, (j) => widest(rings.length, (i) => [rings[i][j], rings[i][j - 1]]) + 0.005)
  };
}

function skin(rings, map, arch, crease) {
  const grid = rings.map((ring, i) => ring.map((p, j) => ({ p, s: map.s[i], u: map.u[j], d: p[0] > 0.5 ? arch(p[2], p[1]) : 1 })));
  // Move the grid points nearest to the edge of an arch onto it, so the edge is round.
  const moved = grid.map((ring) => ring.map((from) => ({ from, t: 1 })));
  const cross = (i, j, k, l) => {
    const [a, b] = [grid[i][j], grid[k]?.[l]];
    if (!b || a.d < 0 === b.d < 0) return;
    let [low, high] = [0, 1];
    for (let step = 0; step < 20; step++) {
      const t = (low + high) / 2;
      if (arch(mix(a.p[2], b.p[2], t), mix(a.p[1], b.p[1], t)) < 0 === a.d < 0) low = t;
      else high = t;
    }
    for (const [at, t, other] of [[moved[i][j], low, b], [moved[k][l], 1 - low, a]]) {
      if (t <= 0.5 && t < at.t) Object.assign(at, { t, other });
    }
  };
  grid.forEach((ring, i) => ring.forEach((_, j) => {
    cross(i, j, i + 1, j);
    cross(i, j, i, j + 1);
    cross(i, j, i + 1, j + 1);
  }));
  // Everything inside is pushed in, so the wheels sit inside the body.
  const points = moved.map((ring) => ring.map(({ from, t, other }) => {
    if (!other) return { ...from, p: from.d < 0 ? [from.p[0] - 0.24, from.p[1], from.p[2]] : from.p };
    return { p: from.p.map((v, k) => mix(v, other.p[k], t)), s: mix(from.s, other.s, t), u: mix(from.u, other.u, t) };
  }));
  const position = [];
  const uv = [];
  const triangle = (...corners) => {
    const [a, b, c] = corners.map(([i, j]) => new THREE.Vector3(...points[i][j].p));
    if (b.clone().sub(a).cross(c.clone().sub(a)).length() < 1e-9) return;
    for (const side of [1, -1]) {
      for (const [i, j] of side > 0 ? corners : [...corners].reverse()) {
        const { p: [x, y, z], s, u } = points[i][j];
        position.push(x * side, y, z);
        uv.push(s, u);
      }
    }
  };
  for (let i = 0; i + 1 < points.length; i++) {
    for (let j = 0; j + 1 < points[i].length; j++) {
      triangle([i, j], [i + 1, j], [i + 1, j + 1]);
      triangle([i, j], [i + 1, j + 1], [i, j + 1]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return toCreasedNormals(geometry, crease);
}

function colored(geometry, hex) {
  const result = geometry.index ? geometry.toNonIndexed() : geometry;
  result.deleteAttribute("uv");
  const { r, g, b } = new THREE.Color(hex);
  const colors = Array.from({ length: result.attributes.position.count }, () => [r, g, b]).flat();
  return result.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
}

/** A wheel at the origin, facing +X. */
function wheel(radius, width, spokes, spokeWidth, rim) {
  const lathe = (profile, hex) => {
    const geometry = new THREE.LatheGeometry(profile.map(([r, x]) => new THREE.Vector2(r * radius, x * width)), 26);
    return colored(geometry.rotateZ(-Math.PI / 2), hex);
  };
  const parts = [
    lathe([[0.7, -0.5], [0.94, -0.5], [1, -0.36], [1, 0.36], [0.94, 0.5], [0.74, 0.5], [0.71, 0.4]], 0x17181a),
    lathe([[0.72, 0.44], [0.69, 0.47], [0.66, 0.42], [0.64, 0.12]], rim),
    lathe([[0.66, 0.12], [0.001, 0.12]], 0x0d0e10),
    lathe([[0.17, 0.2], [0.16, 0.37], [0.001, 0.4]], rim)
  ];
  for (let i = 0; i < spokes; i++) {
    const spoke = new THREE.BoxGeometry(0.05, radius * 0.56, radius * spokeWidth);
    const p = spoke.attributes.position;
    // Wider at the rim than at the hub, and dished.
    for (let k = 0; k < p.count; k++) {
      const outer = p.getY(k) > 0;
      p.setXYZ(k, p.getX(k) + (outer ? 0.012 : -0.01), p.getY(k), p.getZ(k) * (outer ? 1.25 : 0.7));
    }
    spoke.computeVertexNormals();
    parts.push(colored(spoke.translate(width * 0.33, radius * 0.4, 0).rotateX((i / spokes) * Math.PI * 2), rim));
  }
  return mergeGeometries(parts);
}

function wheels(c) {
  const right = wheel(c.wheel, 0.24, c.spokes, c.spokeWidth, c.rim);
  return mergeGeometries(c.axles.flatMap((z) => [1, -1].map((side) => {
    const one = right.clone();
    if (side < 0) one.rotateY(Math.PI);
    return one.translate(side * (c.track - 0.12), c.wheel, z);
  })));
}

// ---------------------------------------------------------------- Paint

const GLASS = { color: [9, 12, 15], paint: 0, rough: 0.06, metal: 0.55 };
const TRIM = { color: [17, 18, 20], paint: 0, rough: 0.62, metal: 0 };
const GLOSS = { color: [10, 10, 12], paint: 0, rough: 0.2, metal: 0.1 };
const HOLLOW = { color: [5, 5, 6], paint: 0, rough: 1, metal: 0 };
const LENS = { color: [150, 158, 166], paint: 0, rough: 0.1, metal: 0.6 };
const LAMP = { color: [235, 242, 255], paint: 0, rough: 0.2, metal: 0, glow: [235, 243, 255] };
const RED = { color: [120, 8, 8], paint: 0, rough: 0.15, metal: 0.1, glow: [70, 4, 2] };

/** Colors every texel by asking `paint` what covers that point of the car. */
function bake(rings, map, base, arch, paint) {
  const [width, height] = TEXTURE;
  const [color, surface, glow] = [0, 1, 2].map(() => new Uint8Array(width * height * 3));
  const find = (list, v) => {
    let i = 0;
    while (i < list.length - 2 && list[i + 1] < v) i++;
    return [i, clamp((v - list[i]) / (list[i + 1] - list[i]))];
  };
  const columns = Array.from({ length: width }, (_, x) => find(map.s, (x + 0.5) / width));
  const rows = Array.from({ length: height }, (_, y) => find(map.u, (y + 0.5) / height));
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const [i, a] = columns[column];
      const [j, b] = rows[row];
      const [x, y, z] = [0, 1, 2].map((k) => mix(mix(rings[i][j][k], rings[i + 1][j][k], a), mix(rings[i][j + 1][k], rings[i + 1][j + 1][k], a), b));
      const texel = { ...base, color: [...base.color], glow: [0, 0, 0] };
      /** Covers the point with a layer. `distance` is in metres, negative inside. */
      const layer = (material, distance, soft = 0.007) => {
        const k = clamp(0.5 - distance / soft);
        if (k === 0) return;
        for (const c of [0, 1, 2]) {
          texel.color[c] = mix(texel.color[c], material.color[c], k);
          texel.glow[c] = mix(texel.glow[c], material.glow?.[c] ?? 0, k);
        }
        for (const c of ["paint", "rough", "metal"]) texel[c] = mix(texel[c], material[c], k);
      };
      paint(layer, x, y, z, j / (rings[0].length - 1));
      // Dirt thrown up by the wheels, dust on top, and shade near the ground and arches.
      const [p, q] = [z + y * 0.6, y - z * 0.4 + x * 0.9];
      const blotch = [2.3, 5.1, 11.7, 24].reduce((sum, k, n) => sum + noise(p * k + n * 7, q * k) * 0.5 ** (n + 1), 0);
      const dirt = clamp((0.6 - y) * 1.6 + (blotch - 0.4) * 1.2) * 0.6 + clamp((blotch - 0.4) * 1.5) * 0.12;
      const isLit = texel.glow[0] > 30;
      const keep = isLit ? 0 : dirt;
      const shade = isLit ? 1 : clamp(0.55 + (y - 0.15) * 0.9, 0.5, 1) * clamp(0.75 + arch(z, y) * 2.5, 0.75, 1);
      const at = (row * width + column) * 3;
      const mud = [66, 58, 47];
      for (const c of [0, 1, 2]) {
        color[at + c] = mix(texel.color[c], mud[c], keep) * shade;
        glow[at + c] = texel.glow[c];
      }
      surface.set([texel.paint * (1 - keep) * shade * 255, mix(texel.rough, 0.95, keep) * 255, texel.metal * (1 - keep) * 255], at);
    }
  }
  return { color, surface, glow };
}

function paintCar(c, f) {
  const side = polygon(c.windows);
  const inner = (d) => (x, y) => side(x, y) + d;
  const glass = inner(0.022);
  const doors = c.doors.map(line);
  const handles = c.handles.map(([z, y]) => line([[z - 0.09, y], [z + 0.09, y + 0.004]]));
  const [cowl, rearEnd] = c.glassRoof;
  const headlight = polygon(c.headlight);
  const lampLine = line(c.lampLine);
  const tail = polygon(c.tail);
  const tailLine = line(c.tailLine);
  const intake = polygon(c.intake);
  const boot = line(c.boot);
  return (layer, x, y, z, u) => {
    const isEnd = z > c.top[0][0] - 0.55 ? 1 : z < c.top.at(-1)[0] + 0.5 ? -1 : 0;
    const isSide = x > f.half(z) * 0.55;
    const above = u > 0.74;
    layer(TRIM, Math.min(y - f.floor(z) - 0.075, 1));
    if (isSide && !above) {
      for (const d of doors) layer(HOLLOW, d(z, y) - 0.005);
      for (const d of handles) layer(GLOSS, d(z, y) - 0.011);
    }
    if (isSide && u > 0.52 && u < 0.86) {
      layer(GLOSS, side(z, y));
      layer(GLASS, glass(z, y));
      for (const z0 of c.pillars) layer(GLOSS, Math.max(Math.abs(z - z0) - 0.035, side(z, y)));
    }
    if (u > 0.68) {
      // Windscreen, glass roof and rear window, inside the painted roof rails.
      const limit = Math.max(z - cowl + x * x * 0.22, rearEnd - z + x * x * 0.16, x - f.roof(z) + 0.035);
      layer(GLOSS, limit);
      layer(GLASS, limit + 0.025);
      layer(GLOSS, Math.max(Math.abs(z - c.header) - 0.03, limit));
      // The bonnet and boot lids.
      if (z > cowl) {
        layer(HOLLOW, Math.abs(x - f.half(z) * 0.79) - 0.005 + Math.max(0, z - c.bonnetEnd) * 9);
        layer(HOLLOW, Math.max(Math.abs(z - c.bonnetEnd + x * x * 0.25) - 0.005, x - f.half(z) * 0.79));
      }
    }
    if (isEnd > 0) {
      layer(HOLLOW, intake(x, y));
      layer(GLOSS, headlight(x, y) - 0.008);
      layer(LENS, headlight(x, y) + 0.008);
      layer(LAMP, Math.max(lampLine(x, y) - 0.013, headlight(x, y)));
    }
    if (isEnd < 0) {
      layer(HOLLOW, boot(x, y) - 0.005);
      layer(TRIM, Math.max(x - 0.27, Math.abs(y - c.plate) - 0.06));
      layer(TRIM, y - f.floor(z) - 0.16);
      layer(RED, tail(x, y));
      layer({ ...RED, color: [255, 70, 50], glow: [255, 60, 35] }, Math.max(tailLine(x, y) - 0.012, tail(x, y)));
    }
    layer(HOLLOW, isSide ? c.archShape(z, y) : 1);
  };
}

function paintTruck(c) {
  const windowTop = (z) => truckTop(z) - 0.085;
  const windows = polygon([
    [1.62, truckBelt(1.62) + 0.025], [0.36, windowTop(0.36)], [-1.05, windowTop(-1.05)], [-1.2, truckBelt(-1.2) + 0.04]
  ]);
  const doors = [
    line([[1.12, 0.5], [1.12, 1.17]]), line([[-0.02, 0.5], [-0.02, 1.7]]), line([[-1.12, 1.15], [-1.12, 0.95], [-0.98, 0.5]]),
    line([[-1.28, truckBelt(-1.28)], [-1.28, truckTop(-1.28)]])
  ];
  const cladding = polygon(c.axles.flatMap(() => []).concat([[0.72, 0.3], [0.5, 0.98], [-0.5, 0.98], [-0.72, 0.3]]));
  return (layer, x, y, z, u) => {
    const isSide = x > 0.6;
    const top = truckTop(z);
    layer(TRIM, y - (Math.abs(z) > 2.55 ? 0.74 : 0.55));
    if (isSide && u < 0.8) {
      for (const d of doors) layer(HOLLOW, d(z, y) - 0.006);
      layer(GLOSS, windows(z, y));
      layer(GLASS, windows(z, y) + 0.02);
      layer(GLOSS, Math.max(Math.abs(z + 0.02) - 0.03, windows(z, y)));
      for (const axle of c.axles) layer(TRIM, cladding(z - axle, y));
    }
    if (u > 0.8) {
      const edge = x - truckSide(z, top) + 0.075;
      const pane = (from, to) => Math.max(z - from, to - z, edge);
      layer(GLOSS, pane(1.72, -1.02));
      layer(GLASS, pane(1.69, 0.37));
      layer(GLASS, pane(0.33, -0.99));
      // Slatted cover over the bed.
      layer(TRIM, pane(-1.08, -2.68));
      layer(HOLLOW, Math.max(pane(-1.12, -2.64), Math.abs(((z + 10) % 0.11) - 0.055) - 0.008));
      layer(HOLLOW, Math.max(Math.abs(z - 1.78) - 0.006, x - 0.95));
    }
    if (z > 2.7) {
      layer(GLOSS, Math.abs(y - top + 0.055) - 0.045);
      layer(LAMP, Math.max(Math.abs(y - top + 0.05) - 0.018, x - 0.92));
      layer(LENS, Math.max(Math.abs(y - 0.8) - 0.025, Math.abs(x - 0.72) - 0.12));
    }
    if (z < -2.7) {
      layer(GLOSS, Math.abs(y - top + 0.06) - 0.05);
      layer(RED, Math.max(Math.abs(y - top + 0.06) - 0.025, x - 0.93));
      layer({ ...RED, color: [255, 70, 50], glow: [255, 60, 35] }, Math.max(Math.abs(y - top + 0.06) - 0.01, x - 0.93));
      layer(HOLLOW, Math.max(x - 0.27, Math.abs(y - 0.86) - 0.06));
    }
    layer(HOLLOW, isSide ? c.archShape(z, y) : 1);
  };
}

// ---------------------------------------------------------------- The cars

const roundArch = (c) => (z, y) => Math.min(...c.axles.map((a) => Math.hypot(z - a, y - c.wheel) - c.arch));
const angularArch = (c) => {
  const shape = polygon([[0.6, 0.2], [0.42, 0.87], [-0.42, 0.87], [-0.6, 0.2]]);
  return (z, y) => Math.min(...c.axles.map((a) => shape(z - a, y)));
};

const sedan = {
  axles: [1.5, -1.375], wheel: 0.335, arch: 0.385, track: 0.9, spokes: 10, spokeWidth: 0.13, rim: 0x9aa0a5,
  top: [[2.33, 0.6], [2.27, 0.665], [2.1, 0.735], [1.75, 0.825], [1.4, 0.89], [1.08, 0.945], [0.9, 1.035], [0.3, 1.355], [0, 1.425],
    [-0.35, 1.44], [-0.75, 1.42], [-1.15, 1.34], [-1.55, 1.2], [-1.88, 1.075], [-2.1, 1.025], [-2.26, 1.01], [-2.33, 0.93]],
  belt: [[2.33, 0.53], [2.1, 0.64], [1.75, 0.75], [1.2, 0.87], [0.5, 0.92], [-0.5, 0.955], [-1.3, 0.985], [-1.9, 0.98], [-2.33, 0.87]],
  half: [[2.33, 0.6], [2.25, 0.74], [2.05, 0.845], [1.75, 0.9], [1.3, 0.92], [0, 0.925], [-1.3, 0.925], [-1.8, 0.885], [-2.15, 0.79], [-2.33, 0.66]],
  floor: [[2.33, 0.25], [2.1, 0.18], [1.5, 0.165], [-1.5, 0.17], [-2.1, 0.22], [-2.33, 0.3]],
  roof: [[2.33, 0.42], [2, 0.6], [1.5, 0.7], [1.08, 0.72], [0.3, 0.585], [-0.35, 0.565], [-1, 0.56], [-1.6, 0.59], [-2, 0.64], [-2.33, 0.5]],
  drop: [[2.33, 0.035], [1.2, 0.04], [0.3, 0.06], [-0.8, 0.055], [-2.33, 0.03]],
  windows: [[0.98, 0.935], [0.62, 1.12], [0.24, 1.275], [-0.2, 1.355], [-0.7, 1.345], [-1.15, 1.245], [-1.5, 1.105], [-1.56, 1.035], [-1.3, 1.01], [0, 0.965]],
  pillars: [-0.22, -1.1],
  doors: [[[0.98, 0.92], [1, 0.6], [0.93, 0.28]], [[-0.2, 0.96], [-0.22, 0.6], [-0.2, 0.28]], [[-1.33, 1], [-1.18, 0.82], [-0.98, 0.55], [-0.95, 0.28]], [[0.93, 0.28], [-0.95, 0.28]]],
  handles: [[-0.02, 0.835], [-0.98, 0.865]],
  glassRoof: [1.1, -1.88], header: 0.2, bonnetEnd: 2.12,
  headlight: [[0.46, 0.6], [0.62, 0.655], [0.84, 0.735], [0.86, 0.7], [0.74, 0.63], [0.54, 0.58]],
  lampLine: [[0.47, 0.585], [0.64, 0.645], [0.85, 0.72]],
  tail: [[0.36, 0.905], [0.62, 0.93], [0.9, 0.955], [0.9, 0.84], [0.66, 0.79], [0.56, 0.86], [0.36, 0.865]],
  tailLine: [[0.38, 0.885], [0.62, 0.905], [0.85, 0.92], [0.86, 0.85], [0.68, 0.81]],
  intake: [[0, 0.41], [0.56, 0.39], [0.6, 0.31], [0.5, 0.285], [0, 0.285]],
  boot: [[0.34, 0.99], [0.34, 0.6], [0, 0.59]], plate: 0.72,
  mirror: [0.96, 0.99, 0.72], colorName: "sedan"
};
const crossover = {
  ...sedan,
  axles: [1.51, -1.38], wheel: 0.365, arch: 0.42, track: 0.935, spokes: 5, spokeWidth: 0.26, rim: 0x3a3d41,
  top: [[2.34, 0.7], [2.28, 0.775], [2.1, 0.855], [1.75, 0.95], [1.4, 1.02], [1.12, 1.075], [0.95, 1.165], [0.3, 1.51], [0, 1.59],
    [-0.4, 1.62], [-0.85, 1.6], [-1.3, 1.51], [-1.7, 1.375], [-2.02, 1.225], [-2.14, 1.17], [-2.28, 1.12], [-2.34, 1.03]],
  belt: [[2.34, 0.62], [2.1, 0.74], [1.75, 0.86], [1.2, 0.98], [0.5, 1.04], [-0.5, 1.08], [-1.3, 1.12], [-1.9, 1.12], [-2.34, 0.97]],
  half: [[2.34, 0.62], [2.26, 0.76], [2.05, 0.87], [1.75, 0.93], [1.3, 0.955], [0, 0.96], [-1.3, 0.96], [-1.8, 0.925], [-2.15, 0.84], [-2.34, 0.72]],
  floor: [[2.34, 0.31], [2.1, 0.235], [1.5, 0.215], [-1.5, 0.22], [-2.1, 0.28], [-2.34, 0.37]],
  roof: [[2.34, 0.44], [2, 0.62], [1.5, 0.72], [1.1, 0.74], [0.3, 0.61], [-0.35, 0.595], [-1, 0.59], [-1.6, 0.61], [-2.05, 0.66], [-2.34, 0.55]],
  windows: [[1, 1.06], [0.64, 1.25], [0.26, 1.42], [-0.2, 1.52], [-0.8, 1.515], [-1.3, 1.42], [-1.72, 1.26], [-1.8, 1.18], [-1.5, 1.14], [0, 1.09]],
  pillars: [-0.22, -1.16],
  doors: [[[1, 1.03], [1.02, 0.7], [0.95, 0.34]], [[-0.2, 1.08], [-0.22, 0.7], [-0.2, 0.34]], [[-1.36, 1.13], [-1.24, 0.94], [-1, 0.64], [-0.97, 0.34]], [[0.95, 0.34], [-0.97, 0.34]]],
  handles: [[-0.02, 0.945], [-1, 0.975]],
  glassRoof: [1.14, -2.03], header: 0.2, bonnetEnd: 2.12,
  headlight: [[0.48, 0.705], [0.64, 0.765], [0.87, 0.855], [0.89, 0.815], [0.77, 0.735], [0.56, 0.68]],
  lampLine: [[0.49, 0.69], [0.66, 0.755], [0.88, 0.84]],
  tail: [[0.38, 1.01], [0.64, 1.04], [0.95, 1.07], [0.95, 0.94], [0.7, 0.88], [0.6, 0.955], [0.38, 0.965]],
  tailLine: [[0.4, 0.988], [0.64, 1.01], [0.9, 1.035], [0.9, 0.95], [0.72, 0.905]],
  intake: [[0, 0.49], [0.58, 0.47], [0.62, 0.38], [0.52, 0.35], [0, 0.35]],
  boot: [[0.62, 1.1], [0.6, 0.62], [0, 0.6]], plate: 0.8,
  mirror: [1, 1.12, 0.74]
};
const pickup = { axles: [1.82, -1.82], wheel: 0.44, arch: 0.6, track: 1.015, spokes: 7, spokeWidth: 0.34, rim: 0x25272a };

function build(c, isTruck) {
  c.archShape = isTruck ? angularArch(c) : roundArch(c);
  const { rings, f } = isTruck ? { rings: truck(c) } : roundedCar(c);
  const map = chart(rings);
  const base = isTruck
    ? { color: [0, 0, 0], paint: 1, rough: 0.36, metal: 0.75 }
    : { color: [0, 0, 0], paint: 1, rough: 0.24, metal: 0.3 };
  const textures = bake(rings, map, base, c.archShape, isTruck ? paintTruck(c) : paintCar(c, f));
  let body = skin(rings, map, c.archShape, isTruck ? 0.2 : 0.75);
  const trim = [wheels(c)];
  for (const side of [1, -1]) {
    if (isTruck) {
      trim.push(colored(new THREE.BoxGeometry(0.2, 0.13, 0.12).translate(side * 1.03, 1.22, 1.3), 0x17181a));
      continue;
    }
    const [x, y, z] = c.mirror;
    const shell = new THREE.SphereGeometry(1, 12, 8).scale(0.115, 0.065, 0.075).translate(side * x, y, z).toNonIndexed();
    // Point it at clean paint on the bonnet.
    const uv = shell.attributes.uv;
    const i = rings.findIndex((ring) => ring[0][2] < 1.6);
    for (let k = 0; k < uv.count; k++) uv.setXY(k, map.s[i], 0.97);
    body = mergeGeometries([body, shell]);
    trim.push(colored(new THREE.BoxGeometry(0.12, 0.03, 0.05).translate(side * (x - 0.08), y - 0.055, z), 0x17181a));
  }
  return { body: mergeVertices(body), trim: mergeVertices(mergeGeometries(trim)), textures };
}

// ---------------------------------------------------------------- File writing

function png(pixels) {
  const [width, height] = TEXTURE;
  const table = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  const chunk = (type, data) => {
    const content = Buffer.concat([Buffer.from(type), data]);
    let crc = 0xffffffff;
    for (const byte of content) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8);
    const [length, end] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    end.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([length, content, end]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const stride = width * 3;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rows[y * (stride + 1)] = 2; // Each byte is stored as the difference from the one above.
    for (let x = 0; x < stride; x++) {
      rows[y * (stride + 1) + 1 + x] = pixels[y * stride + x] - (y > 0 ? pixels[(y - 1) * stride + x] : 0);
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))
  ]);
}

function glb(cars) {
  const json = {
    asset: { version: "2.0", generator: "scripts/build-cars.mjs" }, scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [],
    materials: [], textures: [], images: [], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    accessors: [], bufferViews: [], buffers: []
  };
  const chunks = [];
  let size = 0;
  const pad = (buffer, fill = 0) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, fill)]);
  const view = (data) => {
    json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: data.length });
    chunks.push(pad(data));
    size += chunks.at(-1).length;
    return json.bufferViews.length - 1;
  };
  const accessor = (array, type, componentType, extra = {}) => {
    const count = array.length / { SCALAR: 1, VEC2: 2, VEC3: 3 }[type];
    json.accessors.push({ bufferView: view(Buffer.from(array.buffer, array.byteOffset, array.byteLength)), componentType, count, type, ...extra });
    return json.accessors.length - 1;
  };
  const image = (pixels) => {
    json.images.push({ bufferView: view(png(pixels)), mimeType: "image/png" });
    return { index: json.textures.push({ source: json.images.length - 1, sampler: 0 }) - 1 };
  };
  const mesh = (name, geometry, material) => {
    const { position, normal, uv, color } = geometry.attributes;
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const attributes = {
      POSITION: accessor(position.array, "VEC3", 5126, { min: min.toArray(), max: max.toArray() }),
      NORMAL: accessor(normal.array, "VEC3", 5126),
      ...(uv && { TEXCOORD_0: accessor(uv.array, "VEC2", 5126) }),
      ...(color && { COLOR_0: accessor(color.array, "VEC3", 5126) })
    };
    const indices = accessor(new Uint16Array(geometry.index.array), "SCALAR", 5123);
    json.meshes.push({ name, primitives: [{ attributes, indices, material: json.materials.push(material) - 1 }] });
    json.scenes[0].nodes.push(json.nodes.push({ name, mesh: json.meshes.length - 1 }) - 1);
    console.log(name, geometry.index.count / 3, "triangles");
  };
  for (const [name, { body, trim, textures }] of Object.entries(cars)) {
    mesh(`${name}_body`, body, {
      pbrMetallicRoughness: { baseColorTexture: image(textures.color), metallicRoughnessTexture: image(textures.surface) },
      emissiveTexture: image(textures.glow), emissiveFactor: [1, 1, 1]
    });
    mesh(`${name}_trim`, trim, { pbrMetallicRoughness: { metallicFactor: 0.35, roughnessFactor: 0.45 } });
  }
  json.buffers.push({ byteLength: size });
  const text = pad(Buffer.from(JSON.stringify(json)), 32);
  const head = (length, type) => {
    const buffer = Buffer.alloc(8);
    buffer.writeUInt32LE(length, 0);
    buffer.writeUInt32LE(type, 4);
    return buffer;
  };
  const start = Buffer.alloc(12);
  start.write("glTF");
  start.writeUInt32LE(2, 4);
  start.writeUInt32LE(28 + text.length + size, 8);
  return Buffer.concat([start, head(text.length, 0x4e4f534a), text, head(size, 0x004e4942), ...chunks]);
}

const file = glb({ truck: build(pickup, true), sedan: build(sedan, false), crossover: build(crossover, false) });
writeFileSync(new URL("../public/assets/models/cars.glb", import.meta.url), file);
console.log("cars.glb", Math.round(file.length / 1024), "KB");
