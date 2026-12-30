import {
  BOSS, CHARACTER_ORDER, LOW_HEALTH, PERK_CHOICES, PICKUPS, STORAGE_KEYS, WEAPON_ORDER,
  type CharacterId, type GameMode, type PerkId
} from "./config/gameConfig";
import { Input } from "./Input";
import { loadHighScore } from "./sim/ScoreSystem";
import { Simulation, type GameEvent } from "./sim/Simulation";
import { GameUI } from "./ui/GameUI";
import { Sfx, type SoundName } from "./utils/Sfx";
import { readStorage, writeStorage } from "./utils/storage";
import { GameView } from "./view/GameView";
import type { Models } from "./view/models";

type State = "menu" | "characters" | "playing" | "paused" | "perks" | "over";

function soundFor(event: GameEvent): SoundName {
  if (event.type === "shoot") return event.weapon;
  if (event.type === "pickup" && event.kind === "nuke") return "nuke";
  return event.type;
}

/** Connects input, simulation, view, sound and UI, and runs the main loop. */
export class App {
  state: State = "menu";
  sim: Simulation;
  readonly view: GameView;
  private readonly input: Input;
  private readonly sfx = new Sfx();
  private readonly ui = new GameUI((action, value) => this.act(action, value));
  private character = CHARACTER_ORDER.find((id) => id === readStorage(STORAGE_KEYS.character)) ?? CHARACTER_ORDER[0];
  private mode: GameMode = "endless";
  private lastTime = 0;
  private heartbeatMs = 0;

  constructor(canvas: HTMLCanvasElement, numbersCanvas: HTMLCanvasElement, models: Models) {
    this.view = new GameView(canvas, numbersCanvas, models);
    this.input = new Input(canvas, (step) => {
      if (this.state === "playing") this.sim.cycleWeapon(step);
    });
    this.sim = this.newRun();
    this.ui.addCharacters(this.view.takePortraits(this.sim));
    this.chooseCharacter(this.character);
    this.ui.setMuted(this.sfx.muted);
    this.ui.setMusic(!this.sfx.musicOff);
    this.openMenu();

    window.addEventListener("keydown", (event) => this.onKey(event));
    window.addEventListener("pointerdown", () => this.sfx.unlock());
    window.addEventListener("blur", () => this.pause());
    requestAnimationFrame(this.frame);
  }

  private newRun(): Simulation {
    const sim = new Simulation(this.view.isVisible, Math.random, undefined, this.mode);
    this.view.reset(sim);
    return sim;
  }

  private act(action: string, value?: string): void {
    this.sfx.unlock();
    if (action === "sound") this.toggleSound();
    if (action === "music") this.toggleMusic();
    this.sfx.play("click");
    if (action === "start") this.start();
    else if (action === "mode") this.openCharacters(value as GameMode);
    else if (action === "character") this.chooseCharacter(value as CharacterId);
    else if (action === "resume") this.resume();
    else if (action === "menu") this.openMenu();
    else if (action === "perk") this.choosePerk(value as PerkId);
  }

  private start(): void {
    this.sim = this.newRun();
    this.input.clear();
    this.state = "playing";
    this.ui.show(null);
  }

  private pause(): void {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.ui.show("pause");
  }

  private resume(): void {
    if (this.state !== "paused") return;
    this.input.clear();
    this.state = "playing";
    this.ui.show(null);
  }

  /** Held keys are kept, so the player can keep running straight after choosing. */
  private choosePerk(id: PerkId | undefined): void {
    if (this.state !== "perks" || !id || !this.sim.choosePerk(id)) return;
    this.state = "playing";
    this.ui.show(null);
  }

  private openMenu(): void {
    this.sim = this.newRun();
    this.state = "menu";
    this.ui.setHighScores(loadHighScore("endless"), loadHighScore("arena"));
    this.ui.show("menu");
  }

  private openCharacters(mode: GameMode): void {
    this.mode = mode;
    this.state = "characters";
    this.ui.show("characters");
  }

  private chooseCharacter(id: CharacterId): void {
    this.character = id;
    writeStorage(STORAGE_KEYS.character, id);
    this.view.setCharacter(id);
    this.ui.setCharacter(id);
  }

  private toggleSound(): void {
    this.sfx.toggleMute();
    this.ui.setMuted(this.sfx.muted);
  }

  private toggleMusic(): void {
    this.sfx.toggleMusic();
    this.ui.setMusic(!this.sfx.musicOff);
  }

