import { STORAGE_KEYS } from "../config/gameConfig";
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

  addKill(points: number): void {
    this.score += points;
    this.kills += 1;
  }

  tick(deltaMs: number): void {
    this.elapsedMs += deltaMs;
  }

  /** Saves the score if it is a new record, and reports whether it was. */
  finish(): boolean {
    if (this.score <= this.highScore) return false;
    this.highScore = this.score;
    writeStorage(STORAGE_KEYS.highScore, String(this.score));
    return true;
  }
}
