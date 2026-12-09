import {
  state,
  masterRoster,
  lastDismissedTieBreakSignature,
  activeTieBreakSignature,
  activeRuleWarningText,
  lastDismissedRuleWarningSignature,
  isCurrentDrawUnresolved,
  setActiveRuleWarningText,
  setLastDismissedRuleWarningSignature,
  setActiveTieBreakSignature,
  setLastDismissedTieBreakSignature
} from "../state/store.js";
import {
  getCurrentRuleWarningSignature,
  isInlineCombinationResolutionWarning
} from "../engine/rules.js";
import {
  getResolvedSectionQualifyingAllocations,
  computeTieBreakSignature
} from "../engine/schedule.js";
import { setScheduleView } from "../actions/appActions.js";

export function showTournamentRuleWarningModal(message) {
  setActiveRuleWarningText(message || '');
  const modal = document.getElementById('tournamentRuleWarningModal');
  const msgEl = document.getElementById('tournamentRuleWarningMessage');
  if (!modal || !msgEl) return;
  msgEl.innerText = activeRuleWarningText;
  modal.classList.remove('hidden');
}

export function dismissTournamentRuleWarningModal() {
  const modal = document.getElementById('tournamentRuleWarningModal');
  if (modal) modal.classList.add('hidden');
  const currentSig = getCurrentRuleWarningSignature();
  if (currentSig) {
    setLastDismissedRuleWarningSignature(currentSig);
  }
  if (isCurrentDrawUnresolved) {
    renderUnresolvedDrawState();
  }
}

export function syncTournamentRuleWarningModal(warningText) {
  setActiveRuleWarningText(warningText || '');
  const modal = document.getElementById('tournamentRuleWarningModal');
  const msgEl = document.getElementById('tournamentRuleWarningMessage');
  const inlineBox = document.getElementById('tournamentRuleInlineWarning');
  const inlineMsgEl = document.getElementById('tournamentRuleInlineMessage');
  const rinksInlineBox = document.getElementById('insufficientRinksInlineWarning');

  if (!activeRuleWarningText) {
    setLastDismissedRuleWarningSignature('');
    if (modal) modal.classList.add('hidden');
    if (inlineBox) inlineBox.classList.add('hidden');
    return;
  }

  if (isInlineCombinationResolutionWarning(activeRuleWarningText)) {
    if (modal) modal.classList.add('hidden');
    if (rinksInlineBox) rinksInlineBox.classList.add('hidden');
    if (inlineBox && inlineMsgEl) {
      inlineMsgEl.innerText = 'WARNING ' + activeRuleWarningText;
      inlineBox.classList.remove('hidden');
    }
    return;
  }

  if (inlineBox) inlineBox.classList.add('hidden');
  if (!modal || !msgEl) return;

  msgEl.innerText = activeRuleWarningText;
  const currentSig = getCurrentRuleWarningSignature();
  if (currentSig === lastDismissedRuleWarningSignature) {
    modal.classList.add('hidden');
    return;
  }
  modal.classList.remove('hidden');
}

export function renderUnresolvedDrawState() {
  const containers = [
    'matchCardsContainer',
    'sectionPlayScorecardsContainer',
    'modeScorecardsContent',
    'sectionPlayContent',
    'bracketTreeContent',
    'tieBreakResultsContainer'
  ];
  containers.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  });
  const matrixBody = document.getElementById('matrixTableBody');
  if (matrixBody) matrixBody.innerHTML = '';
  const topBar = document.getElementById('bracketTopScrollbar');
  if (topBar) topBar.classList.add('hidden');
}

export function showImportStatus(message, isError = false) {
  const banner = document.getElementById('importStatusBanner');
  const textEl = document.getElementById('importStatusText');
  if (!banner || !textEl) return;

  textEl.innerText = message;
  banner.className = isError
    ? 'p-2.5 rounded-xl text-xs font-bold flex items-center justify-between bg-rose-50 text-rose-800 border border-rose-200'
    : 'p-2.5 rounded-xl text-xs font-bold flex items-center justify-between bg-emerald-50 text-emerald-800 border border-emerald-200';
  banner.classList.remove('hidden');
}

export function openTieBreakEndModal(unresolvedTies, signature) {
  const modal = document.getElementById('tieBreakEndModal');
  const msgContainer = document.getElementById('tieBreakEndModalMessages');
  if (!modal || !msgContainer) return;

  setActiveTieBreakSignature(signature);
  msgContainer.innerHTML = '';

  unresolvedTies.forEach((tie) => {
    const names = tie.tiedEntries.map(e => e.team.label).join(' and ');
    const p = document.createElement('p');
    p.className = 'text-xs font-semibold text-orange-600 leading-relaxed';
    p.innerText = `Section ${tie.sectionLetter} has a tie between ${names} for the qualifying spot (${tie.spotsNeeded} spot${tie.spotsNeeded === 1 ? '' : 's'} available). A 1 END TIE BREAK is NEEDED.`;
    msgContainer.appendChild(p);
  });

  modal.classList.remove('hidden');
}

