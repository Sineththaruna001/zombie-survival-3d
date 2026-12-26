import { COMBO, STORAGE_KEYS } from "../config/gameConfig";
import { readStorage, writeStorage } from "../utils/storage";

export function loadHighScore(): number {
  const value = Number(readStorage(STORAGE_KEYS.highScore));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export class ScoreSystem {
  score = 0;
  kills = 0;
  elapsedMs = 0;
  highScore = loadHighScore();
  /** Kills in a row, each soon after the last. */
  combo = 0;
  bestCombo = 0;
  comboLeftMs = 0;

  get multiplier(): number {
    return Math.min(COMBO.maxMultiplier, 1 + Math.floor(this.combo / COMBO.step) * COMBO.bonusPerStep);
  }

  addKill(points: number): void {
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.comboLeftMs = COMBO.windowMs;
    this.score += Math.round(points * this.multiplier);
    this.kills += 1;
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
    writeStorage(STORAGE_KEYS.highScore, String(this.score));
    return true;
  }
}
