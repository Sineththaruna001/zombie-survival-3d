/** What the music should feel like right now. */
export interface Mood {
  /** 0 is only the background, 1 a quiet break, 2 a fight, 3 a hard fight or a boss. */
  intensity: 0 | 1 | 2 | 3;
  /** Zombies alive. More of them groan more often. */
  zombies: number;
  /** Turns everything down, for the pause and upgrade screens. */
  quiet: boolean;
}

type Layer = "pad" | "bass" | "drums" | "lead";

const LEVELS: Record<Layer, [number, number, number, number]> = {
  pad: [0.6, 0.6, 0.35, 0.25],
  bass: [0, 0.25, 0.75, 0.85],
  drums: [0, 0, 0.7, 0.95],
  lead: [0, 0, 0, 0.5]
};
const TEMPO = [84, 84, 104, 122];

/** D minor, B flat, G minor, A: one bar each. Notes are MIDI numbers. */
const CHORDS = [
  { root: 38, notes: [50, 57, 65] },
  { root: 34, notes: [50, 58, 65] },
  { root: 31, notes: [50, 55, 58] },
  { root: 33, notes: [49, 57, 64] }
];
const BASS = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0];
const LEAD = [0, 2, 1, 2, 0, 2, 1, 2, 0, 1, 2, 1, 0, 2, 1, 0];

const frequency = (note: number) => 440 * 2 ** ((note - 69) / 12);

/**
 * Endless music and background sounds made with Web Audio, so there are no files to download.
 * The parts fade in and out with the fight.
 */
export class Music {
  private readonly main: GainNode;
  private readonly layers: Record<Layer, GainNode>;
  private readonly noise: AudioBuffer;
  private mood: Mood = { intensity: 0, zombies: 0, quiet: false };
  private enabled = true;
  private step = 0;
  private nextStep: number;
  private nextGroan: number;

  constructor(private readonly context: BaseAudioContext, output: AudioNode) {
    this.main = context.createGain();
    this.main.gain.value = 0;
    this.main.connect(output);
    const layer = (name: Layer) => {
      const gain = context.createGain();
      gain.gain.value = LEVELS[name][0];
      gain.connect(this.main);
      return gain;
    };
    this.layers = { pad: layer("pad"), bass: layer("bass"), drums: layer("drums"), lead: layer("lead") };

    this.noise = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.startWind();
    this.nextStep = context.currentTime + 0.1;
    this.nextGroan = context.currentTime + 4;
    this.applyLevels();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.applyLevels();
  }

  setMood(mood: Mood): void {
    const { intensity, quiet } = this.mood;
    this.mood = mood;
    if (mood.intensity !== intensity || mood.quiet !== quiet) this.applyLevels();
  }

  /** Queues every note up to `until`. Call it often, with a time slightly ahead. */
  schedule(until: number): void {
    const now = this.context.currentTime;
    // After a long stall, carry on from now and skip what was missed.
    if (this.nextStep < now - 0.5) this.nextStep = now + 0.05;
    while (this.nextStep < until) {
      this.playStep(this.step, this.nextStep);
      this.nextStep += 60 / TEMPO[this.mood.intensity] / 4;
      this.step = (this.step + 1) % (16 * CHORDS.length);
    }
    if (this.nextGroan < until) {
      if (this.mood.zombies > 0 && !this.mood.quiet) this.groan(Math.max(now, this.nextGroan));
      this.nextGroan = until + (2 + Math.random() * 5) / Math.min(3, 1 + this.mood.zombies / 15);
    }
  }

  private applyLevels(): void {
    const now = this.context.currentTime;
    const { intensity, quiet } = this.mood;
    this.main.gain.setTargetAtTime(this.enabled ? (quiet ? 0.25 : 0.8) : 0, now, 0.25);
    for (const name of Object.keys(this.layers) as Layer[]) {
      this.layers[name].gain.setTargetAtTime(LEVELS[name][intensity], now, 0.9);
    }
  }

