import { OBSTACLES, WORLD, type Obstacle } from "../config/gameConfig";
import type { Point } from "./geometry";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function contains(o: Obstacle, p: Point, margin: number): boolean {
  return Math.abs(p.x - o.x) < o.width / 2 + margin && Math.abs(p.y - o.y) < o.height / 2 + margin;
}

/** How far along the segment (0 to 1) it enters the obstacle grown by `margin`, or null. */
export function segmentHitsObstacle(a: Point, b: Point, o: Obstacle, margin = 0): number | null {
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
const COLUMNS = Math.ceil(WORLD.width / CELL);
const ROWS = Math.ceil(WORLD.height / CELL);
/** Walking this close to cover is possible but avoided. */
const TIGHT_COST = 6;
const STEPS = [
  [1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10],
  [1, 1, 14], [1, -1, 14], [-1, 1, 14], [-1, -1, 14]
];

/**
 * Walking distance to one target from every part of the map. All zombies share it, so
 * finding a path costs the same for 1 zombie as for 70.
 */
export class FlowField {
  private readonly solid = new Uint8Array(COLUMNS * ROWS);
  private readonly tight = new Uint8Array(COLUMNS * ROWS);
  private readonly cost = new Float64Array(COLUMNS * ROWS);
  private target: Point = { x: 0, y: 0 };
  private targetCell = -1;

  constructor(private readonly cover: Cover, radius: number) {
    for (let cell = 0; cell < this.solid.length; cell++) {
      const center = this.center(cell);
      this.solid[cell] = Number(cover.overlaps(center, 8));
      this.tight[cell] = Number(cover.overlaps(center, radius));
    }
  }

  setTarget(target: Point): void {
    this.target = target;
    const cell = this.cellAt(target);
    if (cell === this.targetCell) return;
    this.targetCell = cell;
    this.cost.fill(Infinity);
    this.cost[cell] = 0;
    // Costs are small whole numbers, so a list per cost is a fast priority queue.
    const queue: number[][] = [[cell]];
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

  /** The point to walk towards now. Skips ahead along the path to avoid zigzags. */
  next(from: Point, radius: number): Point {
    if (this.cover.isClear(from, this.target, radius)) return this.target;
    let waypoint = this.target;
    let cell = this.cellAt(from);
    for (let i = 0; i < 8 && cell !== this.targetCell; i++) {
      let best = -1;
      let bestCost = Infinity;
      this.forNeighbours(cell, (next, step) => {
        if (this.cost[next] + step >= bestCost) return;
        best = next;
        bestCost = this.cost[next] + step;
      });
      if (best < 0) break;
      const point = best === this.targetCell ? this.target : this.center(best);
      if (i > 0 && !this.cover.isClear(from, point, radius)) break;
      waypoint = point;
      cell = best;
    }
    return waypoint;
  }

  private forNeighbours(cell: number, visit: (next: number, cost: number) => void): void {
    const column = cell % COLUMNS;
    const row = Math.floor(cell / COLUMNS);
    for (const [dx, dy, cost] of STEPS) {
      const x = column + dx;
      const y = row + dy;
      if (x < 0 || y < 0 || x >= COLUMNS || y >= ROWS) continue;
      const next = y * COLUMNS + x;
      if (this.solid[next] && next !== this.targetCell) continue;
      // Do not cut across the corner of an obstacle.
      if (dx !== 0 && dy !== 0 && (this.solid[row * COLUMNS + x] || this.solid[y * COLUMNS + column])) continue;
      visit(next, this.tight[next] ? cost * TIGHT_COST : cost);
    }
  }

  private cellAt({ x, y }: Point): number {
    const column = clamp(Math.floor(x / CELL), 0, COLUMNS - 1);
    return clamp(Math.floor(y / CELL), 0, ROWS - 1) * COLUMNS + column;
  }

  private center(cell: number): Point {
    return { x: ((cell % COLUMNS) + 0.5) * CELL, y: (Math.floor(cell / COLUMNS) + 0.5) * CELL };
  }
}
