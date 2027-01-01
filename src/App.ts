import {
  ARENA, BOSS, CHARACTER_ORDER, LOW_HEALTH, PERK_CHOICES, PICKUPS, STORAGE_KEYS, WEAPON_ORDER,
  type CharacterId, type PerkId, type PickupKind, type WeaponId
} from "./config/gameConfig";
import { Input } from "./Input";
import { RemoteRun } from "./net/RemoteRun";
import { isRude } from "./net/names";
import { cleanName, roomCode } from "./net/protocol";
import { loadHighScore } from "./sim/ScoreSystem";
import { Simulation, type GameEvent } from "./sim/Simulation";
import type { Controls } from "./sim/Survivor";
import { GameUI } from "./ui/GameUI";
import { TouchControls } from "./ui/TouchControls";
import { Sfx, type SoundName } from "./utils/Sfx";
import { readStorage, writeStorage } from "./utils/storage";
import { GameView } from "./view/GameView";
import type { Models } from "./view/models";

/** Online is the Arena mode with other people. */
type MenuMode = "endless" | "arena" | "online";
type State = "menu" | "characters" | "connecting" | "playing" | "paused" | "perks" | "over";

function soundFor(event: GameEvent): SoundName {
  if (event.type === "shoot") return event.weapon;
  if (event.type === "pickup" && event.kind === "nuke") return "nuke";
  if (event.type === "died") return "kill";
  if (event.type === "bossArrived") return "waveStart";
  return event.type;
}

/** Keys for the upgrades offered during a fight, where 1 to 4 already switch weapons. */
const PERK_KEYS = ["KeyQ", "KeyE", "KeyF"];
/** Sounds from further away than this are not heard. */
const HEARING = 1000;
/** Actions that make a sound only for the survivor who did them. */
const PRIVATE_SOUNDS = new Set<GameEvent["type"]>(["switch", "dash", "jump", "land", "reload", "orb", "levelUp", "combo", "pickup"]);

/** Connects input, simulation, view, sound and UI, and runs the main loop. */
export class App {
  state: State = "menu";
  sim: Simulation;
  readonly view: GameView;
  private readonly input: Input;
  private readonly touch = new TouchControls(document.getElementById("hud")!);
  private readonly sfx = new Sfx();
  private readonly ui = new GameUI((action, value) => this.act(action, value));
  private character = CHARACTER_ORDER.find((id) => id === readStorage(STORAGE_KEYS.character)) ?? CHARACTER_ORDER[0];
  /** The connection of an online game. */
  remote: RemoteRun | null = null;
  private mode: MenuMode = "endless";
  /** The online game to join, from an invite link. */
  private invite: string | undefined;
  private lastTime = 0;
  private heartbeatMs = 0;

