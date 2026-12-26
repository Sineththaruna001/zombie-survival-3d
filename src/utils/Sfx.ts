import { STORAGE_KEYS } from "../config/gameConfig";
import { readStorage, writeStorage } from "./storage";

export type SoundName =
  | "pistol" | "shotgun" | "smg" | "rifle"
  | "hit" | "kill" | "hurt" | "reload" | "switch" | "dash"
  | "pickup" | "nuke" | "waveStart" | "waveCleared"
  | "impact" | "spit" | "charge" | "explosion" | "gameOver" | "click";

/** Sound effects synthesized with Web Audio, so no audio files are needed. */
export class Sfx {
  muted = readStorage(STORAGE_KEYS.muted) === "1";
  private context: AudioContext | null = null;
  private noise: AudioBuffer | null = null;

  /** Browsers only allow sound after a click or key press, so call this from one. */
  unlock(): void {
    try {
      this.context ??= new AudioContext();
      void this.context.resume();
    } catch {
      // The game is playable without sound.
    }
  }

  toggleMute(): void {
    this.muted = !this.muted;
    writeStorage(STORAGE_KEYS.muted, this.muted ? "1" : "0");
  }

  play(name: SoundName): void {
    const { context } = this;
    if (this.muted || !context) return;
    switch (name) {
      case "pistol":
        this.burst(context, 0.09, 0.16, 2400);
        this.tone(context, "square", 210, 60, 0.08, 0.06);
        break;
      case "shotgun":
        this.burst(context, 0.24, 0.26, 1500);
        this.tone(context, "square", 140, 40, 0.16, 0.09);
        break;
      case "smg":
        this.burst(context, 0.06, 0.12, 3200);
        this.tone(context, "square", 260, 90, 0.05, 0.04);
        break;
      case "rifle":
        this.burst(context, 0.2, 0.22, 3800);
        this.tone(context, "sawtooth", 420, 50, 0.18, 0.09);
        break;
      case "hit":
        this.tone(context, "triangle", 170, 80, 0.06, 0.12);
        break;
      case "kill":
        this.burst(context, 0.18, 0.14, 700);
        this.tone(context, "sawtooth", 130, 38, 0.24, 0.1);
        break;
      case "hurt":
        this.tone(context, "sawtooth", 260, 90, 0.2, 0.16);
        break;
      case "reload":
        this.tone(context, "square", 520, 780, 0.05, 0.05);
        break;
      case "switch":
        this.tone(context, "square", 320, 420, 0.04, 0.04);
        break;
      case "dash":
        this.burst(context, 0.18, 0.12, 1100);
        break;
      case "pickup":
        this.tone(context, "triangle", 520, 1040, 0.16, 0.14);
        break;
      case "nuke":
        this.burst(context, 0.3, 0.4, 500);
        this.tone(context, "sawtooth", 110, 25, 1, 0.22);
        break;
      case "impact":
        this.tone(context, "square", 900, 300, 0.03, 0.025);
        break;
      case "spit":
        this.tone(context, "sine", 480, 160, 0.14, 0.12);
        break;
      case "charge":
        this.tone(context, "sawtooth", 70, 160, 0.6, 0.2);
        break;
      case "explosion":
        this.burst(context, 0.3, 0.32, 600);
        this.tone(context, "sine", 120, 30, 0.4, 0.25);
        break;
      case "waveStart":
        this.tone(context, "sawtooth", 165, 220, 0.5, 0.08);
        break;
      case "waveCleared":
        this.tone(context, "triangle", 390, 780, 0.35, 0.14);
        break;
      case "gameOver":
        this.tone(context, "sawtooth", 220, 40, 1.1, 0.16);
        break;
      case "click":
        this.tone(context, "square", 440, 660, 0.06, 0.05);
        break;
    }
  }

  private envelope(context: AudioContext, volume: number, seconds: number): GainNode {
    const gain = context.createGain();
    gain.gain.setValueAtTime(volume, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + seconds);
    gain.connect(context.destination);
    return gain;
  }

  private tone(
    context: AudioContext,
    type: OscillatorType,
    from: number,
    to: number,
    seconds: number,
    volume: number
  ): void {
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(to, now + seconds);
    oscillator.connect(this.envelope(context, volume, seconds));
    oscillator.start(now);
    oscillator.stop(now + seconds);
  }

  private burst(context: AudioContext, seconds: number, volume: number, cutoff: number): void {
    if (!this.noise) {
      this.noise = context.createBuffer(1, Math.floor(context.sampleRate * 0.3), context.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    const source = context.createBufferSource();
    source.buffer = this.noise;
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    source.connect(filter).connect(this.envelope(context, volume, seconds));
    source.start();
    source.stop(context.currentTime + seconds);
  }
}
