import { platformAdapters } from '../platform/adapters.js';

export const STORAGE_KEY = 'lawn_bowls_app_full_state_v200';
const LEGACY_STORAGE_KEYS = [
  'lawn_bowls_app_full_state_v199',
  'lawn_bowls_app_full_state_v198',
  'lawn_bowls_app_full_state_v197',
  'lawn_bowls_app_full_state_v196',
  'lawn_bowls_app_full_state_v195',
  'lawn_bowls_app_full_state_v194',
  'lawn_bowls_app_full_state_v193'
];

export const FORMAT_SPECS = {
  singles: { name: 'Singles (1v1)', targetTeamSize: 1, bowlsPerPlayer: 4 },
  twoBowlPairs: { name: '4 Bowl Pairs (2v2)', targetTeamSize: 2, bowlsPerPlayer: 4 },
  twoBowlTriples: { name: '2 Bowl Triples (3v3)', targetTeamSize: 3, bowlsPerPlayer: 2 },
  threeBowlTriples: { name: '3 Bowl Triples (3v3)', targetTeamSize: 3, bowlsPerPlayer: 3 },
  fours: { name: '2 Bowl Fours (4v4)', targetTeamSize: 4, bowlsPerPlayer: 2 }
};

export const defaultState = {
  tournamentName: 'Comp 09-11-2026',
  totalBowlers: 23,
  greensAvailable: 1,
  rinksPerGreen: 8,
  selectedTournamentFormat: 'roundRobin',
  selectedSectionSize: 'bestMatch',
  selectedSectionQualifying: 'top2',
  selectedLifeSystem: 'singleLife',
  selectedFinalLives: 'keepBothLives',
  selectedSectionBracketTransition: 'random',
  selectedFormat: 'threeBowlTriples',
  selectedMatchPoints: '3_1',
  tieBreakPriorityOrder: [
    'game_points',
    'points_differential',
    'larger_section_bias',
    'head_to_head_winner',
    'winning_ends',
    'points_for',
    'one_end_play_off'
  ],
  singlesRaceTo: 21,
  isBestFitActive: false,
  selectedRounds: 3,
  selectedEnds: 8,
  balancingMode: 'optimizeTeamNumbers',
  activeTabRound: 1,
  viewMode: 'tabs',
  schedule: []
};

export const TIE_BREAK_ITEMS = {
  game_points: { id: 'game_points', label: 'WINS' },
  points_differential: { id: 'points_differential', label: 'POINTS Differential' },
  larger_section_bias: { id: 'larger_section_bias', label: 'Section Play only, larger section bias.' },
  head_to_head_winner: { id: 'head_to_head_winner', label: 'If all tied teams have met, winner bias.' },
  winning_ends: { id: 'winning_ends', label: 'Winning ENDS' },
  points_for: { id: 'points_for', label: 'Points for' },
  one_end_play_off: { id: 'one_end_play_off', label: 'A 1 End Play Off' }
};

export const POSITIONS = ['Skip', 'Lead', 'Two', 'Three'];

export const BEST_FIT_FORMAT_CANDIDATES = [
  { key: 'fours', spec: FORMAT_SPECS.fours, priorityRank: 1 },
  { key: 'threeBowlTriples', spec: FORMAT_SPECS.threeBowlTriples, priorityRank: 2 },
  { key: 'twoBowlTriples', spec: FORMAT_SPECS.twoBowlTriples, priorityRank: 3 },
  { key: 'twoBowlPairs', spec: FORMAT_SPECS.twoBowlPairs, priorityRank: 4 },
  { key: 'singles', spec: FORMAT_SPECS.singles, priorityRank: 5 }
];

export let state = { ...defaultState };

export let priorityGreens = [
  { name: 'A', startRink: 1, endRink: 8 },
  { name: '', startRink: 1, endRink: 8 },
  { name: '', startRink: 1, endRink: 8 }
];

export let masterRoster = Array.from({ length: 160 }, () => ['', '', '', '']);
export let minVisibleRosterRows = 10;
export let matchResultStore = {};
export let modeScorecardStore = {};
export let tieBreakPlayoffStore = {};

