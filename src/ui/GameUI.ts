import {
  ARENA, ARENA_DASH_PERK, BOSS, CHARACTER_ORDER, CHARACTERS, COMBO, LOW_HEALTH, PERKS, WEAPON_ORDER, WEAPONS,
  type CharacterId, type PerkId
} from "../config/gameConfig";
import { levelProgress, orbsForLevel } from "../sim/growth";
import type { Simulation } from "../sim/Simulation";
import { Minimap } from "./Minimap";
import { formatTime } from "../utils/format";

export type ScreenName = "menu" | "characters" | "connection" | "pause" | "perks" | "over";

function find<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Browsers only offer the clipboard on https pages, so not on an address like http://192.168.1.8.
    const box = document.createElement("textarea");
    box.value = text;
    box.style.position = "fixed";
    box.style.opacity = "0";
    document.body.append(box);
    box.select();
    const isCopied = document.execCommand("copy");
    box.remove();
    return isCopied;
  }
}

/** The part of a label that names a key. Hidden on phones. */
function keyHint(text: string): HTMLElement {
  const hint = document.createElement("span");
  hint.className = "key";
  hint.textContent = text;
  return hint;
}

/** Connects the HTML menus and HUD in index.html to the game. */
export class GameUI {
  private readonly screens = {
    menu: find("menu"),
    characters: find("characters"),
    connection: find("connection"),
    pause: find("pause"),
    perks: find("perks"),
    over: find("over")
  };
  private readonly hud = find("hud");
  private readonly bar = find("health-bar");
  private readonly hurt = find("hurt");
  private readonly blast = find("blast");
  private readonly dashBar = find("dash-bar");
  private readonly growth = find("growth");
  private readonly growthBar = find("growth-bar");
  private readonly board = find("board");
  private readonly upgrades = find("upgrades");
  private readonly map = find("map");
  private readonly news = find("news");
  private readonly nameBox = find<HTMLInputElement>("player-name");
  private readonly minimap = new Minimap(find<HTMLCanvasElement>("map"));
  private boardLeftMs = 0;
  /** The offered upgrades that are on screen now. */
  private shownUpgrades = "";
  private readonly toast = find("toast");
  private readonly lowHealth = find("low-health");
  private readonly combo = find("combo");
  private readonly comboBar = find("combo-bar");
  private readonly bossPanel = find("boss");
  private readonly bossBar = find("boss-bar");
  private readonly slots = WEAPON_ORDER.map((id, i) => {
    const slot = document.createElement("div");
    slot.dataset.action = "weapon";
    slot.dataset.value = id;
    const name = document.createElement("span");
    name.append(keyHint(`${i + 1} `), WEAPONS[id].name);
    const ammo = document.createElement("span");
    slot.append(name, ammo);
    find("weapons").append(slot);
    return { id, slot, ammo };
  });
  /** False briefly after the perk screen opens, so keys pressed in combat do not pick one. */
  perksReady = false;

  constructor(onAction: (action: string, value?: string) => void) {
    find("boss-name").textContent = BOSS.name;
    this.nameBox.addEventListener("input", () => (find("name-note").hidden = true));
    document.addEventListener("click", (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>("button[data-action]");
      // Space must jump, not press the button again.
      if (button?.dataset.action === "upgrade") button.blur();
      if (button?.dataset.action) onAction(button.dataset.action, button.dataset.value);
    });
    // In a fight the other thumb is already on the screen, and then browsers send no clicks.
    this.hud.addEventListener("pointerdown", (event) => {
      if (event.pointerType !== "touch") return;
      const { action, value } = (event.target as Element).closest<HTMLElement>("[data-action]")?.dataset ?? {};
      if (action) onAction(action, value);
    });
  }

  /** Shows one screen, or only the HUD when given null. */
  show(name: ScreenName | null): void {
    for (const [key, element] of Object.entries(this.screens)) element.hidden = key !== name;
    this.hud.hidden = name === "menu" || name === "characters" || name === "connection";
    if (this.hud.hidden) this.lowHealth.hidden = true;
    // Perks are not focused, because Space and Enter could be mid-press.
    if (!name || name === "perks") return;
    const screen = this.screens[name];
    (screen.querySelector<HTMLElement>("[data-first]") ?? screen.querySelector("button"))?.focus();
  }

