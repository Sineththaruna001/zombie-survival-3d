import { describe, expect, it } from "vitest";
import {
  DASH, JUMP, PERKS, SPIT, PICKUP_RULES, PLAYER, WEAPONS, WORLD, ZOMBIES, type Obstacle, type PerkId
} from "../../src/config/gameConfig";
import { offerPerks } from "../../src/sim/perks";
import { pickPickupKind } from "../../src/sim/pickups";
import { Simulation, type Controls, type GameEvent } from "../../src/sim/Simulation";

const FRAME = 1000 / 60;

function newRun(random: () => number = () => 0.5): Simulation {
  const sim = new Simulation(() => false, random, []);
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

const count = (events: GameEvent[], type: GameEvent["type"]) => events.filter((e) => e.type === type).length;

describe("weapons", () => {
  it("keep their own ammo, and cycling wraps around", () => {
    const sim = newRun();
    run(sim, 100, { fire: true });
    expect(sim.magazine.ammo).toBe(23);
    sim.cycleWeapon(-1);
    expect([sim.weapon, sim.magazine.ammo]).toEqual(["rifle", 8]);
    sim.cycleWeapon(1);
    expect([sim.weapon, sim.magazine.ammo]).toEqual(["pistol", 23]);
  });

  it("the shotgun fires several pellets for one round", () => {
    const sim = newRun();
    sim.selectWeapon("shotgun");
    run(sim, 300, { fire: true });
    expect(sim.magazine.ammo).toBe(5);
    expect(sim.bullets).toHaveLength(WEAPONS.shotgun.pellets);
  });

  it("the rifle hits each zombie in a line once, up to its limit", () => {
    const sim = newRun();
    const line = [1, 2, 3, 4, 5].map((i) => sim.addZombie("brute", sim.player.x + 100 + i * 55, sim.player.y));
    sim.selectWeapon("rifle");
    run(sim, 600, { fire: true });
    expect(sim.magazine.ammo).toBe(7);
    expect(line.map((z) => z.health)).toEqual([120, 120, 120, 120, 200]);
  });

  it("switching cancels a reload and cannot skip the wait between shots", () => {
    const sim = newRun();
    sim.selectWeapon("shotgun");
    run(sim, 230, { fire: true });
    sim.reload();
    sim.selectWeapon("pistol");
    sim.selectWeapon("shotgun");
    expect(sim.magazine.reloading).toBe(false);
    expect(count(run(sim, 400, { fire: true }), "shoot")).toBe(0);
    expect(count(run(sim, 400, { fire: true }), "shoot")).toBe(1);
  });
});

describe("pickups", () => {
  it("are chosen by weight", () => {
    expect([0, 0.44, 0.46, 0.71, 0.96].map(pickPickupKind)).toEqual([
      "health", "health", "rapidFire", "doubleDamage", "nuke"
    ]);
  });

  it("drop from shot zombies when the roll succeeds", () => {
    const sim = newRun(() => 0);
    const zombie = sim.addZombie("walker", sim.player.x + 200, sim.player.y);
    zombie.health = 1;
    run(sim, 600, { fire: true });
    expect(sim.pickups.map((p) => p.kind)).toEqual(["health"]);
  });

  it("health heals up to the maximum, and is not wasted at full health", () => {
    const sim = newRun();
    sim.addPickup("health", sim.player.x, sim.player.y);
    run(sim, 100);
    expect(sim.pickups).toHaveLength(1);
    sim.player.health = 85;
    run(sim, 100);
    expect([sim.player.health, sim.pickups.length]).toEqual([100, 0]);
  });

  it("rapid fire and double damage work, then run out", () => {
    const normal = newRun();
    const fast = newRun();
    fast.addPickup("rapidFire", fast.player.x, fast.player.y);
    const shots = (sim: Simulation) => count(run(sim, 1000, { fire: true }), "shoot");
    expect(shots(fast)).toBeGreaterThan(shots(normal) * 1.6);

    const sim = newRun();
    sim.addPickup("doubleDamage", sim.player.x, sim.player.y);
    run(sim, 50);
    run(sim, FRAME, { fire: true });
    expect(sim.bullets[0].damage).toBe(50);
    run(sim, PICKUP_RULES.powerUpMs);
    expect(sim.powerUps.doubleDamage).toBe(0);
  });

  it("a nuke kills and scores everything alive", () => {
    const sim = newRun();
    for (let i = 0; i < 20; i++) sim.addZombie("brute", 100 + i * 60, 100);
    sim.addPickup("nuke", sim.player.x, sim.player.y);
    expect(count(run(sim, 50), "kill")).toBe(20);
    expect([sim.zombies.length, sim.score.score]).toEqual([0, 1300]); // Includes the combo bonus.
  });

  it("disappear after a while", () => {
    const sim = newRun();
    sim.addPickup("nuke", sim.player.x + 300, sim.player.y);
    run(sim, PICKUP_RULES.lifetimeMs + 100);
    expect(sim.pickups).toHaveLength(0);
  });
});

describe("dash", () => {
  it("covers the same distance diagonally, then needs its cooldown", () => {
    const sim = newRun();
    sim.dash(1, 1);
    expect(count(run(sim, DASH.durationMs + 40), "dash")).toBe(1);
    const moved = Math.hypot(sim.player.x - WORLD.width / 2, sim.player.y - WORLD.height / 2);
    expect(moved).toBeCloseTo((DASH.speed * DASH.durationMs) / 1000, 3);
    sim.dash(1, 0);
    expect(count(run(sim, 50), "dash")).toBe(0);
    run(sim, DASH.cooldownMs);
    sim.dash(1, 0);
    expect(count(run(sim, 50), "dash")).toBe(1);
  });

  it("goes backwards when standing still, and avoids damage", () => {
    const sim = newRun();
    sim.addZombie("walker", sim.player.x - 20, sim.player.y);
    sim.dash(0, 0);
    run(sim, 100);
    expect(sim.player.x).toBeLessThan(WORLD.width / 2 - 50);
    expect(sim.player.health).toBe(100);
  });
});

describe("jump", () => {
  const blocked = (kind: Obstacle["kind"]) => {
    const wall: Obstacle = { kind, x: WORLD.width / 2 + 60, y: WORLD.height / 2, width: 22, height: 400 };
    const sim = new Simulation(() => false, () => 0.5, [wall]);
    sim.untilSpawnMs = Infinity;
    return { sim, wall };
  };

  it("lasts a moment, lands once, and cannot be repeated in the air", () => {
    const sim = newRun();
    sim.jump();
    sim.jump();
    const events = run(sim, JUMP.durationMs / 2);
    sim.jump();
    events.push(...run(sim, JUMP.durationMs / 2 + 50));
    expect([count(events, "jump"), count(events, "land")]).toEqual([1, 1]);
    expect(sim.player.jumpMs).toBe(0);
    run(sim, JUMP.landingMs);
    sim.jump();
    expect(count(run(sim, 50), "jump")).toBe(1);
  });

  it("clears barricades but not cars", () => {
    for (const kind of ["barricade", "car"] as const) {
      const { sim, wall } = blocked(kind);
      sim.jump();
      run(sim, JUMP.durationMs + 50, { moveX: 1 });
      if (kind === "barricade") expect(sim.player.x).toBeGreaterThan(wall.x + wall.width / 2 + PLAYER.radius - 0.01);
      else expect(sim.player.x).toBeCloseTo(wall.x - wall.width / 2 - PLAYER.radius, 3);
    }
  });

  it("never leaves the player inside a barricade", () => {
    const { sim, wall } = blocked("barricade");
    sim.jump();
    run(sim, 300);
    sim.player.x = wall.x + 3;
    run(sim, JUMP.durationMs);
    expect(sim.cover.overlaps(sim.player, PLAYER.radius - 0.01)).toBe(false);
  });

  it("lets shots pass over barricades", () => {
    const { sim, wall } = blocked("barricade");
    const zombie = sim.addZombie("brute", wall.x + 160, wall.y);
    Object.assign(zombie, { speed: 0 });
    run(sim, 200, { fire: true });
    expect(zombie.health).toBe(zombie.maxHealth);
    sim.jump();
    run(sim, 200);
    run(sim, 250, { fire: true });
    expect(zombie.health).toBeLessThan(zombie.maxHealth);
  });

  it("avoids spit, but not zombies", () => {
    const sim = newRun();
    const { x, y } = sim.player;
    sim.jump();
    run(sim, JUMP.durationMs / 2 - 100);
    sim.spits.push({ x: x - SPIT.speed * 0.1, y, angle: 0, lifeMs: SPIT.lifetimeMs });
    run(sim, 200);
    expect(sim.player.health).toBe(100);
    const walker = sim.addZombie("walker", x, y);
    walker.swingMs = ZOMBIES.walker.melee!.recoverMs + 1;
    sim.player.jumpMs = JUMP.durationMs / 2;
    run(sim, 20);
    expect(sim.player.health).toBe(100 - ZOMBIES.walker.damage);
  });
});

describe("perks", () => {
  /** Offers a perk directly, whatever the random choice would be. */
  const take = (sim: Simulation, id: PerkId) => {
    sim.player.perkChoices = [id];
    expect(sim.choosePerk(id)).toBe(true);
  };

  it("are offered once per wave, and only offered ones can be taken", () => {
    const sim = newRun();
    sim.toSpawn = 0;
    const events = run(sim, 1000);
    expect(count(events, "waveCleared")).toBe(1);
    expect(new Set(sim.perkChoices).size).toBe(3);
    const other = (Object.keys(PERKS) as PerkId[]).find((id) => !sim.perkChoices.includes(id))!;
    expect(sim.choosePerk(other)).toBe(false);
    const [id] = sim.perkChoices;
    expect(sim.choosePerk(id)).toBe(true);
    expect(sim.perks[id]).toBe(1);
    expect(sim.choosePerk(id)).toBe(false);
  });

  it("stop being offered at the highest rank", () => {
    const full = Object.fromEntries(Object.entries(PERKS).map(([id, p]) => [id, p.maxRank]));
    const ranks = full as Record<PerkId, number>;
    expect(offerPerks(ranks, Math.random)).toEqual([]);
    expect(offerPerks({ ...ranks, speed: 0 }, Math.random)).toEqual(["speed"]);
  });

  it("change what they say they change", () => {
    const sim = newRun();
    take(sim, "health");
    expect([sim.player.health, sim.player.maxHealth]).toEqual([125, 125]);
    take(sim, "magazine");
    expect([sim.magazine.ammo, sim.magazine.size]).toEqual([31, 31]);
    take(sim, "dash");
    expect(sim.dashCooldownTotalMs).toBeCloseTo(DASH.cooldownMs * 0.8);

    take(sim, "damage");
    run(sim, FRAME, { fire: true });
    expect(sim.bullets[0].damage).toBeCloseTo(25 * 1.15);

    take(sim, "reload");
    sim.reload();
    run(sim, 1000);
    expect(sim.magazine.reloading).toBe(false);

    take(sim, "regen");
    sim.player.health = 50;
    run(sim, 4050);
    expect(sim.player.health).toBe(52);

    take(sim, "speed");
    const { x } = sim.player;
    run(sim, 1000, { moveX: 1 });
    expect(sim.player.x - x).toBeGreaterThan(PLAYER.speed * 1.05);
  });
});
