import type { WeaponId } from "../config/gameConfig";

interface Sweep {
  from: number;
  to: number;
  seconds: number;
  volume: number;
  /** Seconds to wait before it starts. */
  delay?: number;
}

/** Plays the shot of one gun. `noise` is a buffer of white noise. */
export function playGun(context: BaseAudioContext, output: AudioNode, noise: AudioBuffer, weapon: WeaponId): void {
  const start = context.currentTime;

  const envelope = ({ seconds, volume, delay = 0 }: Sweep): GainNode => {
    const gain = context.createGain();
    gain.gain.setValueAtTime(volume, start + delay);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + delay + seconds);
    gain.connect(output);
    return gain;
  };
  const sweep = (param: AudioParam, { from, to, seconds, delay = 0 }: Sweep) => {
    param.setValueAtTime(from, start + delay);
    param.exponentialRampToValueAtTime(to, start + delay + seconds);
  };
  const tone = (type: OscillatorType, options: Sweep): OscillatorNode => {
    const oscillator = context.createOscillator();
    oscillator.type = type;
    sweep(oscillator.frequency, options);
    oscillator.connect(envelope(options));
    oscillator.start(start + (options.delay ?? 0));
    oscillator.stop(start + (options.delay ?? 0) + options.seconds);
    return oscillator;
  };
  /** Noise through a filter that moves between two frequencies. */
  const hiss = (type: BiquadFilterType, q: number, options: Sweep) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    sweep(filter.frequency, options);
    source.connect(filter).connect(envelope(options));
    source.start(start + (options.delay ?? 0), Math.random() * noise.duration);
    source.stop(start + (options.delay ?? 0) + options.seconds);
  };
  /** Makes a tone waver, `depth` hertz up and down. */
  const wobble = (oscillator: OscillatorNode, rate: number, depth: number, seconds: number) => {
    const lfo = context.createOscillator();
    lfo.frequency.value = rate;
    const amount = context.createGain();
    amount.gain.value = depth;
    lfo.connect(amount).connect(oscillator.frequency);
    lfo.start(start);
    lfo.stop(start + seconds);
  };
  // No two shots sound exactly the same.
  const pitch = 0.95 + Math.random() * 0.1;

  switch (weapon) {
    case "pistol":
      // Pulsing rings: a falling "pyew" that wavers.
      wobble(tone("square", { from: 1500 * pitch, to: 190, seconds: 0.2, volume: 0.05 }), 38, 110, 0.2);
      tone("sine", { from: 900 * pitch, to: 120, seconds: 0.17, volume: 0.16 });
      break;
    case "shotgun":
      // A gust of cold air, then ice tinkling.
      hiss("bandpass", 0.8, { from: 5200, to: 700, seconds: 0.42, volume: 0.32 });
      tone("sine", { from: 170, to: 45, seconds: 0.18, volume: 0.2 });
      for (let i = 0; i < 6; i++) {
        const note = 2300 + Math.random() * 2900;
        tone("sine", { from: note, to: note * 0.98, seconds: 0.2, volume: 0.035, delay: 0.03 + i * 0.035 });
      }
      break;
    case "smg":
      // A short electric zap, light enough to repeat quickly.
      tone("sawtooth", { from: 2500 * pitch, to: 420, seconds: 0.075, volume: 0.055 });
      tone("triangle", { from: 1250 * pitch, to: 210, seconds: 0.07, volume: 0.1 });
      hiss("highpass", 0.7, { from: 5000, to: 3500, seconds: 0.025, volume: 0.07 });
      break;
    case "rifle":
      // A thunder crack, a mains hum and sparks that die away.
      hiss("lowpass", 0.7, { from: 9000, to: 350, seconds: 0.3, volume: 0.32 });
      tone("sawtooth", { from: 1900 * pitch, to: 60, seconds: 0.22, volume: 0.09 });
      wobble(tone("sawtooth", { from: 110, to: 82, seconds: 0.5, volume: 0.13 }), 57, 60, 0.5);
      for (let i = 0; i < 9; i++) {
        const delay = 0.08 + i * 0.04 + Math.random() * 0.03;
        hiss("highpass", 0.7, { from: 3800, to: 2600, seconds: 0.022, volume: 0.24 * (1 - i / 11), delay });
      }
      break;
  }
}