export let lastDismissedTieBreakSignature = '';
export let activeTieBreakSignature = '';
export let tieBreakCheckTimer = null;

export let activeRuleWarningText = '';
export let lastDismissedRuleWarningSignature = '';
export let currentDrawResolution = null;
export let isCurrentDrawUnresolved = false;
export let lastDismissedInsufficientRinksSignature = '';
export let roundRobinRinkOverflowWarningActive = false;

export function setMinVisibleRosterRows(val) {
  minVisibleRosterRows = val;
}

export function setTieBreakCheckTimer(timer) {
  tieBreakCheckTimer = timer;
}

export function setActiveRuleWarningText(text) {
  activeRuleWarningText = text;
}

export function setLastDismissedRuleWarningSignature(sig) {
  lastDismissedRuleWarningSignature = sig;
}

export function setDrawResolutionState(resolution) {
  currentDrawResolution = resolution;
  isCurrentDrawUnresolved = !resolution.ok;
}

export function setRoundRobinRinkOverflowWarningActive(val) {
  roundRobinRinkOverflowWarningActive = !!val;
}

export function setActiveTieBreakSignature(sig) {
  activeTieBreakSignature = sig;
}

export function setLastDismissedTieBreakSignature(sig) {
  lastDismissedTieBreakSignature = sig;
}

export const MAX_ROSTER_NAME_LENGTH = 13;

export function sanitizeRosterEntryName(rawVal) {
  return String(rawVal || '').slice(0, MAX_ROSTER_NAME_LENGTH);
}

export function clearMasterRosterNames() {
  masterRoster = Array.from({ length: 160 }, () => ['', '', '', '']);
}

export function applyNormalizedStoreSnapshot(normalized) {
  state = normalized.state;
  priorityGreens = normalized.priorityGreens;
  masterRoster = normalized.masterRoster;
  minVisibleRosterRows = normalized.minVisibleRosterRows;
  matchResultStore = normalized.matchResultStore;
  modeScorecardStore = normalized.modeScorecardStore;
  tieBreakPlayoffStore = normalized.tieBreakPlayoffStore;
  defaultState.tieBreakPriorityOrder = [...state.tieBreakPriorityOrder];
}

export function resetStoreToDefaults() {
  state = {
    ...defaultState,
    tieBreakPriorityOrder: normalizeTieBreakPriorityOrder(defaultState.tieBreakPriorityOrder),
    tournamentName: getDefaultTournamentName()
  };
  priorityGreens = [
    { name: 'A', startRink: 1, endRink: 8 },
    { name: '', startRink: 1, endRink: 8 },
    { name: '', startRink: 1, endRink: 8 }
  ];
  masterRoster = Array.from({ length: 160 }, () => ['', '', '', '']);
  minVisibleRosterRows = 10;
  matchResultStore = {};
  modeScorecardStore = {};
  tieBreakPlayoffStore = {};
  lastDismissedTieBreakSignature = '';
  activeTieBreakSignature = '';
}

export function normalizeTieBreakPriorityOrder(order) {
  const allKeys = Object.keys(TIE_BREAK_ITEMS);
  const list = Array.isArray(order) ? order.filter(k => allKeys.includes(k)) : [];
  const unique = [];
  list.forEach(k => {
    if (!unique.includes(k)) unique.push(k);
  });
  allKeys.forEach(k => {
    if (!unique.includes(k)) unique.push(k);
  });
  const withoutGamePoints = unique.filter(k => k !== 'game_points');
  return ['game_points', ...withoutGamePoints];
}

export function getActiveTieBreakOrder() {
  state.tieBreakPriorityOrder = normalizeTieBreakPriorityOrder(state.tieBreakPriorityOrder);
  return state.tieBreakPriorityOrder;
}

let pendingSaveChain = Promise.resolve(true);

export function buildTournamentSnapshotPayload() {
  return {
    version: 200,
    timestamp: new Date().toISOString(),
    state: state,
    priorityGreens: priorityGreens,
    masterRoster: masterRoster,
    minVisibleRosterRows: minVisibleRosterRows,
    matchResultStore: matchResultStore,
    modeScorecardStore: modeScorecardStore,
    tieBreakPlayoffStore: tieBreakPlayoffStore
  };
}

