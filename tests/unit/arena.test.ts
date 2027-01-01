import { describe, expect, it } from "vitest";
import { ARENA, DASH, ORBS, PLAYER, WEAPONS, ZOMBIES, type GameMode, type ZombieKind } from "../../src/config/gameConfig";
import { growthAt, growthShare } from "../../src/sim/growth";
import { Simulation, type Controls, type GameEvent } from "../../src/sim/Simulation";

const FRAME = 1000 / 60;

function newRun(mode: GameMode = "arena"): Simulation {
  const sim = new Simulation(() => false, () => 0.5, [], mode);
  sim.untilSpawnMs = Infinity;
  return sim;
}

function run(sim: Simulation, ms: number, controls: Partial<Controls> = {}): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < ms; t += FRAME) {
    const aim = { x: sim.player.x + 500, y: sim.player.y };
    events.push(...sim.update(FRAME, { moveX: 0, moveY: 0, aim, fire: false, ...controls }));
  }
  return events;
}

/** Puts orbs on the player and collects them. */
function feed(sim: Simulation, value: number): GameEvent[] {
  sim.addOrb(sim.player.x, sim.player.y, value);
  return run(sim, FRAME);
}

describe("growing", () => {
  it("is smooth, and stops at some point", () => {
    expect(growthShare(ARENA.startOrbs)).toBe(0);
    expect(growthShare(0)).toBe(0);
    for (let orbs = ARENA.startOrbs; orbs < ARENA.fullOrbs; orbs++) {
      const step = growthShare(orbs + 1) - growthShare(orbs);
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(0.02);
    }
    expect(growthShare(1e6)).toBe(1);
  });

  it("makes the player bigger, tougher and stronger, but slower", () => {
    const sim = newRun();
    feed(sim, 1000);
    const { player } = sim;
    const top = growthAt(1e6);
    expect(player.radius).toBeCloseTo(PLAYER.radius * (1 + ARENA.extraSize));
    expect(player.maxHealth).toBe(PLAYER.maxHealth + ARENA.extraHealth);
    expect(player.health).toBe(player.maxHealth);
    // Gaps between obstacles are 100 wide.
    expect(player.radius * 2).toBeLessThan(80);

    const { x } = player;
    run(sim, 500, { moveX: 1 });
    expect(player.x - x).toBeLessThan(PLAYER.speed * 0.5 * (top.speed + 0.05));
    run(sim, FRAME, { fire: true });
    expect(sim.bullets[0].damage).toBeCloseTo(WEAPONS.pistol.bulletDamage * top.damage);
  });

  it("heals a little with every orb", () => {
    const sim = newRun();
    sim.player.health = 50;
    feed(sim, 10);
    const grown = sim.player.maxHealth - PLAYER.maxHealth;
    expect(sim.player.health).toBe(50 + grown + 10 * ARENA.healPerOrb);
    expect(sim.player.perkChoices).toEqual([]);
  });
});

it("orbs are the only score in Arena", () => {
  const sim = newRun();
  for (let i = 0; i < 6; i++) sim.addZombie("walker", sim.player.x + 400, sim.player.y + i * 50);
  sim.addPickup("nuke", sim.player.x, sim.player.y);
  const events = run(sim, FRAME);
  expect(sim.score.kills).toBe(6);
  expect([sim.score.score, sim.score.combo]).toEqual([ARENA.startOrbs, 0]);
  expect(events.some((e) => e.type === "combo")).toBe(false);
  feed(sim, 20);
  expect(sim.score.score).toBe(ARENA.startOrbs + 20);
});

describe("orbs", () => {
  it.each(Object.keys(ZOMBIES) as ZombieKind[])("fall from a killed %s", (kind) => {
    const sim = newRun();
    const zombie = sim.addZombie(kind, sim.player.x + 400, sim.player.y);
    zombie.health = 1;
    run(sim, 900, { fire: true });
    expect(sim.zombies).toHaveLength(0);
    expect(sim.orbs.reduce((sum, { value }) => sum + value, 0)).toBe(ORBS.drops[kind]);
  });

  it("also fall when a nuke clears the horde", () => {
    const sim = newRun();
    for (let i = 0; i < 5; i++) sim.addZombie("walker", sim.player.x + 400, sim.player.y + i * 50);
    sim.addPickup("nuke", sim.player.x, sim.player.y);
    run(sim, FRAME);
    expect(sim.orbs).toHaveLength(5);
  });

  it("slide to a player who is close, and stay put otherwise", () => {
    const sim = newRun();
    const far = sim.addOrb(sim.player.x + 200, sim.player.y, 1);
    sim.addOrb(sim.player.x - 100, sim.player.y, 1);
    const { x } = far;
    const events = run(sim, 500);
    expect(events.filter((e) => e.type === "orb")).toHaveLength(1);
    expect(sim.player.orbs).toBe(ARENA.startOrbs + 1);
    expect(sim.orbs).toEqual([far]);
    expect(far.x).toBe(x);
  });

  it("catch up with a dashing or fleeing player", () => {
    const sim = newRun();
    sim.addOrb(sim.player.x - 90, sim.player.y, 1);
    run(sim, 1500, { moveX: 1 });
    expect(sim.orbs).toHaveLength(0);
  });

  it("disappear in time and never pile up without limit", () => {
    const sim = newRun();
    for (let i = 0; i < ORBS.maxOnGround + 20; i++) sim.addOrb(100, 100, 1);
    expect(sim.orbs).toHaveLength(ORBS.maxOnGround);
    run(sim, ORBS.lifetimeMs + 100);
    expect(sim.orbs).toHaveLength(0);
  });

  it("never land inside a car", () => {
    const car = { kind: "car", model: "truck", x: 600, y: 600, width: 182, height: 70 } as const;
    const sim = new Simulation(() => false, () => 0.5, [car], "arena");
    const orb = sim.addOrb(610, 605, 1);
    expect(sim.cover.overlaps(orb, 0)).toBe(false);
  });
});

describe("dashing in Arena", () => {
  it("costs no orbs, but needs a pause", () => {
    const sim = newRun();
    sim.player.setOrbs(50);
    const dashes = (ms: number) => {
      sim.dash(1, 0);
      return run(sim, ms).filter((e) => e.type === "dash").length;
    };
    expect(dashes(500)).toBe(1);
    expect(dashes(500)).toBe(0);
    run(sim, DASH.cooldownMs);
    expect(dashes(500)).toBe(1);
    expect(sim.player.orbs).toBe(50);
  });

  it("works without any orbs", () => {
    const sim = newRun();
    sim.player.setOrbs(0);
    sim.dash(1, 0);
    expect(run(sim, FRAME).some((e) => e.type === "dash")).toBe(true);
  });
});

it("Endless has no orbs or growing", () => {
  const sim = newRun("endless");
  const zombie = sim.addZombie("brute", sim.player.x + 200, sim.player.y);
  zombie.health = 1;
  run(sim, 900, { fire: true });
  sim.dash(1, 0);
  expect(sim.orbs).toHaveLength(0);
  expect([sim.player.orbs, sim.player.size]).toEqual([0, 1]);
  expect(run(sim, FRAME).some((e) => e.type === "dash")).toBe(true);
});
