import gsap from 'gsap';
import { getModuleStats, MODULES } from '../data/modules';
import type { TileInspectResult } from '../data/tileGuide';
import { getWiredCells } from '../engine/MinesweeperLogic';
import { watchReducedMotion } from '../fx/motion';
import { TUTORIAL_STEPS } from '../tutorial/scenarios';
import type { GameSnapshot, SalvoBreakdown, SalvoStepEstimate, ToolId, WireModuleId } from '../types/game';
import { MODULE_ICONS } from './icons';

const DOCK_TOOLS: ToolId[] = ['dig', 'pin', 'c4', 'arc', 'cross', 'amp', 'prism', 'siphon'];

export class DockView {
  private extractBar = document.getElementById('extract-bar')!;
  private extractBtn = document.getElementById('btn-extract-now') as HTMLButtonElement;

  private explainer = document.getElementById('tool-explainer')!;
  private explainerIcon = document.getElementById('tool-explainer-icon')!;
  private explainerName = document.getElementById('tool-explainer-name')!;
  private explainerTag = document.getElementById('tool-explainer-tag')!;
  private explainerDesc = document.getElementById('tool-explainer-desc')!;

  private formulaBar = document.getElementById('formula-bar')!;
  private formulaTerms = document.getElementById('formula-terms')!;
  private formulaTotal = document.getElementById('formula-total')!;
  private missionEstimate = document.getElementById('salvo-mission-estimate')!;
  private sequenceStrip = document.getElementById('sequence-strip')!;

  private detonateBtn = document.getElementById('btn-detonate') as HTMLButtonElement;
  private detonateLabel = document.getElementById('btn-detonate-label')!;
  private detonateBadge = document.getElementById('btn-detonate-badge')!;
  private sonarBtn = document.getElementById('btn-sonar-dock') as HTMLButtonElement;
  private sonarCharge = document.getElementById('charge-sonar')!;

  private wireUtilsRow = document.getElementById('wire-utils-row')!;
  private undoBtn = document.getElementById('btn-undo-wire') as HTMLButtonElement;
  private reverseBtn = document.getElementById('btn-reverse-wire') as HTMLButtonElement;
  private disarmBtn = document.getElementById('btn-disarm-all') as HTMLButtonElement;
  private toolsGrid = document.getElementById('tools-grid')!;

  private toolButtons = new Map<ToolId, HTMLButtonElement>();
  private onNudgeWire: (index: number) => void;
  private lastExplainerKey = '';
  private lastSequenceKey = '';
  private wasArmed = false;
  private wasExtractable = false;
  private readonly reducedMotion = watchReducedMotion();

  constructor(
    onSelectTool: (tool: ToolId) => void,
    onDetonate: () => void,
    onUndo: () => void,
    onReverse: () => void,
    onDisarm: () => void,
    onNudgeWire: (index: number) => void,
    onExtract: () => void,
  ) {
    this.onNudgeWire = onNudgeWire;
    this.buildToolKeys(onSelectTool);

    this.sonarBtn.addEventListener('click', () => onSelectTool('sonar'));
    this.detonateBtn.addEventListener('click', onDetonate);
    this.undoBtn.addEventListener('click', onUndo);
    this.reverseBtn.addEventListener('click', onReverse);
    this.disarmBtn.addEventListener('click', onDisarm);
    this.extractBtn.addEventListener('click', onExtract);
  }

