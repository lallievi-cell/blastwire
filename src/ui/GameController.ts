import { AudioEngine } from '../audio/AudioEngine';
import { inspectBoardCell, type TileInspectResult } from '../data/tileGuide';
import { loadDrillRecords, saveDrillRecords } from '../engine/DrillRecords';
import { readRunLink } from '../engine/RunLink';
import { GameEngine, type ActionFeedback } from '../engine/RunState';
import {
  clearSavedRun,
  loadPreferences,
  loadRecord,
  loadSavedRun,
  savePreferences,
  saveRecord,
  saveRun,
  type UserPreferences,
} from '../engine/Storage';
import { AmbientFx } from '../fx/AmbientFx';
import { FxEngine } from '../fx/FxEngine';
import type { ChassisId, GameSnapshot, RelicId, SalvoBreakdown, ShopUpgradeId, ToolId, WireModuleId } from '../types/game';
import { BoardView } from './BoardView';
import { playDetonationSequence } from './DetonationPlayer';
import { DockView } from './DockView';
import { DrillsView } from './DrillsView';
import { HudView } from './HudView';
import { ModalsView } from './ModalsView';
import { RelicStripView } from './RelicStripView';
import { SettingsView } from './SettingsView';

export class GameController {
  private engine: GameEngine;
  private audio: AudioEngine;
  private ambientFx: AmbientFx;
  private fx: FxEngine;
  private boardView: BoardView;
  private hudView: HudView;
  private dockView: DockView;
  private relicView: RelicStripView;
  private modalsView: ModalsView;
  private drillsView: DrillsView;
  private settingsView: SettingsView;
  private preferences: UserPreferences;
  private drillRecords = loadDrillRecords();

  private hoveredCell: { r: number; c: number } | null = null;
  private tappedInspect: TileInspectResult | null = null;
  private tappedInspectTimer = 0;
  private chainHideTimer = 0;
  private lastEstimate: SalvoBreakdown | null = null;
  private animSpeed: 1 | 2;
  private selectedChassis: ChassisId;
  private checkpoint = loadSavedRun();
  private persistedCheckpoint = this.checkpoint;
  private persistedRunIsActive = false;
  private saveIssue: 'conflict' | 'unavailable' | null = null;

