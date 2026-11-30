const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

class MotionPreference extends EventTarget {
  private readonly system = window.matchMedia(REDUCED_MOTION_QUERY);
  private enabled = false;

  constructor() {
    super();
    this.system.addEventListener('change', () => {
      this.syncDocument();
      if (!this.enabled) this.dispatchEvent(new Event('change'));
    });
    this.syncDocument();
  }

  get matches(): boolean {
    return this.enabled || this.system.matches;
  }

  setEnabled(enabled: boolean): void {
    const reducedBefore = this.matches;
    this.enabled = enabled;
    this.syncDocument();
    if (this.matches !== reducedBefore) this.dispatchEvent(new Event('change'));
  }

  private syncDocument(): void {
    if (this.matches) document.documentElement.dataset.reduceMotion = 'true';
    else delete document.documentElement.dataset.reduceMotion;
  }
}

let preference: MotionPreference | undefined;

export function watchReducedMotion(): MotionPreference {
  preference ??= new MotionPreference();
  return preference;
}

export function setReducedMotion(enabled: boolean): void {
  watchReducedMotion().setEnabled(enabled);
}