  constructor(canvas: HTMLCanvasElement, numbersCanvas: HTMLCanvasElement, models: Models) {
    this.view = new GameView(canvas, numbersCanvas, models);
    this.input = new Input(canvas, (step) => {
      if (this.state === "playing") this.run.cycleWeapon(step);
    });
    this.sim = this.newRun();
    this.ui.addCharacters(this.view.takePortraits(this.sim));
    this.chooseCharacter(this.character);
    this.ui.playerName = readStorage(STORAGE_KEYS.name) ?? "";
    this.ui.setMuted(this.sfx.muted);
    this.ui.setMusic(!this.sfx.musicOff);
    const invite = roomCode(new URLSearchParams(window.location.search).get("game"));
    this.openMenu();
    if (invite) {
      this.setInvite(invite);
      this.openCharacters("online");
    }

    window.addEventListener("keydown", (event) => this.onKey(event));
    window.addEventListener("pointerdown", () => this.sfx.unlock());
    // Phones only allow sound once the finger is lifted.
    window.addEventListener("pointerup", () => this.sfx.unlock());
    window.addEventListener("blur", () => this.pause());
    // Switching apps on a phone hides the page without a "blur".
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.pause();
    });
    requestAnimationFrame(this.frame);
  }

  /** What the player's actions go to: the game itself, or the connection to the server. */
  private get run(): Simulation | RemoteRun {
    return this.remote ?? this.sim;
  }

  /** Arena goes on behind the results and, when online, behind the pause screen. */
  private get isLive(): boolean {
    if (this.state === "playing") return true;
    return (this.state === "over" && this.sim.mode === "arena") || (this.state === "paused" && this.remote !== null);
  }

  private newRun(mode = this.mode, withRivals = true): Simulation {
    const isArena = mode !== "endless";
    const bots = isArena && withRivals ? ARENA.bots : 0;
    const sim = new Simulation(this.view.isVisible, Math.random, undefined, isArena ? "arena" : "endless", { bots });
    this.view.reset(sim);
    return sim;
  }

  /** Keeps the game's code in the address, so loading the page again leads back to the same game. */
  private setInvite(code: string | undefined): void {
    this.invite = code;
    const url = new URL(window.location.href);
    if (code) url.searchParams.set("game", code);
    else url.searchParams.delete("game");
    window.history.replaceState(null, "", url);
  }

  private act(action: string, value?: string): void {
    this.sfx.unlock();
    if (this.actInFight(action, value)) return;
    if (action === "sound") this.toggleSound();
    if (action === "music") this.toggleMusic();
    this.sfx.play("click");
    if (action === "start") this.start();
    else if (action === "mode") this.openCharacters(value as MenuMode);
    else if (action === "character") this.chooseCharacter(value as CharacterId);
    else if (action === "resume") this.resume();
    else if (action === "invite") void this.ui.copyInvite(window.location.href);
    else if (action === "menu") this.openMenu();
    else if (action === "perk") this.choosePerk(value as PerkId);
    else if (action === "upgrade") this.upgrade(value as PerkId);
  }

  /** The buttons on a phone's screen that stand for keys. Returns false for other actions. */
  private actInFight(action: string, value?: string): boolean {
    if (!["dash", "jump", "weapon", "pause"].includes(action)) return false;
    if (this.state !== "playing") return true;
    if (action === "dash") this.run.dash(this.moveX, this.moveY);
    if (action === "jump") this.run.jump();
    if (action === "pause") this.pause();
    if (action === "weapon") {
      if (value === this.sim.weapon) this.run.reload();
      else this.run.selectWeapon(value as WeaponId);
    }
    return true;
  }

  private start(): void {
    if (this.mode !== "endless" && isRude(this.ui.playerName)) {
      this.ui.refuseName();
      return;
    }
    const name = cleanName(this.ui.playerName);
    if (this.mode !== "endless") writeStorage(STORAGE_KEYS.name, this.ui.playerName.trim() ? name : "");
    if (this.state === "over" && this.remote) {
      // The game goes on once the server answers.
      this.remote.respawn(name, this.character);
      return;
    }
    if (this.state === "over" && this.sim.mode === "arena") {
      this.sim.enter(this.sim.player);
      this.view.follow(this.sim);
    } else if (this.mode === "online") {
      this.connect(name);
      return;
    } else {
      this.sim = this.newRun();
      if (this.mode === "arena") this.sim.player.name = name;
    }
    this.play();
  }

  private play(): void {
    this.input.clear();
    this.touch.clear();
    this.state = "playing";
    this.ui.show(null);
  }

  private connect(name: string): void {
    this.state = "connecting";
    this.ui.showConnection("Joining the game...", "Cancel");
    const remote = new RemoteRun(name, this.character, this.invite, {
      onReady: () => {
        this.sim = remote.sim;
        this.setInvite(remote.room);
        this.view.reset(this.sim);
        this.play();
      },
      onLost: () => {
        this.state = "connecting";
        this.ui.showConnection("Connection lost. Getting you back into the game...", "Main menu");
      },
      onBack: (isSame) => {
        this.setInvite(remote.room);
        this.view.reset(this.sim);
        this.play();
        if (!isSame) this.ui.announce("You were away too long, so you start again");
        const { player } = this.sim;
        if (player.isAlive) return;
        // Died while away.
        this.state = "over";
        this.ui.showGameOver(this.sim, player.score.finish());
      },
      onEnd: (reason) => {
        this.leave();
        this.state = "connecting";
        this.ui.showConnection(reason, "Main menu");
      }
    });
    this.remote = remote;
  }

  /** Ends the online game, if there is one. */
  private leave(): void {
    this.remote?.close();
    this.remote = null;
  }

  private pause(): void {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.ui.show("pause");
    this.ui.setOnline(this.remote !== null);
  }

  private resume(): void {
    if (this.state === "paused") this.play();
  }

  /** Held keys are kept, so the player can keep running straight after choosing. */
  private choosePerk(id: PerkId | undefined): void {
    if (this.state !== "perks" || !id || !this.sim.choosePerk(id)) return;
    this.state = "playing";
    this.ui.show(null);
  }

  private openMenu(): void {
    this.leave();
    this.setInvite(undefined);
    this.sim = this.newRun("endless");
    this.state = "menu";
    this.ui.setHighScores(loadHighScore("endless"), loadHighScore("arena"));
    this.ui.show("menu");
  }

  private openCharacters(mode: MenuMode): void {
    this.mode = mode;
    this.sim = this.newRun(mode, false);
    this.ui.askName(mode !== "endless");
    this.ui.setInviteNote(mode === "online" && this.invite !== undefined);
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
    // Letters typed as a name are not commands.
    if (event.target instanceof HTMLInputElement) {
      if (event.code === "Enter") {
        // Or the same key press would also press the next screen's button.
        event.preventDefault();
        if (!event.repeat) this.start();
      }
      if (event.code === "Escape") this.openMenu();
      return;
    }
    // Stops a held key from pressing a menu button that appears meanwhile.
    if (event.code === "Space" && (this.state === "playing" || event.repeat)) event.preventDefault();
    if (event.code === "Enter" && event.repeat) event.preventDefault();
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "KeyM") this.toggleSound();
    if (event.code === "KeyN") this.toggleMusic();
    if (event.code === "KeyR" && this.state === "playing") this.run.reload();
    if (this.state === "playing") {
      if (event.code === "Space") this.run.jump();
      if (event.code === "ShiftLeft" || event.code === "ShiftRight") this.run.dash(this.moveX, this.moveY);
      const perk = PERK_KEYS.indexOf(event.code);
      if (perk >= 0 && this.sim.mode === "arena") this.upgrade(this.sim.perkChoices[perk]);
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

  /** Takes an upgrade in the middle of the fight. */
  private upgrade(id: PerkId | undefined): void {
    if (this.state === "playing" && id && this.run.choosePerk(id)) this.sfx.play("click");
  }

  private stepCharacter(step: number): void {
    const count = CHARACTER_ORDER.length;
    this.sfx.play("click");
    this.chooseCharacter(CHARACTER_ORDER[(CHARACTER_ORDER.indexOf(this.character) + step + count) % count]);
  }

  private onDigit(digit: number): void {
    if (this.state === "playing" && digit <= WEAPON_ORDER.length) {
      this.run.selectWeapon(WEAPON_ORDER[digit - 1]);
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

    if (this.isLive) {
      const events = this.run.update(elapsed, this.controls());
      for (const event of events) this.handle(event);
      this.playSounds(events);
      this.ui.update(this.sim, elapsed);
      this.beatHeart(elapsed);
      if (this.state === "over" && this.sim.player.isAlive) {
        // The server has started a new life.
        this.view.follow(this.sim);
        this.play();
      }
    } else if (this.remote && this.state === "connecting") this.remote.update(elapsed, this.controls());
    this.updateMusic();
    const isFrozen = (this.state === "paused" && !this.remote) || this.state === "perks";
    const shot = this.state === "menu" ? "menu" : this.state === "characters" || (this.state === "connecting" && !this.remote?.isLost) ? "character" : "run";
    this.view.render(this.sim, isFrozen ? 0 : elapsed, shot);
  };

  private get moveX(): number {
    return this.input.moveX || this.touch.move.x;
  }

  private get moveY(): number {
    return this.input.moveY || this.touch.move.y;
  }

  private controls(): Controls {
    const { input, touch, moveX, moveY, sim: { player } } = this;
    // Far away, or the step taken in this frame would turn the aim.
    const towards = (x: number, y: number) => ({ x: player.x + x * 10_000, y: player.y + y * 10_000 });
    const ahead = towards(Math.cos(player.angle), Math.sin(player.angle));
    if (this.state !== "playing") return { moveX: 0, moveY: 0, aim: ahead, fire: false };
    if (touch.isActive) {
      // Without the right thumb, look where the player walks.
      const fire = touch.aim.isPushed;
      const aim = fire ? towards(touch.aim.x, touch.aim.y) : moveX || moveY ? towards(moveX, moveY) : ahead;
      return { moveX, moveY, aim, fire };
    }
    const aim = this.view.aimPoint(input.pointerX, input.pointerY);
    return { moveX, moveY, aim: aim ?? { x: player.x + 1, y: player.y }, fire: input.firing };
  }

  /** Each sound plays once per frame, or a nuke would be deafening. Things far away are quieter. */
  private playSounds(events: readonly GameEvent[]): void {
    const { player, survivors } = this.sim;
    const loudest = new Map<SoundName, number>();
    for (const event of events) {
      const by = "by" in event ? event.by : undefined;
      const isMine = by === player.id;
      if (!isMine && PRIVATE_SOUNDS.has(event.type)) continue;
      const place = "zombie" in event ? event.zombie : "x" in event ? event : survivors.find(({ id }) => id === by);
      const distance = isMine || !place ? 0 : Math.hypot(place.x - player.x, place.y - player.y);
      const volume = distance < 300 ? (isMine || !by ? 1 : 0.6) : 0.6 * (1 - (distance - 300) / (HEARING - 300));
      const sound = event.type === "hurt" && !isMine ? "hit" : event.type === "died" && isMine ? "gameOver" : soundFor(event);
      if (volume > 0.02) loudest.set(sound, Math.max(loudest.get(sound) ?? 0, volume));
    }
    for (const [sound, volume] of loudest) this.sfx.play(sound, volume);
  }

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
    const inRun = state === "playing" || state === "paused" || state === "perks";
    const isClose = ({ x, y }: { x: number; y: number }) => Math.hypot(x - sim.player.x, y - sim.player.y) < 800;
    const near = sim.mode === "arena" ? sim.zombies.filter(isClose) : sim.zombies;
    const zombies = inRun ? near.length : 0;
    const hasBoss = near.some(({ kind }) => kind === "boss");
    let intensity: 0 | 1 | 2 | 3 = 0;
    if (inRun) intensity = sim.breakMs > 0 ? 1 : hasBoss || zombies >= 25 ? 3 : 2;
    this.sfx.music?.setMood({ intensity, zombies, quiet: state === "paused" || state === "perks" });
  }

  private announcePickup(kind: PickupKind): void {
    this.ui.announce(PICKUPS[kind].name);
    if (kind === "nuke") this.ui.flashBlast();
  }

  private onDeath(event: Extract<GameEvent, { type: "died" }>): void {
    const { player } = this.sim;
    this.ui.addNews(event.killer ? `${event.killer} defeated ${event.name}` : `The horde got ${event.name}`);
    if (event.killerId === player.id) this.ui.announce(`You defeated ${event.name}`);
    if (event.by !== player.id) return;
    this.state = "over";
    this.ui.setOnline(this.remote !== null);
    this.ui.showGameOver(this.sim, player.score.finish(), event.killer);
  }

  private handle(event: GameEvent): void {
    this.view.handle(event);
    const { player } = this.sim;
    const isMine = "by" in event && event.by === player.id;
    if (event.type === "died") this.onDeath(event);
    if (event.type === "bossArrived") this.ui.announce(`${BOSS.name} is in the city`);
    if (isMine && event.type === "hurt") this.ui.flashHurt(Math.min(1, 0.25 + event.damage / 13));
    if (isMine && event.type === "pickup") this.announcePickup(event.kind);
    if (isMine && event.type === "levelUp") this.ui.announce(`Level ${event.level}`);
    if (isMine && event.type === "combo") this.ui.announce(`${event.count} kill combo!`);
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