export async function saveTournamentSnapshot(snapshot) {
  try {
    const serialized = JSON.stringify(snapshot);
    pendingSaveChain = pendingSaveChain
      .catch(() => false)
      .then(() => platformAdapters.storage.setItemAsync(STORAGE_KEY, serialized));
    return await pendingSaveChain;
  } catch (err) {
    console.warn('Snapshot save failed:', err);
    return false;
  }
}

export async function loadTournamentSnapshot() {
  try {
    let raw = await platformAdapters.storage.getItemAsync(STORAGE_KEY);
    if (!raw) {
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        raw = await platformAdapters.storage.getItemAsync(legacyKey);
        if (raw) break;
      }
    }
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (err) {
    console.warn('Snapshot load failed:', err);
    return null;
  }
}

export function normalizeLoadedState(rawData) {
  if (!rawData || typeof rawData !== 'object') return null;
  if (!rawData.state || typeof rawData.state !== 'object' || !Array.isArray(rawData.masterRoster)) {
    return null;
  }

  const normalizedState = {
    ...defaultState,
    ...rawData.state,
    selectedSectionSize: rawData.state.selectedSectionSize === '1' ? '2' : (rawData.state.selectedSectionSize || defaultState.selectedSectionSize),
    tieBreakPriorityOrder: normalizeTieBreakPriorityOrder(rawData.state.tieBreakPriorityOrder),
    tournamentName: rawData.state.tournamentName || getDefaultTournamentName()
  };

  const normalizedGreens = (Array.isArray(rawData.priorityGreens) && rawData.priorityGreens.length > 0)
    ? rawData.priorityGreens
    : priorityGreens;

  const normalizedRoster = Array.from({ length: 160 }, (_, idx) => {
    const row = Array.isArray(rawData.masterRoster[idx]) ? rawData.masterRoster[idx] : [];
    return [
      sanitizeRosterEntryName(row[0]),
      sanitizeRosterEntryName(row[1]),
      sanitizeRosterEntryName(row[2]),
      sanitizeRosterEntryName(row[3])
    ];
  });

  return {
    state: normalizedState,
    priorityGreens: normalizedGreens,
    masterRoster: normalizedRoster,
    minVisibleRosterRows: rawData.minVisibleRosterRows || 10,
    matchResultStore: (rawData.matchResultStore && typeof rawData.matchResultStore === 'object') ? rawData.matchResultStore : {},
    modeScorecardStore: (rawData.modeScorecardStore && typeof rawData.modeScorecardStore === 'object') ? rawData.modeScorecardStore : {},
    tieBreakPlayoffStore: (rawData.tieBreakPlayoffStore && typeof rawData.tieBreakPlayoffStore === 'object') ? rawData.tieBreakPlayoffStore : {}
  };
}

export function getConfiguredGreens() {
  const configured = [];
  if (Array.isArray(priorityGreens)) {
    priorityGreens.forEach((pGreen) => {
      const rawName = pGreen && pGreen.name ? pGreen.name.trim().toUpperCase() : '';
      if (rawName !== '') {
        const startR = Math.min(parseInt(pGreen.startRink, 10) || 1, parseInt(pGreen.endRink, 10) || 8);
        const endR = Math.max(parseInt(pGreen.startRink, 10) || 1, parseInt(pGreen.endRink, 10) || 8);
        const rinkCount = Math.max(1, endR - startR + 1);
        configured.push({ name: rawName, startRink: startR, endRink: endR, rinkCount });
      }
    });
  }
  if (configured.length > 0) return configured;

  const fallbackGreens = Math.max(1, parseInt(state.greensAvailable, 10) || 1);
  const fallbackRinks = Math.max(1, parseInt(state.rinksPerGreen, 10) || 8);
  const fallbackList = [];
  for (let g = 1; g <= fallbackGreens; g++) {
    fallbackList.push({
      name: String.fromCharCode(64 + g),
      startRink: 1,
      endRink: fallbackRinks,
      rinkCount: fallbackRinks
    });
  }
  return fallbackList;
}

