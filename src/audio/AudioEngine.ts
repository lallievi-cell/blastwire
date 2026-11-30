import * as Tone from 'tone';
import { watchReducedMotion } from '../fx/motion';
import type { WireModuleId } from '../types/game';

type WireCue = WireModuleId | 'pin' | 'unwire' | 'buy';
type BlastVoice = 'mine' | 'barrel' | 'core';

const WIRE_NOTES: Record<WireCue, [string, string?]> = {
  c4: ['C5'],
  arc: ['E5', 'B5'],
  cross: ['C4', 'G4'],
  amp: ['A5', 'D6'],
  prism: ['B5', 'G5'],
  siphon: ['D5', 'A4'],
  pin: ['D4'],
  unwire: ['A3'],
  buy: ['F5', 'C6'],
};

const CHAIN_SCALE = ['C4', 'D4', 'E4', 'G4', 'A4', 'C5', 'D5', 'E5', 'G5', 'A5', 'C6', 'D6'];

const BEAM_NOTES = {
  arc: ['E5', 'B5'],
  prism: ['G5', 'D6', 'A6'],
  cross: ['C4', 'G4'],
  omega: ['C3', 'G3', 'D4'],
};

interface AudioGraph {
  master: Tone.Gain;
  effectsGain: Tone.Gain;
  ambienceGain: Tone.Gain;
  click: Tone.PolySynth;
  blast: Tone.PolySynth<Tone.MembraneSynth>;
  crunch: Tone.NoiseSynth;
  harmonic: Tone.PolySynth;
  chord: Tone.PolySynth;
  droneGain: Tone.Gain;
  droneFilter: Tone.Filter;
}

export class AudioEngine {
  private graph: AudioGraph | null = null;
  private initialization: Promise<void> | null = null;
  private pendingCue: { play: (graph: AudioGraph) => void; until: number } | null = null;
  private effectsVolume = 1;
  private ambienceVolume = 1;
  private tension = 0;
  private appliedTension = -1;
  private readonly motion = watchReducedMotion();

