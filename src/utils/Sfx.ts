import { STORAGE_KEYS } from "../config/gameConfig";
import { playGun } from "./gunSounds";
import { Music } from "./Music";
import { readStorage, writeStorage } from "./storage";

export type SoundName =
  | "pistol" | "shotgun" | "smg" | "rifle"
  | "hit" | "kill" | "hurt" | "swing" | "reload" | "switch" | "dash" | "jump" | "land"
  | "pickup" | "nuke" | "waveStart" | "waveCleared"
  | "impact" | "spit" | "charge" | "explosion" | "combo" | "heartbeat" | "gameOver" | "click"
  | "orb" | "levelUp";

/** Sound effects synthesized with Web Audio, so no audio files are needed. */
export class Sfx {
  muted = readStorage(STORAGE_KEYS.muted) === "1";
  musicOff = readStorage(STORAGE_KEYS.musicOff) === "1";
  /** Exists after the first click or key press. */
  music: Music | null = null;
  private context: AudioContext | null = null;
  private output: AudioNode | null = null;
  /** Where the sound being made goes: the output, or something quieter in front of it. */
  private target: AudioNode | null = null;
  private noise: AudioBuffer | null = null;

  /** Browsers only allow sound after a click or key press, so call this from one. */
  unlock(): void {
    try {
      if (!this.context) this.start(new AudioContext());
      if (!document.hidden) void this.context?.resume();
    } catch {
      // The game is playable without sound.
    }
  }

  private start(context: AudioContext): void {
    this.context = context;
    // Evens out the volume when many sounds play at once.
    this.output = context.createDynamicsCompressor();
    this.output.connect(context.destination);
    const music = new Music(context, this.output);
    this.music = music;
    music.setEnabled(!this.muted && !this.musicOff);
    window.setInterval(() => {
      if (context.state === "running") music.schedule(context.currentTime + 0.25);
    }, 60);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) void context.suspend();
      else void context.resume();
    });
  }

  toggleMusic(): void {
    this.musicOff = !this.musicOff;
    writeStorage(STORAGE_KEYS.musicOff, this.musicOff ? "1" : "0");
    this.music?.setEnabled(!this.muted && !this.musicOff);
  }

  toggleMute(): void {
    this.muted = !this.muted;
    this.music?.setEnabled(!this.muted && !this.musicOff);
    writeStorage(STORAGE_KEYS.muted, this.muted ? "1" : "0");
  }

  /** `volume` from 0 to 1 is for sounds further away. */
  play(name: SoundName, volume = 1): void {
    const { context, output } = this;
    if (this.muted || !context || !output) return;
    this.target = output;
    if (volume < 1) {
      const quieter = context.createGain();
      quieter.gain.value = volume;
      quieter.connect(output);
      this.target = quieter;
    }
    switch (name) {
      case "pistol":
      case "shotgun":
      case "smg":
      case "rifle":
        playGun(context, this.target, this.whiteNoise(context), name);
        break;
      case "hit":
        this.tone(context, "triangle", 170, 80, 0.06, 0.12);
        break;
      case "kill":
        this.burst(context, 0.18, 0.14, 700);
        this.tone(context, "sawtooth", 130, 38, 0.24, 0.1);
        break;
      case "hurt":
        // A thud, then a cry.
        this.burst(context, 0.1, 0.3, 380);
        this.tone(context, "sine", 130, 45, 0.14, 0.3);
        this.tone(context, "sawtooth", 260, 90, 0.2, 0.12);
        break;
      case "swing":
        this.burst(context, 0.16, 0.06, 900);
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
      case "jump":
        this.tone(context, "sine", 190, 380, 0.14, 0.1);
        break;
      case "land":
        this.burst(context, 0.08, 0.14, 420);
        break;
      case "pickup":
        this.tone(context, "triangle", 520, 1040, 0.16, 0.14);
        break;
      case "orb":
        // Slightly different each time, because many come in a row.
        this.tone(context, "sine", 760 + Math.random() * 160, 1250, 0.07, 0.07);
        break;
      case "levelUp":
        this.tone(context, "triangle", 330, 990, 0.45, 0.16);
        this.tone(context, "sine", 660, 1980, 0.5, 0.07);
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
      case "combo":
        this.tone(context, "square", 620, 1240, 0.18, 0.06);
        break;
      case "heartbeat":
        this.tone(context, "sine", 75, 45, 0.16, 0.4);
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
    gain.connect(this.target ?? context.destination);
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

  private whiteNoise(context: AudioContext): AudioBuffer {
    if (!this.noise) {
      this.noise = context.createBuffer(1, Math.floor(context.sampleRate * 0.3), context.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    return this.noise;
  }

  private burst(context: AudioContext, seconds: number, volume: number, cutoff: number): void {
    const source = context.createBufferSource();
    source.buffer = this.whiteNoise(context);
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    source.connect(filter).connect(this.envelope(context, volume, seconds));
    source.start();
    source.stop(context.currentTime + seconds);
  }
}