  constructor() {
    const prefs = loadPreferences();
    const linkedRun = readRunLink(window.location.href);
    this.preferences = prefs;
    this.animSpeed = prefs.animSpeed;
    this.selectedChassis = linkedRun?.chassisId ?? prefs.chassisId;

    this.engine = new GameEngine(undefined, this.selectedChassis);
    this.audio = new AudioEngine(prefs.muted);
    this.audio.setVolumes(prefs.effectsVolume, prefs.ambienceVolume);
    this.settingsView = new SettingsView(prefs, (patch) => this.updatePreferences(patch));
    this.ambientFx = new AmbientFx(
      document.getElementById('ambient-canvas') as HTMLCanvasElement,
    );

    this.hudView = new HudView((focusId) => {
      this.modalsView.openTileGuide(this.engine.getSnapshot(), focusId);
    });
    this.relicView = new RelicStripView(
      document.getElementById('relics-card')!,
      document.getElementById('relics-container')!,
      document.getElementById('relic-count-tag')!,
      document.getElementById('relic-tooltip')!,
      document.getElementById('rt-name')!,
      document.getElementById('rt-desc')!,
    );

    this.boardView = new BoardView(
      document.getElementById('grid-container')!,
      document.getElementById('board-wrapper')!,
      {
        onCellAction: (r, c, isSec) => this.handleCellAction(r, c, isSec),
        onHoverChange: (cell) => {
          this.hoveredCell = cell;
          this.fx?.invalidatePreviews();
          const snap = this.engine.getSnapshot();
          if (!snap.isDetonating && this.lastEstimate) {
            this.dockView.render(
              snap,
              this.lastEstimate,
              this.resolveInspectedTile(snap),
            );
          }
        },
      },
    );

    this.fx = new FxEngine(
      document.getElementById('fx-canvas') as HTMLCanvasElement,
      document.getElementById('board-wrapper')!,
      document.getElementById('board-flash')!,
      document.getElementById('grid-container')!,
      () => this.engine.getSnapshot(),
      () => this.hoveredCell,
    );

    this.dockView = new DockView(
      (tool) => this.selectTool(tool),
      () => void this.triggerDetonation(),
      () => this.handleUndoWire(),
      () => this.handleReverseWires(),
      () => this.handleDisarmAll(),
      (idx) => this.handleNudgeWire(idx),
      () => this.handleExtractNow(),
    );

    this.drillsView = new DrillsView({
      onStartDrill: (id) => this.startDrill(id),
      onRetryDrill: (id) => this.startDrill(id),
      onExitDrill: () => this.returnFromDrills(),
    });

    this.modalsView = new ModalsView(
      {
        onSelectChassis: (id) => {
          this.selectedChassis = id;
          this.updatePreferences({ chassisId: id });
        },
        onStartGame: (seed) => {
          void this.audio.init();
          this.clearTappedInspect(true);
          this.engine.startNewRun(seed, this.selectedChassis);
          this.persistedRunIsActive = false;
          this.saveIssue = null;
          this.saveCheckpoint();
          this.hudView.setScoreImmediate(0);
          this.renderAll(true);
          this.hudView.showToast('Tocca una casella qualsiasi per iniziare!', 'info');
        },
        onResumeRun: () => this.resumeCheckpoint(),
        onOpenDrills: () => this.drillsView.open(this.drillRecords),
        onOpenMenu: () => {
          if (this.engine.getSnapshot().isDetonating) return;
          this.saveCheckpoint();
          this.returnFromDrills();
        },
        onStartTutorial: () => {
          void this.audio.init();
          this.clearTappedInspect(true);
          this.hudView.clearToast();
          this.engine.startTutorial();
          this.hudView.setScoreImmediate(0);
          this.renderAll(true);
        },
        onOpenTileGuideFromHelp: () => {
          this.modalsView.openTileGuide(this.engine.getSnapshot());
        },
        onDraftRelic: (id) => this.handleDraftRelic(id),
        onSkipRelic: () => this.handleSkipRelic(),
        onRerollRelics: () => this.handleRerollRelics(),
        onBuyModuleLevel: (id) => this.handleBuyModuleLevel(id),
        onBuyUpgrade: (id) => this.handleBuyUpgrade(id),
        onSelectRoute: (routeId) => this.handleSelectRoute(routeId),
        onNextSector: () => {
          this.clearTappedInspect(true);
          this.engine.advanceToNextSector();
          this.saveCheckpoint();
          this.hudView.setScoreImmediate(0);
          this.renderAll(true);
          const snap = this.engine.getSnapshot();
          this.hudView.showToast(
            `Settore ${snap.sector}: ${snap.config.title}!`,
            snap.config.isBoss ? 'warn' : 'info',
          );
        },
        onContinueEndless: () => {
          this.engine.openShop();
          this.saveCheckpoint();
          this.modalsView.renderShop(this.engine.getSnapshot(), true);
        },
        onRestart: () => {
          this.modalsView.showStartModal();
        },
      },
      this.selectedChassis,
      linkedRun?.seed,
    );

    this.bindGlobalControls();
    this.modalsView.updateRecord(loadRecord());
    this.modalsView.showResumeOption(this.checkpoint?.snapshot.sector ?? null);
    this.renderAll(true);
  }

  private updatePreferences(patch: Partial<UserPreferences>): void {
    this.preferences = { ...this.preferences, ...patch };
    savePreferences(this.preferences);
    this.animSpeed = this.preferences.animSpeed;
    if (patch.muted !== undefined) this.audio.setMuted(this.preferences.muted);
    if (patch.effectsVolume !== undefined || patch.ambienceVolume !== undefined) {
      this.audio.setVolumes(this.preferences.effectsVolume, this.preferences.ambienceVolume);
    }
    this.settingsView.sync(this.preferences);
    if (patch.highContrast !== undefined) this.fx.invalidatePreviews();
    if (patch.muted !== undefined || patch.animSpeed !== undefined) this.renderAll();
  }

  private startDrill(id: string): void {
    if (this.engine.getSnapshot().isDetonating || !this.engine.startDrill(id)) return;
    void this.audio.init();
    this.clearTappedInspect(true);
    this.hudView.clearToast();
    this.hoveredCell = null;
    this.hudView.setScoreImmediate(0);
    this.renderAll(true);
  }

  private returnFromDrills(): void {
    const snap = this.engine.getSnapshot();
    if (snap.isDetonating) return;
    if (snap.drill || snap.tutorialMode) {
      this.engine = new GameEngine(undefined, this.selectedChassis);
      this.clearTappedInspect(true);
      this.hudView.clearToast();
      this.hoveredCell = null;
      this.hudView.setScoreImmediate(0);
      this.renderAll(true);
    }
    this.modalsView.showStartModal();
  }

