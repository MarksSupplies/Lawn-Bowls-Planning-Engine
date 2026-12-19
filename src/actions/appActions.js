import { platformAdapters } from "../platform/adapters.js";
import {
  defaultState,
  state,
  priorityGreens,
  masterRoster,
  minVisibleRosterRows,
  matchResultStore,
  modeScorecardStore,
  tieBreakPlayoffStore,
  tieBreakCheckTimer,
  normalizeTieBreakPriorityOrder,
  getActiveTieBreakOrder,
  loadTournamentSnapshot,
  normalizeLoadedState,
  getDefaultTournamentName,
  saveAppStateToLocalStorage,
  syncFormInputsFromState,
  setMinVisibleRosterRows,
  setTieBreakCheckTimer,
  setActiveTieBreakSignature,
  setLastDismissedTieBreakSignature,
  clearMasterRosterNames,
  applyNormalizedStoreSnapshot,
  resetStoreToDefaults,
  sanitizeRosterEntryName
} from "../state/store.js";
import {
  isSectionPlayByeGame,
  isSectionPlayWaveByeGame,
  getMatchScoreRecord,
  computeUpdatedBracketMatchResult
} from "../engine/schedule.js";
import {
  showImportStatus,
  checkSectionPlayTieBreakWarning,
  showSectionSizeWarningModal,
  closeSectionSizeWarningModal,
  closeSkipsMismatchModal,
  clearTieBreakWarningBanner
} from "../ui/modals.js";
import {
  renderTieBreakPriorityMenu,
  renderPriorityGreensTable,
  updatePrioritySummaryDisplay,
  updateEstimatedMatchTime,
  renderMasterRosterTable,
  updateScorecardFooterTotalsLive,
  syncTournamentFormatViewVisibility,
  syncBalancingModeUI,
  updateUI
} from "../ui/renderers.js";

