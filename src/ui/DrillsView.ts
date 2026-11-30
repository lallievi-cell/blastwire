import { DRILLS, type DrillDef } from '../data/drills';
import type { GameSnapshot } from '../types/game';
import { MODULE_ICONS } from './icons';

interface DrillCallbacks {
  onStartDrill: (id: string) => void;
  onExitDrill: () => void;
  onRetryDrill: (id: string) => void;
}

const number = new Intl.NumberFormat('it-IT');

export class DrillsView {
  private modal = document.getElementById('modal-drills')!;
  private title = document.getElementById('drills-title')!;
  private summary = document.getElementById('drills-summary')!;
  private selection = document.getElementById('drills-selection')!;
  private choices = document.getElementById('drill-choices')!;
  private result = document.getElementById('drill-result')!;
  private resultDetail = document.getElementById('drill-result-detail')!;
  private resultScore = document.getElementById('drill-result-score')!;
  private recordStat = document.getElementById('drill-record-stat')!;
  private recordLabel = document.getElementById('drill-record-label')!;
  private resultRecord = document.getElementById('drill-result-record')!;
  private resultDetails = document.getElementById('drill-result-details') as HTMLDetailsElement;
  private resultHint = document.getElementById('drill-result-hint')!;
  private retryButton = document.getElementById('btn-retry-drill') as HTMLButtonElement;
  private active = document.getElementById('drill-active')!;
  private remaining = document.getElementById('drill-salvos-left')!;
  private activeDetails = document.getElementById('drill-active-details') as HTMLDetailsElement;
  private activeHint = document.getElementById('drill-active-hint')!;
  private exitButton = document.getElementById('btn-exit-drill') as HTMLButtonElement;
  private records: Record<string, number> = {};
  private activeId: string | undefined;
  private resultId: string | undefined;