  private showDrillResult(snap: GameSnapshot): void {
    const attempt = snap.drill;
    if (!attempt || attempt.outcome === 'playing') return;
    if (attempt.outcome === 'passed') {
      const stored = loadDrillRecords();
      for (const [id, score] of Object.entries(stored)) {
        this.drillRecords[id] = Math.max(this.drillRecords[id] ?? 0, score);
      }
    }
    const previous = this.drillRecords[attempt.id];
    if (attempt.outcome === 'passed') {
      this.drillRecords[attempt.id] = Math.max(this.drillRecords[attempt.id] ?? 0, snap.sectorScore);
      saveDrillRecords(this.drillRecords);
      this.audio.playWin();
    } else {
      this.audio.playFail();
    }
    this.drillsView.showResult(snap, previous, this.drillRecords[attempt.id]);
  }

  private saveCheckpoint(): void {
    const checkpoint = this.engine.exportRun();
    if (!checkpoint) return;
    if (checkpoint.snapshot.sector !== this.checkpoint?.snapshot.sector) {
      this.modalsView.showResumeOption(checkpoint.snapshot.sector);
    }
    this.checkpoint = checkpoint;
    const result = saveRun(checkpoint, this.persistedCheckpoint);
    if (result === 'saved') {
      this.persistedCheckpoint = checkpoint;
      this.persistedRunIsActive = true;
      this.saveIssue = null;
      return;
    }
    if (this.saveIssue === result || checkpoint.snapshot.shopOpen || checkpoint.snapshot.victoryPending) return;
    this.saveIssue = result;
    queueMicrotask(() => this.hudView.showToast(
      result === 'conflict'
        ? 'Un’altra scheda ha aggiornato il salvataggio. Questa partita resta nella scheda corrente.'
        : 'Salvataggio non disponibile. Tieni aperta questa scheda per continuare.',
      'warn',
    ));
  }

  private resumeCheckpoint(): boolean {
    if (!this.checkpoint) return false;
    if (this.checkpoint === this.persistedCheckpoint) this.persistedRunIsActive = true;
    if (!this.engine.restoreRun(this.checkpoint)) {
      this.discardCheckpoint();
      return false;
    }

    void this.audio.init();
    this.clearTappedInspect(true);
    this.hudView.clearToast();
    this.hoveredCell = null;
    this.modalsView.hideStartModal();
    const snap = this.engine.getSnapshot();
    this.hudView.setScoreImmediate(snap.sectorScore);
    this.renderAll(true);
    if (snap.shopOpen) {
      this.modalsView.renderShop(snap, true);
    } else if (snap.victoryPending) {
      this.modalsView.showVictory(snap);
    } else {
      this.boardView.focusCurrentCell();
      this.hudView.showToast(`Partita ripresa al settore ${snap.sector}.`, 'info');
    }
    return true;
  }

  private discardCheckpoint(): void {
    if (this.persistedRunIsActive) clearSavedRun(this.persistedCheckpoint);
    this.checkpoint = loadSavedRun();
    this.persistedCheckpoint = this.checkpoint;
    this.persistedRunIsActive = false;
    this.saveIssue = null;
    this.modalsView.showResumeOption(this.checkpoint?.snapshot.sector ?? null);
  }

