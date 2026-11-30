import gsap from 'gsap';
import { CHASSIS_BY_ID } from '../data/chassis';
import {
  getActiveSectorSpecialTiles,
  TILE_GUIDE_BY_ID,
  type TileGuideId,
} from '../data/tileGuide';
import { getBastionInterval, getBastionPhase } from '../engine/Bastion';
import { countLiveMines } from '../engine/MinesweeperLogic';
import { watchReducedMotion } from '../fx/motion';
import { TUTORIAL_STEPS } from '../tutorial/scenarios';
import type { GameSnapshot, SalvoBreakdown } from '../types/game';
import { UI_ICONS } from './icons';

export class HudView {
  private avatarEl = document.getElementById('hud-avatar') as HTMLImageElement;
  private sectorBadge = document.getElementById('hud-sector-badge')!;
  private biomeSub = document.getElementById('hud-biome-sub')!;
  private objectiveCard = document.getElementById('hud-objective')!;
  private objectiveTitle = document.getElementById('hud-objective-title')!;
  private objectiveDescription = document.getElementById('hud-objective-description')!;
  private objectiveStatus = document.getElementById('hud-objective-status')!;
  private scoreEl = document.getElementById('hud-score')!;
  private scoreGoal = document.getElementById('hud-score-goal')!;
  private targetEl = document.getElementById('hud-target')!;
  private progressBar = document.getElementById('hud-progress-bar')!;
  private estBar = document.getElementById('hud-est-bar')!;
  private shieldBox = document.getElementById('hud-shield-box')!;
  private shieldsEl = document.getElementById('hud-shields')!;
  private movesBox = document.getElementById('hud-moves-box')!;
  private movesEl = document.getElementById('hud-moves')!;
  private creditsEl = document.getElementById('hud-credits')!;
  private speedBtn = document.getElementById('btn-speed')!;
  private muteBtn = document.getElementById('btn-mute')!;

  private minesLeftEl = document.getElementById('hud-mines-left')!;
  private wiredPill = document.getElementById('hud-wired-pill')!;
  private wiredCountEl = document.getElementById('hud-wired-count')!;
  private anomalyPill = document.getElementById('hud-anomaly-pill')!;
  private tileChipsEl = document.getElementById('hud-tile-chips')!;
  private chainPill = document.getElementById('hud-chain-pill')!;
  private chainText = document.getElementById('hud-chain-text')!;
  private comboCallout = document.getElementById('combo-callout')!;
  private toastBar = document.getElementById('toast-bar')!;
  private toastEl = document.getElementById('toast-msg')!;

  private tutBanner = document.getElementById('tutorial-banner')!;
  private tutBadge = document.getElementById('tut-step-badge')!;
  private tutTitle = document.getElementById('tut-title')!;
  private tutDesc = document.getElementById('tut-desc')!;
  private tutFinishBtn = document.getElementById('btn-tut-finish')!;
  private tutSkipBtn = document.getElementById('btn-tut-skip')!;

  private onOpenTileGuide?: (focusId?: TileGuideId) => void;
  private lastChipsKey = '';
  private displayedScore = 0;
  private scoreTween: gsap.core.Tween | null = null;
  private calloutTimer = 0;
  private toastTimer = 0;
  private readonly reducedMotion = watchReducedMotion();

  constructor(onOpenTileGuide?: (focusId?: TileGuideId) => void) {
    this.onOpenTileGuide = onOpenTileGuide;
  }

  setScoreImmediate(score: number): void {
    this.scoreTween?.kill();
    this.displayedScore = score;
    this.scoreEl.textContent = String(score);
  }

  animateScoreTo(score: number): void {
    if (score === this.displayedScore) return;
    if (this.reducedMotion.matches) {
      this.setScoreImmediate(score);
      return;
    }
    this.scoreTween?.kill();
    const proxy = { val: this.displayedScore };
    this.scoreTween = gsap.to(proxy, {
      val: score,
      duration: 0.35,
      ease: 'power2.out',
      onUpdate: () => {
        this.displayedScore = Math.round(proxy.val);
        this.scoreEl.textContent = String(this.displayedScore);
      },
    });
    gsap.fromTo(
      this.scoreEl,
      { scale: 1.24 },
      { scale: 1, duration: 0.28, ease: 'back.out(2)' },
    );
  }

