import type {
  BiomeId,
  LayoutPattern,
  ObjectiveKind,
  RouteContract,
  SectorConfig,
  SectorObjective,
} from '../types/game';
import type { SeededRng } from '../engine/prng';

export const LAYOUT_LABELS: Record<LayoutPattern, string> = {
  open: 'Arena Aperta',
  pillars: 'Sala dei Pilastri',
  crossroads: 'Incrocio Blindato',
  vault: 'Camera Centrale',
  corridors: 'Gallerie Parallele',
  reactor: 'Anello Reattore',
};

const CAMPAIGN_SECTORS: SectorConfig[] = [
  {
    sector: 1,
    title: 'Fonderia 01',
    biome: 'industrial',
    biomeLabel: 'Scavo Iniziale',
    layout: 'open',
    rows: 7,
    cols: 7,
    mines: 9,
    barrels: 1,
    target: 420,
    moves: 18,
    hotspots: 2,
    anomaly: 'none',
    isBoss: false,
    anomalyText: 'Zona d’oro ⬡ = ×2 · Barili = onda 3×3!',
  },
  {
    sector: 2,
    title: 'Miniere di Quarzo',
    biome: 'quartz',
    biomeLabel: 'Vena Cristallina',
    layout: 'pillars',
    rows: 8,
    cols: 8,
    mines: 13,
    barrels: 2,
    target: 620,
    moves: 21,
    hotspots: 3,
    anomaly: 'crystals',
    objectiveKind: 'relay',
    isBoss: false,
    anomalyText: 'Pilastri + Cristalli ◆ (+40/+55 ₡)',
  },
  {
    sector: 3,
    title: 'Forgia del Bastione',
    biome: 'forge',
    biomeLabel: 'Boss · Settore 3',
    layout: 'vault',
    rows: 8,
    cols: 8,
    mines: 16,
    barrels: 2,
    target: 1050,
    moves: 24,
    hotspots: 3,
    anomaly: 'bastion',
    objectiveKind: 'plate',
    isBoss: true,
    bossName: 'BOSS · IL BASTIONE',
    bossRuleText: 'Apri la paratia esterna. L’interna cede dalla salva successiva, oppure se la stessa catena la raggiunge dopo un rilancio.',
    bastionInterval: 3,
    bastionPhases: true,
    anomalyText: 'Due paratie · corazza dopo 3 azioni, poi dopo 2',
  },
  {
    sector: 4,
    title: 'Bunker Blindato',
    biome: 'bunker',
    biomeLabel: 'Piastre Corazzate',
    layout: 'corridors',
    rows: 9,
    cols: 9,
    mines: 20,
    barrels: 3,
    target: 1650,
    moves: 27,
    hotspots: 3,
    anomaly: 'armor',
    objectiveKind: 'plate',
    isBoss: false,
    anomalyText: 'Gallerie + Corazze: usa Croce, Fulmine e Barili',
  },
  {
    sector: 5,
    title: 'Tempesta Radio',
    biome: 'emp',
    biomeLabel: 'Interferenza EMP',
    layout: 'crossroads',
    rows: 10,
    cols: 10,
    mines: 24,
    barrels: 3,
    target: 2400,
    moves: 31,
    hotspots: 4,
    anomaly: 'scramble',
    objectiveKind: 'relay',
    orderedRelays: true,
    isBoss: false,
    anomalyText: 'I numeri "?" si sbloccano con qualsiasi esplosione',
  },
  {
    sector: 6,
    title: 'Cuore del Reattore',
    biome: 'omega',
    biomeLabel: 'Boss Finale',
    layout: 'reactor',
    rows: 10,
    cols: 10,
    mines: 28,
    barrels: 3,
    target: 3400,
    moves: 36,
    hotspots: 4,
    anomaly: 'omega',
    objectiveKind: 'omega',
    isBoss: true,
    bossName: 'BOSS FINALE · NUCLEO OMEGA',
    bossRuleText: 'Carica entrambi i relè, poi rompi lo scudo del Nucleo e distruggilo.',
    anomalyText: 'BOSS · Due relè alimentano il blocco del Nucleo',
  },
];