  private onKey(event: KeyboardEvent): void {
    this.sfx.unlock();
    // Stops a held key from pressing a menu button that appears meanwhile.
    if (event.code === "Space" && (this.state === "playing" || event.repeat)) event.preventDefault();
    if (event.code === "Enter" && event.repeat) event.preventDefault();
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "KeyM") this.toggleSound();
    if (event.code === "KeyN") this.toggleMusic();
    if (event.code === "KeyR" && this.state === "playing") this.sim.reload();
    if (this.state === "playing") {
      if (event.code === "Space") this.sim.jump();
      if (event.code === "ShiftLeft" || event.code === "ShiftRight") this.sim.dash(this.input.moveX, this.input.moveY);
    }
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
    if (digit) this.onDigit(Number(digit[1]));
    if (event.code === "KeyP" || event.code === "Escape") {
      if (this.state === "playing") this.pause();
      else this.resume();
    }
    if (this.state === "characters") {
      if (event.code === "Escape") this.openMenu();
      const step = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 }[event.code];
      if (step) this.stepCharacter(step);
    }
  }

  private stepCharacter(step: number): void {
    const count = CHARACTER_ORDER.length;
    this.sfx.play("click");
    this.chooseCharacter(CHARACTER_ORDER[(CHARACTER_ORDER.indexOf(this.character) + step + count) % count]);
  }

  private onDigit(digit: number): void {
    if (this.state === "playing" && digit <= WEAPON_ORDER.length) {
      this.sim.selectWeapon(WEAPON_ORDER[digit - 1]);
    } else if (this.state === "perks" && digit <= PERK_CHOICES && this.ui.perksReady) {
      this.sfx.play("click");
      this.choosePerk(this.sim.perkChoices[digit - 1]);
    } else if (this.state === "characters" && digit <= CHARACTER_ORDER.length) {
      this.sfx.play("click");
      this.chooseCharacter(CHARACTER_ORDER[digit - 1]);
    }
  }

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    // Limit long frames, so a stall cannot jump the game far ahead.
    const elapsed = Math.min(Math.max(0, now - this.lastTime), 50);
    this.lastTime = now;

    if (this.state === "playing") {
      const { input, sim } = this;
      const aim = this.view.aimPoint(input.pointerX, input.pointerY);
      const events = sim.update(elapsed, {
        moveX: input.moveX,
        moveY: input.moveY,
        aim: aim ?? { x: sim.player.x + 1, y: sim.player.y },
        fire: input.firing
      });
      for (const event of events) this.handle(event);
      // Each sound plays once per frame, or a nuke would be deafening.
      for (const sound of new Set(events.map(soundFor))) this.sfx.play(sound);
      this.ui.update(sim);
      this.beatHeart(elapsed);
    }
    this.updateMusic();
    const isFrozen = this.state === "paused" || this.state === "perks";
    const shot = this.state === "menu" ? "menu" : this.state === "characters" ? "character" : "run";
    this.view.render(this.sim, isFrozen ? 0 : elapsed, shot);
  };

  /** A heartbeat while health is low, faster as it gets lower. */
  private beatHeart(elapsed: number): void {
    const { health, maxHealth } = this.sim.player;
    const ratio = health / maxHealth;
    if (health === 0 || ratio > LOW_HEALTH) {
      this.heartbeatMs = 0;
      return;
    }
    this.heartbeatMs -= elapsed;
    if (this.heartbeatMs > 0) return;
    this.heartbeatMs = 500 + (ratio / LOW_HEALTH) * 500;
    this.sfx.play("heartbeat");
  }

  private updateMusic(): void {
    const { sim, state } = this;
    const inRun = state !== "menu" && state !== "characters" && state !== "over";
    const zombies = inRun ? sim.zombies.length : 0;
    let intensity: 0 | 1 | 2 | 3 = 0;
    if (inRun) intensity = sim.breakMs > 0 ? 1 : sim.boss || zombies >= 25 ? 3 : 2;
    this.sfx.music?.setMood({ intensity, zombies, quiet: state === "paused" || state === "perks" });
  }

  private handle(event: GameEvent): void {
    this.view.handle(event);
    if (event.type === "hurt") this.ui.flashHurt();
    if (event.type === "pickup") {
      this.ui.announce(PICKUPS[event.kind].name);
      if (event.kind === "nuke") this.ui.flashBlast();
    }
    if (event.type === "levelUp") this.ui.announce(`Level ${event.level}`);
    if (event.type === "combo") this.ui.announce(`${event.count} kill combo!`);
    if (event.type === "waveStart") {
      this.ui.announce(event.isBoss ? `Wave ${event.wave}: ${BOSS.name}` : `Wave ${event.wave}`);
    }
    if (event.type === "waveCleared") {
      this.ui.announce(`Wave ${event.wave} cleared`);
      // Nothing is left to choose once every perk is at its highest rank.
      if (event.choices.length === 0) return;
      this.state = "perks";
      this.ui.showPerks(this.sim, event.choices);
    }
    if (event.type === "gameOver") {
      this.state = "over";
      this.ui.showGameOver(this.sim, event.isRecord);
    }
  }
}
