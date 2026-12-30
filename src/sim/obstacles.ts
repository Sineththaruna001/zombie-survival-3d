import { OBSTACLES, type Obstacle } from "../config/gameConfig";
import { MAPS, type GameMap } from "../config/maps";
import type { Point } from "./geometry";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function contains(o: Obstacle, p: Point, margin: number): boolean {
  return Math.abs(p.x - o.x) < o.width / 2 + margin && Math.abs(p.y - o.y) < o.height / 2 + margin;
}

/** How far along the segment (0 to 1) it enters the obstacle grown by `margin`, or null. */
export function segmentHitsObstacle(a: Point, b: Point, o: Obstacle, margin = 0): number | null {
  // Most obstacles are nowhere near, so check that first.
  const reachX = o.width / 2 + margin;
  const reachY = o.height / 2 + margin;
  if (Math.max(a.x, b.x) <= o.x - reachX || Math.min(a.x, b.x) >= o.x + reachX) return null;
  if (Math.max(a.y, b.y) <= o.y - reachY || Math.min(a.y, b.y) >= o.y + reachY) return null;
  let enter = 0;
  let leave = 1;
  for (const [from, to, center, size] of [
    [a.x, b.x, o.x, o.width],
    [a.y, b.y, o.y, o.height]
  ]) {
    const low = center - size / 2 - margin;
    const high = center + size / 2 + margin;
    const delta = to - from;
    if (delta === 0) {
      if (from <= low || from >= high) return null;
      continue;
    }
    const t1 = (low - from) / delta;
    const t2 = (high - from) / delta;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
    if (enter >= leave) return null;
  }
  return enter;
}

/** Cars and barricades: collision, line of sight and spawn checks. */
export class Cover {
  constructor(readonly list: readonly Obstacle[] = OBSTACLES) {}

  /** Moves a circle out of any obstacle it overlaps. Returns true if it had to. `high` ignores barricades. */
  pushOut(p: Point, radius: number, high = false): boolean {
    let moved = false;
    for (const o of this.list) {
      if (high && o.kind === "barricade") continue;
      if (!contains(o, p, radius)) continue;
      const dx = p.x - clamp(p.x, o.x - o.width / 2, o.x + o.width / 2);
      const dy = p.y - clamp(p.y, o.y - o.height / 2, o.y + o.height / 2);
      const distance = Math.hypot(dx, dy);
      if (distance >= radius) continue;
      moved = true;
      if (distance > 0) {
        p.x += (dx / distance) * (radius - distance);
        p.y += (dy / distance) * (radius - distance);
        continue;
      }
      // The center is inside, so leave through the nearest side.
      const outX = o.width / 2 + radius - Math.abs(p.x - o.x);
      const outY = o.height / 2 + radius - Math.abs(p.y - o.y);
      if (outX < outY) p.x += p.x < o.x ? -outX : outX;
      else p.y += p.y < o.y ? -outY : outY;
    }
    return moved;
  }

  /** Where a thin path first hits cover (0 to 1), or null. `high` ignores barricades. */
  firstHit(a: Point, b: Point, high = false): number | null {
    let first: number | null = null;
    for (const o of this.list) {
      if (high && o.kind === "barricade") continue;
      const t = segmentHitsObstacle(a, b, o);
      if (t !== null && (first === null || t < first)) first = t;
    }
    return first;
  }

  /** Whether a circle can travel straight from `a` to `b`. */
  isClear(a: Point, b: Point, radius = 0): boolean {
    return this.list.every((o) => {
      // If either end touches this obstacle, sliding along it is fine, but not going through it.
      const margin = radius > 0 && (contains(o, a, radius) || contains(o, b, radius)) ? 1 : radius;
      return segmentHitsObstacle(a, b, o, margin) === null;
    });
  }

  overlaps(p: Point, radius: number): boolean {
    return this.list.some((o) => contains(o, p, radius));
  }
}

const CELL = 30;
/** Walking this close to cover is possible but avoided. */
const TIGHT_COST = 6;
const STEPS = [
  [1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10],
  [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]
];