export function getTotalConfiguredRinks() {
  return getConfiguredGreens().reduce((sum, g) => sum + (g.rinkCount || 0), 0);
}

export const tournamentRuleHelpers = {
  isRoundRobin() {
    return state.selectedTournamentFormat === 'roundRobin';
  },
  isKnockout() {
    return state.selectedTournamentFormat === 'knockout';
  },
  isSectionKnockout() {
    return state.selectedTournamentFormat === 'sectionKnockout';
  },
  isOptimizeTeams() {
    return state.balancingMode === 'optimizeTeamNumbers';
  },
  isBestFit() {
    return !!state.isBestFitActive;
  }
};

export function getDefaultTournamentName() {
  const today = new Date();
  const dd = String(today.getDate()).padStart(2, '0');
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const yyyy = today.getFullYear();
  return `COMP ${dd}-${mm}-${yyyy}`;
}

export function getRequiredRosterCols() {
  const spec = FORMAT_SPECS[state.selectedFormat];
  return spec ? spec.targetTeamSize : 4;
}

export function syncFormInputsFromState() {
  const titleInput = document.getElementById('tournamentNameInput');
  if (titleInput) titleInput.value = state.tournamentName || '';
  const bowlersVal = document.getElementById('bowlersValue');
  if (bowlersVal) bowlersVal.innerText = state.totalBowlers;
  const selectEl = document.getElementById('formatSelect');
  if (selectEl) selectEl.value = state.isBestFitActive ? 'bestFit' : state.selectedFormat;
  const tFormatEl = document.getElementById('tournamentFormatSelect');
  if (tFormatEl) tFormatEl.value = state.selectedTournamentFormat || 'roundRobin';
  const sSizeEl = document.getElementById('sectionSizeSelect');
  if (sSizeEl) sSizeEl.value = (state.selectedSectionSize === '1' ? '2' : state.selectedSectionSize) || 'bestMatch';
  const sQualEl = document.getElementById('sectionQualifyingSelect');
  if (sQualEl) sQualEl.value = state.selectedSectionQualifying || 'top2';
  const lifeSysEl = document.getElementById('lifeSystemSelect');
  if (lifeSysEl) lifeSysEl.value = state.selectedLifeSystem || 'singleLife';
  const transEl = document.getElementById('sectionBracketTransitionSelect');
  if (transEl) transEl.value = state.selectedSectionBracketTransition || 'random';
  const matchPointsEl = document.getElementById('matchPointsSelect');
  if (matchPointsEl) matchPointsEl.value = state.selectedMatchPoints || '3_1';
  const singlesRaceToEl = document.getElementById('singlesRaceToInput');
  if (singlesRaceToEl) singlesRaceToEl.value = state.singlesRaceTo || 21;
  const roundsEl = document.getElementById('roundsSelect');
  if (roundsEl) roundsEl.value = state.selectedRounds;
  const endsEl = document.getElementById('endsSelect');
  if (endsEl) endsEl.value = state.selectedEnds || 8;
}

export function saveAppStateToLocalStorage() {
  try {
    const payload = buildTournamentSnapshotPayload();
    return saveTournamentSnapshot(payload);
  } catch (err) {
    console.warn('Storage save failed:', err);
    return Promise.resolve(false);
  }
}

export function flushAppStateSync() {
  try {
    const serialized = JSON.stringify(buildTournamentSnapshotPayload());
    return platformAdapters.storage.setItem(STORAGE_KEY, serialized);
  } catch (err) {
    console.warn('Sync flush failed:', err);
    return false;
  }
}

export async function flushAppState() {
  flushAppStateSync();
  return saveAppStateToLocalStorage();
}

export async function loadAppStateFromLocalStorage() {
  try {
    const parsed = await loadTournamentSnapshot();
    if (!parsed) return false;
    const normalized = normalizeLoadedState(parsed);
    if (normalized) {
      applyNormalizedStoreSnapshot(normalized);
      syncFormInputsFromState();
      return true;
    }
  } catch (err) {
    console.warn('Storage load failed:', err);
  }
  return false;
}
