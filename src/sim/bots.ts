import { ARENA, BOT_NAMES, PERKS, type PerkId } from "../config/gameConfig";
import type { Point } from "./geometry";
import type { Simulation, Zombie } from "./Simulation";
import type { Survivor } from "./Survivor";

/** What a computer rival remembers between frames. */
export interface Brain {
  /** 0 to 1: how steady the aim is. */
  readonly skill: number;
  /** 0 to 1: how readily it attacks other survivors. */
  readonly aggression: number;
  thinkMs: number;
  goal: Point | null;
  target: Zombie | Survivor | null;
  heading: Point;
  /** Walks sideways for a while after getting stuck. */
  detourMs: number;
  last: Point;
  timeMs: number;
}

const THINK_MS = 140;
const SIGHT = 430;
/** Keeps at least this far from zombies. */
const PERSONAL_SPACE = 190;

export const newBrain = (random: () => number): Brain => ({
  skill: 0.3 + random() * 0.6, aggression: random(), thinkMs: random() * THINK_MS, goal: null, target: null,
  heading: { x: 0, y: 0 }, detourMs: 0, last: { x: 0, y: 0 }, timeMs: random() * 9000
});

/** A name nobody else uses right now. */
export function pickBotName(taken: readonly string[], random: () => number): string {
  const free = BOT_NAMES.filter((name) => !taken.includes(name));
  return free[Math.floor(random() * free.length)] ?? "Drifter";
}

