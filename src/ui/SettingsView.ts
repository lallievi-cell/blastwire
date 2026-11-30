import type { UserPreferences } from '../engine/Storage';
import { setReducedMotion } from '../fx/motion';

type SettingsPatch = Partial<Omit<UserPreferences, 'chassisId'>>;

export class SettingsView {
  private readonly modal = document.getElementById('modal-settings')!;
  private readonly effects = document.querySelector<HTMLInputElement>('#settings-effects')!;
  private readonly ambience = document.querySelector<HTMLInputElement>('#settings-ambience')!;
  private readonly muted = document.querySelector<HTMLInputElement>('#settings-muted')!;
  private readonly contrast = document.querySelector<HTMLInputElement>('#settings-contrast')!;
  private readonly motion = document.querySelector<HTMLInputElement>('#settings-motion')!;
  private readonly speed = document.getElementById('btn-speed')!;
  private readonly systemContrast = window.matchMedia('(prefers-contrast: more)');

  constructor(prefs: UserPreferences, onPatch: (patch: SettingsPatch) => void) {
    const open = () => this.modal.classList.remove('hidden');
    const close = () => this.modal.classList.add('hidden');
    document.getElementById('btn-settings')!.addEventListener('click', open);
    document.getElementById('btn-start-settings')!.addEventListener('click', open);
    document.getElementById('btn-close-settings')!.addEventListener('click', close);
    this.effects.addEventListener('input', () => onPatch({ effectsVolume: this.effects.valueAsNumber / 100 }));
    this.ambience.addEventListener('input', () => onPatch({ ambienceVolume: this.ambience.valueAsNumber / 100 }));
    this.muted.addEventListener('change', () => onPatch({ muted: this.muted.checked }));
    this.contrast.addEventListener('change', () => onPatch({ highContrast: this.contrast.checked }));
    this.motion.addEventListener('change', () => onPatch({ reduceMotion: this.motion.checked }));
    this.speed.addEventListener('click', () => onPatch({ animSpeed: this.speed.getAttribute('aria-pressed') === 'true' ? 1 : 2 }));
    this.systemContrast.addEventListener('change', () => this.applyContrast());
    this.sync(prefs);
  }

  sync(prefs: UserPreferences): void {
    this.setRangeValue(this.effects, prefs.effectsVolume);
    this.setRangeValue(this.ambience, prefs.ambienceVolume);
    this.muted.checked = prefs.muted;
    this.contrast.checked = prefs.highContrast;
    this.motion.checked = prefs.reduceMotion;
    this.speed.textContent = `${prefs.animSpeed}×`;
    this.speed.setAttribute('aria-pressed', String(prefs.animSpeed === 2));
    this.applyContrast();
    setReducedMotion(prefs.reduceMotion);
  }

  private setRangeValue(input: HTMLInputElement, fraction: number): void {
    const value = String(Math.round(fraction * 100));
    input.value = value;
    input.setAttribute('aria-valuetext', `${value}%`);
    const readout = document.getElementById(`${input.id}-value`)!;
    readout.textContent = `${value}%`;
  }

  private applyContrast(): void {
    document.documentElement.toggleAttribute('data-high-contrast', this.contrast.checked || this.systemContrast.matches);
  }
}
