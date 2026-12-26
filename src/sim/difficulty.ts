import { DIFFICULTY, SPAWN, WAVES, type ZombieKind } from "../config/gameConfig";

export interface Difficulty {
  spawnIntervalMs: number;
  maxAlive: number;
  speedMultiplier: number;
  healthMultiplier: number;
}

export function getDifficulty(wave: number): Difficulty {
  const step = Math.max(0, wave - 1);
  return {
    spawnIntervalMs: Math.max(SPAWN.minIntervalMs, SPAWN.startIntervalMs * 0.86 ** step),
    maxAlive: Math.min(SPAWN.maxAlive, SPAWN.startMaxAlive + step * 5),
    speedMultiplier: Math.min(DIFFICULTY.maxSpeedMultiplier, 1 + step * DIFFICULTY.speedPerWave),
    healthMultiplier: 1 + step * DIFFICULTY.healthPerWave
  };
}

export const isBossWave = (wave: number): boolean => wave % WAVES.bossEvery === 0;

/** Zombies in a wave, not counting the boss. Boss waves have fewer. */
export function getWaveSize(wave: number): number {
  const size = Math.min(WAVES.maxSize, WAVES.startSize + (wave - 1) * WAVES.sizePerWave);
  return isBossWave(wave) ? Math.round(size * WAVES.bossWaveSize) : size;
}

/** One new kind at a time: [first wave, starting chance, extra chance per wave, highest chance]. */
const ARRIVALS: [ZombieKind, number, number, number, number][] = [
  ["exploder", 6, 0.08, 0.02, 0.14],
  ["brute", 4, 0.04, 0.02, 0.15],
  ["spitter", 3, 0.1, 0.01, 0.15],
  ["runner", 2, 0.12, 0.05, 0.35]
];

/** Picks a zombie kind from a roll in [0, 1). */
export function pickZombieKind(wave: number, roll: number): ZombieKind {
  let left = roll;
  for (const [kind, first, start, perWave, most] of ARRIVALS) {
    if (wave < first) continue;
    left -= Math.min(most, start + (wave - first) * perWave);
    if (left < 0) return kind;
  }
  return "walker";
}
