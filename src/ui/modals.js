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
  getCurrentRuleWarningSignature
} from "../engine/rules.js";
import {
  getResolvedSectionQualifyingAllocations,
  computeTieBreakSignature
} from "../engine/schedule.js";
import { setScheduleView } from "../actions/appActions.js";

function normalizeInlineBannerText(text) {
  return String(text || '')
    .replace(/^WARNING\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatWarningBannerText(text) {
  const clean = String(text || '').trim();
  if (!clean) return '';
  return /^WARNING\b/i.test(clean) ? clean : `WARNING ${clean}`;
}

export function syncInlineWarningsColumnVisibility() {
  if (typeof document === 'undefined') return;
  const col = document.getElementById('inlineWarningsColumn');
  const rinksBox = document.getElementById('insufficientRinksInlineWarning');
  const ruleBox = document.getElementById('tournamentRuleInlineWarning');
  const stackBox = document.getElementById('inlineAlertsStack');

  const hasStackItems = !!(stackBox && stackBox.children.length > 0);
  if (stackBox) {
    stackBox.classList.toggle('hidden', !hasStackItems);
  }

  const hasRinks = !!(rinksBox && !rinksBox.classList.contains('hidden'));
  const hasRule = !!(ruleBox && !ruleBox.classList.contains('hidden'));
  if (col) {
    col.classList.toggle('hidden', !(hasRinks || hasRule || hasStackItems));
  }
}

function findExistingInlineRedBannerByText(text) {
  if (typeof document === 'undefined') return null;
  const targetNorm = normalizeInlineBannerText(text);
  if (!targetNorm) return null;

  const ruleBox = document.getElementById('tournamentRuleInlineWarning');
  const ruleMsg = document.getElementById('tournamentRuleInlineMessage');
  if (ruleBox && !ruleBox.classList.contains('hidden') && ruleMsg) {
    if (normalizeInlineBannerText(ruleMsg.innerText) === targetNorm) {
      return ruleBox;
    }
  }

  const stackBox = document.getElementById('inlineAlertsStack');
  if (stackBox) {
    const banners = stackBox.querySelectorAll('[data-inline-banner-key]');
    for (const banner of banners) {
      const msgEl = banner.querySelector('[data-inline-banner-message]');
      if (msgEl && normalizeInlineBannerText(msgEl.innerText) === targetNorm) {
        return banner;
      }
    }
  }

  return null;
}

function removeDuplicateStackBannersByText(text) {
  if (typeof document === 'undefined') return;
  const stackBox = document.getElementById('inlineAlertsStack');
  if (!stackBox) return;
  const targetNorm = normalizeInlineBannerText(text);
  if (!targetNorm) return;

  const banners = Array.from(stackBox.querySelectorAll('[data-inline-banner-key]'));
  banners.forEach((banner) => {
    const msgEl = banner.querySelector('[data-inline-banner-message]');
    if (msgEl && normalizeInlineBannerText(msgEl.innerText) === targetNorm) {
      banner.remove();
    }
  });
}

function showInlineRedBanner({ key, text, actionLabel = '', onAction = null, onDismiss = null }) {
  if (typeof document === 'undefined') return null;
  const formattedText = formatWarningBannerText(text);
  if (!formattedText) return null;

  const existingSameText = findExistingInlineRedBannerByText(formattedText);
  if (existingSameText) {
    existingSameText.classList.remove('hidden');
    syncInlineWarningsColumnVisibility();
    return existingSameText;
  }

  const stackBox = document.getElementById('inlineAlertsStack');
  if (!stackBox) return null;

  let banner = stackBox.querySelector(`[data-inline-banner-key="${key}"]`);
  if (!banner) {
    banner = document.createElement('div');
    banner.setAttribute('data-inline-banner-key', key);
    banner.className = 'flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-rose-50/95 border border-rose-200 text-rose-800';
    stackBox.appendChild(banner);
  }

  banner.innerHTML = '';

  const contentWrap = document.createElement('div');
  contentWrap.className = 'flex items-center space-x-2.5 flex-1 min-w-0';

  const icon = document.createElement('i');
  icon.className = 'ph-bold ph-warning text-base text-rose-600 flex-shrink-0';
  contentWrap.appendChild(icon);

  const msgEl = document.createElement('p');
  msgEl.setAttribute('data-inline-banner-message', 'true');
  msgEl.className = 'text-xs font-semibold leading-snug';
  msgEl.innerText = formattedText;
  contentWrap.appendChild(msgEl);

  banner.appendChild(contentWrap);

  if (actionLabel || typeof onDismiss === 'function') {
    const controlsWrap = document.createElement('div');
    controlsWrap.className = 'flex items-center gap-2 flex-shrink-0';

    if (actionLabel && typeof onAction === 'function') {
      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-lg shadow-xs transition';
      actionBtn.innerText = actionLabel;
      actionBtn.addEventListener('click', onAction);
      controlsWrap.appendChild(actionBtn);
    }

    if (typeof onDismiss === 'function') {
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Dismiss warning');
      closeBtn.className = 'w-6 h-6 rounded-md text-rose-700 hover:bg-rose-100 flex items-center justify-center transition';
      closeBtn.innerHTML = '<i class="ph-bold ph-x text-xs"></i>';
      closeBtn.addEventListener('click', onDismiss);
      controlsWrap.appendChild(closeBtn);
    }

    banner.appendChild(controlsWrap);
  }

  syncInlineWarningsColumnVisibility();
  return banner;
}

function hideInlineRedBanner(key) {
  if (typeof document === 'undefined') return;
  const stackBox = document.getElementById('inlineAlertsStack');
  if (!stackBox) return;
  const banner = stackBox.querySelector(`[data-inline-banner-key="${key}"]`);
  if (banner) {
    banner.remove();
  }
  syncInlineWarningsColumnVisibility();
}

export function showTournamentRuleWarningModal(message) {
  setActiveRuleWarningText(message || '');
  const inlineBox = document.getElementById('tournamentRuleInlineWarning');
  const inlineMsgEl = document.getElementById('tournamentRuleInlineMessage');
  if (!inlineBox || !inlineMsgEl) return;

  if (!activeRuleWarningText) {
    inlineBox.classList.add('hidden');
    syncInlineWarningsColumnVisibility();
    return;
  }

  const formatted = formatWarningBannerText(activeRuleWarningText);
  removeDuplicateStackBannersByText(formatted);
  inlineMsgEl.innerText = formatted;
  inlineBox.classList.remove('hidden');
  syncInlineWarningsColumnVisibility();
}

export function dismissTournamentRuleWarningModal() {
  const inlineBox = document.getElementById('tournamentRuleInlineWarning');
  if (inlineBox) inlineBox.classList.add('hidden');
  syncInlineWarningsColumnVisibility();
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
  const inlineBox = document.getElementById('tournamentRuleInlineWarning');
  const inlineMsgEl = document.getElementById('tournamentRuleInlineMessage');
  const rinksInlineBox = document.getElementById('insufficientRinksInlineWarning');

  if (!activeRuleWarningText) {
    setLastDismissedRuleWarningSignature('');
    if (inlineBox) inlineBox.classList.add('hidden');
    syncInlineWarningsColumnVisibility();
    return;
  }

  if (rinksInlineBox) rinksInlineBox.classList.add('hidden');

  if (inlineBox && inlineMsgEl) {
    const formatted = formatWarningBannerText(activeRuleWarningText);
    removeDuplicateStackBannersByText(formatted);
    inlineMsgEl.innerText = formatted;
    inlineBox.classList.remove('hidden');
  }
  syncInlineWarningsColumnVisibility();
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
  setActiveTieBreakSignature(signature);
  const messages = unresolvedTies.map((tie) => {
    const names = tie.tiedEntries.map(e => e.team.label).join(' and ');
    return `Section ${tie.sectionLetter} has a tie between ${names} for the qualifying spot (${tie.spotsNeeded} spot${tie.spotsNeeded === 1 ? '' : 's'} available). A 1 END TIE BREAK is NEEDED.`;
  });

  showInlineRedBanner({
    key: 'tieBreak',
    text: messages.join(' '),
    actionLabel: 'View Tie Break Results',
    onAction: openTieBreakResultsFromModal,
    onDismiss: dismissTieBreakEndModal
  });
}

export function openTieBreakResultsFromModal() {
  hideInlineRedBanner('tieBreak');
  if (activeTieBreakSignature) {
    setLastDismissedTieBreakSignature(activeTieBreakSignature);
  }
  setScheduleView('tieBreakResults');
}

export function clearTieBreakWarningBanner() {
  hideInlineRedBanner('tieBreak');
}

export function checkSectionPlayTieBreakWarning() {
  if (state.selectedTournamentFormat !== 'sectionKnockout') {
    hideInlineRedBanner('tieBreak');
    return;
  }

  const { unresolvedTies, allNonByeMatchesCompleted } = getResolvedSectionQualifyingAllocations();
  if (!allNonByeMatchesCompleted || !unresolvedTies || unresolvedTies.length === 0) {
    setActiveTieBreakSignature('');
    hideInlineRedBanner('tieBreak');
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
    closeSkipsMismatchModal();
  }
}

export function showSkipsMismatchModal() {
  showInlineRedBanner({
    key: 'skipsMismatch',
    text: 'The Total Bowler count is not equal to the skips within the Roster at the bottom of this page, this is a warning only, adding names to the roster does not affect the functionality of this app as long as the bowlers know what team they are in, such as Team A or Team B etc.',
    onDismiss: closeSkipsMismatchModal
  });
}

export function closeSkipsMismatchModal() {
  hideInlineRedBanner('skipsMismatch');
}

export function showSectionSizeWarningModal() {
  showInlineRedBanner({
    key: 'sectionSizeWarning',
    text: 'Sections larger than 5 will be difficult to finish in 1 day unless the ends are reduced or a timer is used.',
    onDismiss: closeSectionSizeWarningModal
  });
}

export function closeSectionSizeWarningModal() {
  hideInlineRedBanner('sectionSizeWarning');
}

const DEFAULT_INSUFFICIENT_RINKS_MESSAGE = 'There are insufficient rinks available for all matches in a round. Extra rounds or sit-out byes have been scheduled to fit available rinks.';

export function checkInsufficientRinksWarning(hasInsufficientRinks, customMessage = '') {
  const inlineBox = document.getElementById('insufficientRinksInlineWarning');
  const msgEl = document.getElementById('insufficientRinksMessage');
  const ruleInlineBox = document.getElementById('tournamentRuleInlineWarning');
  if (!inlineBox) return;

  if (!hasInsufficientRinks || (ruleInlineBox && !ruleInlineBox.classList.contains('hidden'))) {
    inlineBox.classList.add('hidden');
    if (msgEl) msgEl.innerText = DEFAULT_INSUFFICIENT_RINKS_MESSAGE;
    syncInlineWarningsColumnVisibility();
    return;
  }

  if (msgEl) {
    msgEl.innerText = customMessage || DEFAULT_INSUFFICIENT_RINKS_MESSAGE;
  }
  inlineBox.classList.remove('hidden');
  syncInlineWarningsColumnVisibility();
}

export function dismissTieBreakEndModal() {
  hideInlineRedBanner('tieBreak');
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

  return false;
}
