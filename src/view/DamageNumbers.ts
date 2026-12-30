import type { Point } from "../sim/geometry";

const LIFE_MS = 750;
/** Hits on one zombie this close together are added up, so a shotgun blast shows one number. */
const MERGE_MS = 140;
const MAX_NUMBERS = 70;

interface DamageNumber {
  zombieId: number;
  x: number;
  y: number;
  damage: number;
  isKill: boolean;
  ageMs: number;
  drift: number;
}

/** A name and health bar above a survivor. */
export interface Label extends Point {
  /** In metres. */
  height: number;
  text: string;
  /** 0 to 1. */
  health: number;
  isLeader: boolean;
}

/** Names, and numbers that rise from zombies when they are hit, drawn on a 2D canvas over the game. */
export class DamageNumbers {
  private numbers: DamageNumber[] = [];
  private readonly context: CanvasRenderingContext2D | null;
  private wasEmpty = true;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext("2d");
  }

  clear(): void {
    this.numbers = [];
  }

  add(zombieId: number, at: Point, damage: number, isKill: boolean): void {
    const recent = this.numbers.find((n) => n.zombieId === zombieId && n.ageMs < MERGE_MS);
    if (recent) {
      recent.damage += damage;
      recent.isKill ||= isKill;
      return;
    }
    const drift = (Math.random() - 0.5) * 34;
    this.numbers.push({ zombieId, x: at.x, y: at.y, damage, isKill, ageMs: 0, drift });
    if (this.numbers.length > MAX_NUMBERS) this.numbers.shift();
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.canvas.width = width * pixelRatio;
    this.canvas.height = height * pixelRatio;
    this.context?.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  update(
    deltaMs: number, toScreen: (x: number, y: number, height: number) => Point, calm: boolean, labels: readonly Label[] = []
  ): void {
    const { context } = this;
    if (!context) return;
    this.numbers = this.numbers.filter((number) => (number.ageMs += deltaMs) < LIFE_MS);
    const isEmpty = this.numbers.length + labels.length === 0;
    if (isEmpty && this.wasEmpty) return;
    this.wasEmpty = isEmpty;
    context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    context.textAlign = "center";
    context.lineJoin = "round";
    context.lineWidth = 4;
    context.strokeStyle = "rgb(0 0 0 / 0.75)";
    for (const { x, y, height, text, health, isLeader } of labels) {
      const at = toScreen(x, y, height);
      context.font = "bold 14px Arial, sans-serif";
      context.fillStyle = isLeader ? "#ffd75e" : "#ffffff";
      const name = isLeader ? `♛ ${text}` : text;
      context.strokeText(name, at.x, at.y - 9);
      context.fillText(name, at.x, at.y - 9);
      context.fillStyle = "rgb(0 0 0 / 0.7)";
      context.fillRect(at.x - 24, at.y - 4, 48, 6);
      context.fillStyle = health > 0.5 ? "#57c25c" : health > 0.25 ? "#e09a2b" : "#e04a38";
      context.fillRect(at.x - 23, at.y - 3, 46 * health, 4);
    }
    for (const { x, y, damage, isKill, ageMs, drift } of this.numbers) {
      const progress = ageMs / LIFE_MS;
      const at = toScreen(x, y, 2);
      const rise = calm ? 0 : 46 * (1 - (1 - progress) ** 2);
      const pop = calm ? 1 : 1 + 0.5 * Math.max(0, 1 - ageMs / 110);
      const size = Math.min(34, 15 + Math.sqrt(damage) * 1.1) * pop;
      context.globalAlpha = Math.min(1, (1 - progress) * 2.2);
      context.font = `bold ${size.toFixed(1)}px Arial, sans-serif`;
      context.fillStyle = isKill ? "#ffb02e" : "#ffffff";
      const text = String(Math.round(damage));
      context.strokeText(text, at.x + drift * progress, at.y - rise);
      context.fillText(text, at.x + drift * progress, at.y - rise);
    }
    context.globalAlpha = 1;
  }
}