  private bindGlobalControls(): void {
    document.getElementById('btn-mute')!.addEventListener('click', () => {
      this.updatePreferences({ muted: !this.audio.isMuted() });
    });

    document.getElementById('btn-help')!.addEventListener('click', () => {
      this.modalsView.openHelp();
    });

    document.getElementById('btn-tile-guide')!.addEventListener('click', () => {
      this.modalsView.openTileGuide(this.engine.getSnapshot());
    });

    document.getElementById('btn-tut-skip')!.addEventListener('click', () => {
      this.exitTutorialToRun();
    });
    document.getElementById('btn-tut-finish')!.addEventListener('click', () => {
      this.exitTutorialToRun();
    });

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || this.modalsView.isAnyModalOpen()) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable]')) return;

      const k = e.key.toLowerCase();
      if (k === 'q') this.selectTool('dig');
      else if (k === 'f') this.selectTool('pin');
      else if (k === '1') this.selectTool('c4');
      else if (k === '2') this.selectTool('arc');
      else if (k === '3') this.selectTool('cross');
      else if (k === '4') this.selectTool('amp');
      else if (k === '5') this.selectTool('prism');
      else if (k === '6') this.selectTool('siphon');
      else if (k === '7') this.selectTool('sonar');
      else if (k === 'z') this.handleUndoWire();
      else if (k === 'r') this.handleReverseWires();
      else if (e.code === 'Space') {
        if (target?.closest('button, [role="button"], a[href]')) return;
        e.preventDefault();
        if (!e.repeat) void this.triggerDetonation();
      }
    });
  }

  private exitTutorialToRun(): void {
    if (this.resumeCheckpoint()) return;
    this.engine.startNewRun(undefined, this.selectedChassis);
    this.saveCheckpoint();
    this.hudView.setScoreImmediate(0);
    this.renderAll(true);
    this.hudView.showToast('Settore 1 pronto! Tocca una casella per iniziare.', 'info');
  }

  private clearTappedInspect(resetFx = false): void {
    window.clearTimeout(this.tappedInspectTimer);
    this.tappedInspect = null;
    if (resetFx) {
      window.clearTimeout(this.chainHideTimer);
      this.hudView.setLiveChain(false);
      this.fx.clearEffects();
    }
  }

  private resolveInspectedTile(snap: GameSnapshot): TileInspectResult | null {
    if (this.hoveredCell) {
      const hovInfo = inspectBoardCell(snap, this.hoveredCell.r, this.hoveredCell.c);
      if (hovInfo) return hovInfo;
    }
    return this.tappedInspect;
  }

  private selectTool(tool: ToolId): void {
    void this.audio.init();
    this.clearTappedInspect();
    this.engine.setTool(tool);
    this.renderAll();
  }

  private handleCellAction(r: number, c: number, isSecondary: boolean): void {
    const preSnap = this.engine.getSnapshot();
    if (preSnap.isGameOver || preSnap.isDetonating || preSnap.shopOpen || preSnap.victoryPending) return;
    if (preSnap.drill && preSnap.drill.outcome !== 'playing') return;
    void this.audio.init();
    const preCell = preSnap.board[r]?.[c];

    if (preCell?.barrel) {
      this.fx.highlightBarrelZone(r, c, 2500);
    }

    const fb = this.engine.handleCellAction(r, c, isSecondary);

    const postSnap = this.engine.getSnapshot();
    if (!fb.ok && preCell && (preCell.barrel || preCell.wall || preCell.armored || preCell.scrambled)) {
      this.tappedInspect = inspectBoardCell(postSnap, r, c);
      window.clearTimeout(this.tappedInspectTimer);
      this.tappedInspectTimer = window.setTimeout(() => {
        this.tappedInspect = null;
        const cur = this.engine.getSnapshot();
        this.dockView.render(cur, this.engine.getSalvoEstimate(), this.resolveInspectedTile(cur));
      }, 3600);
      this.processFeedback({ ...fb, toast: undefined });
    } else {
      this.clearTappedInspect();
      this.processFeedback(fb);
    }

    this.renderAll();

    if (postSnap.drill?.outcome === 'retry') {
      this.showDrillResult(postSnap);
    } else if (postSnap.isGameOver) {
      this.onGameOver();
    } else if (fb.ok) {
      this.saveCheckpoint();
    }
  }

  private handleUndoWire(): void {
    void this.audio.init();
    const fb = this.engine.undoLastWire();
    if (fb.ok) this.saveCheckpoint();
    this.processFeedback(fb);
    this.renderAll();
  }

  private handleNudgeWire(idx: number): void {
    void this.audio.init();
    const fb = this.engine.nudgeWireStep(idx);
    if (fb.ok) this.saveCheckpoint();
    this.processFeedback(fb);
    this.renderAll();
  }

  private handleReverseWires(): void {
    void this.audio.init();
    const fb = this.engine.reverseWireOrder();
    if (fb.ok) this.saveCheckpoint();
    this.processFeedback(fb);
    this.renderAll();
  }

  private handleDisarmAll(): void {
    void this.audio.init();
    const fb = this.engine.disarmAllWires();
    if (fb.ok) this.saveCheckpoint();
    this.processFeedback(fb);
    this.renderAll();
  }

  private handleExtractNow(): void {
    void this.audio.init();
    const res = this.engine.extractFromSector();
    if (!res) return;
    const snap = this.engine.getSnapshot();
    this.audio.playWin();
    const rec = saveRecord(
      snap.sector,
      snap.totalScore,
      snap.maxChain,
      res.campaignVictory,
    );
    this.modalsView.updateRecord(rec);
    this.saveCheckpoint();
    this.renderAll();

    if (res.campaignVictory) {
      this.modalsView.showVictory(snap);
    } else {
      this.modalsView.renderShop(snap, true);
    }
  }

  private processFeedback(fb: ActionFeedback): void {
    if (fb.toast) {
      this.hudView.showToast(fb.toast, fb.toastTone ?? 'neutral');
    }
    if (fb.triggeredRelic) {
      this.relicView.triggerPop(fb.triggeredRelic.id, fb.triggeredRelic.label);
    }
    if (fb.popups) {
      for (const p of fb.popups) {
        this.fx.spawnPopup(p.r, p.c, p.text, p.color, Boolean(p.big));
      }
    }
    if (fb.hitMine && !fb.hitMine.autoWired) {
      this.fx.spawnExplosion(fb.hitMine.r, fb.hitMine.c, '#ff5430', 1.3);
      this.fx.flashBoard('rgba(255, 84, 48, 0.28)');
      this.fx.shakeBoard(10);
    }
    if (fb.sonarHit) {
      this.fx.spawnExplosion(fb.sonarHit.r, fb.sonarHit.c, '#3ee07f', 1.25);
    }
    if (fb.bastionArmored && fb.bastionArmored.length > 0) {
      this.audio.playArmorSlam();
      this.fx.shakeBoard(5);
      requestAnimationFrame(() => {
        this.boardView.pulseArmorSlam(fb.bastionArmored!);
      });
    }

    switch (fb.sfx) {
      case 'reveal':
        this.audio.playReveal(false);
        break;
      case 'reveal_big':
        this.audio.playReveal(true);
        break;
      case 'wire':
        this.audio.playWire((fb.sfxParam as WireModuleId) ?? 'c4');
        break;
      case 'unwire':
        this.audio.playWire('unwire');
        break;
      case 'pin':
        this.audio.playWire('pin');
        break;
      case 'sonar':
        this.audio.playSonar();
        break;
      case 'crystal':
        this.audio.playCrystal();
        break;
      case 'dud':
        this.audio.playDud();
        break;
      case 'buy':
        this.audio.playWire('buy');
        break;
    }
  }

  private async triggerDetonation(): Promise<void> {
    void this.audio.init();
    const preSnap = this.engine.getSnapshot();
    const est = this.engine.getSalvoEstimate();
    const resolution = this.engine.beginDetonation();
    if (!resolution) return;

    window.clearTimeout(this.chainHideTimer);
    this.hoveredCell = null;
    this.renderAll();

    try {
      await playDetonationSequence(
        preSnap,
        resolution,
        est,
        this.animSpeed,
        this.audio,
        this.fx,
        this.boardView,
        this.hudView,
        this.relicView,
      );
    } catch (error) {
      console.warn('La riproduzione della detonazione è stata interrotta.', error);
    }

    const outcome = this.engine.commitDetonation(resolution);
    if (outcome.autoExtract && !outcome.campaignVictory) this.engine.openShop();
    if (!outcome.gameOver) this.saveCheckpoint();
    this.renderAll();
    if (outcome.bastionFeedback) this.processFeedback(outcome.bastionFeedback);

    if (resolution.numberDrops.length > 0) {
      this.boardView.pulseDroppedNumbers(resolution.numberDrops);
    }

    this.chainHideTimer = window.setTimeout(() => this.hudView.setLiveChain(false), 1100);

    const snap = this.engine.getSnapshot();
    if (snap.drill) {
      this.showDrillResult(snap);
      return;
    }

    if (outcome.tutorialDone) {
      this.audio.playWin();
      return;
    }

    const waitingRelay = resolution.events.find((event) =>
      event.kind === 'relay_wait' && !snap.board[event.r][event.c].relayActivated);
    if (outcome.totalClearBonus > 0) {
      this.hudView.showToast(
        `CAMPO PULITO! Tutte le mine distrutte (+${outcome.totalClearBonus} PT)!`,
        'success',
      );
    } else if (outcome.justUnlockedExtract && !outcome.autoExtract) {
      this.audio.playWin();
      this.hudView.showToast(
        'Missione completata. Estrai per tornare all’Arsenale o resta per il bonus punti.',
        'success',
      );
    } else if (!outcome.bastionFeedback?.toast && resolution.events.some((event) => event.kind === 'bastion_guard') && !snap.objective.complete) {
      this.hudView.showToast('Paratia interna protetta. Apri prima l’esterna.', 'warn');
    } else if (waitingRelay?.kind === 'relay_wait') {
      const first = String.fromCharCode(64 + waitingRelay.first);
      this.hudView.showToast(`Ordine dei relè: ${first} doveva attivarsi prima. Il prossimo colpo può riattivare la sequenza.`, 'warn');
    } else if (resolution.salvoPoints > 0 && !outcome.bastionFeedback?.toast) {
      this.hudView.showToast(
        `BOOM! ${resolution.chainCount} esplosioni per +${resolution.salvoPoints} PT!`,
        'warn',
      );
    }

    if (outcome.gameOver) {
      this.onGameOver();
      return;
    }

    if (outcome.autoExtract) {
      this.audio.playWin();
      const rec = saveRecord(
        snap.sector,
        snap.totalScore,
        snap.maxChain,
        outcome.campaignVictory,
      );
      this.modalsView.updateRecord(rec);

      window.setTimeout(() => {
        if (outcome.campaignVictory) {
          this.modalsView.showVictory(snap);
        } else {
          this.modalsView.renderShop(snap, true);
        }
      }, 520);
    }
  }

  private onGameOver(): void {
    this.discardCheckpoint();
    const snap = this.engine.getSnapshot();
    this.audio.playFail();
    const rec = saveRecord(snap.sector, snap.totalScore, snap.maxChain, false);
    this.modalsView.updateRecord(rec);
    window.setTimeout(() => {
      this.modalsView.showGameOver(this.engine.getSnapshot());
    }, 360);
  }

  private handleDraftRelic(id: RelicId): void {
    if (!this.engine.draftRelic(id)) return;
    this.saveCheckpoint();
    this.audio.playWire('amp');
    this.renderAll();
    this.modalsView.renderShop(this.engine.getSnapshot());
  }

  private handleSkipRelic(): void {
    if (!this.engine.skipRelicDraft()) return;
    this.saveCheckpoint();
    this.audio.playWire('buy');
    this.renderAll();
    this.modalsView.renderShop(this.engine.getSnapshot());
  }

  private handleRerollRelics(): void {
    if (!this.engine.rerollShopRelics()) return;
    this.saveCheckpoint();
    this.audio.playWire('arc');
    this.renderAll();
    this.modalsView.renderShop(this.engine.getSnapshot());
  }

  private handleBuyModuleLevel(id: WireModuleId): void {
    if (!this.engine.buyModuleLevelUp(id)) return;
    this.saveCheckpoint();
    this.audio.playWire('amp');
    this.renderAll();
    this.modalsView.renderShop(this.engine.getSnapshot());
  }

  private handleBuyUpgrade(id: ShopUpgradeId): void {
    if (!this.engine.buyUpgrade(id)) return;
    this.saveCheckpoint();
    this.audio.playWire('buy');
    this.renderAll();
    this.modalsView.renderShop(this.engine.getSnapshot());
  }

  private handleSelectRoute(routeId: string): void {
    if (!this.engine.selectRoute(routeId)) return;
    this.saveCheckpoint();
    this.audio.playWire('pin');
    this.modalsView.renderShop(this.engine.getSnapshot());
  }

  private renderAll(forceFxLayout = false): void {
    const snap = this.engine.getSnapshot();
    const est = this.engine.getSalvoEstimate();
    this.lastEstimate = est;

    this.ambientFx.setBiome(snap.config.biome);
    const rebuilt = this.boardView.render(snap);
    this.hudView.render(snap, est, this.audio.isMuted(), this.animSpeed);
    this.dockView.render(snap, est, this.resolveInspectedTile(snap));
    this.drillsView.render(snap);
    this.relicView.render(snap.relics);

    const wiredCount = snap.board.flat().filter((c) => c.wire !== null).length;
    this.audio.setTensionLevel(
      wiredCount,
      snap.isDetonating || snap.shopOpen || snap.victoryPending || snap.isGameOver ||
        (snap.drill !== undefined && snap.drill.outcome !== 'playing'),
    );

    if (rebuilt || forceFxLayout) {
      requestAnimationFrame(() => this.fx.syncLayout());
    } else {
      this.fx.invalidatePreviews();
    }
  }
}