export const appStateActions = {
  setTournamentName(val) {
    return updateTournamentName(val);
  },
  adjustBowlers(delta) {
    return adjustBowlers(delta);
  },
  updateRosterCell(teamIdx, posIdx, val) {
    const cappedVal = sanitizeRosterEntryName(val);
    if (!masterRoster[teamIdx]) masterRoster[teamIdx] = ['', '', '', ''];
    masterRoster[teamIdx][posIdx] = cappedVal;

    if (typeof document !== 'undefined') {
      const inputEl = document.getElementById(`roster_input_${teamIdx}_${posIdx}`);
      if (inputEl && inputEl.value !== cappedVal) {
        inputEl.value = cappedVal;
      }
    }

    let lastFilledRow = -1;
    for (let r = 0; r < 160; r++) {
      if (masterRoster[r] && masterRoster[r].some(name => name && name.trim() !== '')) {
        lastFilledRow = r;
      }
    }

    const newRequiredVisible = Math.max(10, Math.min(160, lastFilledRow + 3));
    if (newRequiredVisible > minVisibleRosterRows) {
      setMinVisibleRosterRows(newRequiredVisible);
      renderMasterRosterTable();
    }

    saveAppStateToLocalStorage();
    updateUI();
  },
  randomizeRosterColumn(colIdx) {
    const nonBlankNames = [];
    for (let i = 0; i < 160; i++) {
      const val = masterRoster[i] && masterRoster[i][colIdx] ? masterRoster[i][colIdx].trim() : '';
      if (val) nonBlankNames.push(val);
    }

    for (let i = nonBlankNames.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [nonBlankNames[i], nonBlankNames[j]] = [nonBlankNames[j], nonBlankNames[i]];
    }

    for (let i = 0; i < 160; i++) {
      if (!masterRoster[i]) masterRoster[i] = ['', '', '', ''];
      masterRoster[i][colIdx] = i < nonBlankNames.length ? nonBlankNames[i] : '';
    }

    saveAppStateToLocalStorage();
    updateUI();
  },
  clearAllRosterNames() {
    clearMasterRosterNames();
    renderMasterRosterTable();
    saveAppStateToLocalStorage();
    updateUI();
  },
  setMatchResult(teamLabel, matchNum, val) {
    if (isSectionPlayWaveByeGame(teamLabel, matchNum)) return;
    if (!matchResultStore[teamLabel]) matchResultStore[teamLabel] = {};
    if (!matchResultStore[teamLabel][matchNum]) {
      matchResultStore[teamLabel][matchNum] = { outcome: '', ends: '', ptsFor: '', ptsAgainst: '' };
    }
    const current = matchResultStore[teamLabel][matchNum].outcome;
    matchResultStore[teamLabel][matchNum].outcome = (current === val) ? '' : val;
    saveAppStateToLocalStorage();
    updateUI();
  },
  setScoreMetric(teamLabel, matchNum, field, val) {
    if (isSectionPlayWaveByeGame(teamLabel, matchNum)) return;
    if (isSectionPlayByeGame(teamLabel, matchNum)) {
      if (!matchResultStore[teamLabel]) matchResultStore[teamLabel] = {};
      matchResultStore[teamLabel][matchNum] = { outcome: 'W', ends: '0', ptsFor: '0', ptsAgainst: '0' };
      updateScorecardFooterTotalsLive(teamLabel);
      saveAppStateToLocalStorage();
      return;
    }

    const cleanVal = String(val || '').replace(/[^0-9]/g, '');
    if (!matchResultStore[teamLabel]) matchResultStore[teamLabel] = {};
    if (!matchResultStore[teamLabel][matchNum]) {
      matchResultStore[teamLabel][matchNum] = { outcome: '', ends: '', ptsFor: '', ptsAgainst: '' };
    }
    matchResultStore[teamLabel][matchNum][field] = cleanVal;
    updateScorecardFooterTotalsLive(teamLabel);
    saveAppStateToLocalStorage();

    if (teamLabel.startsWith('SEC_SC_')) {
      if (tieBreakCheckTimer) clearTimeout(tieBreakCheckTimer);
      setTieBreakCheckTimer(setTimeout(() => {
        checkSectionPlayTieBreakWarning();
      }, 650));
    }
  },
  handleScoreMetricBlur(teamLabel) {
    if (teamLabel && teamLabel.startsWith('SEC_SC_')) {
      if (tieBreakCheckTimer) {
        clearTimeout(tieBreakCheckTimer);
        setTieBreakCheckTimer(null);
      }
      checkSectionPlayTieBreakWarning();
    }
  },
  addPriorityGreenRow(focusCol = null) {
    priorityGreens.push({ name: '', startRink: 1, endRink: 8 });
    saveAppStateToLocalStorage();
    const newRowIdx = priorityGreens.length - 1;
    if (focusCol !== null) {
      renderPriorityGreensTable({ row: newRowIdx, col: focusCol });
    } else {
      renderPriorityGreensTable();
    }
  },
  handlePriorityInput(index, field, val) {
    if (!priorityGreens[index]) return;

    const prevName = priorityGreens[index].name;

    if (field === 'name') {
      priorityGreens[index][field] = String(val || '').slice(0, 5);
    } else if (field === 'startRink') {
      priorityGreens[index][field] = parseInt(val, 10) || 1;
    } else if (field === 'endRink') {
      let parsedVal = parseInt(val, 10) || 1;
      if (parsedVal > 12) parsedVal = 12;
      priorityGreens[index][field] = parsedVal;
    } else {
      priorityGreens[index][field] = val;
    }

    const wasBlank = !prevName || prevName.trim() === '';
    const isBlank = !val || String(val).trim() === '';

    if (field === 'name' && (wasBlank !== isBlank)) {
      if (isBlank && index === priorityGreens.length - 2 && priorityGreens.length > 3) {
        while (priorityGreens.length > 3 && priorityGreens[priorityGreens.length - 1].name.trim() === '') {
          priorityGreens.pop();
        }
        saveAppStateToLocalStorage();
        const targetRow = Math.min(index, priorityGreens.length - 1);
        renderPriorityGreensTable({ row: targetRow, col: 0 });
        updateUI();
        return;
      }

      saveAppStateToLocalStorage();
      renderPriorityGreensTable({ row: index, col: 0 });

      if (!isBlank && index === priorityGreens.length - 1) {
        appStateActions.addPriorityGreenRow(null);
        const currentInput = document.getElementById(`priority_input_${index}_0`);
        if (currentInput) currentInput.focus();
      }
      updateUI();
      return;
    }

    updatePrioritySummaryDisplay();
    saveAppStateToLocalStorage();
    updateUI();
  },
  setTournamentFormat(fmt) {
    state.selectedTournamentFormat = fmt;
    if (fmt !== 'sectionKnockout') {
      closeSectionSizeWarningModal();
      clearTieBreakWarningBanner();
    }
    saveAppStateToLocalStorage();
    updateUI();
  },
  setRounds(roundsVal) {
    state.selectedRounds = parseInt(roundsVal, 10) || 3;
    updateUI();
    saveAppStateToLocalStorage();
  },
  setEnds(endsVal) {
    state.selectedEnds = parseInt(endsVal, 10) || 8;
    updateUI();
    saveAppStateToLocalStorage();
  },
  setMatchPoints(pointsVal) {
    state.selectedMatchPoints = pointsVal || '3_1';
    updateUI();
    saveAppStateToLocalStorage();
  },
  setMatchFormatSelection(val) {
    if (val === 'bestFit') {
      state.isBestFitActive = true;
    } else {
      state.isBestFitActive = false;
      state.selectedFormat = val;
    }
    updateUI();
    saveAppStateToLocalStorage();
  },
  setSectionSize(sizeVal) {
    state.selectedSectionSize = sizeVal;
    const parsedSize = parseInt(sizeVal, 10);
    if (!isNaN(parsedSize) && parsedSize >= 6) {
      showSectionSizeWarningModal();
    } else {
      closeSectionSizeWarningModal();
    }
    saveAppStateToLocalStorage();
    updateUI();
  },
  setSectionQualifying(qualVal) {
    state.selectedSectionQualifying = qualVal;
    saveAppStateToLocalStorage();
    updateUI();
  },
  setSectionBracketTransition(transVal) {
    if (state.selectedTournamentFormat === 'sectionKnockout') {
      state.selectedSectionBracketTransition = transVal;
      saveAppStateToLocalStorage();
      updateUI();
    }
  },
  setLifeSystem(lifeVal) {
    if (state.selectedTournamentFormat === 'roundRobin') return;
    state.selectedLifeSystem = lifeVal || 'singleLife';
    saveAppStateToLocalStorage();
    updateUI();
  },
  setSinglesRaceTo(pointsVal) {
    if (state.selectedFormat !== 'singles') return;
    const parsed = parseInt(pointsVal, 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= 50) {
      state.singlesRaceTo = parsed;
      updateEstimatedMatchTime();
      saveAppStateToLocalStorage();
      return true;
    }
    return false;
  },
  normalizeSinglesRaceToInput(inputEl) {
    if (state.selectedFormat !== 'singles' || !inputEl) return;
    let parsed = parseInt(inputEl.value, 10);
    if (isNaN(parsed) || parsed < 1) parsed = 21;
    if (parsed > 50) parsed = 50;
    inputEl.value = parsed;
    state.singlesRaceTo = parsed;
    updateEstimatedMatchTime();
    saveAppStateToLocalStorage();
  },
  setBalancingMode(mode) {
    state.balancingMode = mode;
    syncBalancingModeUI();
    updateUI();
    saveAppStateToLocalStorage();
  },
  setScheduleView(mode) {
    if (mode === 'tabs' && state.selectedTournamentFormat !== 'roundRobin') return;
    state.viewMode = mode;
    syncTournamentFormatViewVisibility();
    saveAppStateToLocalStorage();
  },
  resetAll() {
    resetStoreToDefaults();
    closeSkipsMismatchModal();
    closeSectionSizeWarningModal();
    clearTieBreakWarningBanner();
    syncFormInputsFromState();

    renderPriorityGreensTable();
    renderTieBreakPriorityMenu();
    updateUI();
    saveAppStateToLocalStorage();
  }
};

