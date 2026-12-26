import { describe, expect, it } from "vitest";
import { PLAYER, SPAWN, WORLD, ZOMBIES, type ZombieKind } from "../../src/config/gameConfig";
import { findSpawnPosition, segmentHitsCircle } from "../../src/sim/geometry";
import { Simulation, type Controls, type GameEvent } from "../../src/sim/Simulation";

const FRAME = 1000 / 60;

function newRun(spawning = false): Simulation {
  const sim = new Simulation(() => false, () => 0.5, []);
  if (!spawning) sim.untilSpawnMs = Infinity;
  return sim;
}

/** Runs for `ms`, aiming right from the player unless told otherwise. */
function run(sim: Simulation, ms: number, controls: Partial<Controls> = {}, frame = FRAME): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < ms; t += frame) {
    const aim = { x: sim.player.x + 500, y: sim.player.y };
    events.push(...sim.update(frame, { moveX: 0, moveY: 0, aim, fire: false, ...controls }));
  }
  return events;
}

describe("movement", () => {
  it("is equally fast straight and diagonally", () => {
    const straight = newRun();
    const diagonal = newRun();
    run(straight, 1000, { moveX: 1 });
    run(diagonal, 1000, { moveX: 1, moveY: -1 });
    const start = { x: WORLD.width / 2, y: WORLD.height / 2 };
    const distance = (s: Simulation) => Math.hypot(s.player.x - start.x, s.player.y - start.y);
    expect(distance(straight)).toBeGreaterThan(PLAYER.speed * 0.95);
    expect(distance(diagonal)).toBeCloseTo(distance(straight), 3);
  });

  it("stays inside the world", () => {
    const sim = newRun();
    run(sim, 10_000, { moveX: 1, moveY: 1 });
    expect(sim.player.x).toBe(WORLD.width - PLAYER.radius);
    expect(sim.player.y).toBe(WORLD.height - PLAYER.radius);
  });
});

describe("shooting", () => {
  const kinds = Object.keys(ZOMBIES) as ZombieKind[];

  it.each(kinds)("hits a %s at every range, including while touching", (kind) => {
    for (const frame of [FRAME, 50]) {
      for (const distance of [20, 24, 45, 60, 200, 400]) {
        const sim = newRun();
        const zombie = sim.addZombie(kind, sim.player.x + distance, sim.player.y + 8);
        zombie.health = 1;
        const events = run(sim, 900, { fire: true }, frame);
        expect(events.some((e) => e.type === "kill"), `${kind} at ${distance}, ${frame}ms`).toBe(true);
      }
    }
  });

  it("hits the nearest zombie first and misses those behind the player", () => {
    const sim = newRun();
    const behind = sim.addZombie("walker", sim.player.x - 150, sim.player.y);
    const far = sim.addZombie("walker", sim.player.x + 300, sim.player.y);
    const near = sim.addZombie("walker", sim.player.x + 150, sim.player.y);
    run(sim, 250, { fire: true });
    expect(near.health).toBeLessThan(ZOMBIES.walker.health);
    expect(far.health).toBe(ZOMBIES.walker.health);
    expect(behind.health).toBe(ZOMBIES.walker.health);
  });

  it("awards points, uses ammo and reloads when empty", () => {
    const sim = newRun();
    sim.addZombie("walker", sim.player.x + 200, sim.player.y);
    run(sim, 1000, { fire: true });
    expect([sim.score.score, sim.score.kills]).toEqual([10, 1]);
    expect(sim.magazine.ammo).toBeLessThan(sim.magazine.size);
    run(sim, 4000, { fire: true });
    expect(sim.magazine.reloading).toBe(true);
    run(sim, 1300);
    expect(sim.magazine.ammo).toBe(sim.magazine.size);
    expect(sim.bullets).toHaveLength(0);
  });
});

