import { COMBO, STORAGE_KEYS, type GameMode } from "../config/gameConfig";
import { readStorage, writeStorage } from "../utils/storage";

const keyFor = (mode: GameMode) => (mode === "arena" ? STORAGE_KEYS.arenaHighScore : STORAGE_KEYS.highScore);

export function loadHighScore(mode: GameMode = "endless"): number {
  const value = Number(readStorage(keyFor(mode)));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Points in Endless. In Arena the orbs are the score, see Survivor.setOrbs, and kills are only counted. */
export class ScoreSystem {
  score = 0;
  kills = 0;
  elapsedMs = 0;
  highScore: number;
  /** Kills in a row, each soon after the last. */
  combo = 0;
  bestCombo = 0;
  comboLeftMs = 0;

  /** Each mode has its own high score. */
  constructor(private readonly mode: GameMode = "endless") {
    this.highScore = loadHighScore(mode);
  }

  get multiplier(): number {
    return Math.min(COMBO.maxMultiplier, 1 + Math.floor(this.combo / COMBO.step) * COMBO.bonusPerStep);
  }

  addKill(points: number): void {
    this.kills += 1;
    if (this.mode === "arena") return;
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.comboLeftMs = COMBO.windowMs;
    this.score += Math.round(points * this.multiplier);
  }

  tick(deltaMs: number): void {
    this.elapsedMs += deltaMs;
    this.comboLeftMs = Math.max(0, this.comboLeftMs - deltaMs);
    if (this.comboLeftMs === 0) this.combo = 0;
  }

  /** Saves the score if it is a new record, and reports whether it was. */
  finish(): boolean {
    if (this.score <= this.highScore) return false;
    this.highScore = this.score;
    writeStorage(keyFor(this.mode), String(this.score));
    return true;
  }
}