  render(
    snap: GameSnapshot,
    est: SalvoBreakdown,
    muted: boolean,
    animSpeed: 1 | 2,
    liveScoreOverride?: number,
  ): void {
    document.documentElement.dataset.biome = snap.config.biome;

    if (
      snap.firstClickDone &&
      !this.toastBar.classList.contains('hidden') &&
      (this.toastEl.textContent ?? '').includes('per iniziare')
    ) {
      this.clearToast();
    }

    this.avatarEl.classList.toggle('hidden', !!snap.drill);
    const spec = CHASSIS_BY_ID[snap.chassisId];
    if (spec && this.avatarEl.getAttribute('src') !== spec.portrait) {
      this.avatarEl.src = spec.portrait;
      this.avatarEl.alt = spec.name;
    }

    if (snap.drill) this.sectorBadge.textContent = 'PROVA';
    else if (snap.tutorialMode) this.sectorBadge.textContent = 'GUIDA';
    else this.sectorBadge.textContent = snap.config.isBoss ? `BOSS S${snap.sector}` : `SETTORE ${snap.sector}`;
    this.sectorBadge.classList.toggle('boss', snap.config.isBoss);
    this.sectorBadge.classList.toggle('drill', !!snap.drill);
    this.biomeSub.textContent = snap.drill
      ? snap.config.biomeLabel
      : snap.tutorialMode
        ? 'Campo Prova · 4 passi'
        : `${snap.config.title} · ${snap.config.biomeLabel}`;

    this.renderObjective(snap, est, liveScoreOverride ?? snap.sectorScore);

    this.shieldsEl.textContent = `${snap.shields}/${snap.maxShields}`;
    this.shieldBox.classList.toggle('critical', snap.shields <= 1);
    this.movesEl.textContent = String(snap.moves);
    this.movesBox.classList.toggle('low', snap.moves <= 3);
    this.creditsEl.textContent = String(snap.credits);

    this.speedBtn.textContent = `${animSpeed}×`;
    this.speedBtn.classList.toggle('active', animSpeed === 2);
    this.muteBtn.innerHTML = muted ? UI_ICONS.volumeOff : UI_ICONS.volumeOn;
    this.muteBtn.classList.toggle('active', !muted);

    const liveMines = snap.firstClickDone ? countLiveMines(snap.board) : snap.config.mines;
    const wiredCount = snap.board.flat().filter((c) => c.wire !== null).length;
    this.minesLeftEl.textContent = String(liveMines);
    this.wiredPill.classList.toggle('hidden', wiredCount === 0);
    this.wiredCountEl.textContent = String(wiredCount);

    // The Bastion countdown remains visible while planning.
    this.anomalyPill.classList.remove('boss-alert', 'anomaly-info', 'hidden');
    const interval = getBastionInterval(snap);
    if (!snap.tutorialMode && !snap.objective.complete && interval) {
      const left = interval - snap.movesSinceBastion;
      this.anomalyPill.classList.add('boss-alert');
      this.anomalyPill.textContent = `⌖ Corazza tra ${left}`;
    } else {
      this.anomalyPill.classList.add('hidden');
    }

    // Interactive Clickable Special Tile Chips for this Sector
    if (snap.tutorialMode) {
      this.tileChipsEl.classList.add('hidden');
    } else {
      this.tileChipsEl.classList.remove('hidden');
      const activeIds = getActiveSectorSpecialTiles(snap);
      const chipsKey = `${snap.sector}:${snap.relics.includes('hotspot_master') ? 3 : 2}:${activeIds.join(',')}`;
      if (this.lastChipsKey !== chipsKey) {
        this.lastChipsKey = chipsKey;
        this.tileChipsEl.innerHTML = '';
        for (const id of activeIds) {
          const entry = TILE_GUIDE_BY_ID[id];
          if (!entry) continue;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sector-tile-chip';
          btn.dataset.accent = entry.accent;
          btn.title = `${entry.name} — Tocca per i dettagli`;
          const label =
            id === 'hotspot' && snap.relics.includes('hotspot_master')
              ? '×3 Oro'
              : entry.shortChip;
          btn.textContent = label;
          btn.addEventListener('click', () => this.onOpenTileGuide?.(id));
          this.tileChipsEl.appendChild(btn);
        }
      }
    }

    if (snap.tutorialMode) {
      const tut = TUTORIAL_STEPS[snap.tutorialStep];
      this.tutBanner.classList.remove('hidden');
      if (tut) {
        this.tutBadge.textContent = tut.badge;
        this.tutTitle.textContent = tut.title;
        this.tutDesc.textContent = tut.desc;
        this.tutFinishBtn.classList.toggle('hidden', !tut.finished);
        this.tutSkipBtn.classList.toggle('hidden', Boolean(tut.finished));
      }
    } else {
      this.tutBanner.classList.add('hidden');
    }
  }