describe("zombies", () => {
  it("chase and hurt the player, with a pause between hits", () => {
    const sim = newRun();
    const { hitMs, recoverMs, cooldownMs } = ZOMBIES.walker.melee!;
    sim.addZombie("walker", sim.player.x - 33, sim.player.y);
    // Touching is harmless until the swing lands.
    const start = run(sim, hitMs - 50);
    expect(start.filter((e) => e.type === "swing")).toHaveLength(1);
    expect(sim.player.health).toBe(100);
    run(sim, 100);
    expect(sim.player.health).toBe(90);
    run(sim, recoverMs + cooldownMs);
    expect(sim.player.health).toBe(90);
    run(sim, hitMs + 50);
    expect(sim.player.health).toBe(80);
  });

  it("miss a player who steps away or dies before the swing lands", () => {
    for (const kind of ["walker", "runner", "brute", "spitter", "boss"] as const) {
      const { hitMs, recoverMs } = ZOMBIES[kind].melee!;
      const sim = newRun();
      const zombie = sim.addZombie(kind, sim.player.x - ZOMBIES[kind].radius - PLAYER.radius, sim.player.y);
      zombie.attackMs = 60_000;
      run(sim, 50);
      expect(zombie.swingMs, kind).toBeGreaterThan(0);
      run(sim, hitMs, { moveX: 1 });
      expect(zombie.swingMs, kind).toBeLessThanOrEqual(recoverMs);
      expect(sim.player.health, kind).toBe(100);
    }
    const sim = newRun();
    const zombie = sim.addZombie("walker", sim.player.x - 33, sim.player.y);
    run(sim, 100);
    zombie.health = 0;
    sim.zombies = [];
    run(sim, 500);
    expect(sim.player.health).toBe(100);
  });

  it("do not stack on each other, even from the same spot", () => {
    const sim = newRun();
    for (let i = 0; i < 6; i++) sim.addZombie("walker", sim.player.x + 300, sim.player.y);
    run(sim, 1500);
    for (const a of sim.zombies) {
      for (const b of sim.zombies) {
        if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(16);
      }
    }
  });

  it("end the run exactly once", () => {
    const sim = newRun();
    sim.player.health = 5;
    sim.addZombie("walker", sim.player.x + 20, sim.player.y);
    const events = run(sim, 500);
    expect(events.filter((e) => e.type === "gameOver")).toHaveLength(1);
    const elapsed = sim.score.elapsedMs;
    run(sim, 500, { moveX: 1 });
    expect(sim.score.elapsedMs).toBe(elapsed);
  });

  it("never exceed the spawn limit in a long run", () => {
    // This roll gives only walkers, because exploders would thin out the horde.
    const sim = new Simulation(() => false, () => 0.95);
    sim.startWave(41);
    sim.toSpawn = 1000;
    let most = 0;
    for (let t = 0; t < 60_000; t += 50) {
      sim.player.health = 100;
      sim.update(50, { moveX: 0, moveY: 0, aim: { x: 0, y: 0 }, fire: false });
      most = Math.max(most, sim.zombies.length);
    }
    expect(most).toBe(SPAWN.maxAlive);
  });
});

describe("spawn position", () => {
  it("is hidden, inside the world and away from the player", () => {
    for (const player of [{ x: 1200, y: 900 }, { x: 20, y: 20 }, { x: 2380, y: 1780 }]) {
      const visible = (x: number, y: number) => Math.abs(x - player.x) < 620 && Math.abs(y - player.y) < 450;
      for (let i = 0; i < 200; i++) {
        const p = findSpawnPosition(player, visible);
        expect(p).not.toBeNull();
        if (!p) continue;
        expect(visible(p.x, p.y)).toBe(false);
        expect(p.x > 0 && p.x < WORLD.width && p.y > 0 && p.y < WORLD.height).toBe(true);
        expect(Math.hypot(p.x - player.x, p.y - player.y)).toBeGreaterThanOrEqual(SPAWN.minDistance - 0.001);
      }
    }
  });

  it("still works when everything is on screen", () => {
    expect(findSpawnPosition({ x: 1200, y: 900 }, () => true)).not.toBeNull();
  });
});

it("finds where a path first touches a circle", () => {
  const circle = { x: 10, y: 0 };
  expect(segmentHitsCircle({ x: 0, y: 0 }, { x: 20, y: 0 }, circle, 2)).toBeCloseTo(0.4);
  expect(segmentHitsCircle({ x: 0, y: 0 }, { x: 5, y: 0 }, circle, 2)).toBeNull();
  expect(segmentHitsCircle({ x: 0, y: 3 }, { x: 20, y: 3 }, circle, 2)).toBeNull();
  expect(segmentHitsCircle({ x: 10, y: 1 }, { x: 20, y: 0 }, circle, 2)).toBe(0);
  expect(segmentHitsCircle({ x: 20, y: 0 }, { x: 30, y: 0 }, circle, 2)).toBeNull();
});
