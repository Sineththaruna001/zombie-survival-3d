import { describe, expect, it } from "vitest";
import {
  BOSS, EXPLODER, OBSTACLES, PLAYER, SPIT, WAVES, WORLD, ZOMBIES, type Obstacle, type ZombieKind
} from "../../src/config/gameConfig";
import { getWaveSize } from "../../src/sim/difficulty";
import { Cover, segmentHitsObstacle } from "../../src/sim/obstacles";
import { Simulation, type Controls, type GameEvent } from "../../src/sim/Simulation";

const FRAME = 1000 / 60;

function newRun(obstacles: readonly Obstacle[] = []): Simulation {
  const sim = new Simulation(() => false, () => 0.5, obstacles);
  sim.untilSpawnMs = Infinity;
  return sim;
}

function run(sim: Simulation, ms: number, controls: Partial<Controls> = {}, frame = FRAME): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < ms; t += frame) {
    const aim = { x: sim.player.x + 500, y: sim.player.y };
    events.push(...sim.update(frame, { moveX: 0, moveY: 0, aim, fire: false, ...controls }));
  }
  return events;
}

const count = (events: GameEvent[], type: GameEvent["type"]) => events.filter((e) => e.type === type).length;
/** A wall across the path to the right of the player's starting place. */
const wall: Obstacle = { kind: "barricade", x: WORLD.width / 2 + 100, y: WORLD.height / 2, width: 22, height: 160 };

describe("obstacles", () => {
  it("leave room for the boss everywhere, and keep the start clear", () => {
    OBSTACLES.forEach((a, i) => {
      expect(a.x - a.width / 2).toBeGreaterThanOrEqual(100);
      expect(a.y - a.height / 2).toBeGreaterThanOrEqual(100);
      expect(WORLD.width - a.x - a.width / 2).toBeGreaterThanOrEqual(100);
      expect(WORLD.height - a.y - a.height / 2).toBeGreaterThanOrEqual(100);
      for (const b of OBSTACLES.slice(i + 1)) {
        const dx = Math.max(0, Math.abs(a.x - b.x) - (a.width + b.width) / 2);
        const dy = Math.max(0, Math.abs(a.y - b.y) - (a.height + b.height) / 2);
        expect(Math.hypot(dx, dy), JSON.stringify([a, b])).toBeGreaterThanOrEqual(100);
      }
    });
    expect(new Cover().overlaps({ x: WORLD.width / 2, y: WORLD.height / 2 }, 200)).toBe(false);
  });

  it("stop the player walking and dashing, even in slow frames", () => {
    for (const frame of [FRAME, 50]) {
      const sim = newRun([wall]);
      run(sim, 1000, { moveX: 1 }, frame);
      const edge = wall.x - wall.width / 2 - PLAYER.radius;
      expect(sim.player.x).toBeCloseTo(edge, 3);
      sim.dash(1, 0);
      run(sim, 300, {}, frame);
      expect(sim.player.x).toBeCloseTo(edge, 3);
    }
  });

  it("stop bullets", () => {
    const sim = newRun([wall]);
    const zombie = sim.addZombie("walker", wall.x + 60, wall.y);
    const events = run(sim, 200, { fire: true });
    expect(zombie.health).toBe(ZOMBIES.walker.health);
    expect(count(events, "impact")).toBeGreaterThan(0);
  });

  it("are found by where a path enters them", () => {
    const from = { x: wall.x - 111, y: wall.y };
    expect(segmentHitsObstacle(from, { x: from.x + 200, y: from.y }, wall)).toBeCloseTo(0.5);
    expect(segmentHitsObstacle(from, { x: from.x + 50, y: from.y }, wall)).toBeNull();
    expect(segmentHitsObstacle(from, { x: from.x, y: from.y + 500 }, wall)).toBeNull();
  });

  it("do not trap zombies: every kind reaches the player from everywhere", { timeout: 20_000 }, () => {
    const players = [
      { x: 1200, y: 900 }, { x: 860, y: 752 }, { x: 40, y: 40 }, { x: 549 + 20, y: 900 }, { x: 1720, y: 870 }
    ];
    for (const kind of ["runner", "brute", "boss"] as ZombieKind[]) {
      for (const at of players) {
        for (let x = 100; x < WORLD.width; x += 550) {
          for (let y = 100; y < WORLD.height; y += 400) {
            const sim = newRun(OBSTACLES);
            Object.assign(sim.player, at);
            const zombie = sim.addZombie(kind, x, y);
            sim.cover.pushOut(zombie, zombie.stats.radius);
            zombie.attackMs = Infinity;
            let arrived = false;
            for (let t = 0; t < 60_000 && !arrived; t += 50) {
              sim.player.health = 100;
              arrived = run(sim, 50, {}, 50).some((e) => e.type === "hurt");
              expect(sim.cover.overlaps(zombie, zombie.stats.radius * 0.6)).toBe(false);
            }
            expect(arrived, `${kind} from ${x},${y} to ${at.x},${at.y}`).toBe(true);
          }
        }
      }
    }
  });
});