export function pickBotPerk(choices: readonly PerkId[], random: () => number): PerkId {
  // Bots like perks that last in a fight.
  const best = choices.filter((id) => id === "health" || id === "damage" || id === "regen");
  const list = best.length > 0 && random() < 0.6 ? best : choices;
  return list[Math.floor(random() * list.length)] ?? (Object.keys(PERKS)[0] as PerkId);
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Decides a few times a second where to go and what to shoot, and turns the aim every frame. */
export function runBot(sim: Simulation, bot: Survivor, brain: Brain, deltaMs: number, random: () => number): void {
  brain.timeMs += deltaMs;
  brain.detourMs = Math.max(0, brain.detourMs - deltaMs);
  if ((brain.thinkMs -= deltaMs) <= 0) {
    brain.thinkMs = THINK_MS * (0.8 + random() * 0.4);
    think(sim, bot, brain, random);
  }
  const { controls } = bot;
  controls.moveX = brain.heading.x;
  controls.moveY = brain.heading.y;

  const target = brain.target && brain.target.health > 0 ? brain.target : null;
  const wanted = target
    ? Math.atan2(target.y - bot.y, target.x - bot.x) + Math.sin(brain.timeMs / 310) * (1 - brain.skill) * 0.3
    : Math.atan2(brain.heading.y, brain.heading.x);
  const off = Math.atan2(Math.sin(wanted - bot.angle), Math.cos(wanted - bot.angle));
  const turn = off * (1 - Math.exp(-deltaMs / (160 - brain.skill * 90)));
  const angle = bot.angle + turn;
  controls.aim = { x: bot.x + Math.cos(angle) * 200, y: bot.y + Math.sin(angle) * 200 };
  controls.fire = target !== null && Math.abs(off) < 0.3;
}

function think(sim: Simulation, bot: Survivor, brain: Brain, random: () => number): void {
  if (bot.perkChoices.length > 0) sim.choosePerk(pickBotPerk(bot.perkChoices, random), bot);
  const isWeak = bot.health < bot.maxHealth * 0.35;

  // Step back from anything too close.
  let awayX = 0;
  let awayY = 0;
  let danger = 0;
  let zombie: Zombie | null = null;
  let zombieDistance = SIGHT;
  for (const other of sim.zombies) {
    const d = distance(bot, other);
    if (d > SIGHT) continue;
    const space = PERSONAL_SPACE + other.stats.radius + bot.radius;
    if (d < space && d > 0) {
      const push = (1 - d / space) * (other.kind === "boss" || other.kind === "exploder" ? 2 : 1);
      awayX += ((bot.x - other.x) / d) * push;
      awayY += ((bot.y - other.y) / d) * push;
      danger += push;
    }
    if (d < zombieDistance && sim.cover.isClear(bot, other)) {
      zombie = other;
      zombieDistance = d;
    }
  }

  let rival: Survivor | null = null;
  let rivalDistance = SIGHT;
  for (const other of sim.survivors) {
    if (other === bot || !other.isAlive || other.shieldMs > 0) continue;
    const d = distance(bot, other);
    if (d < rivalDistance && sim.cover.isClear(bot, other)) {
      rival = other;
      rivalDistance = d;
    }
  }
  // Leaves much stronger survivors alone, unless they started it.
  const wantsFight = rival !== null && (
    (rival.id === bot.lastHitBy && !isWeak) || (brain.aggression > 0.5 && rival.level <= bot.level + 2 && rivalDistance < 120 + brain.aggression * 200)
  );
  brain.target = wantsFight && (zombieDistance > 130 || !zombie) ? rival : zombie;
  if (rival && isWeak && rivalDistance > 0) {
    awayX += ((bot.x - rival.x) / rivalDistance) * 0.8;
    awayY += ((bot.y - rival.y) / rivalDistance) * 0.8;
  }

  const goal = pickGoal(sim, bot, brain, isWeak, random);
  const goalDistance = Math.max(1, distance(bot, goal));
  let x = (goal.x - bot.x) / goalDistance + awayX * 1.9;
  let y = (goal.y - bot.y) / goalDistance + awayY * 1.9;

  // Walks around cover instead of into it.
  if (distance(bot, brain.last) < 4 && Math.hypot(brain.heading.x, brain.heading.y) > 0 && brain.detourMs === 0) {
    brain.detourMs = 450;
    brain.goal = null;
  }
  brain.last = { x: bot.x, y: bot.y };
  if (brain.detourMs > 0) [x, y] = [-y + x * 0.2, x + y * 0.2];
  brain.heading = steer(sim, bot, Math.atan2(y, x));

  if (danger > 1.1 && bot.health < bot.maxHealth * 0.7 && bot.orbs > bot.dashCost * 3 && random() < 0.3) {
    sim.dash(brain.heading.x, brain.heading.y, bot);
  }
  pickWeapon(sim, bot, brain, random);
}

/** Health when weak, then orbs, then a fight, then somewhere new. */
function pickGoal(sim: Simulation, bot: Survivor, brain: Brain, isWeak: boolean, random: () => number): Point {
  let best: Point | null = null;
  let bestValue = 0;
  for (const pickup of sim.pickups) {
    const d = distance(bot, pickup);
    if (d > 700 || (pickup.kind === "health" && bot.health > bot.maxHealth * 0.75)) continue;
    const value = (pickup.kind === "health" && isWeak ? 30 : 4) / (d + 80);
    if (value > bestValue) [best, bestValue] = [pickup, value];
  }
  for (const orb of sim.orbs) {
    const d = distance(bot, orb);
    if (d > 620) continue;
    const value = Math.min(orb.value, 6) / (d + 80);
    if (value > bestValue) [best, bestValue] = [orb, value];
  }
  if (best) return best;

  const { target } = brain;
  if (target && !isWeak) {
    const d = distance(bot, target);
    if (d > 270) return target;
    // Circles around the target at a good range.
    return { x: bot.x - (target.y - bot.y), y: bot.y + (target.x - bot.x) };
  }
  if (!brain.goal || distance(bot, brain.goal) < 90) {
    // Usually towards zombies, because that is where orbs come from.
    const prey = sim.zombies[Math.floor(random() * sim.zombies.length)];
    const { left, right, top, bottom } = sim.map;
    brain.goal = prey && random() < 0.7 && distance(bot, prey) < 1600
      ? { x: prey.x, y: prey.y }
      : { x: left + 150 + random() * (right - left - 300), y: top + 150 + random() * (bottom - top - 300) };
  }
  return brain.goal;
}

function steer(sim: Simulation, bot: Survivor, angle: number): Point {
  const { left, right, top, bottom } = sim.map;
  const edge = bot.radius + 25;
  for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9]) {
    const direction = { x: Math.cos(angle + turn), y: Math.sin(angle + turn) };
    const ahead = { x: bot.x + direction.x * 80, y: bot.y + direction.y * 80 };
    if (ahead.x < left + edge || ahead.x > right - edge || ahead.y < top + edge || ahead.y > bottom - edge) continue;
    if (sim.cover.isClear(bot, ahead, bot.radius)) return direction;
  }
  return { x: Math.cos(angle + Math.PI), y: Math.sin(angle + Math.PI) };
}

function pickWeapon(sim: Simulation, bot: Survivor, brain: Brain, random: () => number): void {
  if (!brain.target || (bot.magazine.ammo > 0 && random() > 0.06)) return;
  const d = distance(bot, brain.target);
  const best = d < 170 ? "shotgun" : d < 330 ? "smg" : "rifle";
  if (bot.magazines[best].ammo > 0) sim.selectWeapon(best, bot);
  else if (bot.magazines.pistol.ammo > 0) sim.selectWeapon("pistol", bot);
}

/** Bots join with some orbs already, so the leaderboard is not all zeros. */
export const botStartOrbs = (random: () => number): number =>
  ARENA.startOrbs + Math.floor(random() ** 2 * ARENA.botStartOrbs);