  private buildToolKeys(onSelectTool: (tool: ToolId) => void): void {
    this.toolsGrid.innerHTML = '';
    for (const id of DOCK_TOOLS) {
      const def = MODULES[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tool-key';
      btn.dataset.tool = id;
      btn.dataset.accent = def.accent;
      btn.title = `${def.name} — ${def.summary}`;
      btn.innerHTML = `
        <span class="tool-lv-badge hidden" data-lv="${id}">Lv2</span>
        <div class="tool-key-top">
          ${MODULE_ICONS[id]}
          <span class="tool-key-meta" data-meta="${id}">${def.isWire ? '×0' : id === 'dig' ? '1M' : '∞'}</span>
        </div>
        <span class="tool-key-name">${def.shortName}</span>
      `;
      btn.addEventListener('click', () => onSelectTool(id));
      this.toolButtons.set(id, btn);
      this.toolsGrid.appendChild(btn);
    }
  }

  render(
    snap: GameSnapshot,
    est: SalvoBreakdown,
    inspectedTile: TileInspectResult | null = null,
  ): void {
    const wiredList = getWiredCells(snap.board);
    const wiredCount = wiredList.length;
    const tutSpec = snap.tutorialMode ? TUTORIAL_STEPS[snap.tutorialStep] : undefined;

    // 0. Push Your Luck Extract Banner
    const showExtract = snap.canExtract && !snap.isDetonating && !snap.tutorialMode;
    this.extractBar.classList.toggle('hidden', !showExtract);
    if (showExtract && !this.wasExtractable && !this.reducedMotion.matches) {
      gsap.fromTo(
        this.extractBar,
        { opacity: 0, y: -6, scale: 0.96 },
        { opacity: 1, y: 0, scale: 1, duration: 0.28, ease: 'back.out(1.8)' },
      );
    }
    this.wasExtractable = showExtract;

    // 1. Always-visible Active Tool OR Live Tile Inspector
    if (inspectedTile) {
      const tileKey = `tile:${inspectedTile.name}:${inspectedTile.badge}`;
      if (this.lastExplainerKey !== tileKey) {
        this.lastExplainerKey = tileKey;
        this.explainer.dataset.accent = inspectedTile.accent;
        this.explainer.classList.add('inspecting-tile');
        this.explainerIcon.innerHTML = inspectedTile.iconHtml;
        this.explainerName.textContent = inspectedTile.name;
        this.explainerTag.textContent = inspectedTile.badge;
        this.explainerTag.classList.remove('hidden');
        this.explainerDesc.textContent = inspectedTile.desc;
      }
    } else {
      const activeDef = MODULES[snap.activeTool];
      const activeLv = activeDef.isWire
        ? snap.moduleLevels[snap.activeTool as WireModuleId]
        : 1;
      const explainerKey = `tool:${snap.activeTool}:${activeLv}`;
      if (this.lastExplainerKey !== explainerKey) {
        this.lastExplainerKey = explainerKey;
        this.explainer.dataset.accent = activeDef.accent;
        this.explainer.classList.remove('inspecting-tile');
        this.explainerIcon.innerHTML = MODULE_ICONS[snap.activeTool];
        this.explainerName.textContent =
          activeLv > 1 ? `${activeDef.name} Lv.${activeLv}` : activeDef.name;
        this.explainerTag.classList.add('hidden');
        this.explainerDesc.textContent = activeDef.isWire
          ? this.formatLeveledSummary(snap.activeTool as WireModuleId, activeLv, activeDef.summary)
          : activeDef.summary;
        if (!this.reducedMotion.matches) {
          gsap.fromTo(
            this.explainer,
            { opacity: 0.72, y: 2 },
            { opacity: 1, y: 0, duration: 0.14, ease: 'power2.out' },
          );
        }
      }
    }

    // The preview estimates the wired charges. Hidden chain reactions resolve on detonation.
    const isArmed = wiredCount > 0 && !snap.isDetonating;
    this.formulaBar.classList.toggle('hidden', !isArmed);
    this.wireUtilsRow.classList.toggle('hidden', !isArmed || snap.tutorialMode);

    if (isArmed) {
      this.formulaTotal.textContent = `≈ ${est.totalPoints} pt`;
      this.formulaTerms.textContent = est.hasPotentialChain
        ? 'Se le cariche sono su mine. Le catene nascoste possono cambiare il risultato.'
        : 'Stima se tutte le cariche sono su mine.';
      const mission = this.describeMissionEstimate(snap, est);
      this.missionEstimate.textContent = mission;
      this.missionEstimate.classList.toggle('hidden', !mission);
      this.renderSequence(est.steps, !snap.tutorialMode && est.steps.length > 1);

      if (!this.wasArmed && !this.reducedMotion.matches) {
        gsap.fromTo(
          this.formulaBar,
          { opacity: 0, y: -4 },
          { opacity: 1, y: 0, duration: 0.2, ease: 'power2.out' },
        );
      }
    }
    this.wasArmed = isArmed;

    // 3. Detonate Trigger
    const canDetonate =
      wiredCount > 0 &&
      !snap.isDetonating &&
      (!snap.tutorialMode || snap.tutorialStep === 4);
    this.detonateBtn.disabled = !canDetonate;
    this.detonateBtn.classList.toggle('armed', canDetonate);
    this.detonateBtn.classList.toggle('disarmed', !canDetonate);
    this.detonateBtn.classList.toggle('btn-tut-target', Boolean(tutSpec?.highlightDetonate));
    this.detonateLabel.textContent = snap.isDetonating ? 'ESPLOSIONE...' : 'DETONA';

    if (wiredCount > 0) {
      this.detonateBadge.classList.remove('hidden');
      this.detonateBadge.textContent = `${wiredCount}`;
    } else {
      this.detonateBadge.classList.add('hidden');
    }

    // 4. Radar quick button
    const radarActive = snap.activeTool === 'sonar';
    this.sonarBtn.classList.toggle('active', radarActive);
    this.sonarBtn.setAttribute('aria-pressed', String(radarActive));
    this.sonarBtn.disabled = snap.charges.sonar <= 0 || snap.isDetonating;
    this.sonarCharge.textContent = `×${snap.charges.sonar}`;

    // 5. Wire utilities
    const canEditWires = wiredCount > 0 && !snap.isDetonating && !snap.tutorialMode;
    this.undoBtn.disabled = !canEditWires;
    this.reverseBtn.disabled = !canEditWires || wiredCount < 2;
    this.disarmBtn.disabled = !canEditWires;

    // 6. 4x2 Labeled Tool Keys + Level Badges
    for (const [id, btn] of this.toolButtons) {
      const def = MODULES[id];
      const isActive = snap.activeTool === id;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
      btn.classList.toggle(
        'btn-tut-target',
        Boolean(tutSpec?.requiredTool === id && !isActive),
      );
      if (def.isWire) {
        const wId = id as WireModuleId;
        const count = snap.charges[wId];
        const lv = snap.moduleLevels[wId];
        const meta = btn.querySelector(`[data-meta="${id}"]`);
        if (meta) meta.textContent = `×${count}`;
        const lvBadge = btn.querySelector(`[data-lv="${id}"]`);
        if (lvBadge) {
          lvBadge.classList.toggle('hidden', lv <= 1);
          lvBadge.textContent = `Lv${lv}`;
        }
        btn.classList.toggle('empty', count <= 0);
      }
    }
  }

  private describeMissionEstimate(snap: GameSnapshot, est: SalvoBreakdown): string {
    const impacts = est.missionImpacts;
    if (!impacts || snap.objective.complete) return '';

    switch (snap.objective.kind) {
      case 'quota':
        return '';
      case 'chain':
        return `Esplosioni nella stessa catena · ${est.longestChain ?? 0}`;
      case 'relay':
      case 'omega':
        if (snap.objective.kind === 'omega' && impacts.omegaCoreDestroyed) {
          return 'Il Nucleo verrebbe distrutto.';
        }
        return impacts.relayHits.length > 0
          ? `Relè raggiunti dalla salva · ${impacts.relayHits.length}`
          : 'Nessun relè raggiunto dalla salva.';
      case 'plate': {
        const plates = impacts.armorBreaks.filter(({ r, c }) => snap.board[r][c].missionTarget);
        if (snap.config.bastionPhases) {
          if (plates.length === 2) return 'Questa catena aprirebbe entrambe le paratie.';
          const plate = plates[0] && snap.board[plates[0].r][plates[0].c].bastionPlate;
          if (plate === 'outer') return 'Esterna raggiunta · interna esposta dalla prossima salva.';
          if (plate === 'inner') return 'Paratia interna raggiunta.';
          if (impacts.bastionGuarded) return 'Paratia interna protetta. Apri prima l’esterna.';
        }
        return plates.length > 0
          ? `Piastre bersaglio raggiunte · ${plates.length}`
          : 'Nessuna piastra bersaglio raggiunta.';
      }
      case 'barrel': {
        const chains = new Map<number, number>();
        for (const { r, c, chainId } of impacts.barrelChains) {
          if (chainId === undefined || !snap.board[r][c].missionTarget) continue;
          chains.set(chainId, (chains.get(chainId) ?? 0) + 1);
        }
        return `Barili bersaglio nella stessa catena · ${Math.max(0, ...chains.values())}`;
      }
    }
  }

  private renderSequence(steps: SalvoStepEstimate[], canReorder: boolean): void {
    this.sequenceStrip.classList.toggle('hidden', steps.length === 0);
    const key = JSON.stringify([canReorder, steps]);
    if (key === this.lastSequenceKey) return;
    this.lastSequenceKey = key;

    const focusedChip = this.sequenceStrip.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.cell
      : undefined;
    let nextFocus: HTMLElement | undefined;
    const chips = steps.map((step, index) => {
      const mod = MODULES[step.wire];
      const chip = document.createElement(canReorder ? 'button' : 'span');
      const formula = `${step.base} × ${step.localMult} × ${step.chainMult}`;
      const action = index === 0 ? 'Sposta in fondo' : `Anticipa al posto ${index}`;
      chip.className = 'seq-chip';
      chip.dataset.accent = mod.accent;
      chip.dataset.cell = `${step.r},${step.c}`;
      chip.title = canReorder ? `${action} · ${formula}` : formula;
      chip.innerHTML = `
        <span class="seq-num">#${step.order}</span>
        <span>${mod.shortName}</span>
        <span class="seq-points">${step.points} pt</span>
      `;
      if (chip instanceof HTMLButtonElement) {
        chip.type = 'button';
        chip.setAttribute('aria-label', `Carica ${step.order}, ${mod.shortName}, ${step.points} punti stimati. ${action}.`);
        chip.addEventListener('click', () => this.onNudgeWire(index));
      }
      if (chip.dataset.cell === focusedChip) nextFocus = chip;
      return chip;
    });
    this.sequenceStrip.replaceChildren(...chips);
    nextFocus?.focus();
  }

  private formatLeveledSummary(
    id: WireModuleId,
    lv: number,
    fallback: string,
  ): string {
    if (lv <= 1) return fallback;
    const st = getModuleStats(id, lv);
    switch (id) {
      case 'c4':
        return `${st.basePts} pt base + ${st.c4PerAdj} per ogni numero scoperto vicino.`;
      case 'arc':
        return `${st.basePts} pt · +${st.arcPerLink}× per link in linea (si ferma ai muri).`;
      case 'cross':
        return `${st.basePts} pt · Raggio ${st.crossRange} caselle! Spacca corazze e barili.`;
      case 'amp':
        return `${st.basePts} pt · ×${(1 + (st.ampNeighborBonus ?? 1)).toLocaleString('it-IT')} alle esplosioni vicine.`;
      case 'prism':
        return `${st.basePts} pt · Piega i Fulmini a 90° (+${st.prismPerDeflect}× per rimbalzo).`;
      case 'siphon':
        return `${st.basePts} pt · +${st.siphonCredits} monete e +${st.siphonMoves} mosse extra!`;
    }
  }
}
