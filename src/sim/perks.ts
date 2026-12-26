import { PERK_CHOICES, PERKS, type PerkId } from "../config/gameConfig";

export type PerkRanks = Record<PerkId, number>;

/** Picks different perks at random, leaving out those already at their highest rank. */
export function offerPerks(ranks: PerkRanks, random: () => number): PerkId[] {
  const available = (Object.keys(PERKS) as PerkId[]).filter((id) => ranks[id] < PERKS[id].maxRank);
  const choices: PerkId[] = [];
  while (choices.length < PERK_CHOICES && available.length > 0) {
    choices.push(...available.splice(Math.floor(random() * available.length), 1));
  }
  return choices;
}