  get playerName(): string {
    return this.nameBox.value;
  }

  set playerName(name: string) {
    this.nameBox.value = name;
  }

  askName(isNeeded: boolean): void {
    find("name-row").hidden = !isNeeded;
    find("name-note").hidden = true;
  }

  refuseName(): void {
    find("name-note").hidden = false;
    this.nameBox.focus();
    this.nameBox.select();
  }

  setInviteNote(isInvited: boolean): void {
    find("invite-note").hidden = !isInvited;
  }

  /** Copies the link, or shows it where the browser does not allow that. */
  async copyInvite(link: string): Promise<void> {
    if (!(await copyText(link))) {
      window.prompt("Copy this link and send it to your friends:", link);
      return;
    }
    const buttons = [...document.querySelectorAll<HTMLElement>("[data-action=invite]")];
    for (const button of buttons) button.textContent = "Link copied";
    window.setTimeout(() => {
      for (const button of buttons) button.textContent = "Copy invite link";
    }, 2000);
  }

  showConnection(message: string, button: string): void {
    find("connection-text").textContent = message;
    find("connection-button").textContent = button;
    this.show("connection");
  }

  setOnline(isOnline: boolean): void {
    find("pause-note").hidden = !isOnline;
    for (const button of document.querySelectorAll<HTMLElement>("[data-action=invite]")) button.hidden = !isOnline;
  }

  addCharacters(pictures: Record<CharacterId, string>): void {
    const cards = CHARACTER_ORDER.map((id, i) => {
      const card = document.createElement("button");
      card.dataset.action = "character";
      card.dataset.value = id;
      const picture = document.createElement("img");
      picture.src = pictures[id];
      picture.alt = "";
      const name = document.createElement("span");
      name.append(keyHint(`${i + 1}. `), CHARACTERS[id].name);
      card.append(picture, name);
      return card;
    });
    find("character-list").replaceChildren(...cards);
  }

  setCharacter(id: CharacterId): void {
    for (const card of find("character-list").querySelectorAll("button")) {
      card.setAttribute("aria-pressed", String(card.dataset.value === id));
    }
  }

  /** Buttons start disabled, so frantic clicking at the end of a run does not skip the results. */
  showGameOver(sim: Simulation, isRecord: boolean, killer = ""): void {
    const { score, wave, mode, player } = sim;
    const isArena = mode === "arena";
    find("over-title").textContent = killer ? `${killer} got you` : "You died";
    find("over-score").textContent = `Score ${score.score}`;
    find("over-stats").textContent = `${isArena ? `Level ${player.level} | ${player.orbs} orbs` : `Wave ${wave}`} | Survived ${formatTime(score.elapsedMs)} | Kills ${score.kills} | Best combo ${score.bestCombo}`;
    const best = find("over-best");
    best.textContent = isRecord ? "New high score!" : `High score ${score.highScore}`;
    best.classList.toggle("record", isRecord);

    const buttons = [...this.screens.over.querySelectorAll("button")];
    for (const button of buttons) button.disabled = true;
    this.show("over");
    window.setTimeout(() => {
      for (const button of buttons) button.disabled = false;
      if (!this.screens.over.hidden) buttons[0]?.focus();
    }, 600);
  }

  showPerks({ perks, wave }: Simulation, choices: readonly PerkId[]): void {
    find("perks-title").textContent = `Wave ${wave} cleared`;
    const buttons = choices.map((id, i) => {
      const { name, description, maxRank } = PERKS[id];
      const button = document.createElement("button");
      button.dataset.action = "perk";
      button.dataset.value = id;
      button.disabled = true;
      const lines = [name, description, `Rank ${perks[id] + 1} of ${maxRank}`];
      for (const line of lines) {
        const span = document.createElement("span");
        span.textContent = line;
        button.append(span);
      }
      button.firstElementChild?.prepend(keyHint(`${i + 1}. `));
      return button;
    });
    find("perk-list").replaceChildren(...buttons);
    this.perksReady = false;
    this.show("perks");
    window.setTimeout(() => {
      // Ignore this if another perk screen has replaced it.
      if (!buttons[0]?.isConnected) return;
      for (const button of buttons) button.disabled = false;
      this.perksReady = true;
    }, 500);
  }