/**
 * Walking distance to the nearest target from every part of the map. All zombies share it, so
 * finding a path costs the same for 1 zombie as for 70.
 */
export class FlowField {
  private readonly columns: number;
  private readonly rows: number;
  private readonly solid: Uint8Array;
  private readonly tight: Uint8Array;
  private readonly cost: Float64Array;
  /** Cells that hold a target. */
  private targets = new Map<number, Point>();

  constructor(private readonly cover: Cover, radius: number, private readonly map: GameMap = MAPS.endless) {
    this.columns = Math.ceil((map.right - map.left) / CELL);
    this.rows = Math.ceil((map.bottom - map.top) / CELL);
    const cells = this.columns * this.rows;
    this.solid = new Uint8Array(cells);
    this.tight = new Uint8Array(cells);
    this.cost = new Float64Array(cells);
    for (let cell = 0; cell < this.solid.length; cell++) {
      const center = this.center(cell);
      this.solid[cell] = Number(cover.overlaps(center, 8));
      this.tight[cell] = Number(cover.overlaps(center, radius));
    }
  }

  setTargets(targets: readonly Point[]): void {
    const next = new Map(targets.map((target) => [this.cellAt(target), { x: target.x, y: target.y }]));
    const isSame = next.size === this.targets.size && [...next.keys()].every((cell) => this.targets.has(cell));
    this.targets = next;
    if (isSame) return;
    this.cost.fill(Infinity);
    for (const cell of next.keys()) this.cost[cell] = 0;
    // Costs are small whole numbers, so a list per cost is a fast priority queue.
    const queue: number[][] = [[...next.keys()]];
    for (let cost = 0; cost < queue.length; cost++) {
      for (const current of queue[cost] ?? []) {
        if (this.cost[current] !== cost) continue;
        this.forNeighbours(current, (next, step) => {
          const total = cost + step;
          if (total >= this.cost[next]) return;
          this.cost[next] = total;
          (queue[total] ??= []).push(next);
        });
      }
    }
  }

  /** The point to walk towards now, given the nearest target. Skips ahead along the path to avoid zigzags. */
  next(from: Point, radius: number, target: Point): Point {
    if (this.cover.isClear(from, target, radius)) return target;
    let waypoint = target;
    let cell = this.cellAt(from);
    for (let i = 0; i < 8 && !this.targets.has(cell); i++) {
      let best = -1;
      let bestCost = Infinity;
      this.forNeighbours(cell, (next, step) => {
        if (this.cost[next] + step >= bestCost) return;
        best = next;
        bestCost = this.cost[next] + step;
      });
      if (best < 0) break;
      const point = this.targets.get(best) ?? this.center(best);
      if (i > 0 && !this.cover.isClear(from, point, radius)) break;
      waypoint = point;
      cell = best;
    }
    return waypoint;
  }

  private forNeighbours(cell: number, visit: (next: number, cost: number) => void): void {
    const { columns, rows } = this;
    const column = cell % columns;
    const row = Math.floor(cell / columns);
    for (const [dx, dy, cost] of STEPS) {
      const x = column + dx;
      const y = row + dy;
      if (x < 0 || y < 0 || x >= columns || y >= rows) continue;
      const next = y * columns + x;
      if (this.solid[next] && !this.targets.has(next)) continue;
      // Do not cut across the corner of an obstacle.
      if (dx !== 0 && dy !== 0 && (this.solid[row * columns + x] || this.solid[y * columns + column])) continue;
      visit(next, this.tight[next] ? cost * TIGHT_COST : cost);
    }
  }

  private cellAt({ x, y }: Point): number {
    const column = clamp(Math.floor((x - this.map.left) / CELL), 0, this.columns - 1);
    return clamp(Math.floor((y - this.map.top) / CELL), 0, this.rows - 1) * this.columns + column;
  }

  private center(cell: number): Point {
    return {
      x: this.map.left + ((cell % this.columns) + 0.5) * CELL,
      y: this.map.top + (Math.floor(cell / this.columns) + 0.5) * CELL
    };
  }
}