const ENDLESS_BIOMES: {
  biome: BiomeId;
  label: string;
  anomaly: 'bastion' | 'omega' | 'scramble';
  layout: LayoutPattern;
}[] = [
  { biome: 'forge', label: 'Forgia Infinita', anomaly: 'bastion', layout: 'vault' },
  { biome: 'emp', label: 'Tempesta Infinita', anomaly: 'scramble', layout: 'crossroads' },
  { biome: 'omega', label: 'Reattore Infinito', anomaly: 'omega', layout: 'reactor' },
];

export function getSectorConfig(
  sectorNum: number,
  route?: RouteContract | null,
): SectorConfig {
  let base: SectorConfig;
  if (sectorNum >= 1 && sectorNum <= CAMPAIGN_SECTORS.length) {
    base = { ...CAMPAIGN_SECTORS[sectorNum - 1] };
  } else {
    const extra = Math.max(1, sectorNum - CAMPAIGN_SECTORS.length);
    const rot = ENDLESS_BIOMES[(extra - 1) % ENDLESS_BIOMES.length];
    const isOmega = rot.anomaly === 'omega';
    const isBastion = rot.anomaly === 'bastion';
    base = {
      sector: sectorNum,
      title: `Abisso ${sectorNum}`,
      biome: rot.biome,
      biomeLabel: rot.label,
      layout: rot.layout,
      rows: 10,
      cols: 10,
      mines: Math.min(40, 28 + extra * 2),
      barrels: 3,
      target: 3400 + extra * 1250,
      moves: Math.max(19, 32 - Math.floor(extra / 2)),
      hotspots: 5,
      anomaly: rot.anomaly,
      objectiveKind: isOmega ? 'omega' : isBastion ? 'plate' : 'relay',
      isBoss: isOmega || isBastion,
      bossName: isOmega
        ? `ABISSO ${sectorNum} · NUCLEO OMEGA`
        : isBastion
          ? `ABISSO ${sectorNum} · BASTIONE`
          : undefined,
      bossRuleText: isOmega
        ? 'Carica i relè e distruggi il Nucleo a 2 fasi.'
        : isBastion
          ? 'Apri la paratia esterna. L’interna cede dalla salva successiva, oppure se la stessa catena la raggiunge dopo un rilancio.'
          : undefined,
      bastionInterval: isBastion ? 3 : undefined,
      bastionPhases: isBastion ? true : undefined,
      anomalyText: isOmega
        ? `Abisso ${sectorNum} · Nucleo Omega a 2 fasi`
        : isBastion
          ? `Abisso ${sectorNum} · Bastione ogni 3 azioni`
          : `Abisso ${sectorNum} · Tempesta EMP + Barili`,
    };
  }

  if (route) {
    base.layout = route.layout;
    base.mines = Math.min(42, base.mines + route.extraMines);
    base.barrels = base.barrels + route.extraBarrels;
    base.hotspots = base.hotspots + route.extraHotspots;
    base.target = Math.round((base.target * route.targetMult) / 10) * 10;
    base.bonusCredits = (base.bonusCredits ?? 0) + route.bonusCredits;
    if (!base.isBoss && route.objectiveKind) base.objectiveKind = route.objectiveKind;
    base.title = `${base.title} · ${route.title}`;
  }

  return base;
}

const OBJECTIVE_COPY: Record<ObjectiveKind, { title: string; description: string }> = {
  quota: {
    title: 'Raggiungi la quota',
    description: 'Trova le mine e fai punti per sbloccare l’uscita.',
  },
  relay: {
    title: 'Carica i relè',
    description: 'Fai passare un raggio o un’onda d’urto sui relè contrassegnati.',
  },
  plate: {
    title: 'Apri il varco',
    description: 'Distruggi le piastre contrassegnate con un raggio o un’onda d’urto.',
  },
  barrel: {
    title: 'Innesca il deposito',
    description: 'Fai esplodere i due barili contrassegnati nella stessa reazione a catena.',
  },
  omega: {
    title: 'Abbatti il Nucleo Omega',
    description: 'Carica i due relè, poi distruggi il Nucleo.',
  },
  chain: {
    title: 'Costruisci una catena',
    description: 'Innesca più esplosioni con una singola miccia.',
  },
};

