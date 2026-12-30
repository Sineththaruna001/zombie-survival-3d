import { SPAWN } from "../config/gameConfig";
import { MAPS, type GameMap } from "../config/maps";

export interface Point {
  x: number;
  y: number;
}

/**
 * How far along the segment from `a` to `b` (0 to 1) it first touches a circle, or
 * null if it misses. Checking the whole path means fast bullets cannot skip a target.
 */
export function segmentHitsCircle(a: Point, b: Point, center: Point, radius: number): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - center.x;
  const fy = a.y - center.y;
  const c = fx * fx + fy * fy - radius * radius;
  if (c <= 0) return 0;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return null;
  const halfB = fx * dx + fy * dy;
  const discriminant = halfB * halfB - lengthSquared * c;
  if (discriminant < 0) return null;
  const t = (-halfB - Math.sqrt(discriminant)) / lengthSquared;
  return t >= 0 && t <= 1 ? t : null;
}

/**
 * Tries directions evenly around the player from a random start, and returns the nearest
 * point that is inside the world, off-screen and not blocked. Returns null if no direction works.
 */
export function findSpawnPosition(
  player: Point,
  isVisible: (x: number, y: number) => boolean,
  random: () => number = Math.random,
  isBlocked: (point: Point) => boolean = () => false,
  { left, top, right, bottom }: Pick<GameMap, "left" | "top" | "right" | "bottom"> = MAPS.endless
): Point | null {
  const inset = 30;
  let fallback: Point | null = null;
  const directions = 24;
  const start = random();
  for (let i = 0; i < directions; i++) {
    const angle = (start + i / directions) * Math.PI * 2;
    for (let distance: number = SPAWN.minDistance; distance <= SPAWN.maxDistance; distance += 40) {
      const x = player.x + Math.cos(angle) * distance;
      const y = player.y + Math.sin(angle) * distance;
      if (x < left + inset || y < top + inset || x > right - inset || y > bottom - inset) break;
      if (isBlocked({ x, y })) continue;
      if (!isVisible(x, y)) return { x, y };
      // Only used if the screen shows everything within reach.
      fallback = { x, y };
    }
  }
  return fallback;
}