  private renderObjective(snap: GameSnapshot, est: SalvoBreakdown, score: number): void {
    const objective = snap.objective;
    const isQuota = objective.kind === 'quota';
    const complete = snap.drill ? snap.drill.outcome === 'passed' : objective.complete;
    const progress = Math.min(objective.required, isQuota ? score : objective.progress);
    const percent = Math.round((progress / Math.max(1, objective.required)) * 100);
    const status = complete
      ? 'Completata'
      : isQuota
        ? ''
        : `${progress} / ${objective.required}`;

    this.objectiveCard.dataset.kind = objective.kind;
    this.objectiveCard.classList.toggle('complete', complete);
    this.objectiveTitle.textContent = snap.drill ? snap.config.title : objective.title;
    this.objectiveDescription.textContent = snap.drill ? snap.config.anomalyText : objective.description;
    const bastion = snap.config.bastionPhases ? getBastionPhase(snap.board) : null;
    if (bastion === 'outer') {
      this.objectiveTitle.textContent = 'Paratia esterna';
      this.objectiveDescription.textContent = 'Apri l’esterna. Solo la stessa catena può raggiungere l’interna in questa salva.';
    } else if (bastion === 'inner') {
      this.objectiveTitle.textContent = 'Paratia interna esposta';
      this.objectiveDescription.textContent = 'Colpisci l’interna. I mirini si chiudono ogni 2 azioni.';
    } else if (bastion === 'cleared') {
      this.objectiveTitle.textContent = 'Il Bastione è caduto';
    } else if (snap.config.bastionPhases && snap.firstClickDone) {
      this.objectiveTitle.textContent = 'Apri il varco';
      this.objectiveDescription.textContent = 'Distruggi le piastre contrassegnate.';
    }
    if (this.objectiveStatus.textContent !== status) this.objectiveStatus.textContent = status;

    if (score === 0) this.setScoreImmediate(0);
    else this.animateScoreTo(score);
    this.scoreGoal.classList.toggle('hidden', !isQuota && !(snap.drill && snap.sectorTarget > 0));
    this.targetEl.textContent = String(snap.sectorTarget);
    this.progressBar.style.width = `${percent}%`;

    const estimate = isQuota && !snap.isDetonating
      ? Math.min(100 - percent, Math.round((est.totalPoints / Math.max(1, objective.required)) * 100))
      : 0;
    this.estBar.style.left = `${percent}%`;
    this.estBar.style.width = `${estimate}%`;
  }

  setLiveChain(visible: boolean, chainCount = 0, mult = 1): void {
    this.chainPill.classList.toggle('hidden', !visible);
    if (visible) {
      this.chainText.textContent = `ESPLOSIONI ${chainCount} · ×${mult.toFixed(2)}`;
      if (!this.reducedMotion.matches) {
        gsap.fromTo(
          this.chainPill,
          { scale: 1.18 },
          { scale: 1, duration: 0.2, ease: 'back.out(2)' },
        );
      }
    }
  }

  showComboCallout(text: string): void {
    this.comboCallout.textContent = text;
    this.comboCallout.classList.add('show');
    if (!this.reducedMotion.matches) {
      gsap.fromTo(
        this.comboCallout,
        { scale: 0.72 },
        { scale: 1, duration: 0.28, ease: 'back.out(2.2)' },
      );
    }
    window.clearTimeout(this.calloutTimer);
    this.calloutTimer = window.setTimeout(() => {
      this.comboCallout.classList.remove('show');
    }, 1350);
  }

  showToast(
    msg: string,
    tone: 'neutral' | 'info' | 'warn' | 'danger' | 'success' = 'neutral',
  ): void {
    this.toastEl.textContent = msg;
    this.toastEl.className = `toast-text ${tone}`;
    this.toastBar.classList.remove('hidden');
    if (!this.reducedMotion.matches) {
      gsap.fromTo(
        this.toastBar,
        { opacity: 0, y: 4 },
        { opacity: 1, y: 0, duration: 0.18, ease: 'power2.out' },
      );
    }
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastBar.classList.add('hidden');
    }, 3200);
  }

  clearToast(): void {
    window.clearTimeout(this.toastTimer);
    this.toastBar.classList.add('hidden');
  }
}
