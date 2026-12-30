import { CARS, OBSTACLES, WORLD, type CarModel, type GameMode, type Obstacle } from "./gameConfig";

/** The play area. Both maps share one center, so positions mean the same in 3D. */
export interface GameMap {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** Distance between parallel roads. One pair of roads crosses in the middle. */
  roadGapX: number;
  roadGapY: number;
  obstacles: readonly Obstacle[];
}

/** About three times the area of the Endless map. */
const ARENA_WIDTH = 4160;
const ARENA_HEIGHT = 3120;

const ENDLESS_MAP: GameMap = {
  left: 0, top: 0, right: WORLD.width, bottom: WORLD.height,
  // Far outside the map, so there is only one crossroads.
  roadGapX: WORLD.width * 20, roadGapY: WORLD.height * 20,
  obstacles: OBSTACLES
};

const ARENA_AREA = {
  left: (WORLD.width - ARENA_WIDTH) / 2, top: (WORLD.height - ARENA_HEIGHT) / 2,
  right: (WORLD.width + ARENA_WIDTH) / 2, bottom: (WORLD.height + ARENA_HEIGHT) / 2
};

export const MAPS: Record<GameMode, GameMap> = {
  endless: ENDLESS_MAP,
  // Three roads each way.
  arena: { ...ARENA_AREA, roadGapX: ARENA_WIDTH / 3, roadGapY: ARENA_HEIGHT / 3, obstacles: scatterObstacles() }
};

/** Places cars and barricades with gaps of at least 100, always the same way, so every online player has the same map. */
function scatterObstacles(): Obstacle[] {
  let seed = 4;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const { left, top, right, bottom } = ARENA_AREA;
  const models = Object.keys(CARS) as CarModel[];
  const placed: Obstacle[] = [];
  for (let i = 0; i < 900 && placed.length < 70; i++) {
    const isCar = placed.length % 9 < 5;
    const model = isCar ? models[Math.floor(random() * models.length)] : undefined;
    const { length, width } = model ? CARS[model] : { length: 96, width: 22 };
    const upright = random() < 0.5;
    const next: Obstacle = {
      kind: isCar ? "car" : "barricade",
      model,
      x: Math.round(left + random() * (right - left)),
      y: Math.round(top + random() * (bottom - top)),
      width: upright ? width : length,
      height: upright ? length : width
    };
    const [halfWidth, halfHeight] = [next.width / 2, next.height / 2];
    const nearEdge =
      next.x - halfWidth < left + 105 || next.x + halfWidth > right - 105 ||
      next.y - halfHeight < top + 105 || next.y + halfHeight > bottom - 105;
    const nearMiddle = Math.hypot(next.x - WORLD.width / 2, next.y - WORLD.height / 2) < 330;
    const isClose = placed.some((o) =>
      Math.abs(o.x - next.x) < (o.width + next.width) / 2 + 105 &&
      Math.abs(o.y - next.y) < (o.height + next.height) / 2 + 105);
    if (!nearEdge && !nearMiddle && !isClose) placed.push(next);
  }
  return placed;
}
