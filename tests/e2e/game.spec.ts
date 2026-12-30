import { expect, test, type Page } from "@playwright/test";

// The page is driven through window.__app (see ?debug in src/main.ts).
/* eslint-disable @typescript-eslint/no-explicit-any */
const errors = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const list: string[] = [];
  errors.set(page, list);
  page.on("pageerror", (e) => list.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") list.push(m.text());
  });
  await page.goto("/?debug");
  await expect(page.getByRole("button", { name: "Endless" })).toBeVisible();
});

test.afterEach(({ page }) => {
  expect(errors.get(page)).toEqual([]);
});

async function startGame(page: Page, spawning = false) {
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#hud")).toBeVisible();
  if (!spawning) await page.evaluate(() => ((window as any).__app.sim.untilSpawnMs = Infinity));
}

const state = (page: Page) =>
  page.evaluate(() => {
    const { sim, state } = (window as any).__app;
    return {
      state: state as string,
      x: sim.player.x as number,
      y: sim.player.y as number,
      angle: sim.player.angle as number,
      health: sim.player.health as number,
      ammo: sim.magazine.ammo as number,
      score: sim.score.score as number,
      elapsed: sim.score.elapsedMs as number,
      zombies: sim.zombies.length as number
    };
  });

/** Adds a zombie at an offset from the player and returns its screen position. */
const addZombie = (page: Page, dx: number, dy: number, kind = "walker") =>
  page.evaluate(
    ({ dx, dy, kind }) => {
      const { sim, view } = (window as any).__app;
      const z = sim.addZombie(kind, sim.player.x + dx, sim.player.y + dy);
      return view.toScreen(z.x, z.y) as { x: number; y: number };
    },
    { dx, dy, kind }
  );

