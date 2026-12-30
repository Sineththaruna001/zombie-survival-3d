import { describe, expect, it } from "vitest";
import { ARENA, ORBS, PLAYER, WEAPONS, ZOMBIES, type GameMode, type ZombieKind } from "../../src/config/gameConfig";
import { growthAt, levelFor, levelProgress, orbsForLevel } from "../../src/sim/growth";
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

describe("levels", () => {
  it("cost more orbs each time, up to the highest", () => {
    let last = 0;
    for (let level = 2; level <= ARENA.maxLevel; level++) {
      const cost = orbsForLevel(level) - orbsForLevel(level - 1);
      expect(cost).toBeGreaterThanOrEqual(last);
      last = cost;
      expect(levelFor(orbsForLevel(level))).toBe(level);
      expect(levelFor(orbsForLevel(level) - 1)).toBe(level - 1);
      expect(levelProgress(orbsForLevel(level) - 1)).toBeLessThan(1);
    }
    expect(levelFor(1e6)).toBe(ARENA.maxLevel);
    expect(levelProgress(1e6)).toBe(1);
  });

  it("make the player bigger, tougher and stronger, but slower", () => {
    const sim = newRun();
    const events = feed(sim, 1000);
    const { player } = sim;
    const top = growthAt(ARENA.maxLevel);
    expect(events).toContainEqual({ type: "levelUp", level: ARENA.maxLevel, by: sim.player.id });
    expect(player.radius).toBeCloseTo(PLAYER.radius * top.size);
    expect(player.maxHealth).toBe(PLAYER.maxHealth + top.extraHealth);
    expect(player.health).toBe(player.maxHealth);
    // Gaps between obstacles are 100 wide.
    expect(player.radius * 2).toBeLessThan(80);

    const { x } = player;
    run(sim, 500, { moveX: 1 });
    expect(player.x - x).toBeLessThan(PLAYER.speed * 0.5 * (top.speed + 0.05));
    run(sim, FRAME, { fire: true });
    expect(sim.bullets[0].damage).toBeCloseTo(WEAPONS.pistol.bulletDamage * top.damage);
  });

  it("cannot be used to heal by shrinking and growing again", () => {
    const sim = newRun();
    feed(sim, orbsForLevel(2) - ARENA.startOrbs);
    sim.player.health = 55;
    for (let i = 0; i < 10; i++) {
      sim.dash(1, 0);
      expect(sim.player.level).toBe(1);
      run(sim, 600);
      const events = feed(sim, orbsForLevel(2) - sim.player.orbs);
      expect(sim.player.level).toBe(2);
      expect(events.some((e) => e.type === "levelUp")).toBe(false);
    }
    expect(sim.player.health).toBeLessThanOrEqual(56);
    expect(sim.player.maxHealth).toBe(PLAYER.maxHealth + ARENA.healthPerLevel);
  });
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
  it("costs orbs, more at higher levels, and needs enough of them", () => {
    const sim = newRun();
    expect(sim.dashCost).toBe(ARENA.dashCost);
    let dashes = 0;
    for (let i = 0; i < 6; i++) {
      sim.dash(1, 0);
      dashes += run(sim, ARENA.dashCooldownMs + 50).filter((e) => e.type === "dash").length;
    }
    expect(dashes).toBe(ARENA.startOrbs / ARENA.dashCost);
    expect(sim.player.orbs).toBe(0);
    feed(sim, 1000);
    expect(sim.dashCost).toBe(ARENA.dashCost + ARENA.maxLevel - 1);
  });

  it("can shrink the player", () => {
    const sim = newRun();
    feed(sim, orbsForLevel(3) - ARENA.startOrbs);
    expect(sim.player.level).toBe(3);
    sim.dash(1, 0);
    expect(sim.player.level).toBe(2);
    expect(sim.player.size).toBe(growthAt(2).size);
  });
});

it("Endless has no orbs, levels or dash cost", () => {
  const sim = newRun("endless");
  const zombie = sim.addZombie("brute", sim.player.x + 200, sim.player.y);
  zombie.health = 1;
  run(sim, 900, { fire: true });
  sim.dash(1, 0);
  expect(sim.orbs).toHaveLength(0);
  expect([sim.player.orbs, sim.player.level, sim.player.size, sim.dashCost]).toEqual([0, 1, 1, 0]);
  expect(run(sim, FRAME).some((e) => e.type === "dash")).toBe(true);
});
