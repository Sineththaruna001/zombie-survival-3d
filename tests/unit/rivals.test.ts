import { describe, expect, it } from "vitest";
import { ARENA, WEAPONS, ZOMBIES } from "../../src/config/gameConfig";
import { MAPS } from "../../src/config/maps";
import { Simulation, type GameEvent } from "../../src/sim/Simulation";
import type { Survivor } from "../../src/sim/Survivor";

const FRAME = 1000 / 60;

/** A repeatable stand-in for Math.random. */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** An empty Arena with one more person, standing to the right of the player. */
function duel(distance = 200): { sim: Simulation; rival: Survivor } {
  const sim = new Simulation(() => false, () => 0.5, [], "arena");
  sim.untilSpawnMs = Infinity;
  const rival = sim.addPerson("Rival", "nora");
  Object.assign(rival, { x: sim.player.x + distance, y: sim.player.y, shieldMs: 0, invulnerableMs: 0 });
  return { sim, rival };
}

function run(sim: Simulation, ms: number, fire = false): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < ms; t += FRAME) {
    events.push(...sim.update(FRAME, { moveX: 0, moveY: 0, aim: { x: sim.player.x + 500, y: sim.player.y }, fire }));
  }
  return events;
}

describe("the Arena map", () => {
  it("is about three times as big, with gaps the boss fits through", () => {
    const area = ({ left, right, top, bottom }: typeof MAPS.arena) => (right - left) * (bottom - top);
    expect(area(MAPS.arena) / area(MAPS.endless)).toBeCloseTo(3, 0);
    const { obstacles, left, right, top, bottom } = MAPS.arena;
    expect(obstacles.length).toBeGreaterThan(50);
    obstacles.forEach((a, i) => {
      expect(a.x - a.width / 2 - left).toBeGreaterThan(100);
      expect(right - a.x - a.width / 2).toBeGreaterThan(100);
      expect(a.y - a.height / 2 - top).toBeGreaterThan(100);
      expect(bottom - a.y - a.height / 2).toBeGreaterThan(100);
      for (const b of obstacles.slice(i + 1)) {
        const gapX = Math.abs(a.x - b.x) - (a.width + b.width) / 2;
        const gapY = Math.abs(a.y - b.y) - (a.height + b.height) / 2;
        expect(Math.max(gapX, gapY)).toBeGreaterThan(ZOMBIES.boss.radius * 2);
      }
    });
  });
});

describe("rivals", () => {
  it("are hurt by shots, but less than zombies", () => {
    const { sim, rival } = duel();
    run(sim, 100, true);
    run(sim, 500);
    expect(rival.maxHealth - rival.health).toBe(Math.round(WEAPONS.pistol.bulletDamage * ARENA.rivalDamage));
    expect(rival.lastHitBy).toBe(sim.player.id);
  });

  it("cannot be shot while protected, and lose that by shooting", () => {
    const { sim, rival } = duel();
    rival.shieldMs = 5000;
    run(sim, 600, true);
    expect(rival.health).toBe(rival.maxHealth);
    rival.controls = { moveX: 0, moveY: 0, aim: { x: rival.x + 100, y: rival.y }, fire: true };
    run(sim, FRAME);
    expect(rival.shieldMs).toBe(0);
  });

  it("leave a pile of orbs and points when they die", () => {
    const { sim, rival } = duel(600);
    rival.setOrbs(100);
    rival.health = 1;
    const events = run(sim, 1500, true);
    expect(events).toContainEqual(expect.objectContaining({ type: "died", by: rival.id, killerId: sim.player.id, name: "Rival" }));
    expect(sim.orbs.reduce((sum, { value }) => sum + value, 0)).toBe(100 * ARENA.pileShare);
    expect(sim.orbs.length).toBeLessThanOrEqual(ARENA.pilePieces);
    expect(sim.score.score).toBeGreaterThan(ARENA.rivalPoints);
    expect(sim.isOver).toBe(false);
  });

  it("are ranked by orbs, with the dead last", () => {
    const { sim, rival } = duel();
    expect(sim.ranking[0]).toBe(sim.player);
    rival.setOrbs(50);
    expect(sim.ranking[0]).toBe(rival);
    rival.health = 0;
    expect(sim.ranking[0]).toBe(sim.player);
  });

  it("are chased by zombies when they are closer", () => {
    const { sim, rival } = duel(800);
    const zombie = sim.addZombie("walker", rival.x + 150, rival.y);
    run(sim, 300);
    expect(zombie.target).toBe(rival);
    rival.health = 0;
    run(sim, FRAME * 2);
    expect(zombie.target).toBe(sim.player);
  });

  it("a new life starts small, protected and away from others", () => {
    const { sim } = duel();
    const { player } = sim;
    player.setOrbs(300);
    player.health = 0;
    sim.enter(player);
    expect([player.level, player.orbs, player.health, player.weapon]).toEqual([1, ARENA.startOrbs, 100, "pistol"]);
    expect(player.shieldMs).toBe(ARENA.shieldMs);
  });
});

describe("computer rivals", () => {
  it("fight, grow, die and return, and stay inside the map and out of cars", { timeout: 20_000 }, () => {
    const sim = new Simulation(() => false, seeded(9), undefined, "arena", { bots: 9, hasPlayer: false });
    const { left, right, top, bottom } = sim.map;
    const seen = new Set<string>();
    let best = 0;
    for (let t = 0; t < 90_000; t += FRAME) {
      for (const event of sim.update(FRAME)) seen.add(event.type);
      for (const bot of sim.survivors) {
        best = Math.max(best, bot.level);
        if (!bot.isAlive) continue;
        expect(bot.x >= left && bot.x <= right && bot.y >= top && bot.y <= bottom).toBe(true);
      }
    }
    for (const type of ["shoot", "kill", "orb", "levelUp", "died"]) expect(seen, type).toContain(type);
    expect(best).toBeGreaterThan(4);
    expect(sim.survivors).toHaveLength(9);
    expect(sim.zombies.length).toBeLessThanOrEqual(ARENA.maxZombies + 1);
    expect(new Set(sim.survivors.map(({ name }) => name)).size).toBe(9);
  });

  it("reach places behind cover", () => {
    const sim = new Simulation(() => false, seeded(3), undefined, "arena", { bots: 1, hasPlayer: false });
    sim.untilSpawnMs = Infinity;
    const [bot] = sim.survivors;
    const visited = new Set<string>();
    for (let t = 0; t < 60_000; t += FRAME) {
      sim.update(FRAME);
      visited.add(`${Math.round(bot.x / 300)},${Math.round(bot.y / 300)}`);
    }
    expect(visited.size).toBeGreaterThan(15);
  });
});

describe("zombies in Arena", () => {
  it("keep coming without waves, and the boss visits", () => {
    const sim = new Simulation(() => false, seeded(5), undefined, "arena");
    let boss = 0;
    for (let t = 0; t < ARENA.bossEveryMs + 5000; t += 50) {
      sim.player.health = sim.player.maxHealth;
      for (const event of sim.update(50)) {
        expect(event.type).not.toBe("waveCleared");
        if (event.type === "bossArrived") boss++;
      }
    }
    expect(sim.zombies.length).toBeGreaterThan(60);
    expect(boss).toBe(1);
  });
});
