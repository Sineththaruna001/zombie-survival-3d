import {
  ARENA, ARENA_DASH_PERK, BOSS, CHARACTER_ORDER, CHARACTERS, COMBO, LOW_HEALTH, PERKS, WEAPON_ORDER, WEAPONS,
  type CharacterId, type PerkId
} from "../config/gameConfig";
import { levelProgress, orbsForLevel } from "../sim/growth";
import type { Simulation } from "../sim/Simulation";
import { formatTime } from "../utils/format";

export type ScreenName = "menu" | "characters" | "pause" | "perks" | "over";

function find<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}

/** Connects the HTML menus and HUD in index.html to the game. */
export class GameUI {
  private readonly screens = {
    menu: find("menu"),
    characters: find("characters"),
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
  private readonly toast = find("toast");
  private readonly lowHealth = find("low-health");
  private readonly combo = find("combo");
  private readonly comboBar = find("combo-bar");
  private readonly bossPanel = find("boss");
  private readonly bossBar = find("boss-bar");
  private readonly slots = WEAPON_ORDER.map((id, i) => {
    const slot = document.createElement("div");
    const name = document.createElement("span");
    name.textContent = `${i + 1} ${WEAPONS[id].name}`;
    const ammo = document.createElement("span");
    slot.append(name, ammo);
    find("weapons").append(slot);
    return { id, slot, ammo };
  });
  /** False briefly after the perk screen opens, so keys pressed in combat do not pick one. */
  perksReady = false;

  constructor(onAction: (action: string, value?: string) => void) {
    find("boss-name").textContent = BOSS.name;
    document.addEventListener("click", (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>("button[data-action]");
      if (button?.dataset.action) onAction(button.dataset.action, button.dataset.value);
    });
  }

  /** Shows one screen, or only the HUD when given null. */
  show(name: ScreenName | null): void {
    for (const [key, element] of Object.entries(this.screens)) element.hidden = key !== name;
    this.hud.hidden = name === "menu" || name === "characters";
    if (name === "menu") this.lowHealth.hidden = true;
    // Perks are not focused, because Space and Enter could be mid-press.
    if (!name || name === "perks") return;
    const screen = this.screens[name];
    (screen.querySelector<HTMLElement>("[data-first]") ?? screen.querySelector("button"))?.focus();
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
      name.textContent = `${i + 1}. ${CHARACTERS[id].name}`;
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
  showGameOver({ score, wave, mode, player }: Simulation, isRecord: boolean): void {
    find("over-score").textContent = `Score ${score.score}`;
    find("over-stats").textContent = `${mode === "arena" ? `Level ${player.level} | ` : ""}Wave ${wave} | Survived ${formatTime(score.elapsedMs)} | Kills ${score.kills} | Best combo ${score.bestCombo}`;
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

  showPerks({ perks, wave, mode }: Simulation, choices: readonly PerkId[]): void {
    find("perks-title").textContent = `Wave ${wave} cleared`;
    const buttons = choices.map((id, i) => {
      const { name, description, maxRank } = PERKS[id];
      const button = document.createElement("button");
      button.dataset.action = "perk";
      button.dataset.value = id;
      button.disabled = true;
      const lines = [`${i + 1}. ${name}`, mode === "arena" && id === "dash" ? ARENA_DASH_PERK : description, `Rank ${perks[id] + 1} of ${maxRank}`];
      for (const line of lines) {
        const span = document.createElement("span");
        span.textContent = line;
        button.append(span);
      }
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

  flashHurt(): void {
    this.fade(this.hurt, 350, "ease-out");
  }

  private fade(element: HTMLElement, duration: number, easing = "ease-in"): void {
    element.getAnimations().forEach((animation) => animation.cancel());
    element.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing });
  }

  update(sim: Simulation): void {
    const { player, magazine, score, powerUps, boss } = sim;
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
    this.growth.hidden = sim.mode !== "arena";
    if (sim.mode === "arena") {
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
    this.text(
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
