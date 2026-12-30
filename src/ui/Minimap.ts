import type { Simulation } from "../sim/Simulation";

const WIDTH = 176;
const REDRAW_MS = 90;

/** The whole Arena in a corner of the screen. */
export class Minimap {
  private readonly context: CanvasRenderingContext2D | null;
  private leftMs = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.context = canvas.getContext("2d");
  }

  update(sim: Simulation, deltaMs: number): void {
    this.leftMs -= deltaMs;
    const { context, canvas } = this;
    if (!context || this.leftMs > 0) return;
    this.leftMs = REDRAW_MS;
    const { left, top, right, bottom, roadGapX, roadGapY, obstacles } = sim.map;
    const scale = WIDTH / (right - left);
    const height = Math.round((bottom - top) * scale);
    const ratio = Math.min(2, window.devicePixelRatio);
    if (canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(WIDTH * ratio);
      canvas.height = Math.round(height * ratio);
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const x = (value: number) => (value - left) * scale;
    const y = (value: number) => (value - top) * scale;
    context.clearRect(0, 0, WIDTH, height);
    context.fillStyle = "rgb(22 32 24 / 0.8)";
    context.fillRect(0, 0, WIDTH, height);

    context.fillStyle = "rgb(120 130 135 / 0.35)";
    for (const i of [-1, 0, 1]) {
      context.fillRect(x((left + right) / 2 + i * roadGapX) - 3.5, 0, 7, height);
      context.fillRect(0, y((top + bottom) / 2 + i * roadGapY) - 3.5, WIDTH, 7);
    }
    context.fillStyle = "rgb(200 205 200 / 0.4)";
    for (const o of obstacles) {
      context.fillRect(x(o.x - o.width / 2), y(o.y - o.height / 2), Math.max(1.5, o.width * scale), Math.max(1.5, o.height * scale));
    }

    const dot = (px: number, py: number, radius: number, color: string) => {
      context.fillStyle = color;
      context.beginPath();
      context.arc(x(px), y(py), radius, 0, Math.PI * 2);
      context.fill();
    };
    for (const orb of sim.orbs) dot(orb.x, orb.y, 0.8, "#2fe6b0");
    const { boss, player } = sim;
    if (boss) dot(boss.x, boss.y, 4.5, "#ff7a1f");
    const [leader] = sim.ranking;
    for (const survivor of sim.survivors) {
      if (survivor === player || !survivor.isAlive) continue;
      dot(survivor.x, survivor.y, 1.8 + survivor.size, survivor === leader ? "#ffd75e" : "#ff5a4a");
    }
    if (!player.isAlive) return;
    dot(player.x, player.y, 2.6 + player.size, "#0b120c");
    dot(player.x, player.y, 1.6 + player.size, "#ffffff");
  }
}
