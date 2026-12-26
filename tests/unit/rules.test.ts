import { describe, expect, it } from "vitest";
import { SPAWN, WAVES } from "../../src/config/gameConfig";
import { getDifficulty, getWaveSize, pickZombieKind } from "../../src/sim/difficulty";
import { Magazine } from "../../src/sim/Magazine";
import { ScoreSystem } from "../../src/sim/ScoreSystem";
import { formatTime } from "../../src/utils/format";

describe("difficulty", () => {
  it("gets harder every wave", () => {
    const start = getDifficulty(1);
    const later = getDifficulty(4);
    expect(getWaveSize(4)).toBeGreaterThan(getWaveSize(1));
    expect(later.spawnIntervalMs).toBeLessThan(start.spawnIntervalMs);
    expect(later.maxAlive).toBeGreaterThan(start.maxAlive);
    expect(later.healthMultiplier).toBeGreaterThan(start.healthMultiplier);
  });

  it("respects the spawn limits in very long runs", () => {
    expect(getWaveSize(201)).toBe(WAVES.maxSize);
    const late = getDifficulty(200);
    expect(late.spawnIntervalMs).toBe(SPAWN.minIntervalMs);
    expect(late.maxAlive).toBe(SPAWN.maxAlive);
  });

  it("introduces zombie kinds gradually", () => {
    expect(pickZombieKind(1, 0)).toBe("walker");
    expect(pickZombieKind(2, 0)).toBe("runner");
    expect(pickZombieKind(3, 0)).toBe("spitter");
    expect(pickZombieKind(4, 0)).toBe("brute");
    expect(pickZombieKind(6, 0)).toBe("exploder");
    expect(pickZombieKind(50, 0.99)).toBe("walker");
  });
});


describe("magazine", () => {
  it("limits the fire rate", () => {
    const m = new Magazine(3, 1000, 100);
    m.consume();
    expect(m.canFire).toBe(false);
    m.tick(99);
    expect(m.canFire).toBe(false);
    m.tick(1);
    expect(m.canFire).toBe(true);
  });

  it("reloads after the delay and blocks firing meanwhile", () => {
    const m = new Magazine(1, 1000, 100);
    expect(m.startReload()).toBe(false);
    m.consume();
    expect(m.startReload()).toBe(true);
    expect(m.startReload()).toBe(false);
    expect(m.tick(500)).toBe(false);
    expect(m.canFire).toBe(false);
    expect(m.tick(500)).toBe(true);
    expect(m.ammo).toBe(1);
    expect(m.canFire).toBe(true);
  });
});

describe("score", () => {
  it("counts points and kills, and only records a higher score", () => {
    const score = new ScoreSystem();
    expect(score.finish()).toBe(false);
    score.addKill(10);
    score.addKill(50);
    expect([score.score, score.kills]).toEqual([60, 2]);
    expect(score.finish()).toBe(true);
    expect(score.highScore).toBe(60);
  });
});

it("formats time", () => {
  expect(formatTime(0)).toBe("0:00");
  expect(formatTime(65_900)).toBe("1:05");
  expect(formatTime(600_000)).toBe("10:00");
});