  /** A line about what happened to others. */
  addNews(text: string): void {
    const line = document.createElement("div");
    line.textContent = text;
    this.news.append(line);
    while (this.news.children.length > 4) this.news.firstChild?.remove();
    window.setTimeout(() => line.remove(), 5000);
  }

  /** Shows a short message in the middle of the screen. */
  announce(message: string): void {
    this.toast.textContent = message;
    this.fade(this.toast, 1600);
  }

  flashBlast(): void {
    this.fade(this.blast, 700);
  }

  setHighScores(endless: number, arena: number): void {
    find("menu-best").textContent = `High scores: Endless ${endless} | Arena ${arena}`;
  }

  setMusic(on: boolean): void {
    find("music").textContent = `Music: ${on ? "on" : "off"}`;
  }

  setMuted(muted: boolean): void {
    find("sound").textContent = `Sound: ${muted ? "off" : "on"}`;
    find("muted").hidden = !muted;
  }

  /** `strength` from 0 to 1. */
  flashHurt(strength: number): void {
    this.fade(this.hurt, 350, "ease-out", strength);
  }

  private fade(element: HTMLElement, duration: number, easing = "ease-in", strength = 1): void {
    element.getAnimations().forEach((animation) => animation.cancel());
    element.animate([{ opacity: strength }, { opacity: 0 }], { duration, easing });
  }

  update(sim: Simulation, deltaMs = 0): void {
    const { player, magazine, score, powerUps } = sim;
    const isArena = sim.mode === "arena";
    // On the big map the boss only matters when it is close.
    const boss = sim.boss && (!isArena || Math.hypot(sim.boss.x - player.x, sim.boss.y - player.y) < 1000) ? sim.boss : undefined;
    const ratio = player.health / player.maxHealth;
    this.bar.style.transform = `scaleX(${ratio})`;
    this.bar.dataset.level = ratio > 0.5 ? "good" : ratio > 0.25 ? "low" : "critical";
    this.text("health-text", `${player.health} / ${player.maxHealth}`);
    this.lowHealth.hidden = ratio > LOW_HEALTH || player.health === 0;
    this.combo.hidden = score.combo < 3;
    this.comboBar.style.transform = `scaleX(${score.comboLeftMs / COMBO.windowMs})`;
    if (!this.combo.hidden) {
      this.text("combo-count", `${score.combo} combo`);
      this.text("combo-multiplier", score.multiplier > 1 ? `Score x${score.multiplier}` : "");
    }
    this.updateDash(sim);
    for (const element of [this.growth, this.board, this.map]) element.hidden = !isArena;
    this.updateUpgrades(isArena && player.isAlive ? sim : null);
    if (isArena) {
      this.updateBoard(sim, deltaMs);
      this.minimap.update(sim, deltaMs);
      this.growthBar.style.transform = `scaleX(${levelProgress(player.orbs)})`;
      const goal = player.level < ARENA.maxLevel ? ` / ${orbsForLevel(player.level + 1)}` : "";
      this.text("growth-text", `Level ${player.level} | ${player.orbs}${goal} orbs`);
    }
    this.text("ammo", magazine.reloading ? "Reloading..." : `Ammo ${magazine.ammo} / ${magazine.size}`);
    for (const { id, slot, ammo } of this.slots) {
      slot.classList.toggle("active", id === sim.weapon);
      this.setText(ammo, String(sim.magazines[id].ammo));
    }
    this.text("power-ups", [
      powerUps.rapidFire > 0 ? `Rapid fire ${Math.ceil(powerUps.rapidFire / 1000)}s` : "",
      powerUps.doubleDamage > 0 ? `Double damage ${Math.ceil(powerUps.doubleDamage / 1000)}s` : ""
    ].filter(Boolean).join("  |  "));
    this.text("timer", formatTime(score.elapsedMs));
    if (isArena) {
      const place = sim.ranking.indexOf(player) + 1;
      this.text("wave", player.isAlive ? `Place ${place} of ${sim.survivors.length}` : "");
    } else this.text(
      "wave",
      sim.breakMs > 0
        ? `Wave ${sim.wave + 1} in ${Math.ceil(sim.breakMs / 1000)}`
        : `Wave ${sim.wave} | ${sim.remaining} left`
    );
    this.bossPanel.hidden = !boss;
    if (boss) this.bossBar.style.transform = `scaleX(${boss.health / boss.maxHealth})`;
    this.text("score", `Score ${score.score}`);
    this.text("best", `Best ${Math.max(score.score, score.highScore)}`);
  }