  constructor(private muted = false) {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pendingCue = null;
      this.updateMaster();
    });
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(next: boolean): void {
    this.muted = next;
    if (next) this.pendingCue = null;
    this.updateMaster();
    if (!next) void this.init();
  }

  setVolumes(effects: number, ambience: number): void {
    this.effectsVolume = Number.isFinite(effects) ? Math.max(0, Math.min(1, effects)) : 1;
    this.ambienceVolume = Number.isFinite(ambience) ? Math.max(0, Math.min(1, ambience)) : 1;
    if (this.effectsVolume === 0) this.pendingCue = null;
    this.graph?.effectsGain.gain.rampTo(this.effectsVolume, 0.055);
    this.graph?.ambienceGain.gain.rampTo(this.ambienceVolume, 0.055);
  }

  init(): Promise<void> {
    if (this.muted || (this.graph && Tone.getContext().state === 'running')) {
      return Promise.resolve();
    }
    if (!this.initialization) {
      this.initialization = this.startAudio().finally(() => {
        this.initialization = null;
      });
    }
    return this.initialization;
  }

  private async startAudio(): Promise<void> {
    try {
      await Tone.start();
      if (Tone.getContext().state !== 'running') return;
      this.graph ??= this.createGraph();
      this.updateMaster();
      this.applyTension();
      const pending = this.pendingCue;
      this.pendingCue = null;
      if (pending && performance.now() <= pending.until) this.play(pending.play);
    } catch {
      // Audio can be unavailable, for example while the browser denies autoplay.
      this.pendingCue = null;
    }
  }

  private createGraph(): AudioGraph {
    const master = new Tone.Gain(0);
    const compressor = new Tone.Compressor({
      threshold: -18,
      ratio: 3.5,
      attack: 0.006,
      release: 0.16,
    });
    master.chain(compressor, new Tone.Limiter(-2), Tone.getDestination());
    const effectsGain = new Tone.Gain(this.effectsVolume).connect(master);
    const ambienceGain = new Tone.Gain(this.ambienceVolume).connect(master);

    const click = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.002, decay: 0.047, sustain: 0, release: 0.025 },
    }).connect(effectsGain);
    click.maxPolyphony = 10;
    click.volume.value = -13;

    const blast = new Tone.PolySynth(Tone.MembraneSynth, {
      pitchDecay: 0.065,
      octaves: 4.8,
      oscillator: { type: 'sine' },
      envelope: { attack: 0.003, decay: 0.24, sustain: 0.02, release: 0.14 },
    }).connect(effectsGain);
    blast.maxPolyphony = 5;
    blast.volume.value = -7;

    const noiseFilter = new Tone.Filter(1100, 'bandpass').connect(effectsGain);
    const crunch = new Tone.NoiseSynth({
      noise: { type: 'brown' },
      envelope: { attack: 0.003, decay: 0.11, sustain: 0, release: 0.045 },
    }).connect(noiseFilter);
    crunch.volume.value = -13;

    const harmonic = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.006, decay: 0.115, sustain: 0.02, release: 0.08 },
    }).connect(effectsGain);
    harmonic.maxPolyphony = 16;
    harmonic.volume.value = -17;

    const chord = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'sine' },
      envelope: { attack: 0.014, decay: 0.19, sustain: 0.13, release: 0.34 },
    }).connect(effectsGain);
    chord.maxPolyphony = 14;
    chord.volume.value = -12;

    const droneGain = new Tone.Gain(0).connect(ambienceGain);
    const droneFilter = new Tone.Filter(90, 'lowpass').connect(droneGain);
    const drone = new Tone.Oscillator(55, 'triangle').connect(droneFilter);
    drone.start();

    return {
      master, effectsGain, ambienceGain, click, blast, crunch, harmonic, chord, droneGain, droneFilter,
    };
  }

  private updateMaster(): void {
    this.graph?.master.gain.rampTo(this.muted || document.hidden ? 0 : 0.8, 0.04);
  }

  /** Keeps a low atmospheric layer under armed charges and ducks it for the impact. */
  setTensionLevel(wiredCount: number, isDetonating = false): void {
    this.tension = isDetonating ? 0 : Math.min(6, wiredCount);
    this.applyTension();
  }

  private applyTension(): void {
    if (!this.graph || this.appliedTension === this.tension) return;
    this.appliedTension = this.tension;
    const level = this.tension;
    this.graph.droneGain.gain.rampTo(level ? 0.012 + level * 0.005 : 0, level ? 0.28 : 0.1);
    this.graph.droneFilter.frequency.rampTo(90 + level * 30, 0.28);
  }

  private play(cue: (graph: AudioGraph) => void): void {
    if (this.muted || this.effectsVolume === 0 || document.hidden) return;
    if (!this.graph || Tone.getContext().state !== 'running') {
      // Keep the gesture that unlocked audio responsive without replaying stale actions.
      this.pendingCue = { play: cue, until: performance.now() + 200 };
      void this.init();
      return;
    }
    try {
      cue(this.graph);
    } catch {
      // A suspended or unavailable device must never interrupt the game.
    }
  }

  private vibrate(pattern: number | number[]): void {
    if (this.motion.matches || document.hidden) return;
    navigator.vibrate?.(pattern);
  }

  playReveal(big = false): void {
    this.play(({ click }) => {
      const now = Tone.now();
      click.triggerAttackRelease(big ? 560 : 400, 0.057, now, 0.68);
      if (big) click.triggerAttackRelease(740, 0.07, now + 0.043, 0.63);
    });
  }

  playWire(type: WireCue): void {
    this.vibrate(type === 'unwire' ? 8 : 13);
    this.play(({ click }) => {
      const now = Tone.now();
      const [first, second] = WIRE_NOTES[type];
      click.triggerAttackRelease(first, 0.083, now, 0.82);
      if (second) click.triggerAttackRelease(second, 0.052, now + 0.026, 0.58);
    });
  }

  playCrystal(): void {
    this.play(({ chord }) => chord.triggerAttackRelease(['A5', 'E6'], 0.135, Tone.now(), 0.64));
  }

  playSonar(): void {
    this.play(({ chord }) => {
      const now = Tone.now();
      chord.triggerAttackRelease(['G5', 'D6'], 0.16, now, 0.71);
      chord.triggerAttackRelease('G6', 0.09, now + 0.097, 0.4);
    });
  }

  playBlast(chainIdx: number, heavy = false, voice: BlastVoice = 'mine'): void {
    if (chainIdx === 0 || heavy) this.vibrate(heavy ? [18, 22, 38] : 17);
    this.play(({ blast, crunch, harmonic }) => {
      const now = Tone.now();
      const pitch = Math.min(140, (heavy ? 48 : 60) + chainIdx * 7);
      const root = voice === 'core' ? 35 : voice === 'barrel' ? 44 : pitch;
      blast.triggerAttackRelease(root, heavy ? 0.22 : 0.12, now, heavy ? 0.95 : 0.7);
      crunch.triggerAttackRelease(voice === 'barrel' ? 0.24 : heavy ? 0.13 : 0.07, now, heavy ? 0.82 : 0.53);
      const note = CHAIN_SCALE[Math.min(CHAIN_SCALE.length - 1, Math.max(0, chainIdx))];
      harmonic.triggerAttackRelease(voice === 'core' ? ['C3', 'G3', note] : note, 0.13, now + 0.017, 0.65);
    });
  }

  playBeam(style: keyof typeof BEAM_NOTES): void {
    this.play(({ harmonic }) =>
      harmonic.triggerAttackRelease(BEAM_NOTES[style], 0.095, Tone.now(), 0.47),
    );
  }

  playArmorSlam(): void {
    this.play(({ blast, crunch }) => {
      const now = Tone.now();
      blast.triggerAttackRelease(47, 0.097, now, 0.68);
      crunch.triggerAttackRelease(0.045, now, 0.55);
    });
  }

  playRelicPop(): void {
    this.play(({ click }) => click.triggerAttackRelease('A5', 0.07, Tone.now(), 0.56));
  }

  playDud(): void {
    this.vibrate([26, 33, 34]);
    this.play(({ harmonic, crunch }) => {
      const now = Tone.now();
      harmonic.triggerAttackRelease(['Eb2', 'D2'], 0.205, now, 0.88);
      crunch.triggerAttackRelease(0.11, now, 0.65);
    });
  }

  playWin(): void {
    this.play(({ chord }) => {
      const now = Tone.now();
      chord.triggerAttackRelease(['C4', 'E4', 'G4'], 0.19, now, 0.7);
      chord.triggerAttackRelease(['D4', 'F#4', 'A4'], 0.19, now + 0.12, 0.74);
      chord.triggerAttackRelease(['E4', 'G4', 'B4', 'E5'], 0.38, now + 0.25, 0.82);
    });
  }

  playFail(): void {
    this.play(({ chord }) => {
      const now = Tone.now();
      chord.triggerAttackRelease(['C3', 'Eb3', 'G3'], 0.27, now, 0.66);
      chord.triggerAttackRelease(['B2', 'D3', 'F3'], 0.56, now + 0.22, 0.76);
    });
  }
}