export function openTieBreakResultsFromModal() {
  const modal = document.getElementById('tieBreakEndModal');
  if (modal) modal.classList.add('hidden');
  if (activeTieBreakSignature) {
    setLastDismissedTieBreakSignature(activeTieBreakSignature);
  }
  setScheduleView('tieBreakResults');
}

export function checkSectionPlayTieBreakWarning() {
  const modal = document.getElementById('tieBreakEndModal');
  if (state.selectedTournamentFormat !== 'sectionKnockout') {
    if (modal) modal.classList.add('hidden');
    return;
  }

  const { unresolvedTies, allNonByeMatchesCompleted } = getResolvedSectionQualifyingAllocations();
  if (!allNonByeMatchesCompleted || !unresolvedTies || unresolvedTies.length === 0) {
    setActiveTieBreakSignature('');
    if (modal) modal.classList.add('hidden');
    return;
  }

  const signature = computeTieBreakSignature(unresolvedTies);
  if (signature === lastDismissedTieBreakSignature) {
    return;
  }

  openTieBreakEndModal(unresolvedTies, signature);
}

export function checkBowlersSkipsMismatch() {
  const warningIcon = document.getElementById('bowlersWarningIcon');
  if (!warningIcon) return;

  let skipsCount = 0;
  for (let r = 0; r < 160; r++) {
    if (masterRoster[r] && masterRoster[r][0] && masterRoster[r][0].trim() !== '') {
      skipsCount++;
    }
  }

  if (state.totalBowlers !== skipsCount) {
    warningIcon.classList.remove('hidden');
  } else {
    warningIcon.classList.add('hidden');
  }
}

export function showSkipsMismatchModal() {
  const modal = document.getElementById('skipsMismatchModal');
  if (modal) modal.classList.remove('hidden');
}

export function closeSkipsMismatchModal() {
  const modal = document.getElementById('skipsMismatchModal');
  if (modal) modal.classList.add('hidden');
}

export function showSectionSizeWarningModal() {
  const modal = document.getElementById('sectionSizeWarningModal');
  if (modal) modal.classList.remove('hidden');
}

export function closeSectionSizeWarningModal() {
  const modal = document.getElementById('sectionSizeWarningModal');
  if (modal) modal.classList.add('hidden');
}

export function checkInsufficientRinksWarning(hasInsufficientRinks) {
  const inlineBox = document.getElementById('insufficientRinksInlineWarning');
  const ruleInlineBox = document.getElementById('tournamentRuleInlineWarning');
  if (!inlineBox) return;

  if (!hasInsufficientRinks || (ruleInlineBox && !ruleInlineBox.classList.contains('hidden'))) {
    inlineBox.classList.add('hidden');
    return;
  }

  inlineBox.classList.remove('hidden');
}

export function dismissTieBreakEndModal() {
  const modal = document.getElementById('tieBreakEndModal');
  if (modal) modal.classList.add('hidden');
  if (activeTieBreakSignature) {
    setLastDismissedTieBreakSignature(activeTieBreakSignature);
  }
}

export function closeTopActiveOverlay() {
  if (typeof document === 'undefined') return false;

  const popover = document.getElementById('tieBreakPriorityPopover');
  if (popover && !popover.classList.contains('hidden')) {
    popover.classList.add('hidden');
    const chevron = document.getElementById('tieBreakPriorityChevron');
    if (chevron) chevron.classList.remove('rotate-180');
    return true;
  }

  const tieBreakModal = document.getElementById('tieBreakEndModal');
  if (tieBreakModal && !tieBreakModal.classList.contains('hidden')) {
    dismissTieBreakEndModal();
    return true;
  }

  const sectionSizeModal = document.getElementById('sectionSizeWarningModal');
  if (sectionSizeModal && !sectionSizeModal.classList.contains('hidden')) {
    closeSectionSizeWarningModal();
    return true;
  }

  const skipsModal = document.getElementById('skipsMismatchModal');
  if (skipsModal && !skipsModal.classList.contains('hidden')) {
    closeSkipsMismatchModal();
    return true;
  }

  const ruleModal = document.getElementById('tournamentRuleWarningModal');
  if (ruleModal && !ruleModal.classList.contains('hidden')) {
    dismissTournamentRuleWarningModal();
    return true;
  }

  return false;
}