  private playStep(step: number, at: number): void {
    const { intensity } = this.mood;
    const beat = step % 16;
    const { root, notes } = CHORDS[Math.floor(step / 16)];
    const bar = (60 / TEMPO[intensity]) * 4;
    if (beat === 0) {
      for (const note of notes) {
        for (const detune of [-7, 7]) this.pad(frequency(note), detune, at, bar);
      }
    }
    // Parts that cannot be heard are not created.
    if (intensity >= 1 && BASS[beat] && (intensity > 1 || beat % 8 === 0)) this.bass(frequency(root), at);
    if (intensity >= 2) {
      if (beat % 8 === 0 || (intensity === 3 && beat % 4 === 0)) this.kick(at);
      if (beat === 4 || beat === 12) this.hit(at, 0.16, 0.2, "bandpass", 1700);
      if (beat % 4 === 2 || (intensity === 3 && beat % 2 === 0)) this.hit(at, 0.04, 0.07, "highpass", 7000);
    }
    if (intensity === 3) this.lead(frequency(notes[LEAD[beat]] + 12), at);
  }

  private pad(pitch: number, detune: number, at: number, seconds: number): void {
    const filter = this.filter("lowpass", 620, this.layers.pad);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(0.075, at + seconds * 0.35);
    gain.gain.linearRampToValueAtTime(0.0001, at + seconds * 1.2);
    gain.connect(filter);
    this.tone("sawtooth", pitch, at, seconds * 1.2, gain, detune);
  }

  private bass(pitch: number, at: number): void {
    const gain = this.decay(at, 0.2, 0.24, this.filter("lowpass", 420, this.layers.bass));
    this.tone("sawtooth", pitch, at, 0.24, gain);
    this.tone("sine", pitch, at, 0.24, gain);
  }

  private lead(pitch: number, at: number): void {
    this.tone("triangle", pitch, at, 0.16, this.decay(at, 0.09, 0.16, this.layers.lead));
  }

  private kick(at: number): void {
    const oscillator = this.tone("sine", 130, at, 0.2, this.decay(at, 0.42, 0.2, this.layers.drums));
    oscillator.frequency.exponentialRampToValueAtTime(42, at + 0.12);
  }

  private hit(at: number, seconds: number, volume: number, type: BiquadFilterType, cutoff: number): void {
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    source.connect(this.filter(type, cutoff, this.decay(at, volume, seconds, this.layers.drums)));
    source.start(at, Math.random() * 3);
    source.stop(at + seconds);
  }

  private startWind(): void {
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const gain = this.context.createGain();
    gain.gain.value = 0.05;
    gain.connect(this.main);
    const filter = this.filter("bandpass", 380, gain);
    // Slow waves make the wind rise and fall.
    for (const [rate, depth, target] of [
      [0.07, 160, filter.frequency],
      [0.11, 0.025, gain.gain]
    ] as [number, number, AudioParam][]) {
      const wave = this.context.createOscillator();
      wave.frequency.value = rate;
      const amount = this.context.createGain();
      amount.gain.value = depth;
      wave.connect(amount).connect(target);
      wave.start();
    }
    source.connect(filter);
    source.start();
  }

  private groan(at: number): void {
    const seconds = 0.9 + Math.random() * 0.9;
    const pitch = 65 + Math.random() * 45;
    const pan = this.context.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.main);
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(0.16, at + seconds * 0.3);
    gain.gain.linearRampToValueAtTime(0.0001, at + seconds);
    gain.connect(pan);
    // Two peaks, like the shape of a mouth, turn a buzz into a voice.
    for (const formant of [420, 980]) {
      const filter = this.filter("bandpass", formant, gain);
      filter.Q.value = 5;
      const voice = this.tone("sawtooth", pitch, at, seconds, filter);
      voice.frequency.linearRampToValueAtTime(pitch * 1.25, at + seconds * 0.4);
      voice.frequency.linearRampToValueAtTime(pitch * 0.7, at + seconds);
    }
  }

  private filter(type: BiquadFilterType, cutoff: number, to: AudioNode): BiquadFilterNode {
    const filter = this.context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = cutoff;
    filter.connect(to);
    return filter;
  }

  private decay(at: number, volume: number, seconds: number, to: AudioNode): GainNode {
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + seconds);
    gain.connect(to);
    return gain;
  }

  private tone(
    type: OscillatorType, pitch: number, at: number, seconds: number, to: AudioNode, detune = 0
  ): OscillatorNode {
    const oscillator = this.context.createOscillator();
    oscillator.type = type;
    oscillator.detune.value = detune;
    oscillator.frequency.setValueAtTime(pitch, at);
    oscillator.connect(to);
    oscillator.start(at);
    oscillator.stop(at + seconds);
    return oscillator;
  }
}