test("choosing Endless begins a run without firing", async ({ page }) => {
  await page.getByRole("button", { name: "Endless" }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(async () => (await state(page)).elapsed).toBeGreaterThan(300);
  expect((await state(page)).ammo).toBe(24);
});

test("the chosen character plays the run and is remembered", async ({ page }) => {
  const chosen = page.locator("#character-list [aria-pressed=true]");
  // The character on screen holds the visible gun.
  const visible = () =>
    page.evaluate(() => {
      const { characters } = (window as any).__app.view.player;
      return [...characters]
        .filter(([, { model }]: any) => model.visible)
        .map(([id, { grip }]: any) => [id, grip.children.filter((gun: any) => gun.visible).map((gun: any) => gun.name)]);
    });
  await page.getByRole("button", { name: "Endless" }).click();
  await expect(chosen).toContainText("Alan");
  await page.getByRole("button", { name: "Hazmat" }).click();
  await expect(chosen).toContainText("Hazmat");
  await page.keyboard.press("ArrowLeft");
  await expect(chosen).toContainText("Nora");
  // Guns appear only once the run starts.
  const isArmed = () => page.evaluate(() => (window as any).__app.view.player.character.grip.visible as boolean);
  await expect.poll(isArmed).toBe(false);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#hud")).toBeVisible();
  await expect.poll(isArmed).toBe(true);
  await page.keyboard.press("2");
  await expect.poll(visible).toEqual([["nora", ["shotgun"]]]);

  await page.reload();
  await page.getByRole("button", { name: "Endless" }).click();
  await expect(chosen).toContainText("Nora");
  await page.keyboard.press("Escape");
  await expect(page.locator("#menu")).toBeVisible();
});

test("WASD and arrow keys move the player the right way on screen", async ({ page }) => {
  await startGame(page);
  const start = await state(page);
  await page.keyboard.down("d");
  await expect.poll(async () => (await state(page)).x).toBeGreaterThan(start.x + 30);
  await page.keyboard.up("d");
  await page.keyboard.down("ArrowUp");
  await expect.poll(async () => (await state(page)).y).toBeLessThan(start.y - 30);
  await page.keyboard.up("ArrowUp");

  const directions = await page.evaluate(() => {
    const { sim, view } = (window as any).__app;
    const { x, y } = sim.player;
    const at = (dx: number, dy: number) => view.toScreen(x + dx, y + dy);
    return { right: at(100, 0).x - at(0, 0).x, up: at(0, -100).y - at(0, 0).y };
  });
  expect(directions.right).toBeGreaterThan(0);
  expect(directions.up).toBeLessThan(0);
});

test("pointing at a zombie and holding the button kills it, in every direction", async ({ page }) => {
  await startGame(page);
  let score = 0;
  for (const [dx, dy] of [[220, 0], [-160, 150], [120, -220]]) {
    const spot = await addZombie(page, dx, dy);
    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    score += 10;
    await expect.poll(async () => (await state(page)).score).toBe(score);
    await page.mouse.up();
    const angle = (await state(page)).angle;
    expect(Math.cos(angle - Math.atan2(dy, dx))).toBeGreaterThan(0.99);
  }
  expect((await state(page)).ammo).toBeLessThan(24);
});

test("zombies spawn out of sight", async ({ page }) => {
  await startGame(page, true);
  const spots = await page.evaluate(() => {
    const { sim, view } = (window as any).__app;
    const found: { x: number; y: number }[] = [];
    const add = sim.addZombie.bind(sim);
    sim.addZombie = (kind: string, x: number, y: number) => {
      found.push(view.toScreen(x, y, 0));
      return add(kind, x, y);
    };
    sim.difficulty = { ...sim.difficulty, maxAlive: 70 };
    sim.toSpawn = 60;
    for (let i = 0; i < 60; i++) {
      sim.untilSpawnMs = 0;
      sim.updateSpawning(1);
    }
    return found;
  });
  expect(spots).toHaveLength(60);
  for (const { x, y } of spots) {
    expect(x < 0 || x > 1280 || y < 0 || y > 720, `${x},${y}`).toBe(true);
  }
});

test("death shows results, saves the high score, and play again resets", async ({ page }) => {
  await startGame(page);
  await page.evaluate(() => {
    const { sim } = (window as any).__app;
    sim.score.addKill(120);
    sim.player.health = 5;
  });
  await addZombie(page, 20, 0);
  await expect(page.getByText("You died")).toBeVisible();
  await expect(page.locator("#over-score")).toHaveText("Score 120");
  await expect(page.getByText("New high score!")).toBeVisible();

  const again = page.getByRole("button", { name: "Play again" });
  await expect(again).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(again).toBeHidden();
  const fresh = await state(page);
  expect([fresh.state, fresh.health, fresh.score, fresh.ammo]).toEqual(["playing", 100, 0, 24]);
  await expect(page.locator("#best")).toHaveText("Best 120");

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Main menu" }).click();
  await expect(page.locator("#menu-best")).toHaveText("High scores: Endless 120 | Arena 0");
});

test("pause freezes the run and resume continues it", async ({ page }) => {
  await startGame(page);
  await page.keyboard.down("d");
  await page.keyboard.press("p");
  await expect(page.getByRole("button", { name: "Resume" })).toBeVisible();
  const paused = await state(page);
  await page.waitForTimeout(300);
  expect((await state(page)).elapsed).toBe(paused.elapsed);
  await page.keyboard.up("d");
  await page.keyboard.press("p");
  await expect.poll(async () => (await state(page)).elapsed).toBeGreaterThan(paused.elapsed + 100);
  expect((await state(page)).x).toBe(paused.x);
});

test("resizing keeps the canvas full-size and the player centered", async ({ page }) => {
  await startGame(page);
  for (const [width, height] of [[800, 500], [420, 800], [1920, 1000]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(150);
    const result = await page.evaluate(() => {
      const { sim, view } = (window as any).__app;
      const rect = document.getElementById("game")!.getBoundingClientRect();
      return { w: rect.width, h: rect.height, player: view.toScreen(sim.player.x, sim.player.y, 0) };
    });
    expect([result.w, result.h]).toEqual([width, height]);
    expect(Math.abs(result.player.x - width / 2)).toBeLessThan(5);
    expect(Math.abs(result.player.y - height / 2)).toBeLessThan(5);
  }
});

test("number keys and the mouse wheel switch weapons", async ({ page }) => {
  await startGame(page);
  const active = page.locator("#weapons .active");
  await expect(active).toContainText("Space Gun");
  await page.keyboard.press("2");
  await expect(active).toContainText("Ice Gun");
  await page.mouse.move(640, 300);
  await page.mouse.wheel(0, 100);
  await expect(active).toContainText("Stylized Gun");
  await page.waitForTimeout(200);
  await page.mouse.wheel(0, -100);
  await expect(active).toContainText("Ice Gun");
});

test("shift dashes in the movement direction", async ({ page }) => {
  await startGame(page);
  const start = await state(page);
  await page.keyboard.down("a");
  await page.keyboard.press("Shift");
  await expect.poll(async () => (await state(page)).x).toBeLessThan(start.x - 140);
  await page.keyboard.up("a");
  const { dashCooldownMs, jumpCooldownMs } = await page.evaluate(() => (window as any).__app.sim.player);
  expect(dashCooldownMs).toBeGreaterThan(0);
  expect(jumpCooldownMs).toBe(0);
});

test("space jumps without dashing, and the player lands again", async ({ page }) => {
  await startGame(page);
  const player = () => page.evaluate(() => (window as any).__app.sim.player);
  const height = () => page.evaluate(() => (window as any).__app.view.player.body.position.y);
  await page.keyboard.press("Space");
  await expect.poll(height, { intervals: [20] }).toBeGreaterThan(1);
  expect((await player()).dashCooldownMs).toBe(0);
  await expect.poll(height).toBe(0);
  expect((await player()).jumpMs).toBe(0);
});

test("a cleared wave offers upgrades, by key or by click, and freezes the run", async ({ page }) => {
  await startGame(page);
  const clearWave = () =>
    page.evaluate(() => {
      const { sim } = (window as any).__app;
      sim.breakMs = 0;
      sim.toSpawn = 0;
    });
  const ranks = () =>
    page.evaluate(() =>
      Object.values<number>((window as any).__app.sim.perks).reduce((sum, rank) => sum + rank, 0)
    );
  await clearWave();
  const cards = page.locator("#perk-list button");
  await expect(cards).toHaveCount(3);
  await page.keyboard.press("1"); // Too early, so it must be ignored.
  expect(await ranks()).toBe(0);
  await expect(cards.first()).toBeEnabled();
  const frozen = (await state(page)).elapsed;
  await page.waitForTimeout(200);
  expect((await state(page)).elapsed).toBe(frozen);
  await page.keyboard.press("2");
  await expect(page.locator("#perks")).toBeHidden();
  expect(await ranks()).toBe(1);
  await expect(page.locator("#weapons .active")).toContainText("Space Gun");

  await expect(page.locator("#wave")).toContainText("Wave 2 in");
  await clearWave();
  await cards.last().click();
  await expect(page.locator("#perks")).toBeHidden();
  expect(await ranks()).toBe(2);
  expect((await state(page)).state).toBe("playing");
});

test("walking over a nuke clears the horde", async ({ page }) => {
  await startGame(page);
  for (let i = 0; i < 6; i++) await addZombie(page, 250, i * 50 - 125);
  await page.evaluate(() => {
    const { sim } = (window as any).__app;
    sim.addPickup("nuke", sim.player.x - 60, sim.player.y);
  });
  await page.keyboard.down("a");
  await expect.poll(async () => (await state(page)).zombies).toBe(0);
  await page.keyboard.up("a");
  await expect(page.locator("#toast")).toHaveText("Nuke");
  expect((await state(page)).score).toBe(60);
});

test("a boss wave shows the boss's health, which drops when it is shot", async ({ page }) => {
  await startGame(page);
  await page.evaluate(() => {
    const { sim } = (window as any).__app;
    sim.startWave(5);
    sim.untilSpawnMs = Infinity;
    sim.bossPending = false;
    sim.player.health = sim.player.maxHealth = 10_000;
  });
  await expect(page.locator("#toast")).toContainText("Wave 5");
  const spot = await addZombie(page, 240, 0, "boss");
  await expect(page.locator("#boss")).toBeVisible();
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await expect
    .poll(() => page.evaluate(() => {
      const { boss } = (window as any).__app.sim;
      return boss.health / boss.maxHealth;
    }))
    .toBeLessThan(0.95);
  await page.mouse.up();
});

test("low health warns, and quick kills show a combo", async ({ page }) => {
  await startGame(page);
  await expect(page.locator("#low-health")).toBeHidden();
  await page.evaluate(() => {
    const { sim } = (window as any).__app;
    sim.player.health = 20;
    for (let i = 0; i < 12; i++) sim.addZombie("walker", sim.player.x + 200 + i * 5, sim.player.y);
    sim.addPickup("nuke", sim.player.x, sim.player.y);
  });
  await expect(page.locator("#low-health")).toBeVisible();
  await expect(page.locator("#combo-count")).toHaveText("12 combo");
  await expect(page.locator("#combo-multiplier")).toHaveText("Score x1.5");
  await page.evaluate(() => ((window as any).__app.sim.player.health = 100));
  await expect(page.locator("#low-health")).toBeHidden();
  await expect(page.locator("#combo")).toBeHidden();
});

test("the music setting is remembered", async ({ page }) => {
  await page.getByRole("button", { name: "Music: on" }).click();
  await expect(page.locator("#music")).toHaveText("Music: off");
  await page.reload();
  await expect(page.locator("#music")).toHaveText("Music: off");
  await page.keyboard.press("n");
  await expect(page.locator("#music")).toHaveText("Music: on");
});

/** Opens a mode, types a name and starts. */
async function enterMode(page: Page, mode: "Arena" | "Online", name: string) {
  await page.locator("#modes").getByRole("button", { name: new RegExp(`^${mode}`) }).click();
  await page.getByLabel("Your name").fill(name);
  await page.keyboard.press("Enter");
  await expect(page.locator("#hud")).toBeVisible();
}

/** Starts Arena without rivals or zombies, unless a test wants them. */
async function startArena(page: Page, withRivals = false) {
  await enterMode(page, "Arena", "Mona 4");
  await page.evaluate((withRivals) => {
    const { sim } = (window as any).__app;
    sim.untilSpawnMs = Infinity;
    sim.zombies = [];
    if (!withRivals) sim.survivors = [sim.player];
  }, withRivals);
}

test("in Arena the player collects orbs, grows, and pays for dashes", async ({ page }) => {
  await startArena(page);
  await expect(page.locator("#growth-text")).toHaveText("Level 1 | 6 / 10 orbs");
  await expect(page.locator("#dash-text")).toHaveText("Dash costs 3 orbs");
  const look = () =>
    page.evaluate(() => {
      const { sim, view } = (window as any).__app;
      return { distance: view.camera.position.y as number, size: view.player.body.scale.x as number, orbs: sim.player.orbs as number };
    });
  const before = await look();
  await page.evaluate(() => {
    const { sim } = (window as any).__app;
    for (let i = 0; i < 24; i++) sim.addOrb(sim.player.x + 60, sim.player.y, 5);
  });
  await expect(page.locator("#toast")).toHaveText("Level 6");
  await expect(page.locator("#growth-text")).toHaveText("Level 6 | 126 / 147 orbs");
  await expect.poll(async () => (await look()).size).toBeGreaterThan(1.2);
  await expect.poll(async () => (await look()).distance).toBeGreaterThan(before.distance * 1.14);

  // Aiming still works from further away.
  const spot = await addZombie(page, 260, 120);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await expect.poll(async () => (await state(page)).score).toBe(10);
  await page.mouse.up();
  await page.keyboard.press("Shift");
  await expect.poll(async () => (await look()).orbs).toBeLessThan(120);
});

test("Arena keeps its own high score, and a new life starts small", async ({ page }) => {
  await startArena(page);
  await page.evaluate(() => {
    const { sim } = (window as any).__app;
    sim.addOrb(sim.player.x, sim.player.y, 100);
    sim.score.addKill(70);
  });
  await expect(page.locator("#growth-text")).toContainText("Level 5");
  await page.evaluate(() => ((window as any).__app.sim.player.health = 5));
  await addZombie(page, 20, 0);
  await expect(page.locator("#over-stats")).toContainText("Level 5");
  await expect(page.getByRole("button", { name: "Play again" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#growth-text")).toHaveText("Level 1 | 6 / 10 orbs");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Main menu" }).click();
  await expect(page.locator("#menu-best")).toHaveText("High scores: Endless 0 | Arena 70");
  await page.getByRole("button", { name: "Endless" }).click();
  await expect(page.locator("#player-name")).toBeHidden();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#growth")).toBeHidden();
  await expect(page.locator("#board")).toBeHidden();
  await expect(page.locator("#dash-text")).toHaveText("Dash ready");
});

test("Arena has rivals on a leaderboard, and dying restarts in the same game", async ({ page }) => {
  await startArena(page, true);
  const rows = page.locator("#board li");
  await expect(rows).toHaveCount(9);
  await expect(page.locator("#board .me")).toContainText("Mona 4");
  await expect(page.locator("#board .bot").filter({ hasText: "bot" })).toHaveCount(8);
  await expect(page.locator("#map")).toBeVisible();
  const rival = await page.evaluate(() => {
    const { sim } = (window as any).__app;
    const [, killer] = sim.survivors;
    sim.player.orbs = 40;
    sim.hurt(sim.player, 9999, 0, killer.id);
    return killer.name as string;
  });
  await expect(page.locator("#over-title")).toHaveText(`${rival} got you`);
  await expect(page.locator("#news")).toContainText(`${rival} defeated Mona 4`);
  const elapsed = () => page.evaluate(() => (window as any).__app.sim.survivors[2].score.elapsedMs as number);
  const before = await elapsed();
  await expect.poll(elapsed).not.toBe(before);
  await expect(page.getByRole("button", { name: "Play again" })).toBeFocused();
  // The new place is random, so it could be next to orbs that someone left.
  await page.evaluate(() => {
    const { sim } = (window as any).__app;
    sim.orbs = [];
    sim.addOrb = () => {};
  });
  await page.keyboard.press("Enter");
  await expect(page.locator("#over")).toBeHidden();
  await expect(page.locator("#growth-text")).toHaveText("Level 1 | 6 / 10 orbs");
  await expect(rows).toHaveCount(9);
});

test("levels in Arena bring upgrades that do not stop the fight", async ({ page }) => {
  await startArena(page);
  await page.evaluate(() => {
    const { sim } = (window as any).__app;
    sim.addOrb(sim.player.x, sim.player.y, 25);
  });
  const cards = page.locator("#upgrades button");
  await expect(cards).toHaveCount(3);
  expect((await state(page)).state).toBe("playing");
  const ranks = () =>
    page.evaluate(() => Object.values<number>((window as any).__app.sim.perks).reduce((sum, rank) => sum + rank, 0));
  await page.keyboard.press("e");
  expect(await ranks()).toBe(1);
  // Level 3 was reached at once, so there is a second choice.
  await cards.first().click();
  expect(await ranks()).toBe(2);
  await expect(page.locator("#upgrades")).toBeHidden();
});

test("a typed name is not taken as commands, and is remembered", async ({ page }) => {
  await page.locator("#modes").getByRole("button", { name: /^Arena/ }).click();
  await page.getByLabel("Your name").click();
  await page.keyboard.type("Nina 2 dam");
  await expect(page.locator("#character-list [aria-pressed=true]")).toContainText("Alan");
  await page.keyboard.press("Enter");
  await expect(page.locator("#board .me")).toContainText("Nina 2 dam");
  await page.reload();
  await expect(page.locator("#sound")).toHaveText("Sound: on");
  await page.locator("#modes").getByRole("button", { name: /^Arena/ }).click();
  await expect(page.getByLabel("Your name")).toHaveValue("Nina 2 dam");
});

test("two people meet in an online game", async ({ page, browser }) => {
  const other = await (await browser.newContext()).newPage();
  await other.goto("/?debug");
  await expect(other.locator("#menu")).toBeVisible({ timeout: 15_000 });
  await enterMode(page, "Online", "Ann");
  await enterMode(other, "Online", "Ben");
  await expect(page.locator("#board")).toContainText("Ben");
  await expect(other.locator("#board")).toContainText("Ann");

  // Walk whichever way is free, and check that the other page sees the same place.
  const place = (on: Page) =>
    on.evaluate(() => {
      const ann = (window as any).__app.sim.survivors.find(({ name }: any) => name === "Ann");
      return { x: ann.x as number, y: ann.y as number };
    });
  const start = await place(page);
  for (const key of ["d", "s"]) {
    await page.keyboard.down(key);
    await page.waitForTimeout(400);
    await page.keyboard.up(key);
  }
  const moved = await place(page);
  expect(Math.hypot(moved.x - start.x, moved.y - start.y)).toBeGreaterThan(60);
  await expect.poll(async () => {
    const [here, there] = [await place(page), await place(other)];
    return Math.hypot(here.x - there.x, here.y - there.y);
  }).toBeLessThan(12);

  await page.mouse.move(900, 300);
  await page.mouse.down();
  await expect.poll(async () => (await state(page)).ammo).toBeLessThan(24);
  await page.mouse.up();
  await page.keyboard.press("2");
  await expect.poll(() => other.evaluate(() =>
    (window as any).__app.sim.survivors.find(({ name }: any) => name === "Ann").weapon)).toBe("shotgun");

  await page.keyboard.press("Escape");
  await expect(page.locator("#pause-note")).toBeVisible();
  await page.getByRole("button", { name: "Main menu" }).click();
  await expect(other.locator("#board")).not.toContainText("Ann");
  await other.context().close();
});

test("a missing game server is explained", async ({ page }) => {
  await page.evaluate(() => {
    const Real = window.WebSocket;
    // Nothing listens on this port.
    (window as any).WebSocket = class extends Real { constructor() { super("ws://localhost:9"); } };
  });
  await page.locator("#modes").getByRole("button", { name: /^Online/ }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator("#connection-text")).toHaveText("The online game is not available right now.");
  await page.getByRole("button", { name: "Main menu" }).click();
  await expect(page.locator("#menu")).toBeVisible();
  // The browser itself reports the failed connection.
  const list = errors.get(page)!;
  errors.set(page, list.filter((text) => !text.includes("WebSocket")));
});