describe("spitter", () => {
  it("stops at a distance and hurts with spit", () => {
    const sim = newRun();
    const zombie = sim.addZombie("spitter", sim.player.x + 400, sim.player.y);
    const events = run(sim, 5000);
    expect(count(events, "spit")).toBeGreaterThan(0);
    expect(sim.player.health).toBeLessThanOrEqual(100 - SPIT.damage);
    expect(zombie.x - sim.player.x).toBeGreaterThan(200);
  });

  it("spit is stopped by cover and passes through a dash", () => {
    const covered = newRun([wall]);
    covered.spits.push({ x: wall.x + 80, y: wall.y, angle: Math.PI, lifeMs: 2000 });
    run(covered, 1000);
    expect([covered.player.health, covered.spits.length]).toEqual([100, 0]);

    const dashing = newRun();
    dashing.dash(1, 0);
    dashing.spits.push({ x: dashing.player.x + 80, y: dashing.player.y, angle: Math.PI, lifeMs: 2000 });
    run(dashing, 600);
    expect(dashing.player.health).toBe(100);
  });
});

describe("exploder", () => {
  it("lights a fuse next to the player, then hurts everyone nearby", () => {
    const sim = newRun();
    sim.addZombie("exploder", sim.player.x + 55, sim.player.y);
    const walker = sim.addZombie("walker", sim.player.x + 120, sim.player.y);
    walker.attackMs = 0;
    expect(count(run(sim, EXPLODER.fuseMs - 100), "explosion")).toBe(0);
    const events = run(sim, 200);
    expect(count(events, "explosion")).toBe(1);
    expect(events.some((e) => e.type === "kill" && e.zombie === walker)).toBe(true);
    expect(sim.player.health).toBeLessThanOrEqual(100 - EXPLODER.playerDamage);
  });

  it("can be outrun, and cover blocks the blast", () => {
    const running = newRun();
    running.addZombie("exploder", running.player.x + 55, running.player.y);
    running.dash(-1, 0);
    run(running, EXPLODER.fuseMs + 100, { moveX: -1 });
    expect(running.player.health).toBe(100);

    const covered = newRun([wall]);
    covered.player.x = wall.x - 30;
    const zombie = covered.addZombie("exploder", wall.x + 30, wall.y);
    zombie.windupMs = 1;
    expect(count(run(covered, 50), "explosion")).toBe(1);
    expect(covered.player.health).toBe(100);
  });

  it("sets off others, counting each kill once", () => {
    const sim = newRun();
    for (let i = 0; i < 5; i++) sim.addZombie("exploder", sim.player.x + 300 + i * 60, sim.player.y).health = 1;
    const events = run(sim, 1000, { fire: true });
    expect(count(events, "explosion")).toBe(5);
    expect([count(events, "kill"), sim.score.kills]).toEqual([5, 5]);
  });
});

describe("boss", () => {
  it("charges after a warning, and is stunned by crashing into cover", () => {
    const sim = newRun([{ ...wall, x: WORLD.width / 2 - 150 }]);
    const boss = sim.addZombie("boss", sim.player.x + 200, sim.player.y);
    boss.attackMs = 0;
    run(sim, 100);
    expect(boss.windupMs).toBeGreaterThan(0);
    const before = boss.x;
    sim.player.y += 300; // Step out of the way.
    const events = run(sim, BOSS.windupMs + BOSS.chargeMs);
    expect(count(events, "charge")).toBe(1);
    expect(before - boss.x).toBeGreaterThan(200);
    expect(boss.stunMs).toBeGreaterThan(BOSS.recoverMs);
    expect(sim.player.health).toBe(100);
  });

  it("then spits a fan, survives a nuke, and drops two pickups", () => {
    const sim = newRun();
    const boss = sim.addZombie("boss", sim.player.x + 300, sim.player.y);
    boss.attack = "volley";
    boss.attackMs = 0;
    expect(count(run(sim, BOSS.windupMs + 50), "spit")).toBe(BOSS.volleySize);
    sim.addPickup("nuke", sim.player.x, sim.player.y);
    run(sim, 50);
    expect(boss.health).toBe(ZOMBIES.boss.health - BOSS.nukeDamage);
    boss.health = 1;
    boss.stunMs = 5000;
    run(sim, 1000, { fire: true });
    expect(sim.boss).toBeUndefined();
    expect(sim.pickups).toHaveLength(2);
  });
});

describe("waves", () => {
  it("spawn a set number, then break, then grow. Every fifth has one boss", () => {
    const sim = new Simulation(() => false, Math.random);
    const seen = new Map<number, ZombieKind[]>();
    const add = sim.addZombie.bind(sim);
    sim.addZombie = (kind, x, y) => {
      seen.set(sim.wave, [...(seen.get(sim.wave) ?? []), kind]);
      return add(kind, x, y);
    };
    const breaks: number[] = [];
    for (let t = 0; t < 600_000 && sim.wave < 7; t += 50) {
      sim.player.health = 100;
      for (const e of run(sim, 50, {}, 50)) if (e.type === "waveCleared") breaks.push(t);
      sim.zombies = [];
    }
    expect(breaks).toHaveLength(6);
    for (let wave = 1; wave <= 6; wave++) {
      const kinds = seen.get(wave)!;
      expect(kinds.filter((k) => k !== "boss")).toHaveLength(getWaveSize(wave));
      expect(kinds.filter((k) => k === "boss")).toHaveLength(wave === 5 ? 1 : 0);
    }
  });

  it("wait for the last zombie, and nothing spawns in the break", () => {
    const sim = newRun();
    sim.toSpawn = 0;
    sim.addZombie("walker", 100, 100);
    expect(count(run(sim, 1000), "waveCleared")).toBe(0);
    sim.zombies = [];
    run(sim, WAVES.breakMs - 100);
    expect([sim.wave, sim.zombies.length]).toEqual([1, 0]);
    run(sim, 200);
    expect([sim.wave, sim.breakMs]).toEqual([2, 0]);
  });
});
