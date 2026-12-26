import { PICKUPS, type PickupKind } from "../config/gameConfig";

const KINDS = Object.keys(PICKUPS) as PickupKind[];
const TOTAL_WEIGHT = KINDS.reduce((sum, kind) => sum + PICKUPS[kind].weight, 0);

/** Picks a pickup kind by weight from a roll in [0, 1). */
export function pickPickupKind(roll: number): PickupKind {
  let left = roll * TOTAL_WEIGHT;
  for (const kind of KINDS) {
    left -= PICKUPS[kind].weight;
    if (left < 0) return kind;
  }
  return KINDS[0];
}