export function createSectorObjective(config: SectorConfig): SectorObjective {
  const kind = config.objectiveKind ?? 'quota';
  const required = kind === 'quota'
    ? config.target
    : (config.objectiveCount ?? 2) + (kind === 'omega' ? 1 : 0);
  const copy = kind === 'relay' && config.orderedRelays
    ? {
        title: 'Riattiva la rete EMP',
        description: 'Colpisci il relè A prima del relè B. Puoi collegarli nella stessa salva.',
      }
    : config.bastionPhases
      ? {
          title: 'Apri le due paratie',
          description: 'Inizia dalla paratia esterna. Cerca una catena che prosegua fino all’interna.',
        }
      : OBJECTIVE_COPY[kind];
  return { ...copy, kind, progress: 0, required, complete: false };
}

const ROUTE_TEMPLATES: Omit<RouteContract, 'id'>[] = [
  {
    title: 'Deposito Gas',
    layout: 'pillars',
    layoutLabel: 'Sala Pilastri',
    perkLabel: '+1 Croce · +25 ₡ al rientro',
    riskLabel: '+2 mine · barili concatenati',
    accent: 'ember',
    extraMines: 2,
    extraBarrels: 3,
    extraHotspots: 0,
    targetMult: 1.0,
    bonusCredits: 25,
    objectiveKind: 'barrel',
    resupply: 'routing',
  },
  {
    title: 'Vena d’Oro',
    layout: 'corridors',
    layoutLabel: 'Gallerie Parallele',
    perkLabel: '+1 Radar · +45 ₡ al rientro',
    riskLabel: '+15% quota bonus',
    accent: 'amber',
    extraMines: 1,
    extraBarrels: 0,
    extraHotspots: 2,
    targetMult: 1.15,
    bonusCredits: 45,
    objectiveKind: 'relay',
    resupply: 'recon',
  },
  {
    title: 'Varco Blindato',
    layout: 'crossroads',
    layoutLabel: 'Incrocio',
    perkLabel: '+1 Croce · +65 ₡ al rientro',
    riskLabel: '+3 mine · piastre da rompere',
    accent: 'cyan',
    extraMines: 3,
    extraBarrels: 1,
    extraHotspots: 1,
    targetMult: 1.08,
    bonusCredits: 65,
    objectiveKind: 'plate',
    resupply: 'routing',
  },
  {
    title: 'Linea di Servizio',
    layout: 'open',
    layoutLabel: 'Arena Aperta',
    perkLabel: '+1 Radar · arena aperta',
    riskLabel: 'Quota bonus standard',
    accent: 'emerald',
    extraMines: 0,
    extraBarrels: 1,
    extraHotspots: 0,
    targetMult: 1.0,
    bonusCredits: 0,
    objectiveKind: 'relay',
    resupply: 'recon',
  },
];

export function rollRouteContracts(
  nextSector: number,
  rng: SeededRng,
): RouteContract[] {
  if (getSectorConfig(nextSector).isBoss) return [];
  const pool = rng.shuffle(ROUTE_TEMPLATES.filter((tpl) => {
    if (nextSector === 2) return tpl.objectiveKind !== 'plate';
    if (nextSector === 5) return tpl.objectiveKind === 'relay';
    return true;
  }));
  const first = pool[0];
  const second = nextSector === 5 ? pool[1] : pool.find((tpl) => tpl.objectiveKind !== first.objectiveKind)!;
  return [first, second].map((tpl, idx) => {
    const route = { ...tpl, id: `route-${nextSector}-${idx}` };
    const objective = createSectorObjective(getSectorConfig(nextSector, route));
    return { ...route, objectiveTitle: objective.title, objectiveDescription: objective.description };
  });
}
