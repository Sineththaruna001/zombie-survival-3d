import { ARENA } from "../config/gameConfig";

/** How far someone with this many orbs has grown, from 0 for a new survivor to 1. */
export function growthShare(orbs: number): number {
  const { startOrbs, fullOrbs, growthCurve } = ARENA;
  const share = (orbs - startOrbs) / (fullOrbs - startOrbs);
  return Math.min(1, Math.max(0, share)) ** growthCurve;
}

/** What a survivor with this many orbs is like, compared with a new one. */
export function growthAt(orbs: number): { size: number; damage: number; speed: number; extraHealth: number } {
  const share = growthShare(orbs);
  return {
    size: 1 + share * ARENA.extraSize,
    damage: 1 + share * ARENA.extraDamage,
    speed: 1 - share * ARENA.lostSpeed,
    extraHealth: Math.round(share * ARENA.extraHealth)
  };
}
