import { ARENA } from "../config/gameConfig";

/** Orbs needed to be this level. Each level needs more than the last. */
export function orbsForLevel(level: number): number {
  return Math.round(ARENA.orbsPerLevel * (level - 1) ** ARENA.levelCurve);
}

export function levelFor(orbs: number): number {
  let level = 1;
  while (level < ARENA.maxLevel && orbs >= orbsForLevel(level + 1)) level++;
  return level;
}

/** How far it is to the next level, from 0 to 1. Always 1 at the highest level. */
export function levelProgress(orbs: number): number {
  const level = levelFor(orbs);
  if (level === ARENA.maxLevel) return 1;
  const from = orbsForLevel(level);
  return (orbs - from) / (orbsForLevel(level + 1) - from);
}

/** What a player of this level is like, compared with level 1. */
export function growthAt(level: number): { size: number; damage: number; speed: number; extraHealth: number } {
  const step = level - 1;
  return {
    size: 1 + step * ARENA.sizePerLevel,
    damage: 1 + step * ARENA.damagePerLevel,
    speed: 1 - step * ARENA.slowerPerLevel,
    extraHealth: step * ARENA.healthPerLevel
  };
}
