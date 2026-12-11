import { platformAdapters } from './platform/adapters.js';
import {
  state,
  getDefaultTournamentName,
  loadAppStateFromLocalStorage,
  saveAppStateToLocalStorage,
  flushAppState,
  flushAppStateSync
} from './state/store.js';
import {
  dismissTournamentRuleWarningModal,
  openTieBreakResultsFromModal,
  showSkipsMismatchModal,
  closeSkipsMismatchModal,
  closeSectionSizeWarningModal,
  closeTopActiveOverlay
} from './ui/modals.js';
import {
  toggleTieBreakPriorityPopover,
  closeTieBreakPriorityPopover,
  renderTieBreakPriorityMenu,
  renderPriorityGreensTable,
  renderMatchCards,
  syncBracketScroll,
  layoutKnockoutBracketStage,
  updateUI
} from './ui/renderers.js';
import {
  appStateActions,
  moveTieBreakPriorityItem,
  updateTournamentName,
  handleTournamentNameKeyDown,
  handlePriorityInput,
  printCurrentScheduleView,
  setScheduleView,
  adjustBowlers,
  setBalancingMode,
  onFormatChange,
  onTournamentFormatChange,
  onSectionSizeChange,
  onSectionQualifyingChange,
  onLifeSystemChange,
  onSectionBracketTransitionChange,
  onMatchPointsChange,
  onSinglesRaceToChange,
  onSinglesRaceToBlur,
  onRoundsChange,
  onEndsChange,
  resetAllAppData,
  clearAllRosterNames,
  exportFullTournamentJSON,
  triggerFileInput,
  importFullTournamentJSON,
  randomizeRosterColumn,
  updateRosterCell,
  setMatchResult,
  setScoreMetric,
  handleScoreMetricBlur,
  setBracketMatchOutcome,
  updateBracketMatchScore,
  recordOneEndPlayoffWinner
} from './actions/appActions.js';

// Expose global handlers for inline DOM event bindings
Object.assign(window, {
  platformAdapters,
  appStateActions,
  adjustBowlers,
  clearAllRosterNames,
  closeSectionSizeWarningModal,
  closeSkipsMismatchModal,
  dismissTournamentRuleWarningModal,
  exportFullTournamentJSON,
  handlePriorityInput,
  handleScoreMetricBlur,
  handleTournamentNameKeyDown,
  importFullTournamentJSON,
  moveTieBreakPriorityItem,
  onEndsChange,
  onFormatChange,
  onLifeSystemChange,
  onMatchPointsChange,
  onRoundsChange,
  onSectionBracketTransitionChange,
  onSectionQualifyingChange,
  onSectionSizeChange,
  onSinglesRaceToBlur,
  onSinglesRaceToChange,
  onTournamentFormatChange,
  openTieBreakResultsFromModal,
  printCurrentScheduleView,
  randomizeRosterColumn,
  recordOneEndPlayoffWinner,
  renderMatchCards,
  resetAllAppData,
  setBalancingMode,
  setBracketMatchOutcome,
  setMatchResult,
  setScheduleView,
  setScoreMetric,
  showSkipsMismatchModal,
  syncBracketScroll,
  toggleTieBreakPriorityPopover,
  triggerFileInput,
  updateBracketMatchScore,
  updateRosterCell,
  updateTournamentName
});

document.addEventListener('click', (event) => {
  const card = document.getElementById('tieBreakPriorityCard');
  if (card && !card.contains(event.target)) {
    closeTieBreakPriorityPopover();
  }
});

document.addEventListener('keydown', (event) => {
  if (event && event.key === 'Escape') {
    closeTopActiveOverlay();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushAppState();
  }
});

window.addEventListener('pagehide', () => {
  flushAppStateSync();
});

window.addEventListener('beforeunload', () => {
  flushAppStateSync();
});

window.addEventListener('resize', () => {
  layoutKnockoutBracketStage();
});

function attachNativeLifecycleHooks() {
  const nativeApp = platformAdapters.getNativeApp();
  if (nativeApp && typeof nativeApp.addListener === 'function') {
    nativeApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) {
        flushAppState();
      }
    });
    nativeApp.addListener('pause', () => {
      flushAppState();
    });
    nativeApp.addListener('backButton', ({ canGoBack }) => {
      if (closeTopActiveOverlay()) {
        return;
      }
      if (canGoBack && typeof window !== 'undefined' && window.history) {
        window.history.back();
        return;
      }
      flushAppState().finally(() => {
        if (typeof nativeApp.exitApp === 'function') {
          nativeApp.exitApp();
        }
      });
    });
  }
}

async function initApp() {
  const loaded = await loadAppStateFromLocalStorage();
  if (!loaded) {
    const titleInput = document.getElementById('tournamentNameInput');
    if (titleInput && !titleInput.value) {
      state.tournamentName = getDefaultTournamentName();
      titleInput.value = state.tournamentName;
    }
    await saveAppStateToLocalStorage();
  }
  attachNativeLifecycleHooks();
  renderPriorityGreensTable();
  renderTieBreakPriorityMenu();
  updateUI();
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