export function moveTieBreakPriorityItem(index, delta) {
  if (index <= 0) return;
  const order = [...getActiveTieBreakOrder()];
  const targetIndex = index + delta;
  if (targetIndex < 1 || targetIndex >= order.length) return;
  const [moved] = order.splice(index, 1);
  order.splice(targetIndex, 0, moved);
  state.tieBreakPriorityOrder = normalizeTieBreakPriorityOrder(order);
  defaultState.tieBreakPriorityOrder = [...state.tieBreakPriorityOrder];
  saveAppStateToLocalStorage();
  renderTieBreakPriorityMenu();
  updateUI();
}

export function updateTournamentName(val) {
  const cleanVal = String(val || '').slice(0, 15).replace(/[/\\?%*:|"<>]/g, '');
  state.tournamentName = cleanVal;

  const titleInput = document.getElementById('tournamentNameInput');
  if (titleInput && titleInput.value !== cleanVal) {
    titleInput.value = cleanVal;
  }
  saveAppStateToLocalStorage();
}

export function handleTournamentNameKeyDown(e) {
  if (e.key === 'Enter' || e.keyCode === 13) {
    e.preventDefault();
    e.stopPropagation();
    const nextTarget = document.getElementById('btnBowlersDec');
    if (nextTarget) nextTarget.focus();
  }
}

export function addPriorityGreenRow(focusCol = null) {
  return appStateActions.addPriorityGreenRow(focusCol);
}

export function handlePriorityInput(index, field, val) {
  return appStateActions.handlePriorityInput(index, field, val);
}


export async function printCurrentScheduleView() {
  const result = await platformAdapters.printView({
    title: state.tournamentName || getDefaultTournamentName(),
    sectionId: 'scheduleSection'
  });
  if (result && !result.ok) {
    showImportStatus('Printing is not supported in this WebView. Export your tournament JSON or use system share.', true);
  }
}

export function setScheduleView(mode) {
  return appStateActions.setScheduleView(mode);
}

export function adjustBowlers(delta) {
  const newTotal = Math.max(2, Math.min(160, state.totalBowlers + delta));
  if (newTotal !== state.totalBowlers) {
    state.totalBowlers = newTotal;
    const bowlersVal = document.getElementById('bowlersValue');
    if (bowlersVal) bowlersVal.innerText = state.totalBowlers;
    updateUI();
    saveAppStateToLocalStorage();
  }
}

export function setBalancingMode(mode) {
  return appStateActions.setBalancingMode(mode);
}

export function onFormatChange() {
  const selectEl = document.getElementById('formatSelect');
  if (!selectEl) return;
  appStateActions.setMatchFormatSelection(selectEl.value);
}

export function onTournamentFormatChange() {
  const tFormatEl = document.getElementById('tournamentFormatSelect');
  if (tFormatEl) {
    appStateActions.setTournamentFormat(tFormatEl.value);
  }
}

export function onSectionSizeChange() {
  const sSizeEl = document.getElementById('sectionSizeSelect');
  if (sSizeEl) {
    appStateActions.setSectionSize(sSizeEl.value);
  }
}

export function onSectionQualifyingChange() {
  const sQualEl = document.getElementById('sectionQualifyingSelect');
  if (sQualEl) {
    appStateActions.setSectionQualifying(sQualEl.value);
  }
}

export function onLifeSystemChange() {
  if (state.selectedTournamentFormat === 'roundRobin') return;
  const lifeSysEl = document.getElementById('lifeSystemSelect');
  if (lifeSysEl) {
    appStateActions.setLifeSystem(lifeSysEl.value);
  }
}

export function onSectionBracketTransitionChange() {
  if (state.selectedTournamentFormat === 'sectionKnockout') {
    const transEl = document.getElementById('sectionBracketTransitionSelect');
    if (transEl) {
      appStateActions.setSectionBracketTransition(transEl.value);
    }
  }
}

export function onMatchPointsChange() {
  const matchPointsEl = document.getElementById('matchPointsSelect');
  if (matchPointsEl) {
    appStateActions.setMatchPoints(matchPointsEl.value);
  }
}

export function onSinglesRaceToChange(val) {
  return appStateActions.setSinglesRaceTo(val);
}

export function onSinglesRaceToBlur(inputEl) {
  return appStateActions.normalizeSinglesRaceToInput(inputEl);
}

export function onRoundsChange() {
  if (state.selectedTournamentFormat === 'knockout' || state.selectedTournamentFormat === 'sectionKnockout') return;
  const roundsEl = document.getElementById('roundsSelect');
  if (roundsEl) {
    appStateActions.setRounds(roundsEl.value);
  }
}

export function onEndsChange() {
  const endsEl = document.getElementById('endsSelect');
  if (endsEl) {
    appStateActions.setEnds(endsEl.value);
  }
}

export function resetAllAppData() {
  return appStateActions.resetAll();
}

export function clearAllRosterNames() {
  clearMasterRosterNames();
  renderMasterRosterTable();
  saveAppStateToLocalStorage();
  updateUI();
}

export async function exportFullTournamentJSON() {
  try {
    await saveAppStateToLocalStorage();
    const rawSnapshot = await loadTournamentSnapshot();
    const normalized = normalizeLoadedState(rawSnapshot);
    const payload = {
      appName: 'Lawn Bowls Tournament Planner Engine',
      version: 200,
      exportDate: new Date().toISOString(),
      state: normalized ? normalized.state : state,
      priorityGreens: normalized ? normalized.priorityGreens : priorityGreens,
      masterRoster: normalized ? normalized.masterRoster : masterRoster,
      minVisibleRosterRows: normalized ? normalized.minVisibleRosterRows : minVisibleRosterRows,
      matchResultStore: normalized ? normalized.matchResultStore : matchResultStore,
      modeScorecardStore: normalized ? normalized.modeScorecardStore : modeScorecardStore,
      tieBreakPlayoffStore: normalized ? normalized.tieBreakPlayoffStore : tieBreakPlayoffStore
    };

    const jsonStr = JSON.stringify(payload, null, 2);
    const safeName = (state.tournamentName || getDefaultTournamentName())
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 15);

    const exported = await platformAdapters.exportJsonNativeOrWeb(`${safeName}.json`, jsonStr);
    if (!exported) {
      showImportStatus('Unable to export tournament file in this browser context.', true);
    }
  } catch (err) {
    showImportStatus('Unable to export tournament file in this browser context.', true);
  }
}

export async function triggerFileInput() {
  const fileInput = document.getElementById('importJsonFileInput');
  const outcome = await platformAdapters.importJsonNativeOrWeb(fileInput);
  if (!outcome || outcome.delegatedToInput || outcome.cancelled) return;
  if (outcome.parsed) {
    applyImportedTournamentData(outcome.parsed);
    return;
  }
  showImportStatus('Could not read the selected file.', true);
}

export function applyImportedTournamentData(parsed, fileInputEl = null) {
  try {
    const normalized = normalizeLoadedState(parsed);
    if (normalized) {
      applyNormalizedStoreSnapshot(normalized);
      closeSkipsMismatchModal();
      closeSectionSizeWarningModal();
      clearTieBreakWarningBanner();
      setLastDismissedTieBreakSignature('');
      setActiveTieBreakSignature('');
      syncFormInputsFromState();

      renderPriorityGreensTable();
      renderTieBreakPriorityMenu();
      saveAppStateToLocalStorage();
      updateUI();
      showImportStatus(`Imported tournament "${state.tournamentName || 'Tournament'}" successfully.`);
    } else {
      showImportStatus('The selected file does not contain valid tournament data.', true);
    }
  } catch (err) {
    showImportStatus('Could not parse the selected file. Please ensure it is a valid JSON tournament backup file.', true);
  } finally {
    if (fileInputEl) fileInputEl.value = '';
  }
}

export function importFullTournamentJSON(event) {
  const file = event && event.target && event.target.files ? event.target.files[0] : null;
  if (!file) return;

  platformAdapters.readJsonFile(
    file,
    function (parsed) {
      applyImportedTournamentData(parsed, event.target);
    },
    function () {
      showImportStatus('Could not read the selected file.', true);
      if (event && event.target) event.target.value = '';
    }
  );
}

export function randomizeRosterColumn(colIdx) {
  return appStateActions.randomizeRosterColumn(colIdx);
}

export function updateRosterCell(teamIdx, posIdx, val) {
  return appStateActions.updateRosterCell(teamIdx, posIdx, val);
}

export function setMatchResult(teamLabel, matchNum, val) {
  return appStateActions.setMatchResult(teamLabel, matchNum, val);
}

export function setScoreMetric(teamLabel, matchNum, field, val) {
  return appStateActions.setScoreMetric(teamLabel, matchNum, field, val);
}

export function handleScoreMetricBlur(teamLabel) {
  return appStateActions.handleScoreMetricBlur(teamLabel);
}

export function setBracketMatchOutcome(matchId, side, outcome) {
  const current = getMatchScoreRecord(matchId);
  const updated = computeUpdatedBracketMatchResult(current, side, outcome);
  modeScorecardStore[matchId] = updated;
  saveAppStateToLocalStorage();
  updateUI();
}

export function updateBracketMatchScore(matchId, side, rawVal) {
  const cleanVal = String(rawVal || '').replace(/[^0-9]/g, '');
  const current = getMatchScoreRecord(matchId);
  const updated = {
    scoreA: side === 'A' ? cleanVal : current.scoreA,
    scoreB: side === 'B' ? cleanVal : current.scoreB,
    winner: current.winner || ''
  };

  const numA = updated.scoreA !== '' ? parseInt(updated.scoreA, 10) : null;
  const numB = updated.scoreB !== '' ? parseInt(updated.scoreB, 10) : null;

  if (numA !== null && numB !== null && !isNaN(numA) && !isNaN(numB)) {
    if (numA > numB) updated.winner = 'A';
    else if (numB > numA) updated.winner = 'B';
    else updated.winner = '';
  } else {
    updated.winner = '';
  }

  modeScorecardStore[matchId] = updated;
  saveAppStateToLocalStorage();
  updateUI();
}

export function recordOneEndPlayoffWinner(playoffId, matchKey, winnerLabel) {
  if (!tieBreakPlayoffStore[playoffId]) {
    tieBreakPlayoffStore[playoffId] = { results: [] };
  }
  const results = Array.isArray(tieBreakPlayoffStore[playoffId].results) ? tieBreakPlayoffStore[playoffId].results : [];
  const existingIdx = results.findIndex(r => r.matchKey === matchKey);
  if (existingIdx >= 0) {
    results[existingIdx] = { matchKey, winnerLabel };
  } else {
    results.push({ matchKey, winnerLabel });
  }
  tieBreakPlayoffStore[playoffId].results = results;
  saveAppStateToLocalStorage();
  updateUI();
}