  /** The ten survivors with the most orbs, and the player when further down. */
  private updateBoard(sim: Simulation, deltaMs: number): void {
    this.boardLeftMs -= deltaMs;
    if (this.boardLeftMs > 0 && this.board.childElementCount > 0) return;
    this.boardLeftMs = 250;
    const { ranking, player } = sim;
    const rows = ranking.map((survivor, i) => ({ survivor, place: i + 1 }));
    const shown = rows.filter(({ survivor, place }) => place <= 10 || survivor === player);
    this.board.replaceChildren(...shown.map(({ survivor, place }) => {
      const row = document.createElement("li");
      row.classList.toggle("me", survivor === player);
      row.classList.toggle("dead", !survivor.isAlive);
      const cell = (text: string, name = "") => {
        const span = document.createElement("span");
        span.className = name;
        span.textContent = text;
        return span;
      };
      row.append(
        cell(place === 1 ? "♛" : String(place), place === 1 ? "crown" : ""),
        cell(survivor.name, "name"),
        cell(survivor.isBot ? "bot" : "", "bot"),
        cell(String(survivor.orbs), "orbs")
      );
      return row;
    }));
  }

  /** Upgrades to choose while the fight goes on. */
  private updateUpgrades(sim: Simulation | null): void {
    const choices = sim?.perkChoices ?? [];
    const key = choices.map((id) => id + sim!.perks[id]).join();
    if (key === this.shownUpgrades) return;
    this.shownUpgrades = key;
    this.upgrades.hidden = choices.length === 0;
    this.upgrades.replaceChildren(...choices.map((id, i) => {
      const button = document.createElement("button");
      button.dataset.action = "upgrade";
      button.dataset.value = id;
      button.tabIndex = -1;
      for (const line of [PERKS[id].name, id === "dash" ? ARENA_DASH_PERK : PERKS[id].description]) {
        const span = document.createElement("span");
        span.textContent = line;
        button.append(span);
      }
      button.firstElementChild?.prepend(keyHint(`${"QEF"[i]}  `));
      return button;
    }));
  }

  /** In Arena the bar fills with the orbs a dash costs, otherwise with time. */
  private updateDash(sim: Simulation): void {
    const { player, dashCost } = sim;
    if (dashCost > 0) {
      const canPay = player.orbs >= dashCost;
      this.dashBar.style.transform = `scaleX(${Math.min(1, player.orbs / dashCost)})`;
      this.text("dash-text", `Dash ${canPay ? "costs" : "needs"} ${dashCost} ${dashCost === 1 ? "orb" : "orbs"}`);
      return;
    }
    this.dashBar.style.transform = `scaleX(${1 - player.dashCooldownMs / sim.dashCooldownTotalMs})`;
    this.text("dash-text", player.dashCooldownMs === 0 ? "Dash ready" : "Dash");
  }

  /** Skips unchanged text, so the browser does no layout work on most frames. */
  private text(id: string, value: string): void {
    this.setText(find(id), value);
  }

  private setText(element: HTMLElement, value: string): void {
    if (element.textContent !== value) element.textContent = value;
  }
}