  constructor(private readonly callbacks: DrillCallbacks) {
    const exit = () => {
      this.close();
      this.callbacks.onExitDrill();
    };
    document.getElementById('btn-close-drills')!.addEventListener('click', exit);
    document.getElementById('btn-drill-menu')!.addEventListener('click', exit);
    this.exitButton.addEventListener('click', exit);
    document.getElementById('btn-choose-drill')!.addEventListener('click', () => this.showSelection());
    this.retryButton.addEventListener('click', () => {
      if (!this.resultId) return;
      this.close();
      this.activeId = undefined;
      this.callbacks.onRetryDrill(this.resultId);
    });
    this.modal.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      exit();
    });
  }

  open(records: Readonly<Record<string, number>>): void {
    this.records = { ...records };
    this.showSelection();
  }

  close(): void {
    this.modal.classList.add('hidden');
  }

  render(snap: GameSnapshot): void {
    const state = snap.drill;
    const drill = state?.outcome === 'playing' ? DRILLS.find(({ id }) => id === state.id) : undefined;
    this.active.classList.toggle('hidden', !drill);
    if (!state || !drill) {
      this.activeId = undefined;
      return;
    }

    if (this.activeId !== drill.id) {
      this.activeId = drill.id;
      this.activeDetails.open = false;
      this.activeHint.textContent = drill.hint;
    }
    const remaining = Math.max(0, drill.maxSalvos - state.salvosUsed);
    const label = snap.isDetonating
      ? 'Salva in corso'
      : remaining === 1
        ? '1 salva rimasta'
        : `${remaining} salve rimaste`;
    if (this.remaining.textContent !== label) this.remaining.textContent = label;
    this.exitButton.disabled = snap.isDetonating;
  }

  showResult(snap: GameSnapshot, previousBest?: number | null, best?: number | null): void {
    const state = snap.drill;
    const drill = DRILLS.find(({ id }) => id === state?.id);
    if (!state || !drill || state.outcome === 'playing') return;
    const passed = state.outcome === 'passed';
    const record = best ?? this.records[drill.id] ?? (passed ? snap.sectorScore : undefined);
    if (record !== undefined) this.records[drill.id] = record;

    this.resultId = drill.id;
    this.modal.dataset.view = passed ? 'passed' : 'retry';
    this.title.textContent = passed ? 'Prova superata' : 'Obiettivo mancato';
    this.summary.textContent = drill.title;
    this.resultDetail.textContent = this.describeResult(drill, snap, passed);
    this.resultScore.textContent = `${number.format(snap.sectorScore)} pt`;
    this.recordStat.classList.toggle('hidden', record === undefined);
    const newRecord = passed && (previousBest == null || snap.sectorScore > previousBest);
    this.recordLabel.textContent = newRecord ? 'Nuovo record' : 'Record';
    this.resultRecord.textContent = record === undefined ? '' : `${number.format(record)} pt`;
    this.resultDetails.open = false;
    this.resultDetails.classList.toggle('hidden', passed);
    this.resultHint.textContent = drill.hint;
    this.selection.classList.add('hidden');
    this.result.classList.remove('hidden');
    this.modal.classList.remove('hidden');
  }

  private showSelection(): void {
    const wasOpen = !this.modal.classList.contains('hidden');
    const complete = DRILLS.filter((drill) => this.records[drill.id] !== undefined).length;
    this.title.textContent = 'Prove di detonazione';
    this.summary.textContent = `${complete} di ${DRILLS.length} completate`;
    this.modal.dataset.view = 'selection';
    this.result.classList.add('hidden');
    this.selection.classList.remove('hidden');
    this.choices.replaceChildren(...DRILLS.map((drill) => this.makeChoice(drill)));
    this.modal.classList.remove('hidden');
    if (wasOpen) this.choices.querySelector('button')?.focus();
  }

  private makeChoice(drill: DrillDef): HTMLButtonElement {
    const choice = document.createElement('button');
    choice.type = 'button';
    choice.className = 'drill-choice';
    choice.dataset.kind = drill.kind;
    choice.dataset.drill = drill.id;

    const icon = document.createElement('span');
    icon.className = 'drill-choice-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = MODULE_ICONS[drill.requiredBeam ?? 'cross'];
    const title = document.createElement('strong');
    title.className = 'drill-choice-title';
    title.textContent = drill.title;
    const brief = document.createElement('span');
    brief.className = 'drill-choice-brief';
    brief.textContent = drill.brief;
    const limits = document.createElement('span');
    limits.className = 'drill-choice-limit';
    limits.textContent = drill.maxSalvos === 1
      ? '1 salva'
      : `${drill.maxSalvos} salve`;
    const best = this.records[drill.id];
    if (best !== undefined) {
      const record = document.createElement('span');
      record.className = 'drill-choice-record';
      record.textContent = `Record ${number.format(best)} pt`;
      limits.append(record);
    }

    choice.append(icon, title, brief, limits);
    choice.addEventListener('click', () => {
      this.close();
      this.callbacks.onStartDrill(drill.id);
    });
    return choice;
  }

  private describeResult(drill: DrillDef, snap: GameSnapshot, passed: boolean): string {
    if (passed) {
      const used = snap.drill?.salvosUsed ?? 0;
      return used === 1 ? 'Obiettivo completato in una salva.' : `Obiettivo completato in ${used} salve.`;
    }
    if (snap.gameOverReason) return snap.gameOverReason;

    const reasons: string[] = [];
    const { progress, required } = snap.objective;
    if (progress < required) reasons.push(`Avanzamento ${progress} / ${required}.`);
    if (drill.requiredBeam && !snap.drill?.beamMet) {
      const labels = { arc: 'raggio del Fulmine', prism: 'raggio deviato dallo Specchio', cross: 'raggio della Croce' };
      reasons.push(`Serve un ${labels[drill.requiredBeam]}.`);
    }
    if (drill.minScore !== undefined && snap.sectorScore < drill.minScore) {
      reasons.push(`Servono ${number.format(drill.minScore)} punti nella stessa salva.`);
    }
    return reasons.join(' ') || 'Le salve a disposizione sono finite.';
  }
}
