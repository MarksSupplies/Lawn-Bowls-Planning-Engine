import {
  FORMAT_SPECS,
  TIE_BREAK_ITEMS,
  POSITIONS,
  state,
  priorityGreens,
  masterRoster,
  minVisibleRosterRows,
  matchResultStore,
  currentDrawResolution,
  isCurrentDrawUnresolved,
  roundRobinRinkOverflowWarningActive,
  getActiveTieBreakOrder,
  getTotalConfiguredRinks,
  getRequiredRosterCols,
  setMinVisibleRosterRows,
  setDrawResolutionState,
  MAX_ROSTER_NAME_LENGTH,
  sanitizeRosterEntryName
} from "../state/store.js";
import {
  evaluateTournamentSetupRules,
  getTeamLabel,
  parseTeamIndexFromLabel,
  formatDurationString,
  getTeamFormatMinutesPerEnd,
  estimateKnockoutRinkUsage,
  estimateSectionKnockoutRinkUsage
} from "../engine/rules.js";
import {
  generateSchedule,
  calculateSectionPlayTeams,
  resolveEffectiveSectionSize,
  getSectionPlayGroups,
  getAvailablePriorityRinkSlots,
  generateSectionPlayScheduleData,
  getBracketSeedingOrderForSize,
  computeKnockoutStageScheduleData,
  buildKnockoutBracketTeamScheduleMap,
  calculateKnockoutTeamDistribution,
  getMatchScoreRecord,
  calculateAdjustedSectionQualifyingSpots,
  getSectionPlayStandingsBySection,
  getResolvedSectionQualifyingAllocations,
  getSeededBracketTeams,
  buildPendingSectionQualifierPlaceholders,
  resolveBracketAdvancingTeam,
  resolveBracketLosingTeam,
  isBracketRealTeam,
  isBracketByeSlot,
  computeKnockoutBracketLayout,
  formatBracketTeamBowlersLabel,
  formatBracketSkipName,
  buildDoubleEliminationLosersRounds
} from "../engine/schedule.js";
import {
  syncTournamentRuleWarningModal,
  renderUnresolvedDrawState,
  checkSectionPlayTieBreakWarning,
  checkBowlersSkipsMismatch,
  checkInsufficientRinksWarning,
  clearTieBreakWarningBanner
} from "./modals.js";
import { addPriorityGreenRow } from "../actions/appActions.js";

export function sanitizeDomIdToken(rawToken) {
  return String(rawToken || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'item';
}

export function toggleTieBreakPriorityPopover(event) {
  if (event) event.stopPropagation();
  const popover = document.getElementById('tieBreakPriorityPopover');
  const chevron = document.getElementById('tieBreakPriorityChevron');
  if (!popover) return;
  const isHidden = popover.classList.contains('hidden');
  if (isHidden) {
    popover.classList.remove('hidden');
    if (chevron) chevron.classList.add('rotate-180');
  } else {
    popover.classList.add('hidden');
    if (chevron) chevron.classList.remove('rotate-180');
  }
}

export function closeTieBreakPriorityPopover() {
  const popover = document.getElementById('tieBreakPriorityPopover');
  const chevron = document.getElementById('tieBreakPriorityChevron');
  if (popover && !popover.classList.contains('hidden')) {
    popover.classList.add('hidden');
  }
  if (chevron) chevron.classList.remove('rotate-180');
}

export function renderTieBreakPriorityMenu() {
  const listEl = document.getElementById('tieBreakPriorityList');
  const summaryEl = document.getElementById('tieBreakPrioritySummaryText');
  const order = getActiveTieBreakOrder();

  if (summaryEl) {
    const topTwo = order.slice(0, 2).map((key, i) => {
      const item = TIE_BREAK_ITEMS[key];
      return `${i + 1}. ${item ? item.label : key}`;
    });
    summaryEl.innerText = `${topTwo.join(', ')}...`;
  }

  if (!listEl) return;
  listEl.innerHTML = '';

  order.forEach((key, idx) => {
    const item = TIE_BREAK_ITEMS[key];
    if (!item) return;
    const isLockedFirst = idx === 0;
    const isFirstMovable = idx === 1;
    const isLast = idx === order.length - 1;

    const row = document.createElement('div');
    row.className = isLockedFirst
      ? 'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 text-xs'
      : 'flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs';

    const upDisabled = isLockedFirst || isFirstMovable;
    const downDisabled = isLockedFirst || isLast;

    row.innerHTML = `
      <div class="flex items-center gap-2 min-w-0">
        <span class="w-5 h-5 rounded-md ${isLockedFirst ? 'bg-emerald-700 text-white' : 'bg-slate-800 text-white'} font-extrabold text-[10px] flex items-center justify-center flex-shrink-0">
          ${idx + 1}
        </span>
        <span class="font-bold text-slate-800 truncate">${item.label}</span>
      </div>
      <div class="flex items-center gap-1 flex-shrink-0">
        ${isLockedFirst
          ? '<span class="text-[10px] font-bold text-emerald-700 px-1.5 py-0.5">Locked</span>'
          : `
            <button type="button" ${upDisabled ? 'disabled' : `onclick="moveTieBreakPriorityItem(${idx}, -1)"`}
              class="w-6 h-6 rounded-md border border-slate-300 bg-white flex items-center justify-center text-slate-700 ${upDisabled ? 'opacity-35 cursor-not-allowed' : 'hover:bg-slate-100 active:bg-slate-200'}"
              title="Move up">
              <i class="ph-bold ph-caret-up text-[10px]"></i>
            </button>
            <button type="button" ${downDisabled ? 'disabled' : `onclick="moveTieBreakPriorityItem(${idx}, 1)"`}
              class="w-6 h-6 rounded-md border border-slate-300 bg-white flex items-center justify-center text-slate-700 ${downDisabled ? 'opacity-35 cursor-not-allowed' : 'hover:bg-slate-100 active:bg-slate-200'}"
              title="Move down">
              <i class="ph-bold ph-caret-down text-[10px]"></i>
            </button>
          `
        }
      </div>
    `;
    listEl.appendChild(row);
  });
}

export function renderPriorityGreensTable(restoreFocusTarget = null) {
  const tbody = document.getElementById('priorityGreensTableBody');
  if (!tbody) return;

  tbody.innerHTML = '';

  priorityGreens.forEach((item, index) => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-slate-50 transition-colors';

    const isRowDisabled = !item.name || item.name.trim() === '';
    const disabledInputStyle = isRowDisabled
      ? 'bg-slate-200 text-slate-400 cursor-not-allowed opacity-60 border-slate-300'
      : 'bg-slate-50 border-slate-200 text-slate-800 focus:bg-white focus:border-bowls-700';

    tr.innerHTML = `
      <td class="p-2 text-center font-bold text-slate-600 bg-slate-50 border-r border-slate-200">#${index + 1}</td>
      <td class="p-2 border-r border-slate-200">
        <input type="text" maxlength="5" value="${item.name || ''}"
          id="priority_input_${index}_0"
          data-row="${index}" data-col="0"
          placeholder="N/A"
          enterkeyhint="next"
          oninput="handlePriorityInput(${index}, 'name', this.value, 0)"
          class="priority-nav-input w-full bg-slate-50 border border-slate-200 focus:bg-white focus:border-bowls-700 rounded px-2 py-1 font-bold text-slate-800 text-xs outline-none transition uppercase placeholder:normal-case placeholder:font-normal placeholder:text-slate-400" />
      </td>
      <td class="p-2 border-r border-slate-200">
        <input type="number" min="1" max="50" value="${item.startRink}"
          id="priority_input_${index}_1"
          data-row="${index}" data-col="1"
          enterkeyhint="next"
          ${isRowDisabled ? 'disabled' : ''}
          oninput="handlePriorityInput(${index}, 'startRink', this.value, 1)"
          class="priority-nav-input w-full ${disabledInputStyle} rounded px-2 py-1 font-bold text-xs outline-none transition" />
      </td>
      <td class="p-2">
        <input type="number" min="1" max="12" value="${item.endRink}"
          id="priority_input_${index}_2"
          data-row="${index}" data-col="2"
          enterkeyhint="${index === priorityGreens.length - 1 ? 'done' : 'next'}"
          ${isRowDisabled ? 'disabled' : ''}
          oninput="handlePriorityInput(${index}, 'endRink', this.value, 2)"
          class="priority-nav-input w-full ${disabledInputStyle} rounded px-2 py-1 font-bold text-xs outline-none transition" />
      </td>
    `;
    tbody.appendChild(tr);
  });

  if (priorityGreens.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="p-3 text-center text-slate-400 italic">No priority greens defined. Enter a Green ID to begin.</td></tr>`;
  }

  updatePrioritySummaryDisplay();
  attachPriorityKeyboardNav();

  if (restoreFocusTarget) {
    const { row, col } = restoreFocusTarget;
    const targetInput = document.getElementById(`priority_input_${row}_${col}`);
    if (targetInput && !targetInput.disabled) {
      targetInput.focus();
      try { targetInput.select(); } catch (e) {}
    }
  }
}

export function updatePrioritySummaryDisplay() {
  const summaryContainer = document.getElementById('priorityCombinedSummary');
  if (!summaryContainer) return;
  summaryContainer.innerHTML = '';

  priorityGreens.forEach((item, index) => {
    const isRowDisabled = !item.name || item.name.trim() === '';
    const rawNameUpper = item.name ? item.name.toUpperCase() : '';
    const greenLabel = !isRowDisabled ? rawNameUpper : `(GREEN ${index + 1})`;
    const summaryText = !isRowDisabled
      ? `${greenLabel} Rink ${item.startRink || 1}-${item.endRink || 8}`
      : 'Disabled (No Green ID)';

    if (!isRowDisabled) {
      const chip = document.createElement('span');
      chip.className = 'bg-white text-emerald-900 border border-emerald-300 font-bold px-2 py-0.5 rounded shadow-2xs uppercase';
      chip.innerText = summaryText;
      summaryContainer.appendChild(chip);
    }
  });

  if (summaryContainer.children.length === 0) {
    summaryContainer.innerHTML = `<span class="text-slate-400 italic">None defined</span>`;
  }
}

export function attachPriorityKeyboardNav() {
  const inputs = document.querySelectorAll('.priority-nav-input');

  inputs.forEach(input => {
    input.addEventListener('keydown', function(e) {
      const key = e.key;
      const isEnter = key === 'Enter' || e.keyCode === 13 || e.which === 13;
      const isArrowUp = key === 'ArrowUp';
      const isArrowDown = key === 'ArrowDown';
      const isArrowLeft = key === 'ArrowLeft';
      const isArrowRight = key === 'ArrowRight';

      if (!isEnter && !isArrowUp && !isArrowDown && !isArrowLeft && !isArrowRight) return;

      e.preventDefault();
      e.stopPropagation();

      const row = parseInt(this.getAttribute('data-row'), 10);
      const col = parseInt(this.getAttribute('data-col'), 10);
      const totalRows = priorityGreens.length;
      const isLastRow = (row === totalRows - 1);

      let targetRow = row;
      let targetCol = col;

      if (isEnter || isArrowRight) {
        if (col < 2) {
          targetCol = col + 1;
        } else if (isLastRow) {
          addPriorityGreenRow(0);
          return;
        } else {
          targetRow = row + 1;
          targetCol = 0;
        }
      } else if (isArrowLeft) {
        if (col > 0) {
          targetCol = col - 1;
        } else if (row > 0) {
          targetRow = row - 1;
          targetCol = 2;
        }
      } else if (isArrowUp) {
        if (row > 0) targetRow = row - 1;
      } else if (isArrowDown) {
        if (row < totalRows - 1) targetRow = row + 1;
      }

      const nextInput = document.getElementById(`priority_input_${targetRow}_${targetCol}`);
      if (nextInput && !nextInput.disabled) {
        nextInput.focus();
        try { nextInput.select(); } catch (err) {}
      }
    });
  });
}

export function updateEstimatedMatchTime() {
  const standardWrapper = document.getElementById('standardDurationWrapper');
  const singlesNote = document.getElementById('singlesDurationNote');
  const matchDisplayEl = document.getElementById('estimatedMatchTimeDisplay');
  const gameDisplayEl = document.getElementById('estimatedGameTimeDisplay');
  const sectionPlayDisplayEl = document.getElementById('estimatedSectionPlayTimeDisplay');
  const knockoutDisplayEl = document.getElementById('estimatedKnockoutTimeDisplay');

  if (standardWrapper) standardWrapper.classList.remove('hidden');

  const tFormat = state.selectedTournamentFormat;
  const ends = state.selectedEnds || 8;

  if (tFormat === 'roundRobin') {
    const rounds = state.selectedRounds || 3;
    let gameMinutes = 0;
    let totalMatchMinutes = 0;

    if (state.selectedFormat === 'singles') {
      if (singlesNote) {
        singlesNote.innerHTML = 'Singles: first to 21 points typically lasts <span class="font-bold">1.5 - 2.5 hours</span> (using a 2 hr timer is recommended, however the above timings are broad estimates only, based on the number of points selected for a singles win)';
        singlesNote.classList.remove('hidden');
      }
      const raceToPoints = state.singlesRaceTo || 21;
      const rawGameMinutes = 5.714 * raceToPoints;
      gameMinutes = Math.round(rawGameMinutes);
      totalMatchMinutes = Math.round(rawGameMinutes * rounds);
    } else {
      if (singlesNote) singlesNote.classList.add('hidden');
      const minutesPerEnd = getTeamFormatMinutesPerEnd(state.selectedFormat);
      gameMinutes = ends * minutesPerEnd;
      totalMatchMinutes = rounds * gameMinutes;
    }

    if (matchDisplayEl) matchDisplayEl.innerText = formatDurationString(totalMatchMinutes);
    if (gameDisplayEl) gameDisplayEl.innerText = formatDurationString(gameMinutes);
    if (sectionPlayDisplayEl) sectionPlayDisplayEl.innerText = '--';
    if (knockoutDisplayEl) knockoutDisplayEl.innerText = '--';
    return;
  }

  if (tFormat === 'knockout') {
    const distResult = calculateKnockoutTeamDistribution();
    const totalTeams = Math.max(2, distResult.teams.length);
    let bracketSize = 2;
    while (bracketSize < totalTeams) bracketSize *= 2;
    const baseBracketRounds = Math.ceil(Math.log2(bracketSize));
    const isWinningLoserFinalActive = (state.selectedLifeSystem === 'doubleLife');
    const bracketRounds = baseBracketRounds + (isWinningLoserFinalActive ? 1 : 0);

    if (state.selectedFormat === 'singles') {
      if (singlesNote) {
        singlesNote.innerHTML = 'Singles: first to 21 points typically lasts <span class="font-bold">1.5 - 2.5 hours</span> (using a 2 hr timer is recommended, however the above timings are broad estimates only, based on the number of points selected for a singles win)';
        singlesNote.classList.remove('hidden');
      }
      const raceToPoints = state.singlesRaceTo || 21;
      const rawGameMinutes = 5.714 * raceToPoints;
      const gameMinutes = Math.round(rawGameMinutes);
      const totalMatchMinutes = Math.round(rawGameMinutes * bracketRounds);

      if (matchDisplayEl) matchDisplayEl.innerText = formatDurationString(totalMatchMinutes);
      if (gameDisplayEl) gameDisplayEl.innerText = formatDurationString(gameMinutes);
      if (sectionPlayDisplayEl) sectionPlayDisplayEl.innerText = '--';
      if (knockoutDisplayEl) knockoutDisplayEl.innerText = formatDurationString(totalMatchMinutes);
    } else {
      if (singlesNote) singlesNote.classList.add('hidden');
      const minutesPerEnd = getTeamFormatMinutesPerEnd(state.selectedFormat);
      const gameMinutes = minutesPerEnd * ends;
      const totalMatchMinutes = gameMinutes * bracketRounds;

      if (matchDisplayEl) matchDisplayEl.innerText = formatDurationString(totalMatchMinutes);
      if (gameDisplayEl) gameDisplayEl.innerText = formatDurationString(gameMinutes);
      if (sectionPlayDisplayEl) sectionPlayDisplayEl.innerText = '--';
      if (knockoutDisplayEl) knockoutDisplayEl.innerText = formatDurationString(totalMatchMinutes);
    }
    return;
  }

  if (tFormat === 'sectionKnockout') {
    const sectionTeamsList = calculateSectionPlayTeams();
    const allTeamsCount = sectionTeamsList.length;
    const sectionSize = resolveEffectiveSectionSize(allTeamsCount);
    const qualMap = { top1: 1, top2: 2, top3: 3, top4: 4 };
    const qualCount = Math.min(sectionSize, qualMap[state.selectedSectionQualifying] || 2);
    const numSections = Math.max(1, Math.ceil(allTeamsCount / sectionSize));
    const { targetTotalSpots } = calculateAdjustedSectionQualifyingSpots(allTeamsCount, numSections, qualCount);

    let postSectionBracketSize = 2;
    while (postSectionBracketSize < Math.max(2, targetTotalSpots)) postSectionBracketSize *= 2;
    const basePostSectionRounds = Math.ceil(Math.log2(postSectionBracketSize));
    const isWinningLoserFinalActive = (state.selectedLifeSystem === 'doubleLife');
    const postSectionBracketRounds = basePostSectionRounds + (isWinningLoserFinalActive ? 1 : 0);

    const baseSectionSize = Math.floor(allTeamsCount / numSections);
    const extraTeams = allTeamsCount % numSections;
    const largestSectionTeamsCount = baseSectionSize + (extraTeams > 0 ? 1 : 0);
    const sectionGamesMultiplier = Math.max(0, largestSectionTeamsCount - 1);

    if (state.selectedFormat === 'singles') {
      if (singlesNote) {
        singlesNote.innerHTML = 'Singles: first to 21 points typically lasts <span class="font-bold">1.5 - 2.5 hours</span> (using a 2 hr timer is recommended, however the above timings are broad estimates only, based on the number of points selected for a singles win)';
        singlesNote.classList.remove('hidden');
      }
      const raceToPoints = state.singlesRaceTo || 21;
      const rawGameMinutes = 5.714 * raceToPoints;
      const gameMinutes = Math.round(rawGameMinutes);
      const sectionPlayMinutes = Math.round(rawGameMinutes * sectionGamesMultiplier);
      const knockoutBracketMinutes = Math.round(rawGameMinutes * postSectionBracketRounds);
      const totalMatchMinutes = sectionPlayMinutes + knockoutBracketMinutes;

      if (matchDisplayEl) matchDisplayEl.innerText = formatDurationString(totalMatchMinutes);
      if (gameDisplayEl) gameDisplayEl.innerText = formatDurationString(gameMinutes);
      if (sectionPlayDisplayEl) sectionPlayDisplayEl.innerText = formatDurationString(sectionPlayMinutes);
      if (knockoutDisplayEl) knockoutDisplayEl.innerText = formatDurationString(knockoutBracketMinutes);
    } else {
      if (singlesNote) singlesNote.classList.add('hidden');
      const minutesPerEnd = getTeamFormatMinutesPerEnd(state.selectedFormat);
      const gameMinutes = minutesPerEnd * ends;
      const sectionPlayMinutes = minutesPerEnd * ends * sectionGamesMultiplier;
      const knockoutBracketMinutes = gameMinutes * postSectionBracketRounds;

      if (matchDisplayEl) matchDisplayEl.innerText = formatDurationString(knockoutBracketMinutes);
      if (gameDisplayEl) gameDisplayEl.innerText = formatDurationString(gameMinutes);
      if (sectionPlayDisplayEl) sectionPlayDisplayEl.innerText = formatDurationString(sectionPlayMinutes);
      if (knockoutDisplayEl) knockoutDisplayEl.innerText = formatDurationString(knockoutBracketMinutes);
    }
    return;
  }

  if (singlesNote) singlesNote.classList.add('hidden');
  if (matchDisplayEl) matchDisplayEl.innerText = '--';
  if (gameDisplayEl) gameDisplayEl.innerText = '--';
  if (sectionPlayDisplayEl) sectionPlayDisplayEl.innerText = '--';
  if (knockoutDisplayEl) knockoutDisplayEl.innerText = '--';
}

export function renderMasterRosterTable() {
  const tbody = document.getElementById('masterRosterTableBody');
  if (!tbody) return;

  const requiredCols = getRequiredRosterCols();

  for (let colIdx = 0; colIdx < 4; colIdx++) {
    const th = document.getElementById(`th_col_${colIdx}`);
    const badge = document.getElementById(`badge_col_${colIdx}`);

    if (th) {
      if (colIdx < requiredCols) {
        th.className = 'p-1.5 sm:p-3 border-r border-slate-800 transition-all duration-200 bg-slate-900 opacity-100 text-white font-extrabold';
        if (badge) {
          badge.innerText = 'Active';
          badge.className = 'hidden sm:inline-block text-[9px] bg-emerald-600/80 text-emerald-100 font-bold px-1.5 py-0.5 rounded ml-1 border border-emerald-500/40';
        }
      } else {
        th.className = 'p-1.5 sm:p-3 border-r border-slate-800 transition-all duration-200 bg-slate-950/70 opacity-60 text-slate-400 font-normal';
        if (badge) {
          badge.innerText = 'Not Needed';
          badge.className = 'hidden sm:inline-block text-[9px] bg-slate-800 text-slate-400 font-semibold px-1.5 py-0.5 rounded ml-1 border border-slate-700/60';
        }
      }
    }
  }

  const activeEl = document.activeElement;
  let activeRow = null;
  let activeCol = null;
  let selectionStart = 0;
  let selectionEnd = 0;

  if (activeEl && activeEl.classList.contains('roster-nav-input')) {
    activeRow = parseInt(activeEl.getAttribute('data-row'), 10);
    activeCol = parseInt(activeEl.getAttribute('data-col'), 10);
    try {
      selectionStart = activeEl.selectionStart;
      selectionEnd = activeEl.selectionEnd;
    } catch (err) {}
  }

  let lastFilledRow = -1;
  for (let r = 0; r < 160; r++) {
    if (masterRoster[r] && masterRoster[r].some(name => name && name.trim() !== '')) {
      lastFilledRow = r;
    }
  }

  const displayRowCount = Math.max(minVisibleRosterRows, Math.min(160, lastFilledRow + 3));
  tbody.innerHTML = '';

  for (let i = 0; i < displayRowCount; i++) {
    if (!masterRoster[i]) masterRoster[i] = ['', '', '', ''];
    const teamLabel = getTeamLabel(i);
    const tr = document.createElement('tr');
    tr.className = i % 2 === 0 ? 'bg-white' : 'bg-slate-50/50';

    let rowHTML = `<td class="p-1.5 sm:p-3 font-bold text-slate-900 border-r border-slate-200 text-center sm:text-left">${teamLabel}</td>`;

    for (let posIdx = 0; posIdx < 4; posIdx++) {
      const val = sanitizeRosterEntryName(masterRoster[i][posIdx]);
      const isNeeded = posIdx < requiredCols;
      const cellBgStyle = isNeeded
        ? 'bg-slate-50 border-slate-300 text-slate-950 font-bold shadow-2xs focus:border-bowls-700 focus:bg-white placeholder:text-slate-400'
        : 'bg-slate-100/60 border-slate-200/80 text-slate-400 font-medium opacity-65 focus:opacity-100 focus:bg-white focus:text-slate-950 focus:border-bowls-700 placeholder:text-slate-300';

      rowHTML += `
        <td class="p-1 sm:p-2 border-r border-slate-200 last:border-r-0">
          <input type="text"
            id="roster_input_${i}_${posIdx}"
            data-row="${i}" data-col="${posIdx}"
            maxlength="${MAX_ROSTER_NAME_LENGTH}"
            value="${val}"
            placeholder="${POSITIONS[posIdx]}"
            oninput="updateRosterCell(${i}, ${posIdx}, this.value)"
            onblur="renderMatchCards()"
            class="roster-nav-input w-full ${cellBgStyle} rounded px-1.5 sm:px-2 py-1 text-[11px] sm:text-xs outline-none transition"
          />
        </td>
      `;
    }

    tr.innerHTML = rowHTML;
    tbody.appendChild(tr);
  }

  attachRosterKeyboardNav();

  if (activeRow !== null && activeCol !== null) {
    const restoredInput = document.getElementById(`roster_input_${activeRow}_${activeCol}`);
    if (restoredInput) {
      restoredInput.focus();
      try {
        restoredInput.setSelectionRange(selectionStart, selectionEnd);
      } catch (err) {}
    }
  }
}

export function attachRosterKeyboardNav() {
  const inputs = document.querySelectorAll('.roster-nav-input');

  inputs.forEach(input => {
    input.addEventListener('keydown', function(e) {
      const row = parseInt(this.getAttribute('data-row'), 10);
      const col = parseInt(this.getAttribute('data-col'), 10);

      let targetRow = row;
      let targetCol = col;

      if (e.key === 'ArrowUp') {
        targetRow = Math.max(0, row - 1);
        e.preventDefault();
      } else if (e.key === 'ArrowDown') {
        targetRow = Math.min(159, row + 1);
        e.preventDefault();
      } else if (e.key === 'ArrowLeft') {
        if (col > 0) {
          targetCol = col - 1;
        } else if (row > 0) {
          targetRow = row - 1;
          targetCol = 3;
        }
        e.preventDefault();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        if (col < 3) {
          targetCol = col + 1;
        } else if (row < 159) {
          targetRow = row + 1;
          targetCol = 0;
        }
        e.preventDefault();
      }

      if (targetRow !== row || targetCol !== col) {
        if (targetRow >= minVisibleRosterRows) {
          setMinVisibleRosterRows(Math.min(160, targetRow + 3));
          renderMasterRosterTable();
        }

        const nextInput = document.getElementById(`roster_input_${targetRow}_${targetCol}`);
        if (nextInput) nextInput.focus();
      }
    });
  });
}

export function getTeamScheduleBadge(teamLabel) {
  const scheduleItems = [];
  const currentSchedule = Array.isArray(state.schedule) ? state.schedule : [];
  currentSchedule.forEach((roundFixtures) => {
    roundFixtures.forEach(m => {
      if (!m.isBye && (m.teamA.label === teamLabel || m.teamB.label === teamLabel)) {
        scheduleItems.push({ round: m.round, green: m.greenNumber, rink: m.rinkNumber });
      }
    });
  });

  if (scheduleItems.length === 0) return '';

  const greensMap = {};
  scheduleItems.forEach(item => {
    const gName = item.green;
    if (!greensMap[gName]) greensMap[gName] = [];
    greensMap[gName].push(item.rink);
  });

  const scheduleParts = Object.keys(greensMap).map(g => {
    const rinks = greensMap[g].join(',');
    return `Green ${g} Rink ${rinks}`;
  });

  return `<span class="ml-2 text-[10px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded-full inline-flex items-center">${scheduleParts.join(' | ')}</span>`;
}

export function buildTeamRosterHTML(teamIdx, playerCount, bowlDist) {
  let html = '<ul class="space-y-1 text-xs text-slate-700 font-medium mt-1 bg-white p-2.5 rounded-lg border border-slate-200/80 shadow-xs min-h-[175px] h-full flex flex-col justify-around">';
  const perPlayerBowls = bowlDist?.perPlayerBowls || [];
  for (let i = 0; i < playerCount; i++) {
    const isExtraBowler = (i >= 4);
    const posTitle = isExtraBowler ? 'Extra Bowler' : (POSITIONS[i % 4] || `Player ${i + 1}`);
    const customName = (!isExtraBowler && masterRoster[teamIdx]) ? masterRoster[teamIdx][i % 4]?.trim() : '';
    const playerLabel = customName
      ? `${posTitle} (<span class="text-purple-700 font-extrabold">${customName.toUpperCase()}</span>)`
      : `${posTitle} (${posTitle})`;
    const bowlsCount = perPlayerBowls[i] !== undefined ? perPlayerBowls[i] : '-';
    const bowlBadge = `<span class="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded mr-1">${bowlsCount} Bowl${bowlsCount === 1 ? '' : 's'}</span>`;
    html += `<li class="flex items-center space-x-1.5"><span class="w-1.5 h-1.5 rounded-full bg-emerald-600 flex-shrink-0"></span><span>${bowlBadge} ${playerLabel}</span></li>`;
  }
  html += '</ul>';
  return html;
}

export function updateScorecardFooterTotalsLive(teamLabel) {
  const teamMatches = matchResultStore[teamLabel] || {};
  let sumEnds = 0;
  let sumPtsFor = 0;
  let sumPtsAgst = 0;
  let hasEnds = false;
  let hasPtsFor = false;
  let hasPtsAgst = false;

  Object.values(teamMatches).forEach(mData => {
    if (!mData) return;
    if (mData.ends !== '' && mData.ends !== undefined) {
      sumEnds += parseInt(mData.ends, 10) || 0;
      hasEnds = true;
    }
    if (mData.ptsFor !== '' && mData.ptsFor !== undefined) {
      sumPtsFor += parseInt(mData.ptsFor, 10) || 0;
      hasPtsFor = true;
    }
    if (mData.ptsAgainst !== '' && mData.ptsAgainst !== undefined) {
      sumPtsAgst += parseInt(mData.ptsAgainst, 10) || 0;
      hasPtsAgst = true;
    }
  });

  const safeLabel = teamLabel.replace(/\s+/g, '_');
  const endsEl = document.getElementById(`total_ends_${safeLabel}`);
  const ptsForEl = document.getElementById(`total_ptsFor_${safeLabel}`);
  const ptsAgstEl = document.getElementById(`total_ptsAgst_${safeLabel}`);
  if (endsEl) endsEl.innerText = hasEnds ? sumEnds : '--';
  if (ptsForEl) ptsForEl.innerText = hasPtsFor ? sumPtsFor : '--';
  if (ptsAgstEl) ptsAgstEl.innerText = hasPtsAgst ? sumPtsAgst : '--';
}

export function buildTeamScorecardHTML(teamLabel, customMatchCount = null) {
  const generatedRoundsCount = (state.schedule || []).length;
  const isRoundRobinScorecard = (customMatchCount === null && state.selectedTournamentFormat === 'roundRobin');
  const matchCount = customMatchCount !== null
    ? customMatchCount
    : (isRoundRobinScorecard
        ? generatedRoundsCount
        : Math.max(state.selectedRounds || 3, generatedRoundsCount));

  let rowsHTML = '';
  let sumEnds = 0;
  let sumPtsFor = 0;
  let sumPtsAgst = 0;
  let sumMatchPts = 0;
  let hasEnds = false;
  let hasPtsFor = false;
  let hasPtsAgst = false;
  let hasOutcomes = false;

  function getConfiguredMatchPoints() {
    if (state.selectedMatchPoints === '4_2') {
      return { winPoints: 4, drawPoints: 2 };
    }
    if (state.selectedMatchPoints === '2_1') {
      return { winPoints: 2, drawPoints: 1 };
    }
    return { winPoints: 3, drawPoints: 1 };
  }

  const { winPoints, drawPoints } = getConfiguredMatchPoints();

  function buildScorecardRowHTML(matchNum) {
    let rinkDisplay = '--';
    const roundFixtures = (state.schedule || [])[matchNum - 1] || [];
    const fixture = roundFixtures.find(f => f.teamA?.label === teamLabel || f.teamB?.label === teamLabel);
    if (fixture) {
      rinkDisplay = fixture.isBye
        ? (isRoundRobinScorecard && fixture.isRinkShortageBye ? 'RINK BYE' : 'BYE')
        : `${fixture.greenNumber}${fixture.rinkNumber}`;
    }

    const matchData = (matchResultStore[teamLabel] && matchResultStore[teamLabel][matchNum]) || { outcome: '', ends: '', ptsFor: '', ptsAgainst: '' };
    const currentVal = matchData.outcome || '';

    if (currentVal) {
      hasOutcomes = true;
      if (currentVal === 'W') sumMatchPts += winPoints;
      else if (currentVal === 'D') sumMatchPts += drawPoints;
    }

    if (matchData.ends !== '') {
      sumEnds += parseInt(matchData.ends, 10) || 0;
      hasEnds = true;
    }
    if (matchData.ptsFor !== '') {
      sumPtsFor += parseInt(matchData.ptsFor, 10) || 0;
      hasPtsFor = true;
    }
    if (matchData.ptsAgainst !== '') {
      sumPtsAgst += parseInt(matchData.ptsAgainst, 10) || 0;
      hasPtsAgst = true;
    }

    const wClass = currentVal === 'W'
      ? 'bg-emerald-600 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-emerald-100 hover:text-emerald-800 font-semibold';
    const dClass = currentVal === 'D'
      ? 'bg-amber-500 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-amber-100 hover:text-amber-800 font-semibold';
    const lClass = currentVal === 'L'
      ? 'bg-rose-600 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-rose-100 hover:text-rose-800 font-semibold';

    const safeLabel = teamLabel.replace(/\s+/g, '_');

    return `
      <tr>
        <td class="p-0.5 sm:p-1 border-r border-slate-100 font-semibold bg-slate-50 text-[10px] sm:text-xs">${matchNum}</td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100 font-extrabold text-emerald-700 text-[10px] sm:text-xs">${rinkDisplay}</td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <div class="inline-flex items-center space-x-0.5 sm:space-x-1 justify-center">
            <button type="button" onclick="setMatchResult('${teamLabel}', ${matchNum}, 'W')" class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${wClass}">W</button>
            <button type="button" onclick="setMatchResult('${teamLabel}', ${matchNum}, 'D')" class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${dClass}">D</button>
            <button type="button" onclick="setMatchResult('${teamLabel}', ${matchNum}, 'L')" class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${lClass}">L</button>
          </div>
        </td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${matchNum}_ends"
            data-team="${teamLabel}" data-match="${matchNum}" data-field="ends" data-col="0" data-max-matches="${matchCount}"
            value="${matchData.ends || ''}"
            placeholder="0"
            oninput="setScoreMetric('${teamLabel}', ${matchNum}, 'ends', this.value)"
            class="scorecard-nav-input w-full text-center bg-slate-50 border border-slate-200 focus:bg-white focus:border-bowls-700 rounded py-0.5 text-[10px] sm:text-xs font-bold text-slate-800 outline-none transition"
          />
        </td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${matchNum}_ptsFor"
            data-team="${teamLabel}" data-match="${matchNum}" data-field="ptsFor" data-col="1" data-max-matches="${matchCount}"
            value="${matchData.ptsFor || ''}"
            placeholder="0"
            oninput="setScoreMetric('${teamLabel}', ${matchNum}, 'ptsFor', this.value)"
            class="scorecard-nav-input w-full text-center bg-slate-50 border border-slate-200 focus:bg-white focus:border-bowls-700 rounded py-0.5 text-[10px] sm:text-xs font-bold text-slate-800 outline-none transition"
          />
        </td>
        <td class="p-0.5 sm:p-1">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${matchNum}_ptsAgainst"
            data-team="${teamLabel}" data-match="${matchNum}" data-field="ptsAgainst" data-col="2" data-max-matches="${matchCount}"
            value="${matchData.ptsAgainst || ''}"
            placeholder="0"
            oninput="setScoreMetric('${teamLabel}', ${matchNum}, 'ptsAgainst', this.value)"
            class="scorecard-nav-input w-full text-center bg-slate-50 border border-slate-200 focus:bg-white focus:border-bowls-700 rounded py-0.5 text-[10px] sm:text-xs font-bold text-slate-800 outline-none transition"
          />
        </td>
      </tr>
    `;
  }

  for (let m = 1; m <= matchCount; m++) {
    rowsHTML += buildScorecardRowHTML(m);
  }

  const safeLabel = teamLabel.replace(/\s+/g, '_');

  return `
    <div class="bg-white p-1.5 sm:p-2.5 rounded-xl border-2 border-emerald-600/30 ring-1 ring-emerald-600/10 shadow-sm min-h-[175px] h-full flex flex-col justify-between">
      <table class="w-full text-center text-[10px] sm:text-xs border-collapse table-fixed">
        <thead>
          <tr class="bg-slate-100 text-slate-600 font-extrabold border-b border-slate-200">
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[15%] sm:w-[12%] align-middle">Round</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[11%] align-middle">Rink</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[29%] sm:w-[32%] align-middle">Result</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[14%] sm:w-[14%] leading-tight align-middle">Ends<br>Won</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[15.5%] sm:w-[15.5%] leading-tight align-middle">Pts<br>For</th>
            <th class="p-1 sm:p-1.5 w-[15.5%] sm:w-[15.5%] leading-tight align-middle">Pts<br>Agst</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 text-slate-700 font-medium">
          ${rowsHTML}
        </tbody>
        <tfoot>
          <tr class="bg-slate-900 text-white font-extrabold border-t-2 border-slate-900 text-[10px] sm:text-xs">
            <td colspan="2" class="p-1 sm:p-1.5 border-r border-slate-800 text-center uppercase tracking-tight">Total</td>
            <td id="total_wdl_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-amber-300 font-black">${hasOutcomes ? `${sumMatchPts} pts` : '--'}</td>
            <td id="total_ends_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-emerald-300 font-black">${hasEnds ? sumEnds : '--'}</td>
            <td id="total_ptsFor_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-emerald-300 font-black">${hasPtsFor ? sumPtsFor : '--'}</td>
            <td id="total_ptsAgst_${safeLabel}" class="p-1 sm:p-1.5 text-rose-300 font-black">${hasPtsAgst ? sumPtsAgst : '--'}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  `;
}

export function renderScheduleMatrix() {
  const tbody = document.getElementById('matrixTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';

  (state.schedule || []).forEach((roundFixtures, rIdx) => {
    const roundNum = rIdx + 1;
    roundFixtures.forEach((m) => {
      const tr = document.createElement('tr');
      tr.className = m.isBye ? 'bg-amber-50/70 hover:bg-amber-100/50' : 'hover:bg-slate-50';

      const greenRinkCell = m.isBye
        ? '<span class="px-2 py-0.5 rounded bg-amber-200 text-amber-900 font-extrabold text-[11px]">BYE</span>'
        : `<span class="font-extrabold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">Green ${m.greenNumber} &bull; Rink ${m.rinkNumber}</span>`;

      const idxA = parseTeamIndexFromLabel(m.teamA.label);
      const teamAContent = `
        <div class="font-bold text-slate-900 mb-1">${m.teamA.label} (${m.teamA.playerCount} Bowlers)</div>
        ${buildTeamRosterHTML(idxA, m.teamA.playerCount, m.teamA.bowlDist)}
      `;

      let teamBContent;
      if (m.isBye) {
        teamBContent = '<span class="text-amber-700 font-bold italic">BYE</span>';
      } else {
        const idxB = parseTeamIndexFromLabel(m.teamB.label);
        teamBContent = `
          <div class="font-bold text-slate-900 mb-1">${m.teamB.label} (${m.teamB.playerCount} Bowlers)</div>
          ${buildTeamRosterHTML(idxB, m.teamB.playerCount, m.teamB.bowlDist)}
        `;
      }

      tr.innerHTML = `
        <td class="p-3 font-extrabold text-slate-700 align-top">Round ${roundNum}</td>
        <td class="p-3 align-top">${greenRinkCell}</td>
        <td class="p-3 align-top">${teamAContent}</td>
        <td class="p-3 text-center font-black text-slate-400 align-top">${m.isBye ? 'BYE' : 'VS'}</td>
        <td class="p-3 align-top">${teamBContent}</td>
        <td class="p-3 text-slate-500 text-[11px] align-top">${m.note}</td>
      `;
      tbody.appendChild(tr);
    });
  });
}

export function renderMatchCards() {
  const container = document.getElementById('matchCardsContainer');
  if (!container) return;
  container.innerHTML = '';

  const currentSchedule = Array.isArray(state.schedule) ? state.schedule : [];
  const activeTeamsMap = new Map();
  currentSchedule.forEach(roundFixtures => {
    roundFixtures.forEach(f => {
      if (f.teamA && f.teamA.label !== 'BYE_DUMMY') {
        activeTeamsMap.set(f.teamA.label, f.teamA);
      }
      if (f.teamB && f.teamB.label !== 'BYE_DUMMY' && f.teamB.label !== 'SIT-OUT BYE') {
        activeTeamsMap.set(f.teamB.label, f.teamB);
      }
    });
  });

  const sortedTeams = Array.from(activeTeamsMap.values()).sort((a, b) =>
    a.label.localeCompare(b.label, undefined, { numeric: true })
  );

  if (sortedTeams.length === 0) {
    container.innerHTML = `<div class="p-8 text-center bg-white rounded-2xl border border-dashed border-slate-300 text-slate-400 text-sm">No teams scheduled for this configuration.</div>`;
    return;
  }

  const printBar = document.createElement('div');
  printBar.className = 'no-print bg-white border border-slate-200/90 rounded-2xl px-4 py-2.5 shadow-2xs flex flex-wrap items-center justify-between gap-2';
  printBar.innerHTML = `
    <div class="flex items-center space-x-2">
      <i class="ph-bold ph-cards text-bowls-700 text-lg"></i>
      <span class="text-sm font-extrabold text-slate-900">Round Robin Score Cards</span>
    </div>
    <button type="button" onclick="printCurrentScheduleView()" class="bg-slate-800 hover:bg-slate-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs transition shadow-xs inline-flex items-center space-x-1.5">
      <i class="ph-bold ph-printer"></i>
      <span>Print</span>
    </button>
  `;
  container.appendChild(printBar);

  sortedTeams.forEach((team) => {
    const teamIdx = parseTeamIndexFromLabel(team.label);
    const card = document.createElement('div');
    card.className = 'bg-white border border-slate-200/90 rounded-2xl p-2.5 sm:p-4 shadow-sm hover:shadow-md transition-shadow';

    card.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100">
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex items-center space-x-2">
            <span class="px-2.5 py-0.5 rounded-md bg-bowls-900 text-white font-bold text-xs tracking-wide">
              ${team.label}
            </span>
            <span class="text-xs font-extrabold text-slate-700">
              Team Roster &amp; Scorecard
            </span>
          </div>
          <span class="text-[11px] font-bold text-amber-900 bg-amber-100/90 border border-amber-300 px-2.5 py-0.5 rounded-full inline-flex items-center">
            Remember to put Team A or Team B etc on your Score Card
          </span>
        </div>
        <span class="text-xs font-semibold text-slate-500">${team.playerCount} Bowler${team.playerCount === 1 ? '' : 's'}</span>
      </div>

      <div class="max-w-4xl mx-auto grid grid-cols-1 sm:grid-cols-12 gap-2 items-stretch">
        <div class="sm:col-span-5 bg-blue-50/40 rounded-xl p-2 border border-blue-200/60 flex flex-col min-w-0 overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-1 mb-1">
            <div class="flex items-center flex-wrap gap-1">
              <span class="text-sm font-extrabold text-slate-900">${team.label}</span>
              ${getTeamScheduleBadge(team.label)}
            </div>
            <span class="text-xs font-semibold text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full">
              ${team.playerCount} Bowlers
            </span>
          </div>
          <div class="flex-1 min-w-0">
            ${buildTeamRosterHTML(teamIdx, team.playerCount, team.bowlDist)}
          </div>
        </div>

        <div class="sm:col-span-7 bg-slate-50/70 rounded-xl p-2 border border-slate-200/80 flex flex-col min-w-0 overflow-hidden">
          <div class="flex items-center justify-between mb-1">
            <span class="text-sm font-extrabold text-slate-900">Scorecard</span>
            <span class="text-[11px] font-bold text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full">
              Enter Match Results
            </span>
          </div>
          <div class="flex-1 min-w-0">
            ${buildTeamScorecardHTML(team.label)}
          </div>
        </div>
      </div>
    `;
    container.appendChild(card);
  });

  attachScorecardKeyboardNav();
}

export function attachScorecardKeyboardNav() {
  const inputs = document.querySelectorAll('.scorecard-nav-input');
  const fields = ['ends', 'ptsFor', 'ptsAgainst'];
  const defaultMaxMatches = state.selectedRounds || 3;

  inputs.forEach(input => {
    input.addEventListener('keydown', function(e) {
      const team = this.getAttribute('data-team');
      const matchNum = parseInt(this.getAttribute('data-match'), 10);
      const col = parseInt(this.getAttribute('data-col'), 10);
      const maxMatches = parseInt(this.getAttribute('data-max-matches'), 10) || defaultMaxMatches;
      const safeTeam = team.replace(/\s+/g, '_');

      let targetMatch = matchNum;
      let targetCol = col;

      if (e.key === 'ArrowUp') {
        targetMatch = Math.max(1, matchNum - 1);
        e.preventDefault();
      } else if (e.key === 'ArrowDown') {
        targetMatch = Math.min(maxMatches, matchNum + 1);
        e.preventDefault();
      } else if (e.key === 'ArrowLeft') {
        if (col > 0) {
          targetCol = col - 1;
        } else if (matchNum > 1) {
          targetMatch = matchNum - 1;
          targetCol = 2;
        }
        e.preventDefault();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        if (col < 2) {
          targetCol = col + 1;
        } else if (matchNum < maxMatches) {
          targetMatch = matchNum + 1;
          targetCol = 0;
        }
        e.preventDefault();
      }

      if (targetMatch !== matchNum || targetCol !== col) {
        const targetField = fields[targetCol];
        const nextInput = document.getElementById(`scorecard_input_${safeTeam}_${targetMatch}_${targetField}`);
        if (nextInput) {
          nextInput.focus();
          nextInput.select();
        }
      }
    });
  });
}

export function renderSectionPlayView() {
  const container = document.getElementById('sectionPlayContent');
  const badge = document.getElementById('sectionPlayBadge');
  const heading = document.getElementById('sectionPlayHeading');
  if (!container) return;

  container.innerHTML = '';

  const {
    teams,
    paddedSections,
    numSections,
    largestSectionCount,
    sectionsHaveUnequalCounts
  } = getSectionPlayGroups();
  const format = FORMAT_SPECS[state.selectedFormat] || FORMAT_SPECS.threeBowlTriples;
  const totalTeamBowls = format.targetTeamSize * format.bowlsPerPlayer;
  const isBestMatch = (state.selectedSectionSize === 'bestMatch' || !state.selectedSectionSize);
  const sectionSize = largestSectionCount || resolveEffectiveSectionSize(teams.length);
  const qualMap = { top1: 1, top2: 2, top3: 3, top4: 4 };
  const qualCount = Math.min(sectionSize, qualMap[state.selectedSectionQualifying] || 2);
  const sizeLabel = isBestMatch ? `Best Match (${sectionSize})` : `${sectionSize}`;

  if (teams.length === 0) {
    if (badge) {
      badge.innerText = `Section Size: ${sizeLabel} \u2022 Top ${qualCount} Qualify \u2022 ${totalTeamBowls} Bowls/Team`;
    }
    container.innerHTML = `<div class="col-span-full p-6 text-center text-slate-400 italic">No teams registered to generate sections.</div>`;
    return;
  }

  const {
    targetTotalSpots,
    perSectionSpots,
    sectionEffectiveEntries,
    qualificationDetermined
  } = getResolvedSectionQualifyingAllocations();
  const sectionsStandings = getSectionPlayStandingsBySection();

  if (badge) {
    badge.innerText = `Section Size: ${sizeLabel} \u2022 ${targetTotalSpots} Total Qualifying Spots \u2022 ${totalTeamBowls} Bowls/Team`;
  }

  if (heading) {
    heading.innerText = `Section Play (${numSections} Section${numSections > 1 ? 's' : ''})`;
  }

  for (let s = 0; s < numSections; s++) {
    const secStanding = sectionsStandings[s];
    const paddedSec = paddedSections[s];
    const sectionLetter = secStanding ? secStanding.sectionLetter : String.fromCharCode(65 + s);
    const rawEntries = (secStanding && Array.isArray(secStanding.rankedTeams)) ? secStanding.rankedTeams : [];
    const effectiveEntries = (qualificationDetermined && Array.isArray(sectionEffectiveEntries[s]))
      ? sectionEffectiveEntries[s]
      : null;
    const rankedEntries = (effectiveEntries && effectiveEntries.length === rawEntries.length)
      ? effectiveEntries
      : rawEntries;
    const spotsInThisSection = perSectionSpots[s] || 0;
    const byeEntries = (sectionsHaveUnequalCounts && paddedSec)
      ? paddedSec.teams.filter(t => t.isBye)
      : [];

    let teamRowsHTML = '';
    rankedEntries.forEach((entry, rankIdx) => {
      const team = entry.team;
      const teamIdx = parseTeamIndexFromLabel(team.label);
      const skipName = masterRoster[teamIdx] && masterRoster[teamIdx][0] ? masterRoster[teamIdx][0].trim() : '';
      const skipBadge = skipName ? `<span class="text-purple-700 font-extrabold ml-1">(${skipName.toUpperCase()})</span>` : '';
      const isQualSlot = qualificationDetermined && rankIdx < spotsInThisSection && !entry.pendingPlayoffTie && entry.isQualified !== false;
      const bowlsBreakdown = team.bowlDist ? `${team.bowlDist.totalTeamBowls} (${team.bowlDist.perPlayerBowls.join('/')})` : `${totalTeamBowls}`;

      teamRowsHTML += `
        <tr class="${isQualSlot ? 'bg-emerald-50/50' : 'bg-white'} border-b border-slate-100 last:border-b-0">
          <td class="p-2 font-bold text-slate-700 text-center w-10">${rankIdx + 1}</td>
          <td class="p-2 font-extrabold text-slate-900">${team.label}${skipBadge}</td>
          <td class="p-2 text-center text-slate-600 font-semibold">${team.playerCount}</td>
          <td class="p-2 text-center text-emerald-800 font-bold text-[11px]">${bowlsBreakdown}</td>
          <td class="p-2 text-right">
            ${isQualSlot
              ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">Qualifying Spot</span>`
              : `<span class="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-500">Section</span>`}
          </td>
        </tr>
      `;
    });

    byeEntries.forEach((byeTeam, bIdx) => {
      const displayRowNum = rankedEntries.length + bIdx + 1;
      teamRowsHTML += `
        <tr class="bg-amber-50/70 border-b border-slate-100 last:border-b-0">
          <td class="p-2 font-bold text-amber-800 text-center w-10">${displayRowNum}</td>
          <td class="p-2 font-extrabold text-amber-900">${byeTeam.displayOpponent || 'BYE'}</td>
          <td class="p-2 text-center text-amber-800 font-semibold">0</td>
          <td class="p-2 text-center text-amber-800 font-bold text-[11px]">--</td>
          <td class="p-2 text-right">
            <span class="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">BYE</span>
          </td>
        </tr>
      `;
    });

    const totalSectionSlotsCount = rankedEntries.length + byeEntries.length;

    const sectionCard = document.createElement('div');
    sectionCard.className = 'border border-slate-200 rounded-xl overflow-hidden bg-slate-50/40 shadow-2xs';
    sectionCard.innerHTML = `
      <div class="bg-slate-900 text-white px-3.5 py-2 flex items-center justify-between">
        <span class="font-extrabold text-xs uppercase tracking-wider">Section ${sectionLetter}</span>
        <span class="text-[11px] text-emerald-300 font-bold">${totalSectionSlotsCount} Teams &bull; ${totalTeamBowls} Bowls/Team</span>
      </div>
      <table class="w-full text-left text-xs border-collapse">
        <thead>
          <tr class="bg-slate-100 text-slate-600 font-bold border-b border-slate-200 text-[10px] uppercase">
            <th class="p-2 text-center w-10">#</th>
            <th class="p-2">Team / Skip</th>
            <th class="p-2 text-center">Bowlers</th>
            <th class="p-2 text-center">Team Bowls</th>
            <th class="p-2 text-right">Status</th>
          </tr>
        </thead>
        <tbody>
          ${teamRowsHTML}
        </tbody>
      </table>
    `;
    container.appendChild(sectionCard);
  }
}

export function buildSectionPlayTeamScorecardHTML(teamLabel, teamGames) {
  const storeKeyPrefix = `SEC_SC_${teamLabel}`;
  const matchCount = teamGames.length;
  let rowsHTML = '';
  let sumEnds = 0;
  let sumPtsFor = 0;
  let sumPtsAgst = 0;
  let sumMatchPts = 0;
  let hasEnds = false;
  let hasPtsFor = false;
  let hasPtsAgst = false;
  let hasOutcomes = false;

  let winPoints = 3;
  let drawPoints = 1;
  if (state.selectedMatchPoints === '4_2') {
    winPoints = 4;
    drawPoints = 2;
  } else if (state.selectedMatchPoints === '2_1') {
    winPoints = 2;
    drawPoints = 1;
  }

  for (let idx = 0; idx < matchCount; idx++) {
    const m = idx + 1;
    const gameInfo = teamGames[idx];
    const isWaveBye = !!(gameInfo && gameInfo.isWaveBye);
    const isByeGame = !!(gameInfo && gameInfo.isBye && !isWaveBye);
    const isRowDisabled = isByeGame || isWaveBye;
    const greenRinkDisplay = (isByeGame || isWaveBye) ? 'BYE' : (gameInfo ? `${gameInfo.green}${gameInfo.rink}` : '--');
    const oppositionDisplay = isWaveBye
      ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[9px] sm:text-[10px]">RINK BYE</span>'
      : (isByeGame ? 'BYE' : (gameInfo && gameInfo.opponent ? `${gameInfo.opponent}` : '--'));

    const storedMatchData = (matchResultStore[storeKeyPrefix] && matchResultStore[storeKeyPrefix][m]) || { outcome: '', ends: '', ptsFor: '', ptsAgainst: '' };
    const currentVal = isWaveBye ? '' : (isByeGame ? 'W' : (storedMatchData.outcome || ''));
    const endsVal = isWaveBye ? '' : (isByeGame ? '0' : (storedMatchData.ends || ''));
    const ptsForVal = isWaveBye ? '' : (isByeGame ? '0' : (storedMatchData.ptsFor || ''));
    const ptsAgstVal = isWaveBye ? '' : (isByeGame ? '0' : (storedMatchData.ptsAgainst || ''));

    if (!isWaveBye && currentVal) {
      hasOutcomes = true;
      if (currentVal === 'W') sumMatchPts += winPoints;
      else if (currentVal === 'D') sumMatchPts += drawPoints;
    }

    if (!isWaveBye && endsVal !== '') {
      sumEnds += parseInt(endsVal, 10) || 0;
      hasEnds = true;
    }
    if (!isWaveBye && ptsForVal !== '') {
      sumPtsFor += parseInt(ptsForVal, 10) || 0;
      hasPtsFor = true;
    }
    if (!isWaveBye && ptsAgstVal !== '') {
      sumPtsAgst += parseInt(ptsAgstVal, 10) || 0;
      hasPtsAgst = true;
    }

    const wClass = currentVal === 'W'
      ? 'bg-emerald-600 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-emerald-100 hover:text-emerald-800 font-semibold';
    const dClass = currentVal === 'D'
      ? 'bg-amber-500 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-amber-100 hover:text-amber-800 font-semibold';
    const lClass = currentVal === 'L'
      ? 'bg-rose-600 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-rose-100 hover:text-rose-800 font-semibold';

    const safeLabel = storeKeyPrefix.replace(/\s+/g, '_');

    rowsHTML += `
      <tr class="${isWaveBye ? 'bg-amber-50/70' : ''}">
        <td class="p-0.5 sm:p-1 border-r border-slate-100 font-semibold ${isWaveBye ? 'bg-amber-100/70 text-amber-900' : 'bg-slate-50'} text-[10px] sm:text-xs">${m}</td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100 font-extrabold ${isWaveBye ? 'text-amber-800' : 'text-emerald-700'} text-[10px] sm:text-xs">${greenRinkDisplay}</td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100 font-bold text-slate-800 text-[10px] sm:text-xs leading-tight whitespace-nowrap">${oppositionDisplay}</td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <div class="inline-flex items-center space-x-0.5 sm:space-x-1 justify-center">
            <button type="button" ${isRowDisabled ? 'disabled' : `onclick="setMatchResult('${storeKeyPrefix}', ${m}, 'W')"`} class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${wClass} ${isWaveBye ? 'opacity-40 cursor-not-allowed hover:bg-slate-100 hover:text-slate-500' : (isByeGame ? 'cursor-default' : '')}">W</button>
            <button type="button" ${isRowDisabled ? 'disabled' : `onclick="setMatchResult('${storeKeyPrefix}', ${m}, 'D')"`} class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${dClass} ${isRowDisabled ? 'opacity-40 cursor-not-allowed hover:bg-slate-100 hover:text-slate-500' : ''}">D</button>
            <button type="button" ${isRowDisabled ? 'disabled' : `onclick="setMatchResult('${storeKeyPrefix}', ${m}, 'L')"`} class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${lClass} ${isRowDisabled ? 'opacity-40 cursor-not-allowed hover:bg-slate-100 hover:text-slate-500' : ''}">L</button>
          </div>
        </td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${m}_ends"
            data-team="${storeKeyPrefix}" data-match="${m}" data-field="ends" data-col="0" data-max-matches="${matchCount}"
            value="${endsVal}"
            placeholder="${isWaveBye ? '--' : '0'}"
            ${isRowDisabled ? 'readonly disabled' : `oninput="setScoreMetric('${storeKeyPrefix}', ${m}, 'ends', this.value)" onblur="handleScoreMetricBlur('${storeKeyPrefix}')"`}
            class="scorecard-nav-input w-full text-center ${isWaveBye ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : (isByeGame ? 'bg-slate-100 text-slate-600 cursor-default' : 'bg-slate-50 text-slate-800 focus:bg-white focus:border-bowls-700')} border border-slate-200 rounded py-0.5 text-[10px] sm:text-xs font-bold outline-none transition"
          />
        </td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${m}_ptsFor"
            data-team="${storeKeyPrefix}" data-match="${m}" data-field="ptsFor" data-col="1" data-max-matches="${matchCount}"
            value="${ptsForVal}"
            placeholder="${isWaveBye ? '--' : '0'}"
            ${isRowDisabled ? 'readonly disabled' : `oninput="setScoreMetric('${storeKeyPrefix}', ${m}, 'ptsFor', this.value)" onblur="handleScoreMetricBlur('${storeKeyPrefix}')"`}
            class="scorecard-nav-input w-full text-center ${isWaveBye ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : (isByeGame ? 'bg-slate-100 text-slate-600 cursor-default' : 'bg-slate-50 text-slate-800 focus:bg-white focus:border-bowls-700')} border border-slate-200 rounded py-0.5 text-[10px] sm:text-xs font-bold outline-none transition"
          />
        </td>
        <td class="p-0.5 sm:p-1">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${m}_ptsAgainst"
            data-team="${storeKeyPrefix}" data-match="${m}" data-field="ptsAgainst" data-col="2" data-max-matches="${matchCount}"
            value="${ptsAgstVal}"
            placeholder="${isWaveBye ? '--' : '0'}"
            ${isRowDisabled ? 'readonly disabled' : `oninput="setScoreMetric('${storeKeyPrefix}', ${m}, 'ptsAgainst', this.value)" onblur="handleScoreMetricBlur('${storeKeyPrefix}')"`}
            class="scorecard-nav-input w-full text-center ${isWaveBye ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : (isByeGame ? 'bg-slate-100 text-slate-600 cursor-default' : 'bg-slate-50 text-slate-800 focus:bg-white focus:border-bowls-700')} border border-slate-200 rounded py-0.5 text-[10px] sm:text-xs font-bold outline-none transition"
          />
        </td>
      </tr>
    `;
  }

  const safeLabel = storeKeyPrefix.replace(/\s+/g, '_');

  return `
    <div class="bg-white p-1.5 sm:p-2.5 rounded-xl border-2 border-emerald-600/30 ring-1 ring-emerald-600/10 shadow-sm min-h-[175px] h-full flex flex-col justify-between">
      <table class="w-full text-center text-[10px] sm:text-xs border-collapse table-fixed">
        <thead>
          <tr class="bg-slate-100 text-slate-600 font-extrabold border-b border-slate-200">
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[10%] align-middle">Game</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[13%] leading-tight align-middle">Green /<br>Rink</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[18%] leading-tight align-middle">Opposition<br>Team</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[24%] align-middle">Result</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[11%] leading-tight align-middle">Ends<br>Won</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[12%] leading-tight align-middle">Pts<br>For</th>
            <th class="p-1 sm:p-1.5 w-[12%] leading-tight align-middle">Pts<br>Agst</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 text-slate-700 font-medium">
          ${rowsHTML}
        </tbody>
        <tfoot>
          <tr class="bg-slate-900 text-white font-extrabold border-t-2 border-slate-900 text-[10px] sm:text-xs">
            <td colspan="3" class="p-1 sm:p-1.5 border-r border-slate-800 text-center uppercase tracking-tight">Total</td>
            <td id="total_wdl_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-amber-300 font-black">${hasOutcomes ? `${sumMatchPts} pts` : '--'}</td>
            <td id="total_ends_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-emerald-300 font-black">${hasEnds ? sumEnds : '--'}</td>
            <td id="total_ptsFor_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-emerald-300 font-black">${hasPtsFor ? sumPtsFor : '--'}</td>
            <td id="total_ptsAgst_${safeLabel}" class="p-1 sm:p-1.5 text-rose-300 font-black">${hasPtsAgst ? sumPtsAgst : '--'}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  `;
}

export function renderSectionPlayScorecards() {
  const container = document.getElementById('sectionPlayScorecardsContainer');
  if (!container) return;
  container.innerHTML = '';

  const { teamScheduleMap } = generateSectionPlayScheduleData();
  const sortedTeams = Object.values(teamScheduleMap).sort((a, b) =>
    a.team.label.localeCompare(b.team.label, undefined, { numeric: true })
  );

  if (sortedTeams.length === 0) {
    container.innerHTML = `<div class="p-8 text-center bg-white rounded-2xl border border-dashed border-slate-300 text-slate-400 text-sm">No teams scheduled for Section Play.</div>`;
    return;
  }

  const printBar = document.createElement('div');
  printBar.className = 'no-print bg-white border border-slate-200/90 rounded-2xl px-4 py-2.5 shadow-2xs flex flex-wrap items-center justify-between gap-2';
  printBar.innerHTML = `
    <div class="flex items-center space-x-2">
      <i class="ph-bold ph-cards text-bowls-700 text-lg"></i>
      <span class="text-sm font-extrabold text-slate-900">Section Play Score Cards</span>
    </div>
    <button type="button" onclick="printCurrentScheduleView()" class="bg-slate-800 hover:bg-slate-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs transition shadow-xs inline-flex items-center space-x-1.5">
      <i class="ph-bold ph-printer"></i>
      <span>Print</span>
    </button>
  `;
  container.appendChild(printBar);

  const standardFormat = FORMAT_SPECS[state.selectedFormat] || FORMAT_SPECS.threeBowlTriples;
  const standardTeamSize = standardFormat.targetTeamSize;

  sortedTeams.forEach((entry) => {
    const team = entry.team;
    const sectionLetter = entry.sectionLetter;
    const teamGames = entry.games;
    const teamIdx = parseTeamIndexFromLabel(team.label);

    const diff = team.playerCount - standardTeamSize;
    let bowlerDiffBadgeHTML = '';
    if (diff > 0) {
      bowlerDiffBadgeHTML = `
        <span class="text-xs font-semibold text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full">
          Added ${diff} bowler${diff === 1 ? '' : 's'}!
        </span>
      `;
    } else if (diff < 0) {
      const removedCount = Math.abs(diff);
      bowlerDiffBadgeHTML = `
        <span class="text-xs font-semibold text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full">
          Removed ${removedCount} bowler${removedCount === 1 ? '' : 's'}!
        </span>
      `;
    }

    const card = document.createElement('div');
    card.className = 'bg-white border border-slate-200/90 rounded-2xl p-2.5 sm:p-4 shadow-sm hover:shadow-md transition-shadow';

    card.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100">
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex items-center space-x-2">
            <span class="px-2.5 py-0.5 rounded-md bg-bowls-900 text-white font-bold text-xs tracking-wide">
              ${team.label}
            </span>
            <span class="text-xs font-extrabold text-slate-700">
              Team Roster &amp; Scorecard
            </span>
          </div>
          <span class="text-[11px] font-bold text-amber-900 bg-amber-100/90 border border-amber-300 px-2.5 py-0.5 rounded-full inline-flex items-center">
            Remember to put Team A or Team B etc on your Score Card
          </span>
        </div>
      </div>

      <div class="max-w-4xl mx-auto grid grid-cols-1 sm:grid-cols-12 gap-2 items-stretch">
        <div class="sm:col-span-5 bg-blue-50/40 rounded-xl p-2 border border-blue-200/60 flex flex-col min-w-0 overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-1 mb-1">
            <div class="flex items-center flex-wrap gap-1">
              <span class="text-sm font-extrabold text-slate-900">${team.label}</span>
            </div>
            ${bowlerDiffBadgeHTML}
          </div>
          <div class="flex-1 min-w-0">
            ${buildTeamRosterHTML(teamIdx, team.playerCount, team.bowlDist)}
          </div>
        </div>

        <div class="sm:col-span-7 bg-slate-50/70 rounded-xl p-2 border border-slate-200/80 flex flex-col min-w-0 overflow-hidden">
          <div class="flex items-center justify-between mb-1">
            <span class="text-sm font-extrabold text-slate-900">Scorecard</span>
            <span class="text-xs font-extrabold text-bowls-800 bg-emerald-50 border border-emerald-300 px-2.5 py-0.5 rounded-full">
              Section ${sectionLetter}
            </span>
            <span class="text-[11px] font-bold text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full">
              Enter Match Results
            </span>
          </div>
          <div class="flex-1 min-w-0">
            ${buildSectionPlayTeamScorecardHTML(team.label, teamGames)}
          </div>
        </div>
      </div>
    `;
    container.appendChild(card);
  });

  attachScorecardKeyboardNav();
}

export function buildKnockoutBracketTeamScorecardHTML(teamLabel, totalRounds, teamRoundInfo, roundNames = [], scorePrefix = 'KO_SC_') {
  let rowsHTML = '';
  let sumEnds = 0;
  let sumPtsFor = 0;
  let sumPtsAgst = 0;
  let sumMatchPts = 0;
  let hasEnds = false;
  let hasPtsFor = false;
  let hasPtsAgst = false;
  let hasOutcomes = false;

  let winPoints = 3;
  let drawPoints = 1;
  if (state.selectedMatchPoints === '4_2') {
    winPoints = 4;
    drawPoints = 2;
  } else if (state.selectedMatchPoints === '2_1') {
    winPoints = 2;
    drawPoints = 1;
  }

  const storeKeyPrefix = `${scorePrefix}${teamLabel}`;

  for (let m = 1; m <= totalRounds; m++) {
    const roundInfo = teamRoundInfo && teamRoundInfo[m] ? teamRoundInfo[m] : null;
    const isWaveBye = !!(roundInfo && roundInfo.isWaveBye);
    const roundTitle = (roundInfo && roundInfo.resolvedRoundLabel) || roundNames[m - 1] || `${m}`;
    const slotLabelText = roundInfo ? (roundInfo.status === 'BYE' ? 'BYE' : roundTitle) : roundTitle;
    const waveSubHTML = (!isWaveBye && roundInfo && roundInfo.waveNumber && roundInfo.status !== 'BYE')
      ? `<div class="text-[8px] font-bold text-slate-500 leading-tight mt-0.5">Wave ${roundInfo.waveNumber}${roundInfo.green && roundInfo.rink ? ` • ${roundInfo.green}${roundInfo.rink}` : ''}</div>`
      : '';
    const slotDisplay = isWaveBye
      ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[9px] sm:text-[10px] whitespace-nowrap">RINK BYE</span>'
      : `<div>${slotLabelText}</div>${waveSubHTML}`;

    const matchData = (matchResultStore[storeKeyPrefix] && matchResultStore[storeKeyPrefix][m]) || { outcome: '', ends: '', ptsFor: '', ptsAgainst: '' };
    const currentVal = isWaveBye ? '' : (matchData.outcome || '');

    if (!isWaveBye && currentVal) {
      hasOutcomes = true;
      if (currentVal === 'W') sumMatchPts += winPoints;
      else if (currentVal === 'D') sumMatchPts += drawPoints;
    }

    if (!isWaveBye && matchData.ends !== '') {
      sumEnds += parseInt(matchData.ends, 10) || 0;
      hasEnds = true;
    }
    if (!isWaveBye && matchData.ptsFor !== '') {
      sumPtsFor += parseInt(matchData.ptsFor, 10) || 0;
      hasPtsFor = true;
    }
    if (!isWaveBye && matchData.ptsAgainst !== '') {
      sumPtsAgst += parseInt(matchData.ptsAgainst, 10) || 0;
      hasPtsAgst = true;
    }

    const wClass = currentVal === 'W'
      ? 'bg-emerald-600 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-emerald-100 hover:text-emerald-800 font-semibold';
    const dClass = currentVal === 'D'
      ? 'bg-amber-500 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-amber-100 hover:text-amber-800 font-semibold';
    const lClass = currentVal === 'L'
      ? 'bg-rose-600 text-white font-extrabold shadow-xs'
      : 'bg-slate-100 text-slate-500 hover:bg-rose-100 hover:text-rose-800 font-semibold';

    const safeLabel = storeKeyPrefix.replace(/\s+/g, '_');

    rowsHTML += `
      <tr class="${isWaveBye ? 'bg-amber-50/70' : ''}">
        <td class="p-0.5 sm:p-1 border-r border-slate-100 font-semibold ${isWaveBye ? 'bg-amber-100/70 text-amber-900' : 'bg-slate-50'} text-[10px] sm:text-xs">${m}</td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100 font-extrabold ${isWaveBye ? 'text-amber-800' : 'text-emerald-700'} text-[9px] sm:text-[11px] leading-tight">${slotDisplay}</td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <div class="inline-flex items-center space-x-0.5 sm:space-x-1 justify-center">
            <button type="button" ${isWaveBye ? 'disabled' : `onclick="setMatchResult('${storeKeyPrefix}', ${m}, 'W')"`} class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${wClass} ${isWaveBye ? 'opacity-40 cursor-not-allowed hover:bg-slate-100 hover:text-slate-500' : ''}">W</button>
            <button type="button" ${isWaveBye ? 'disabled' : `onclick="setMatchResult('${storeKeyPrefix}', ${m}, 'D')"`} class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${dClass} ${isWaveBye ? 'opacity-40 cursor-not-allowed hover:bg-slate-100 hover:text-slate-500' : ''}">D</button>
            <button type="button" ${isWaveBye ? 'disabled' : `onclick="setMatchResult('${storeKeyPrefix}', ${m}, 'L')"`} class="w-4 h-5 sm:w-6 sm:h-6 rounded text-[9px] sm:text-xs transition ${lClass} ${isWaveBye ? 'opacity-40 cursor-not-allowed hover:bg-slate-100 hover:text-slate-500' : ''}">L</button>
          </div>
        </td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${m}_ends"
            data-team="${storeKeyPrefix}" data-match="${m}" data-field="ends" data-col="0" data-max-matches="${totalRounds}"
            value="${isWaveBye ? '' : (matchData.ends || '')}"
            placeholder="${isWaveBye ? '--' : '0'}"
            ${isWaveBye ? 'readonly disabled' : `oninput="setScoreMetric('${storeKeyPrefix}', ${m}, 'ends', this.value)"`}
            class="scorecard-nav-input w-full text-center ${isWaveBye ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-slate-50 border border-slate-200 focus:bg-white focus:border-bowls-700 text-slate-800'} border border-slate-200 rounded py-0.5 text-[10px] sm:text-xs font-bold outline-none transition"
          />
        </td>
        <td class="p-0.5 sm:p-1 border-r border-slate-100">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${m}_ptsFor"
            data-team="${storeKeyPrefix}" data-match="${m}" data-field="ptsFor" data-col="1" data-max-matches="${totalRounds}"
            value="${isWaveBye ? '' : (matchData.ptsFor || '')}"
            placeholder="${isWaveBye ? '--' : '0'}"
            ${isWaveBye ? 'readonly disabled' : `oninput="setScoreMetric('${storeKeyPrefix}', ${m}, 'ptsFor', this.value)"`}
            class="scorecard-nav-input w-full text-center ${isWaveBye ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-slate-50 border border-slate-200 focus:bg-white focus:border-bowls-700 text-slate-800'} border border-slate-200 rounded py-0.5 text-[10px] sm:text-xs font-bold outline-none transition"
          />
        </td>
        <td class="p-0.5 sm:p-1">
          <input type="text" inputmode="numeric" pattern="[0-9]*"
            id="scorecard_input_${safeLabel}_${m}_ptsAgainst"
            data-team="${storeKeyPrefix}" data-match="${m}" data-field="ptsAgainst" data-col="2" data-max-matches="${totalRounds}"
            value="${isWaveBye ? '' : (matchData.ptsAgainst || '')}"
            placeholder="${isWaveBye ? '--' : '0'}"
            ${isWaveBye ? 'readonly disabled' : `oninput="setScoreMetric('${storeKeyPrefix}', ${m}, 'ptsAgainst', this.value)"`}
            class="scorecard-nav-input w-full text-center ${isWaveBye ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-slate-50 border border-slate-200 focus:bg-white focus:border-bowls-700 text-slate-800'} border border-slate-200 rounded py-0.5 text-[10px] sm:text-xs font-bold outline-none transition"
          />
        </td>
      </tr>
    `;
  }

  const safeLabel = storeKeyPrefix.replace(/\s+/g, '_');

  return `
    <div class="bg-white p-1.5 sm:p-2.5 rounded-xl border-2 border-emerald-600/30 ring-1 ring-emerald-600/10 shadow-sm min-h-[175px] h-full flex flex-col justify-between">
      <table class="w-full text-center text-[10px] sm:text-xs border-collapse table-fixed">
        <thead>
          <tr class="bg-slate-100 text-slate-600 font-extrabold border-b border-slate-200">
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[10%] align-middle">Game</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[23%] leading-tight align-middle">Bracket<br>Round</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[25%] align-middle">Result</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[13%] leading-tight align-middle">Ends<br>Won</th>
            <th class="p-1 sm:p-1.5 border-r border-slate-200 w-[14.5%] leading-tight align-middle">Pts<br>For</th>
            <th class="p-1 sm:p-1.5 w-[14.5%] leading-tight align-middle">Pts<br>Agst</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 text-slate-700 font-medium">
          ${rowsHTML}
        </tbody>
        <tfoot>
          <tr class="bg-slate-900 text-white font-extrabold border-t-2 border-slate-900 text-[10px] sm:text-xs">
            <td colspan="2" class="p-1 sm:p-1.5 border-r border-slate-800 text-center uppercase tracking-tight">Total</td>
            <td id="total_wdl_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-amber-300 font-black">${hasOutcomes ? `${sumMatchPts} pts` : '--'}</td>
            <td id="total_ends_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-emerald-300 font-black">${hasEnds ? sumEnds : '--'}</td>
            <td id="total_ptsFor_${safeLabel}" class="p-1 sm:p-1.5 border-r border-slate-800 text-emerald-300 font-black">${hasPtsFor ? sumPtsFor : '--'}</td>
            <td id="total_ptsAgst_${safeLabel}" class="p-1 sm:p-1.5 text-rose-300 font-black">${hasPtsAgst ? sumPtsAgst : '--'}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  `;
}

export function renderKnockoutBracketScorecards(lifeSys = 'singleLife', customTeamsList = null, customHeadingTitle = null, customBadgeTitle = null, options = {}) {
  const container = document.getElementById('modeScorecardsContent');
  const heading = document.getElementById('modeScorecardsHeading');
  const badge = document.getElementById('modeScorecardsBadge');
  if (!container) return;
  container.innerHTML = '';

  const isSingleLife = (lifeSys === 'singleLife');
  if (heading) {
    heading.innerText = customHeadingTitle || (isSingleLife ? 'Knockout Brackets Scorecard' : 'Knockout Brackets Double Life Scorecard');
  }
  if (badge) {
    badge.innerText = customBadgeTitle || (isSingleLife ? 'Single Life Scorecards' : 'Double Life Scorecards');
  }

  let knockoutTeams = customTeamsList;
  const format = FORMAT_SPECS[state.selectedFormat] || FORMAT_SPECS.threeBowlTriples;
  let defaultTeamSize = format.targetTeamSize || 1;
  let totalTeamBowls = defaultTeamSize * format.bowlsPerPlayer;

  if (!knockoutTeams) {
    const distResult = calculateKnockoutTeamDistribution();
    knockoutTeams = distResult.teams.filter(t => !t.isBye);
    defaultTeamSize = distResult.targetTeamSize || defaultTeamSize;
    totalTeamBowls = distResult.totalTeamBowls || totalTeamBowls;
  } else {
    knockoutTeams = knockoutTeams.filter(t => t && !t.isBye);
  }

  if (knockoutTeams.length === 0) {
    container.innerHTML = `<div class="p-6 text-center text-slate-400 italic">No teams registered for Knockout scorecards.</div>`;
    return;
  }

  let bracketSize = 2;
  while (bracketSize < knockoutTeams.length) bracketSize *= 2;
  const baseBracketRounds = Math.ceil(Math.log2(bracketSize));
  const scorePrefix = options.scorePrefix || 'KO_SC_';
  const { teamRoundStatus, roundNames, totalScorecardRounds } = buildKnockoutBracketTeamScheduleMap(
    knockoutTeams,
    bracketSize,
    baseBracketRounds,
    lifeSys,
    { scorePrefix }
  );

  const orderedTeamsForCards = customTeamsList
    ? [...knockoutTeams]
    : [...knockoutTeams].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));

  orderedTeamsForCards.forEach((team) => {
    const isPlaceholder = !!team.isPlaceholder;
    const displayLabel = isPlaceholder ? (team.placeholderLabel || team.label) : team.label;
    const teamIdx = isPlaceholder ? -1 : parseTeamIndexFromLabel(team.label);
    const playerCount = team.playerCount || defaultTeamSize;
    const countBadgeText = isPlaceholder ? 'Qualifier Slot' : `${playerCount} Bowler${playerCount === 1 ? '' : 's'}`;
    const rosterPanelHTML = isPlaceholder
      ? `
        <div class="space-y-1.5 text-xs text-slate-600 bg-white p-3 rounded-lg border border-dashed border-slate-300 shadow-2xs min-h-[175px] h-full flex flex-col justify-center">
          <div class="font-extrabold text-slate-800">${displayLabel}</div>
          <p class="text-[11px] text-slate-500 leading-snug">Awaiting Section Play qualifiers. Once Section Play matches are completed, this card updates automatically with the qualifying team and bowler allocations.</p>
          <div class="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-1 rounded self-start">${totalTeamBowls} Total Team Bowls</div>
        </div>
      `
      : buildTeamRosterHTML(teamIdx, playerCount, team.bowlDist);

    const card = document.createElement('div');
    card.className = 'bg-white border border-slate-200/90 rounded-2xl p-2.5 sm:p-4 shadow-sm hover:shadow-md transition-shadow';

    card.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-slate-100">
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex items-center space-x-2">
            <span class="px-2.5 py-0.5 rounded-md bg-bowls-900 text-white font-bold text-xs tracking-wide">
              ${displayLabel}
            </span>
            <span class="text-xs font-extrabold text-slate-700">
              Team Roster &amp; Scorecard
            </span>
          </div>
          <span class="text-[11px] font-bold text-amber-900 bg-amber-100/90 border border-amber-300 px-2.5 py-0.5 rounded-full inline-flex items-center">
            Remember to put Team A or Team B etc on your Score Card
          </span>
        </div>
        <span class="text-xs font-semibold text-slate-500">${countBadgeText}</span>
      </div>

      <div class="max-w-4xl mx-auto grid grid-cols-1 sm:grid-cols-12 gap-2 items-stretch">
        <div class="sm:col-span-5 bg-blue-50/40 rounded-xl p-2 border border-blue-200/60 flex flex-col min-w-0 overflow-hidden">
          <div class="flex flex-wrap items-center justify-between gap-1 mb-1">
            <div class="flex items-center flex-wrap gap-1">
              <span class="text-sm font-extrabold text-slate-900">${displayLabel}</span>
            </div>
            <span class="text-xs font-semibold text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full">
              ${countBadgeText}
            </span>
          </div>
          <div class="flex-1 min-w-0">
            ${rosterPanelHTML}
          </div>
        </div>

        <div class="sm:col-span-7 bg-slate-50/70 rounded-xl p-2 border border-slate-200/80 flex flex-col min-w-0 overflow-hidden">
          <div class="flex items-center justify-between mb-1">
            <span class="text-sm font-extrabold text-slate-900">Scorecard</span>
            <span class="text-[11px] font-bold text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full">
              Enter Match Results
            </span>
          </div>
          <div class="flex-1 min-w-0">
            ${buildKnockoutBracketTeamScorecardHTML(team.label, totalScorecardRounds, teamRoundStatus[team.label], roundNames, scorePrefix)}
          </div>
        </div>
      </div>
    `;
    container.appendChild(card);
  });

  attachScorecardKeyboardNav();
}

export function renderPostSectionBracketScorecards() {
  const {
    allQualifiers,
    qualificationDetermined,
    targetTotalSpots,
    sectionsStandings,
    perSectionSpots
  } = getResolvedSectionQualifyingAllocations();
  const lifeSys = state.selectedLifeSystem || 'singleLife';
  const badgeTitle = lifeSys === 'singleLife'
    ? 'Post-Section Single Life Scorecards'
    : (lifeSys === 'doubleLife' ? 'Post-Section Double Life Scorecards' : 'Post-Section Plate Scorecards');

  const bracketTeams = qualificationDetermined
    ? getSeededBracketTeams(allQualifiers)
    : getSeededBracketTeams(buildPendingSectionQualifierPlaceholders(sectionsStandings, perSectionSpots, targetTotalSpots));

  renderKnockoutBracketScorecards(
    lifeSys,
    bracketTeams,
    'Post Section Play Knockout Brackets Scorecard',
    badgeTitle,
    { scorePrefix: 'PS_KO_SC_' }
  );
}

export function attachBracketScoreKeyboardNav() {
  const inputs = document.querySelectorAll('.bracket-score-input');
  inputs.forEach(input => {
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const matchId = this.getAttribute('data-match-id');
        const side = this.getAttribute('data-side');
        if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          const targetSide = side === 'A' ? 'B' : 'A';
          const pairInput = document.querySelector(`.bracket-score-input[data-match-id="${matchId}"][data-side="${targetSide}"]`);
          if (pairInput) {
            pairInput.focus();
            pairInput.select();
          }
        }
      }
    });
  });
}

export function syncBracketScroll(source, bracketType = 'winners') {
  const isLosers = (bracketType === 'losers');
  const topBar = document.getElementById(isLosers ? 'losersTopScrollbar' : 'bracketTopScrollbar');
  const bottomBar = document.getElementById(isLosers ? 'losersTreeContent' : 'bracketTreeContent');
  if (!topBar || !bottomBar) return;

  if (source === 'top') {
    bottomBar.scrollLeft = topBar.scrollLeft;
  } else if (source === 'bottom') {
    topBar.scrollLeft = bottomBar.scrollLeft;
  }
}

function syncTopScrollbarPair(topId, innerId, bottomId) {
  const topBar = document.getElementById(topId);
  const topInner = document.getElementById(innerId);
  const bottomBar = document.getElementById(bottomId);
  if (!topBar || !topInner || !bottomBar) return;

  const contentWidth = bottomBar.scrollWidth;
  const clientWidth = bottomBar.clientWidth;

  if (contentWidth > clientWidth + 2) {
    topBar.classList.remove('hidden');
    topInner.style.width = `${contentWidth}px`;
    topBar.scrollLeft = bottomBar.scrollLeft;
  } else {
    topBar.classList.add('hidden');
  }
}

export function updateBracketTopScrollbarWidth() {
  syncTopScrollbarPair('bracketTopScrollbar', 'bracketTopScrollbarInner', 'bracketTreeContent');
  const losersSection = document.getElementById('losersBracketSection');
  if (losersSection && !losersSection.classList.contains('hidden')) {
    syncTopScrollbarPair('losersTopScrollbar', 'losersTopScrollbarInner', 'losersTreeContent');
  } else {
    const losersTop = document.getElementById('losersTopScrollbar');
    if (losersTop) losersTop.classList.add('hidden');
  }
}

export function renderKnockoutBracketTree(lifeSysOverride = null, customTeamsList = null, customHeadingTitle = null, showPlateRound = false) {
  const container = document.getElementById('bracketTreeContent');
  const losersContainer = document.getElementById('losersTreeContent');
  const losersSection = document.getElementById('losersBracketSection');
  const winnersHeader = document.getElementById('winnersBracketSectionHeader');
  const winnersSubtext = document.getElementById('winnersBracketSubtext');
  const losersLabelText = document.getElementById('losersBracketLabelText');
  const losersSubtext = document.getElementById('losersBracketSubtext');
  const heading = document.getElementById('bracketTitleHeading');
  const badge = document.getElementById('bracketSystemBadge');
  if (!container) return;

  const prevScrollLeft = container.scrollLeft || 0;
  const prevLosersScrollLeft = losersContainer ? (losersContainer.scrollLeft || 0) : 0;
  container.innerHTML = '';
  if (losersContainer) losersContainer.innerHTML = '';

  const lifeSys = lifeSysOverride || state.selectedLifeSystem || 'singleLife';
  const isSingleLife = (lifeSys === 'singleLife');
  const isWinningLoserFinal = (lifeSys === 'doubleLife');
  const isPlateDoubleLife = (lifeSys === 'doubleLifePlate');

  if (heading) {
    if (customHeadingTitle) {
      heading.innerText = customHeadingTitle;
    } else if (isSingleLife) {
      heading.innerText = 'Knockout Bracket Tree';
    } else if (isWinningLoserFinal) {
      heading.innerText = 'Knockout Brackets Double Life (winning loser returns to final)';
    } else {
      heading.innerText = 'Knockout Brackets Double Life (losers go to a plate round)';
    }
  }
  if (badge) {
    if (isSingleLife) badge.innerText = 'Single Life Elimination';
    else if (isWinningLoserFinal) badge.innerText = 'Double Life • Winning Loser Final';
    else badge.innerText = 'Double Life • Plate Bracket';
  }

  let knockoutTeams = customTeamsList;
  const format = FORMAT_SPECS[state.selectedFormat] || FORMAT_SPECS.threeBowlTriples;
  let defaultTeamSize = format.targetTeamSize || 1;

  if (!knockoutTeams) {
    const distResult = calculateKnockoutTeamDistribution();
    knockoutTeams = distResult.teams.filter(t => !t.isBye);
    defaultTeamSize = distResult.targetTeamSize || defaultTeamSize;
  }

  if (knockoutTeams.length === 0) {
    if (winnersHeader) winnersHeader.classList.add('hidden');
    if (losersSection) losersSection.classList.add('hidden');
    container.innerHTML = `<div class="p-6 text-center text-slate-400 italic">No teams registered to generate a Knockout bracket.</div>`;
    updateBracketTopScrollbarWidth();
    return;
  }

  let bracketSize = 2;
  while (bracketSize < knockoutTeams.length) bracketSize *= 2;
  const totalRounds = Math.ceil(Math.log2(bracketSize));

  const seedOrder = getBracketSeedingOrderForSize(bracketSize);
  const seededSlots = seedOrder.map(seedNum => {
    const teamIdx = seedNum - 1;
    return teamIdx < knockoutTeams.length ? knockoutTeams[teamIdx] : { label: 'BYE', isBye: true };
  });

  const availableRinkSlots = getAvailablePriorityRinkSlots();
  let rinkCursor = 0;

  const formatTeamLine = (teamObj, placeholderText, slotSide, matchId, opponentObj = null, theme = 'emerald') => {
    const scoreRec = getMatchScoreRecord(matchId);
    const realSelf = isBracketRealTeam(teamObj);
    const realOpp = isBracketRealTeam(opponentObj);
    const byeOpp = isBracketByeSlot(opponentObj);
    const isByeAutoWin = realSelf && byeOpp;
    const isRealVsReal = realSelf && realOpp;
    const isWinner = isByeAutoWin || (isRealVsReal && ((slotSide === 'A' && scoreRec.winner === 'A') || (slotSide === 'B' && scoreRec.winner === 'B')));
    const isLoser = isRealVsReal && ((slotSide === 'A' && scoreRec.winner === 'B') || (slotSide === 'B' && scoreRec.winner === 'A'));
    const isIndigo = (theme === 'indigo');

    if (!teamObj || teamObj.isPlaceholder) {
      const displayPlaceholder = (teamObj && teamObj.placeholderLabel) ? teamObj.placeholderLabel : placeholderText;
      return `
        <div class="flex items-center justify-between gap-1 px-1 py-0.5 rounded border border-dashed border-slate-200 bg-slate-50/70 text-[9.5px] sm:text-[10px] leading-tight text-slate-500 italic">
          <span class="min-w-0 break-words">${displayPlaceholder}</span>
          <div class="inline-flex items-center gap-0.5 flex-shrink-0">
            <button type="button" disabled aria-label="Win disabled while pending" class="ko-wl-btn w-4 h-4 sm:w-[18px] sm:h-[18px] rounded text-[8.5px] sm:text-[9px] leading-none flex items-center justify-center bg-slate-100 text-slate-400 opacity-50 cursor-not-allowed font-bold">W</button>
            <button type="button" disabled aria-label="Loss disabled while pending" class="ko-wl-btn w-4 h-4 sm:w-[18px] sm:h-[18px] rounded text-[8.5px] sm:text-[9px] leading-none flex items-center justify-center bg-slate-100 text-slate-400 opacity-50 cursor-not-allowed font-bold">L</button>
          </div>
        </div>
      `;
    }
    if (teamObj.isBye) {
      return `
        <div class="flex items-center justify-between gap-1 px-1 py-0.5 rounded border border-amber-200 bg-amber-50/70 text-[9.5px] sm:text-[10px] leading-tight text-amber-800 font-semibold">
          <span>BYE</span>
          <span class="text-[8.5px] font-bold px-1 py-0 rounded bg-amber-100 text-amber-900">Auto</span>
        </div>
      `;
    }
    const teamIdx = parseTeamIndexFromLabel(teamObj.label);
    const skipName = formatBracketSkipName(masterRoster[teamIdx] && masterRoster[teamIdx][0]);
    const bowlersLabel = formatBracketTeamBowlersLabel(teamObj, defaultTeamSize);
    const winnerCardStyle = isWinner
      ? (isIndigo
        ? 'border-indigo-500 bg-indigo-50/90 text-indigo-950 ring-1 ring-indigo-400'
        : 'border-emerald-500 bg-emerald-50/90 text-emerald-950 ring-1 ring-emerald-400')
      : (isLoser ? 'border-slate-200 bg-slate-50/60 text-slate-500 opacity-80' : 'border-slate-200 bg-white text-slate-900');

    const wBtnStyle = isWinner
      ? `${isIndigo ? 'bg-indigo-600' : 'bg-emerald-600'} text-white font-extrabold shadow-2xs ${isByeAutoWin ? 'cursor-default' : ''}`
      : (isRealVsReal
        ? `bg-slate-100 text-slate-600 ${isIndigo ? 'hover:bg-indigo-100 hover:text-indigo-800' : 'hover:bg-emerald-100 hover:text-emerald-800'} font-bold`
        : 'bg-slate-100 text-slate-400 opacity-50 cursor-not-allowed font-bold');
    const lBtnStyle = isLoser
      ? 'bg-rose-600 text-white font-extrabold shadow-2xs'
      : (isRealVsReal
        ? 'bg-slate-100 text-slate-600 hover:bg-rose-100 hover:text-rose-800 font-bold'
        : 'bg-slate-100 text-slate-400 opacity-50 cursor-not-allowed font-bold');

    const wActionAttr = isRealVsReal
      ? `onclick="setBracketMatchOutcome('${matchId}', '${slotSide}', 'W')"`
      : 'disabled';
    const lActionAttr = isRealVsReal
      ? `onclick="setBracketMatchOutcome('${matchId}', '${slotSide}', 'L')"`
      : 'disabled';

    return `
      <div data-ko-slot="${slotSide}" data-outcome="${isWinner ? 'W' : (isLoser ? 'L' : '')}" class="flex items-center justify-between gap-1 px-1 py-0.5 rounded border ${winnerCardStyle} text-[9.5px] sm:text-[10px] transition-colors">
        <div class="min-w-0">
          <div class="font-extrabold flex flex-wrap items-center gap-x-1 gap-y-0 leading-tight">
            <span class="text-[10.5px] sm:text-[11px]">${String(teamObj.label || '').toUpperCase()}</span>
            <span class="text-[8.5px] font-semibold text-slate-500">• ${bowlersLabel}</span>
          </div>
          ${skipName ? `<div class="font-extrabold leading-tight break-words"><span class="text-[8.5px] font-semibold text-slate-500">Skip:</span> ${skipName}</div>` : ''}
        </div>
        <div class="inline-flex items-center gap-0.5 flex-shrink-0">
          <button type="button" data-match-id="${matchId}" data-side="${slotSide}" data-outcome="W"
            aria-label="Mark ${teamObj.label} as Win in ${matchId}" aria-pressed="${isWinner ? 'true' : 'false'}"
            ${wActionAttr}
            class="ko-wl-btn w-4 h-4 sm:w-[18px] sm:h-[18px] rounded text-[8.5px] sm:text-[9px] leading-none flex items-center justify-center transition ${wBtnStyle}">W</button>
          <button type="button" data-match-id="${matchId}" data-side="${slotSide}" data-outcome="L"
            aria-label="Mark ${teamObj.label} as Loss in ${matchId}" aria-pressed="${isLoser ? 'true' : 'false'}"
            ${lActionAttr}
            class="ko-wl-btn w-4 h-4 sm:w-[18px] sm:h-[18px] rounded text-[8.5px] sm:text-[9px] leading-none flex items-center justify-center transition ${lBtnStyle}">L</button>
        </div>
      </div>
    `;
  };

  const buildUltimateWinnerCardInner = (championTeam, pendingLabel, options = {}) => {
    const isIndigo = (options.theme === 'indigo');
    const roleLabel = options.roleLabel || 'WINNER';
    const badgeLabel = options.badgeLabel || 'CHAMPION';
    const headerAccent = isIndigo ? 'text-indigo-900 border-indigo-200' : 'text-emerald-900 border-emerald-200';
    const badgeBg = isIndigo ? 'bg-indigo-600 text-white' : 'bg-emerald-600 text-white';
    const cardHighlight = isIndigo
      ? 'border-indigo-500 bg-indigo-50/90 text-indigo-950 ring-1 ring-indigo-400'
      : 'border-emerald-500 bg-emerald-50/90 text-emerald-950 ring-1 ring-emerald-400';

    const headerRow = `
      <div class="flex flex-wrap items-center justify-between gap-1 text-[8px] sm:text-[8.5px] font-extrabold uppercase tracking-tight ${championTeam ? headerAccent : 'text-slate-500 border-slate-100'} border-b pb-0.5">
        <span>${roleLabel}</span>
        <span class="px-1 py-0 rounded ${championTeam ? badgeBg : 'bg-slate-100 text-slate-600 border border-slate-200'} whitespace-nowrap inline-flex items-center gap-0.5">
          <i class="ph-fill ph-trophy text-[8px]"></i>
          <span>${badgeLabel}</span>
        </span>
      </div>
    `;
    if (!championTeam) {
      return `
        ${headerRow}
        <div class="flex items-center justify-between gap-1 px-1 py-1 rounded border border-dashed border-slate-200 bg-slate-50/70 text-[9.5px] sm:text-[10px] leading-tight text-slate-500 italic">
          <span class="min-w-0 break-words">${pendingLabel}</span>
        </div>
      `;
    }
    const teamIdx = parseTeamIndexFromLabel(championTeam.label);
    const skipName = formatBracketSkipName(masterRoster[teamIdx] && masterRoster[teamIdx][0]);
    const bowlersLabel = formatBracketTeamBowlersLabel(championTeam, defaultTeamSize);
    return `
      ${headerRow}
      <div class="flex items-center justify-between gap-1 px-1 py-0.5 rounded border ${cardHighlight} text-[9.5px] sm:text-[10px]">
        <div class="min-w-0">
          <div class="font-extrabold flex flex-wrap items-center gap-x-1 gap-y-0 leading-tight">
            <span class="text-[10.5px] sm:text-[11px]">${String(championTeam.label || '').toUpperCase()}</span>
            <span class="text-[8.5px] font-semibold text-slate-600">• ${bowlersLabel}</span>
          </div>
          ${skipName ? `<div class="font-extrabold leading-tight break-words"><span class="text-[8.5px] font-semibold text-slate-600">Skip:</span> ${skipName}</div>` : ''}
        </div>
        <span class="w-4 h-4 sm:w-[18px] sm:h-[18px] rounded ${badgeBg} font-extrabold text-[8.5px] sm:text-[9px] leading-none flex items-center justify-center flex-shrink-0">W</span>
      </div>
    `;
  };

  const resolveAdvancingTeam = (teamA, teamB, matchId) => {
    return resolveBracketAdvancingTeam(teamA, teamB, getMatchScoreRecord(matchId));
  };

  const resolveLosingTeam = (teamA, teamB, matchId) => {
    return resolveBracketLosingTeam(teamA, teamB, getMatchScoreRecord(matchId));
  };

  const getRoundTitle = (r) => {
    if (r === totalRounds) return isWinningLoserFinal ? 'Winners Final' : 'Grand Final';
    if (r === totalRounds - 1) return 'Semi-Final';
    if (r === totalRounds - 2) return 'Quarter-Final';
    return `Round ${r}`;
  };

  const stageScheduleData = computeKnockoutStageScheduleData(knockoutTeams, bracketSize, totalRounds, lifeSys, { availableRinkSlots });
  const matchScheduleById = stageScheduleData.matchScheduleById || {};

  const roundsData = [];
  let currentMatchCount = bracketSize / 2;
  let prevRoundWinners = [];

  for (let r = 0; r < totalRounds; r++) {
    const roundNum = r + 1;
    const matches = [];
    const nextWinners = [];
    let roundRinkCursor = 0;

    for (let m = 0; m < currentMatchCount; m++) {
      let teamA = null;
      let teamB = null;
      let placeholderA = 'Winner M' + (m * 2 + 1);
      let placeholderB = 'Winner M' + (m * 2 + 2);
      const matchId = `R${roundNum}-M${m + 1}`;

      if (r === 0) {
        teamA = seededSlots[m * 2];
        teamB = seededSlots[m * 2 + 1];
        placeholderA = 'Seed ' + (m * 2 + 1);
        placeholderB = 'Seed ' + (m * 2 + 2);
      } else {
        teamA = prevRoundWinners[m * 2] || null;
        teamB = prevRoundWinners[m * 2 + 1] || null;
      }

      const isByeMatch = !!(teamA && teamB && (teamA.isBye || teamB.isBye));
      let slotObj = { green: 'A', rink: 1 };
      let waveNumber = null;
      let wavesCount = 1;
      if (!isByeMatch) {
        const scheduled = matchScheduleById[matchId];
        if (scheduled) {
          slotObj = { green: scheduled.green, rink: scheduled.rink };
          waveNumber = scheduled.waveNumber;
          wavesCount = scheduled.wavesCount || 1;
        } else {
          slotObj = availableRinkSlots[roundRinkCursor % availableRinkSlots.length] || { green: 'A', rink: 1 };
        }
        roundRinkCursor++;
      }

      const advWinner = resolveAdvancingTeam(teamA, teamB, matchId);
      nextWinners.push(advWinner);

      matches.push({
        matchId,
        teamA,
        teamB,
        placeholderA,
        placeholderB,
        isByeMatch,
        green: slotObj.green,
        rink: slotObj.rink,
        waveNumber,
        wavesCount,
        winnerTeam: advWinner
      });
    }

    roundsData.push({
      roundNum,
      title: getRoundTitle(roundNum),
      matches
    });

    prevRoundWinners = nextWinners;
    currentMatchCount /= 2;
  }

  const losersResult = !isSingleLife
    ? buildDoubleEliminationLosersRounds(roundsData, getMatchScoreRecord, isPlateDoubleLife)
    : { losersRounds: [], losersChampion: null };
  const hasLosersTree = !isSingleLife && losersResult.losersRounds.length > 0;

  if (winnersHeader) {
    winnersHeader.classList.toggle('hidden', isSingleLife);
  }
  if (winnersSubtext) {
    winnersSubtext.innerText = isPlateDoubleLife
      ? 'Undefeated Path • Main Championship'
      : 'Undefeated Path • Winner Advances to Grand Final';
  }

  const winnersDisplayCols = [...roundsData];
  let ultimateWinner = prevRoundWinners[0] || null;
  let championPendingLabel = 'Winner Grand Final';

  if (isWinningLoserFinal) {
    const winnersFinalMatch = roundsData[roundsData.length - 1]?.matches?.[0];
    const winnersChamp = winnersFinalMatch ? winnersFinalMatch.winnerTeam : null;
    const winnersFinalLoser = winnersFinalMatch ? resolveLosingTeam(winnersFinalMatch.teamA, winnersFinalMatch.teamB, winnersFinalMatch.matchId) : null;
    const challengerTeam = hasLosersTree ? losersResult.losersChampion : winnersFinalLoser;
    const challengerPlaceholder = hasLosersTree ? 'Losers Bracket Winner' : 'Winners Final Loser';

    const gfMatchId = 'WIN-LOSER-FINAL';
    const gfSlot = availableRinkSlots[0] || { green: 'A', rink: 1 };
    const gfWinner = resolveAdvancingTeam(winnersChamp, challengerTeam, gfMatchId);

    winnersDisplayCols.push({
      title: 'Grand Final',
      isEmeraldHeader: true,
      matches: [{
        matchId: gfMatchId,
        teamA: winnersChamp,
        teamB: challengerTeam,
        placeholderA: 'Winners Final Winner',
        placeholderB: challengerPlaceholder,
        isByeMatch: false,
        green: gfSlot.green,
        rink: gfSlot.rink,
        winnerTeam: gfWinner
      }]
    });

    const keepBothLivesInFinal = (state.selectedFinalLives !== 'resetToOneLife');
    const gfScore = getMatchScoreRecord(gfMatchId);
    const needsResetFinal = Boolean(
      keepBothLivesInFinal &&
      isBracketRealTeam(winnersChamp) &&
      isBracketRealTeam(challengerTeam) &&
      gfScore.winner === 'B'
    );

    if (needsResetFinal) {
      const resetMatchId = 'WIN-LOSER-RESET';
      const resetWinner = resolveAdvancingTeam(winnersChamp, challengerTeam, resetMatchId);
      winnersDisplayCols.push({
        title: 'Reset Final',
        isEmeraldHeader: true,
        matches: [{
          matchId: resetMatchId,
          teamA: winnersChamp,
          teamB: challengerTeam,
          placeholderA: 'Winners Final Winner',
          placeholderB: 'Losers Bracket Winner',
          isByeMatch: false,
          green: gfSlot.green,
          rink: gfSlot.rink,
          winnerTeam: resetWinner
        }]
      });
      ultimateWinner = resetWinner;
      championPendingLabel = 'Winner Reset Final';
    } else {
      ultimateWinner = gfWinner;
      championPendingLabel = 'Winner Grand Final';
    }
  }

  let headersHTML = '';
  let cardsHTML = '';

  winnersDisplayCols.forEach((rd, rIdx) => {
    const headerBg = rd.isEmeraldHeader ? 'bg-emerald-800' : 'bg-slate-900';
    headersHTML += `
      <div data-ko-header="${rIdx}" class="ko-bracket-header absolute top-0 left-0 w-[68px] sm:w-[78px] min-h-[24px] flex items-center justify-center px-1 py-0.5 rounded ${headerBg} text-white text-[8px] sm:text-[8.5px] leading-tight font-extrabold uppercase tracking-tight text-center z-10">
        ${rd.title}
      </div>
    `;

    rd.matches.forEach((m, mIdx) => {
      const isByeCard = m.isByeMatch;
      const cardBorder = isByeCard
        ? 'border-amber-400 bg-amber-50'
        : (rd.isEmeraldHeader
          ? 'border-emerald-600 bg-emerald-50/40 shadow-sm hover:border-emerald-700'
          : 'border-slate-400 bg-white shadow-xs hover:border-emerald-500');

      const rinkBadgeText = (m.wavesCount > 1 && m.waveNumber)
        ? `Wave ${m.waveNumber} • Green ${m.green} • Rink ${m.rink}`
        : `Green ${m.green} • Rink ${m.rink}`;

      cardsHTML += `
        <div data-ko-card="1" data-ko-match-card="1" data-round-idx="${rIdx}" data-match-idx="${mIdx}" data-match-id="${m.matchId}" data-has-winner="${m.winnerTeam ? '1' : '0'}" class="ko-bracket-card absolute top-0 left-0 w-[144px] sm:w-[164px] rounded-lg border-2 ${cardBorder} p-[3px] flex flex-col justify-between space-y-0.5 transition z-10">
          <div class="flex flex-wrap items-center justify-between gap-1 text-[8px] sm:text-[8.5px] font-extrabold uppercase tracking-tight text-slate-500 border-b border-slate-100 pb-0.5">
            <span>${m.matchId}</span>
            ${isByeCard
              ? '<span class="px-1 py-0 rounded bg-amber-100 text-amber-800 whitespace-nowrap">BYE ADVANCE</span>'
              : `<span class="px-1 py-0 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">${rinkBadgeText}</span>`}
          </div>
          <div class="space-y-0.5">
            ${formatTeamLine(m.teamA, m.placeholderA, 'A', m.matchId, m.teamB, 'emerald')}
            ${formatTeamLine(m.teamB, m.placeholderB, 'B', m.matchId, m.teamA, 'emerald')}
          </div>
        </div>
      `;
    });
  });

  const championColIdx = winnersDisplayCols.length;
  const championCardBorder = ultimateWinner
    ? 'border-emerald-600 bg-emerald-50/70 shadow-sm'
    : 'border-slate-400 bg-white shadow-xs';

  headersHTML += `
    <div data-ko-header="${championColIdx}" class="ko-bracket-header absolute top-0 left-0 w-[68px] sm:w-[78px] min-h-[24px] flex items-center justify-center px-1 py-0.5 rounded bg-emerald-800 text-white text-[8px] sm:text-[8.5px] leading-tight font-extrabold uppercase tracking-tight text-center z-10">
      Champion
    </div>
  `;

  cardsHTML += `
    <div data-ko-card="1" data-round-idx="${championColIdx}" data-match-idx="0" data-match-id="CHAMPION" data-is-champion="1" data-has-winner="${ultimateWinner ? '1' : '0'}" class="ko-bracket-card absolute top-0 left-0 w-[144px] sm:w-[164px] rounded-lg border-2 ${championCardBorder} p-[3px] flex flex-col justify-between space-y-0.5 transition z-10">
      ${buildUltimateWinnerCardInner(ultimateWinner, championPendingLabel, { theme: 'emerald' })}
    </div>
  `;

  const winnersTreeHTML = `
    <div class="flex items-stretch gap-2 min-w-max py-0.5">
      <div id="koMainBracketStage" class="relative flex-shrink-0">
        <svg id="koBracketLinesSvg" class="absolute top-0 left-0 pointer-events-none z-0 overflow-visible"></svg>
        ${headersHTML}
        ${cardsHTML}
      </div>
    </div>
  `;
  container.innerHTML = winnersTreeHTML;

  if (losersSection && losersContainer && hasLosersTree) {
    losersSection.classList.remove('hidden');
    if (losersLabelText) {
      losersLabelText.innerText = isPlateDoubleLife ? 'Plate / Losers Bracket' : 'Losers Bracket';
    }
    if (losersSubtext) {
      losersSubtext.innerText = isPlateDoubleLife
        ? 'Separate Plate Elimination • Losers from Winners Bracket Compete Here'
        : '2nd-Chance Elimination • Winner Returns to Grand Final';
    }

    let losersHeadersHTML = '';
    let losersCardsHTML = '';

    losersResult.losersRounds.forEach((lrd, lrIdx) => {
      let lRinkCursor = lrIdx === 0 ? rinkCursor : 0;

      losersHeadersHTML += `
        <div data-ko-header="${lrIdx}" class="ko-bracket-header absolute top-0 left-0 w-[68px] sm:w-[78px] min-h-[24px] flex items-center justify-center px-1 py-0.5 rounded bg-indigo-800 text-white text-[8px] sm:text-[8.5px] leading-tight font-extrabold uppercase tracking-tight text-center z-10">
          ${lrd.title}
        </div>
      `;

      lrd.matches.forEach((lm, lmIdx) => {
        const isByeCard = lm.isByeMatch;
        let slotObj = { green: 'A', rink: 1 };
        let lWaveText = '';
        if (!isByeCard) {
          const scheduledL = matchScheduleById[lm.matchId];
          if (scheduledL) {
            slotObj = { green: scheduledL.green, rink: scheduledL.rink };
            if (scheduledL.wavesCount > 1 && scheduledL.waveNumber) {
              lWaveText = `Wave ${scheduledL.waveNumber} • `;
            }
          } else {
            slotObj = availableRinkSlots[lRinkCursor % availableRinkSlots.length] || { green: 'A', rink: 1 };
          }
          lRinkCursor++;
        }

        const cardBorder = isByeCard
          ? 'border-amber-400 bg-amber-50'
          : 'border-indigo-400 bg-white shadow-xs hover:border-indigo-600';

        losersCardsHTML += `
          <div data-ko-card="1" data-ko-match-card="1" data-round-idx="${lrIdx}" data-match-idx="${lmIdx}" data-match-id="${lm.matchId}" data-has-winner="${lm.winnerTeam ? '1' : '0'}" class="ko-bracket-card absolute top-0 left-0 w-[144px] sm:w-[164px] rounded-lg border-2 ${cardBorder} p-[3px] flex flex-col justify-between space-y-0.5 transition z-10">
            <div class="flex flex-wrap items-center justify-between gap-1 text-[8px] sm:text-[8.5px] font-extrabold uppercase tracking-tight text-indigo-900 border-b border-indigo-100 pb-0.5">
              <span>${lm.matchId}</span>
              ${isByeCard
                ? '<span class="px-1 py-0 rounded bg-amber-100 text-amber-800 whitespace-nowrap">BYE ADVANCE</span>'
                : `<span class="px-1 py-0 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 whitespace-nowrap">${lWaveText}Green ${slotObj.green} • Rink ${slotObj.rink}</span>`}
            </div>
            <div class="space-y-0.5">
              ${formatTeamLine(lm.teamA, lm.placeholderA, 'A', lm.matchId, lm.teamB, 'indigo')}
              ${formatTeamLine(lm.teamB, lm.placeholderB, 'B', lm.matchId, lm.teamA, 'indigo')}
            </div>
          </div>
        `;
      });
    });

    const losersChampColIdx = losersResult.losersRounds.length;
    const losersChamp = losersResult.losersChampion;
    const losersChampBorder = losersChamp
      ? 'border-indigo-600 bg-indigo-50/70 shadow-sm'
      : 'border-indigo-300 bg-white shadow-xs';
    const losersWinnerColTitle = isPlateDoubleLife ? 'Plate Winner' : 'Losers Winner';

    losersHeadersHTML += `
      <div data-ko-header="${losersChampColIdx}" class="ko-bracket-header absolute top-0 left-0 w-[68px] sm:w-[78px] min-h-[24px] flex items-center justify-center px-1 py-0.5 rounded bg-indigo-900 text-white text-[8px] sm:text-[8.5px] leading-tight font-extrabold uppercase tracking-tight text-center z-10">
        ${losersWinnerColTitle}
      </div>
    `;

    losersCardsHTML += `
      <div data-ko-card="1" data-round-idx="${losersChampColIdx}" data-match-idx="0" data-match-id="LOSERS-CHAMPION" data-is-champion="1" data-has-winner="${losersChamp ? '1' : '0'}" class="ko-bracket-card absolute top-0 left-0 w-[144px] sm:w-[164px] rounded-lg border-2 ${losersChampBorder} p-[3px] flex flex-col justify-between space-y-0.5 transition z-10">
        ${buildUltimateWinnerCardInner(
          losersChamp,
          isPlateDoubleLife ? 'Winner Plate Final' : 'Winner Losers Final',
          {
            theme: 'indigo',
            roleLabel: isPlateDoubleLife ? 'PLATE' : 'ADVANCES',
            badgeLabel: isPlateDoubleLife ? 'PLATE CHAMPION' : 'TO GRAND FINAL'
          }
        )}
      </div>
    `;

    const r1TargetsAttr = Array.isArray(losersResult.r1FeedTargets) ? losersResult.r1FeedTargets.join(',') : '';
    losersContainer.innerHTML = `
      <div class="flex items-stretch gap-2 min-w-max py-0.5">
        <div id="koLosersBracketStage" data-r1-feed-targets="${r1TargetsAttr}" class="relative flex-shrink-0">
          <svg id="koLosersBracketLinesSvg" class="absolute top-0 left-0 pointer-events-none z-0 overflow-visible"></svg>
          ${losersHeadersHTML}
          ${losersCardsHTML}
        </div>
      </div>
    `;
  } else if (losersSection) {
    losersSection.classList.add('hidden');
  }

  layoutKnockoutBracketStage();
  if (prevScrollLeft > 0) {
    container.scrollLeft = prevScrollLeft;
    syncBracketScroll('bottom', 'winners');
  }
  if (losersContainer && prevLosersScrollLeft > 0) {
    losersContainer.scrollLeft = prevLosersScrollLeft;
    syncBracketScroll('bottom', 'losers');
  }
  attachBracketScoreKeyboardNav();
}

function layoutSingleBracketStage(stage, svg, options = {}) {
  if (!stage) return;

  const headerEls = Array.from(stage.querySelectorAll('.ko-bracket-header'));
  const cardEls = Array.from(stage.querySelectorAll('.ko-bracket-card'));
  if (headerEls.length === 0 || cardEls.length === 0) return;

  const matchCards = Array.from(stage.querySelectorAll('[data-ko-match-card="1"], .ko-bracket-card:not([data-is-champion="1"])'));
  const championCards = Array.from(stage.querySelectorAll('[data-is-champion="1"]'));

  matchCards.forEach((el) => {
    el.style.height = '';
  });
  championCards.forEach((el) => {
    el.style.height = '';
  });

  let maxMatchCardHeight = 0;
  matchCards.forEach((el) => {
    const h = el.offsetHeight || 0;
    if (h > maxMatchCardHeight) {
      maxMatchCardHeight = h;
    }
  });

  if (maxMatchCardHeight > 0) {
    matchCards.forEach((el) => {
      el.style.height = `${maxMatchCardHeight}px`;
    });
  }

  const totalRounds = headerEls.length;
  const roundCardHeights = Array.from({ length: totalRounds }, () => []);
  const cardElMatrix = Array.from({ length: totalRounds }, () => []);

  cardEls.forEach((el) => {
    const rIdx = parseInt(el.getAttribute('data-round-idx'), 10);
    const mIdx = parseInt(el.getAttribute('data-match-idx'), 10);
    if (!isNaN(rIdx) && !isNaN(mIdx) && roundCardHeights[rIdx]) {
      roundCardHeights[rIdx][mIdx] = el.offsetHeight || 64;
      cardElMatrix[rIdx][mIdx] = el;
    }
  });

  const cardWidth = cardEls[0].offsetWidth || 164;
  const headerRowHeight = headerEls.reduce((maxH, el) => Math.max(maxH, el.offsetHeight || 24), 24);
  const hasWinnerColumn = Boolean(stage.querySelector('[data-is-champion="1"]'));
  const rawR1Targets = stage.getAttribute('data-r1-feed-targets');
  const r1FeedTargets = rawR1Targets
    ? rawR1Targets.split(',').map(v => parseInt(v, 10)).filter(n => !isNaN(n))
    : undefined;
  const layout = computeKnockoutBracketLayout(roundCardHeights, cardWidth, {
    r1Gap: 4,
    colGap: 16,
    minVertClearance: 3,
    minPrev2Gap: 4,
    headerRowHeight,
    hasWinnerColumn,
    allowAllHalvingTuck: Boolean(options.allowAllHalvingTuck),
    r1FeedTargets
  });

  stage.style.width = `${layout.stageWidth}px`;
  stage.style.height = `${layout.stageHeight}px`;

  headerEls.forEach((hEl, rIdx) => {
    const row = layout.headerRows[rIdx] || 0;
    const hLeft = layout.headerLefts ? layout.headerLefts[rIdx] : layout.colLefts[rIdx];
    hEl.style.left = `${hLeft}px`;
    hEl.style.top = `${row * (headerRowHeight + 4)}px`;
    hEl.style.width = `${layout.headerWidth}px`;
  });

  for (let rIdx = 0; rIdx < totalRounds; rIdx++) {
    const colLeft = layout.colLefts[rIdx];
    const rowCards = cardElMatrix[rIdx] || [];
    for (let mIdx = 0; mIdx < rowCards.length; mIdx++) {
      const cEl = rowCards[mIdx];
      if (!cEl) continue;
      cEl.style.left = `${colLeft}px`;
      cEl.style.top = `${layout.headerZoneHeight + layout.cardTops[rIdx][mIdx]}px`;
    }
  }

  if (svg) {
    const activeStrokeColor = options.activeStrokeColor || '#10b981';
    svg.setAttribute('width', String(layout.stageWidth));
    svg.setAttribute('height', String(layout.stageHeight));
    svg.setAttribute('viewBox', `0 0 ${layout.stageWidth} ${layout.stageHeight}`);
    const pendingPaths = [];
    const activePaths = [];
    layout.connectors.forEach((conn) => {
      const feederEl = cardElMatrix[conn.fromRound]?.[conn.fromMatch];
      const hasWinner = Boolean(feederEl && feederEl.getAttribute('data-has-winner') === '1');
      const strokeColor = hasWinner ? activeStrokeColor : '#94a3b8';
      const strokeWidth = hasWinner ? '2' : '1.5';
      const pathMarkup = `<path d="${conn.pathD}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />`;
      if (hasWinner) {
        activePaths.push(pathMarkup);
      } else {
        pendingPaths.push(pathMarkup);
      }
    });
    svg.innerHTML = pendingPaths.join('') + activePaths.join('');
  }
}

export function layoutKnockoutBracketStage() {
  const winnersStage = document.getElementById('koMainBracketStage');
  const winnersSvg = document.getElementById('koBracketLinesSvg');
  layoutSingleBracketStage(winnersStage, winnersSvg, {
    activeStrokeColor: '#10b981',
    allowAllHalvingTuck: false
  });

  const losersStage = document.getElementById('koLosersBracketStage');
  const losersSvg = document.getElementById('koLosersBracketLinesSvg');
  if (losersStage) {
    layoutSingleBracketStage(losersStage, losersSvg, {
      activeStrokeColor: '#6366f1',
      allowAllHalvingTuck: true
    });
  }

  updateBracketTopScrollbarWidth();
}

export function renderTieBreakResultsView() {
  const container = document.getElementById('tieBreakResultsContainer');
  if (!container) return;

  const { sectionsStandings, unresolvedTies, perSectionSpots, qualificationDetermined } = getResolvedSectionQualifyingAllocations();
  const { teamScheduleMap } = generateSectionPlayScheduleData();
  const order = getActiveTieBreakOrder();
  const hasOneEndPlayOffEnabled = order.includes('one_end_play_off');

  let html = '';

  if (hasOneEndPlayOffEnabled && unresolvedTies && unresolvedTies.length > 0) {
    const availableRinks = getAvailablePriorityRinkSlots();
    let rinkIdx = 0;

    unresolvedTies.forEach((tie) => {
      const tiedLabels = tie.tiedEntries.map(e => e.team.label);
      const savedResults = (tie.savedPlayoff && Array.isArray(tie.savedPlayoff.results)) ? tie.savedPlayoff.results : [];
      let pairsHTML = '';

      for (let i = 0; i < tiedLabels.length; i++) {
        for (let j = i + 1; j < tiedLabels.length; j++) {
          const teamA = tiedLabels[i];
          const teamB = tiedLabels[j];
          const matchKey = `${teamA}_VS_${teamB}`;
          const slot = availableRinks[rinkIdx % Math.max(1, availableRinks.length)] || { green: 'A', rink: 1 };
          rinkIdx++;
          const recorded = savedResults.find(r => r.matchKey === matchKey);
          const winner = recorded ? recorded.winnerLabel : '';

          pairsHTML += `
            <div class="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-orange-50/70 border border-orange-200">
              <div class="text-xs font-extrabold text-slate-900">
                Section ${tie.sectionLetter} 1-End Play-Off: <span class="text-orange-800">${teamA}</span> vs <span class="text-orange-800">${teamB}</span>
                <span class="ml-2 text-[11px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-300 px-2 py-0.5 rounded">Green ${slot.green} • Rink ${slot.rink}</span>
              </div>
              <div class="flex items-center gap-2">
                <button type="button" onclick="recordOneEndPlayoffWinner('${tie.playoffId}', '${matchKey}', '${teamA}')"
                  class="px-3 py-1 rounded-lg text-xs font-bold border transition ${winner === teamA ? 'bg-emerald-600 text-white border-emerald-700' : 'bg-white text-slate-800 border-slate-300 hover:bg-emerald-50'}">
                  ${teamA} Wins 1-End Play-Off
                </button>
                <button type="button" onclick="recordOneEndPlayoffWinner('${tie.playoffId}', '${matchKey}', '${teamB}')"
                  class="px-3 py-1 rounded-lg text-xs font-bold border transition ${winner === teamB ? 'bg-emerald-600 text-white border-emerald-700' : 'bg-white text-slate-800 border-slate-300 hover:bg-emerald-50'}">
                  ${teamB} Wins 1-End Play-Off
                </button>
              </div>
            </div>
          `;
        }
      }

      html += `
        <div class="bg-white border border-orange-200 rounded-2xl p-4 shadow-sm space-y-3 mb-4">
          <div class="flex items-center justify-between">
            <h3 class="text-sm font-extrabold text-orange-900">Section ${tie.sectionLetter} — 1-End Play-Off Required (${tie.spotsNeeded} Qualifying Spot${tie.spotsNeeded === 1 ? '' : 's'} Available)</h3>
          </div>
          <div class="space-y-2">${pairsHTML}</div>
        </div>
      `;
    });
  }

  sectionsStandings.forEach((sec, sIdx) => {
    const spots = perSectionSpots[sIdx] || 0;
    let rows = '';
    sec.rankedTeams.forEach((entry, rIdx) => {
      const isQual = qualificationDetermined && !entry.pendingPlayoffTie && rIdx < spots;
      rows += `
        <tr class="${isQual ? 'bg-emerald-50/50' : ''} border-b border-slate-100 last:border-b-0">
          <td class="p-2 font-bold text-center w-10">${rIdx + 1}</td>
          <td class="p-2 font-extrabold text-slate-900">${entry.team.label}</td>
          <td class="p-2 text-center font-bold">${entry.stats.matchPoints}</td>
          <td class="p-2 text-center font-bold">${entry.stats.ptsDiff >= 0 ? `+${entry.stats.ptsDiff}` : entry.stats.ptsDiff}</td>
          <td class="p-2 text-center font-semibold">${entry.stats.endsWon}</td>
          <td class="p-2 text-center font-semibold">${entry.stats.ptsFor}</td>
          <td class="p-2 text-right">${isQual ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800">Qualifier</span>' : '<span class="text-[10px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-500">Section</span>'}</td>
        </tr>
      `;
    });

    html += `
      <div class="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm mb-4">
        <div class="bg-slate-900 text-white px-4 py-2 text-xs font-extrabold uppercase">Section ${sec.sectionLetter} Standings &amp; Tie-Break Metrics</div>
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs border-collapse">
            <thead>
              <tr class="bg-slate-100 text-slate-600 font-bold border-b border-slate-200 text-[10px] uppercase">
                <th class="p-2 text-center w-10">#</th>
                <th class="p-2">Team</th>
                <th class="p-2 text-center">Match Pts</th>
                <th class="p-2 text-center">Pts Diff</th>
                <th class="p-2 text-center">Ends Won</th>
                <th class="p-2 text-center">Pts For</th>
                <th class="p-2 text-right">Status</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  });

  container.innerHTML = html || `<div class="p-6 text-center bg-white rounded-2xl border border-slate-200 text-xs text-slate-500">No tie-break data available.</div>`;
}

export function renderPostSectionBracketView() {
  const {
    allQualifiers,
    qualificationDetermined,
    targetTotalSpots,
    sectionsStandings,
    perSectionSpots
  } = getResolvedSectionQualifyingAllocations();
  const lifeSys = state.selectedLifeSystem || 'singleLife';
  const showPlate = (lifeSys === 'doubleLifePlate');

  if (!qualificationDetermined) {
    const pendingQualifiers = buildPendingSectionQualifierPlaceholders(
      sectionsStandings,
      perSectionSpots,
      targetTotalSpots
    );
    const bracketTeams = getSeededBracketTeams(pendingQualifiers);
    renderKnockoutBracketTree(lifeSys, bracketTeams, 'Post Section Play Knockout Brackets', showPlate);
    return;
  }

  const bracketTeams = getSeededBracketTeams(allQualifiers);
  renderKnockoutBracketTree(lifeSys, bracketTeams, 'Post Section Play Knockout Brackets', showPlate);
}

export function syncTournamentFormatViewVisibility() {
  const tFormat = state.selectedTournamentFormat || 'roundRobin';
  const lifeSys = state.selectedLifeSystem || 'singleLife';

  const btnTabs = document.getElementById('viewTabsBtn');
  const btnMatrix = document.getElementById('viewMatrixBtn');
  const btnBracket = document.getElementById('viewBracketBtn');
  const btnBracketScorecard = document.getElementById('viewBracketScorecardBtn');
  const btnDoubleLifeBracket = document.getElementById('viewDoubleLifeBracketBtn');
  const btnDoubleLifeWinningLoser = document.getElementById('viewDoubleLifeWinningLoserBtn');
  const btnDoubleLifeScorecard = document.getElementById('viewDoubleLifeScorecardBtn');
  const btnSectionPlay = document.getElementById('viewSectionPlayBtn');
  const btnSectionPlayScorecard = document.getElementById('viewSectionPlayScorecardBtn');
  const btnPostSectionBracket = document.getElementById('viewPostSectionBracketBtn');
  const btnPostSectionScorecard = document.getElementById('viewPostSectionScorecardBtn');
  const btnTieBreakResults = document.getElementById('viewTieBreakResultsBtn');

  const matchCardsEl = document.getElementById('matchCardsContainer');
  const matrixEl = document.getElementById('fullScheduleMatrix');
  const bracketEl = document.getElementById('knockoutBracketContainer');
  const modeScorecardsEl = document.getElementById('modeScorecardsContainer');
  const sectionPlayEl = document.getElementById('sectionPlayContainer');
  const sectionPlayScorecardsEl = document.getElementById('sectionPlayScorecardsContainer');
  const tieBreakResultsEl = document.getElementById('tieBreakResultsContainer');

  const allButtons = [
    btnTabs, btnMatrix, btnBracket, btnBracketScorecard,
    btnDoubleLifeBracket, btnDoubleLifeWinningLoser, btnDoubleLifeScorecard,
    btnSectionPlay, btnSectionPlayScorecard, btnPostSectionBracket, btnPostSectionScorecard, btnTieBreakResults
  ];

  allButtons.forEach(b => {
    if (!b) return;
    b.classList.add('hidden');
    if (b === btnTieBreakResults) {
      b.className = 'hidden px-3 py-1 rounded-lg text-xs font-bold transition bg-orange-100 text-orange-800 border border-orange-300 hover:bg-orange-200';
    } else {
      b.className = 'hidden px-3 py-1 rounded-lg text-xs font-bold transition text-slate-600 hover:text-slate-900';
    }
  });

  const activeClass = 'px-3 py-1 rounded-lg text-xs font-bold transition bg-white text-slate-900 shadow-xs';
  const inactiveClass = 'px-3 py-1 rounded-lg text-xs font-bold transition text-slate-600 hover:text-slate-900';

  if (tFormat === 'roundRobin') {
    if (btnTabs) { btnTabs.classList.remove('hidden'); btnTabs.className = state.viewMode === 'tabs' ? activeClass : inactiveClass; }
    if (btnMatrix) { btnMatrix.classList.remove('hidden'); btnMatrix.className = state.viewMode === 'matrix' ? activeClass : inactiveClass; }
    if (state.viewMode !== 'tabs' && state.viewMode !== 'matrix') {
      state.viewMode = 'tabs';
    }
  } else if (tFormat === 'knockout') {
    if (lifeSys === 'singleLife') {
      if (btnBracket) {
        btnBracket.classList.remove('hidden');
        btnBracket.className = state.viewMode === 'bracket' ? activeClass : inactiveClass;
      }
      if (btnBracketScorecard) {
        btnBracketScorecard.classList.remove('hidden');
        btnBracketScorecard.className = state.viewMode === 'bracketScorecard' ? activeClass : inactiveClass;
      }
      if (state.viewMode !== 'bracket' && state.viewMode !== 'bracketScorecard') {
        state.viewMode = 'bracket';
      }
    } else {
      const targetDoubleBtn = lifeSys === 'doubleLife' ? btnDoubleLifeWinningLoser : btnDoubleLifeBracket;
      const targetDoubleMode = lifeSys === 'doubleLife' ? 'doubleLifeWinningLoser' : 'doubleLifeBracket';
      if (targetDoubleBtn) {
        targetDoubleBtn.classList.remove('hidden');
        targetDoubleBtn.className = state.viewMode === targetDoubleMode ? activeClass : inactiveClass;
      }
      if (btnDoubleLifeScorecard) {
        btnDoubleLifeScorecard.classList.remove('hidden');
        btnDoubleLifeScorecard.className = state.viewMode === 'doubleLifeScorecard' ? activeClass : inactiveClass;
      }
      if (state.viewMode !== targetDoubleMode && state.viewMode !== 'doubleLifeScorecard') {
        state.viewMode = targetDoubleMode;
      }
    }
  } else if (tFormat === 'sectionKnockout') {
    if (btnSectionPlay) { btnSectionPlay.classList.remove('hidden'); btnSectionPlay.className = state.viewMode === 'sectionPlay' ? activeClass : inactiveClass; }
    if (btnSectionPlayScorecard) { btnSectionPlayScorecard.classList.remove('hidden'); btnSectionPlayScorecard.className = state.viewMode === 'sectionPlayScorecard' ? activeClass : inactiveClass; }
    if (btnPostSectionBracket) { btnPostSectionBracket.classList.remove('hidden'); btnPostSectionBracket.className = state.viewMode === 'postSectionBracket' ? activeClass : inactiveClass; }
    if (btnPostSectionScorecard) { btnPostSectionScorecard.classList.remove('hidden'); btnPostSectionScorecard.className = state.viewMode === 'postSectionScorecard' ? activeClass : inactiveClass; }
    if (btnTieBreakResults) {
      btnTieBreakResults.classList.remove('hidden');
      btnTieBreakResults.className = state.viewMode === 'tieBreakResults'
        ? 'px-3 py-1 rounded-lg text-xs font-bold transition bg-orange-600 text-white border border-orange-700 shadow-xs'
        : 'px-3 py-1 rounded-lg text-xs font-bold transition bg-orange-100 text-orange-800 border border-orange-300 hover:bg-orange-200';
    }
    if (
      state.viewMode !== 'sectionPlay' &&
      state.viewMode !== 'sectionPlayScorecard' &&
      state.viewMode !== 'postSectionBracket' &&
      state.viewMode !== 'postSectionScorecard' &&
      state.viewMode !== 'tieBreakResults'
    ) {
      state.viewMode = 'sectionPlay';
    }
  }

  if (matchCardsEl) matchCardsEl.classList.add('hidden');
  if (matrixEl) matrixEl.classList.add('hidden');
  if (bracketEl) bracketEl.classList.add('hidden');
  if (modeScorecardsEl) modeScorecardsEl.classList.add('hidden');
  if (sectionPlayEl) sectionPlayEl.classList.add('hidden');
  if (sectionPlayScorecardsEl) sectionPlayScorecardsEl.classList.add('hidden');
  if (tieBreakResultsEl) tieBreakResultsEl.classList.add('hidden');

  if (isCurrentDrawUnresolved) {
    renderUnresolvedDrawState();
    return;
  }

  if (state.viewMode === 'tabs' && tFormat === 'roundRobin') {
    if (matchCardsEl) matchCardsEl.classList.remove('hidden');
  } else if (state.viewMode === 'matrix' && tFormat === 'roundRobin') {
    if (matrixEl) matrixEl.classList.remove('hidden');
  } else if (
    (state.viewMode === 'bracket' || state.viewMode === 'doubleLifeBracket' || state.viewMode === 'doubleLifeWinningLoser') &&
    tFormat === 'knockout'
  ) {
    if (bracketEl) bracketEl.classList.remove('hidden');
    renderKnockoutBracketTree(lifeSys);
  } else if (state.viewMode === 'bracketScorecard' && tFormat === 'knockout') {
    if (modeScorecardsEl) modeScorecardsEl.classList.remove('hidden');
    renderKnockoutBracketScorecards('singleLife');
  } else if (state.viewMode === 'doubleLifeScorecard' && tFormat === 'knockout') {
    if (modeScorecardsEl) modeScorecardsEl.classList.remove('hidden');
    renderKnockoutBracketScorecards(lifeSys === 'singleLife' ? 'doubleLifePlate' : lifeSys);
  } else if (state.viewMode === 'sectionPlay' && tFormat === 'sectionKnockout') {
    if (sectionPlayEl) sectionPlayEl.classList.remove('hidden');
    renderSectionPlayView();
  } else if (state.viewMode === 'sectionPlayScorecard' && tFormat === 'sectionKnockout') {
    if (sectionPlayScorecardsEl) sectionPlayScorecardsEl.classList.remove('hidden');
    renderSectionPlayScorecards();
  } else if (state.viewMode === 'postSectionBracket' && tFormat === 'sectionKnockout') {
    if (bracketEl) bracketEl.classList.remove('hidden');
    renderPostSectionBracketView();
  } else if (state.viewMode === 'postSectionScorecard' && tFormat === 'sectionKnockout') {
    if (modeScorecardsEl) modeScorecardsEl.classList.remove('hidden');
    renderPostSectionBracketScorecards();
  } else if (state.viewMode === 'tieBreakResults' && tFormat === 'sectionKnockout') {
    if (tieBreakResultsEl) tieBreakResultsEl.classList.remove('hidden');
    renderTieBreakResultsView();
  }
}

export function syncBalancingModeUI() {
  const labelOpt = document.getElementById('labelOptimize');
  const labelBye = document.getElementById('labelByes');
  const radioOpt = document.getElementById('radioOptimize');
  const radioBye = document.getElementById('radioByes');
  const reasonSpan = document.getElementById('textByesDisabledReason');
  const reasonText = document.getElementById('reasonText');
  const badge = document.getElementById('activeModeBadge');
  const byesLockedChip = document.getElementById('byesLockedChip');
  const tFormatSelect = document.getElementById('tournamentFormatSelect');
  const sectionSizeSelect = document.getElementById('sectionSizeSelect');
  const sectionQualSelect = document.getElementById('sectionQualifyingSelect');
  const lifeSystemSelect = document.getElementById('lifeSystemSelect');
  const sectionBracketTransitionSelect = document.getElementById('sectionBracketTransitionSelect');
  const roundsSelect = document.getElementById('roundsSelect');
  const singlesRaceToInput = document.getElementById('singlesRaceToInput');

  const tFormat = state.selectedTournamentFormat || 'roundRobin';
  const isRoundRobin = (tFormat === 'roundRobin');
  const isKnockout = (tFormat === 'knockout');
  const isSectionKnockout = (tFormat === 'sectionKnockout');
  const isSingles = (state.selectedFormat === 'singles');

  if (tFormatSelect && tFormatSelect.value !== tFormat) {
    tFormatSelect.value = tFormat;
  }

  if (roundsSelect) {
    if (isRoundRobin) {
      roundsSelect.disabled = false;
      roundsSelect.className = 'w-full bg-white border border-slate-300 rounded-xl p-2.5 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-bowls-700 focus:border-bowls-700 outline-none transition';
    } else {
      roundsSelect.disabled = true;
      roundsSelect.className = 'w-full bg-slate-200/70 border border-slate-300 text-slate-400 font-medium rounded-xl p-2.5 text-xs outline-none cursor-not-allowed opacity-60';
    }
  }

  if (singlesRaceToInput) {
    if (isSingles) {
      singlesRaceToInput.disabled = false;
      singlesRaceToInput.className = 'w-full bg-white border border-slate-300 rounded-xl p-2.5 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-bowls-700 focus:border-bowls-700 outline-none transition';
    } else {
      singlesRaceToInput.disabled = true;
      singlesRaceToInput.className = 'w-full bg-slate-200/70 border border-slate-300 text-slate-400 font-medium rounded-xl p-2.5 text-xs outline-none cursor-not-allowed opacity-60';
    }
    if (String(singlesRaceToInput.value) !== String(state.singlesRaceTo || 21)) {
      singlesRaceToInput.value = state.singlesRaceTo || 21;
    }
  }

  if (lifeSystemSelect) {
    if (isRoundRobin) {
      state.selectedLifeSystem = 'singleLife';
      lifeSystemSelect.value = 'singleLife';
      lifeSystemSelect.disabled = true;
      lifeSystemSelect.className = 'w-full bg-slate-200/70 border border-slate-300 text-slate-400 font-medium rounded-xl p-2.5 text-xs outline-none cursor-not-allowed opacity-60';
    } else {
      lifeSystemSelect.disabled = false;
      lifeSystemSelect.className = 'w-full bg-white border border-slate-300 rounded-xl p-2.5 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-bowls-700 focus:border-bowls-700 outline-none transition';
      lifeSystemSelect.value = state.selectedLifeSystem || 'singleLife';
    }
  }

  if (sectionSizeSelect) {
    if (isSectionKnockout) {
      sectionSizeSelect.disabled = false;
      sectionSizeSelect.className = 'w-full bg-white border border-slate-300 rounded-xl p-2.5 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-bowls-700 focus:border-bowls-700 outline-none transition';
    } else {
      sectionSizeSelect.disabled = true;
      sectionSizeSelect.className = 'w-full bg-slate-200/70 border border-slate-300 text-slate-400 font-medium rounded-xl p-2.5 text-xs outline-none cursor-not-allowed opacity-60';
    }
  }

  if (sectionQualSelect) {
    if (isSectionKnockout) {
      sectionQualSelect.disabled = false;
      sectionQualSelect.className = 'w-full bg-white border border-slate-300 rounded-xl p-2.5 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-bowls-700 focus:border-bowls-700 outline-none transition';
    } else {
      sectionQualSelect.disabled = true;
      sectionQualSelect.className = 'w-full bg-slate-200/70 border border-slate-300 text-slate-400 font-medium rounded-xl p-2.5 text-xs outline-none cursor-not-allowed opacity-60';
    }
  }

  if (sectionBracketTransitionSelect) {
    if (isSectionKnockout) {
      sectionBracketTransitionSelect.disabled = false;
      sectionBracketTransitionSelect.className = 'w-full bg-white border border-slate-300 rounded-xl p-2.5 text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-bowls-700 focus:border-bowls-700 outline-none transition';
      sectionBracketTransitionSelect.value = state.selectedSectionBracketTransition || 'random';
    } else {
      sectionBracketTransitionSelect.disabled = true;
      sectionBracketTransitionSelect.className = 'w-full bg-slate-200/70 border border-slate-300 text-slate-400 font-medium rounded-xl p-2.5 text-xs outline-none cursor-not-allowed opacity-60';
    }
  }

  if (byesLockedChip) {
    byesLockedChip.classList.add('hidden');
    byesLockedChip.classList.remove('inline-flex');
  }

  if (labelOpt) {
    labelOpt.className = 'relative flex p-4 rounded-xl border-2 cursor-pointer transition-all ' +
      (state.balancingMode === 'optimizeTeamNumbers' ? 'bg-blue-50/60 border-blue-500 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300');
  }
  if (radioOpt) {
    radioOpt.disabled = false;
    radioOpt.checked = (state.balancingMode === 'optimizeTeamNumbers');
  }

  if (labelBye) {
    labelBye.className = 'relative flex p-4 rounded-xl border-2 cursor-pointer transition-all ' +
      (state.balancingMode === 'byes' ? 'bg-amber-50/70 border-amber-500 shadow-sm' : 'border-slate-200 bg-white hover:border-slate-300');
  }
  if (radioBye) {
    radioBye.disabled = false;
    radioBye.checked = (state.balancingMode === 'byes');
  }

  if (reasonSpan) reasonSpan.classList.add('hidden');

  if (badge) {
    if (state.balancingMode === 'optimizeTeamNumbers') {
      badge.innerText = 'Optimize Teams Active';
      badge.className = 'text-xs px-3 py-1 rounded-full font-bold bg-blue-100 text-blue-800 border border-blue-200';
    } else {
      badge.innerText = 'Standard Byes Active';
      badge.className = 'text-xs px-3 py-1 rounded-full font-bold bg-amber-100 text-amber-800 border border-amber-200';
    }
  }
}

export function updateUI() {
  syncBalancingModeUI();
  checkBowlersSkipsMismatch();
  renderTieBreakPriorityMenu();

  const resolution = evaluateTournamentSetupRules();
  setDrawResolutionState(resolution);

  if (resolution.ok && resolution.resolvedFormatKey) {
    state.selectedFormat = resolution.resolvedFormatKey;
  }

  const selectEl = document.getElementById('formatSelect');
  const badgeEl = document.getElementById('bestFitBadge');
  const textEl = document.getElementById('bestFitText');
  const reasonEl = document.getElementById('bestFitReasonText');

  if (selectEl) {
    selectEl.value = state.isBestFitActive ? 'bestFit' : state.selectedFormat;
  }

  if (state.isBestFitActive && badgeEl && textEl) {
    const resolvedSpec = FORMAT_SPECS[state.selectedFormat] || FORMAT_SPECS.threeBowlTriples;
    textEl.innerText = `Best Fit: ${resolvedSpec.name}`;
    if (reasonEl) {
      reasonEl.innerText = resolution.reasonSummary || '';
      reasonEl.classList.toggle('hidden', !resolution.reasonSummary);
    }
    badgeEl.classList.remove('hidden');
  } else if (badgeEl) {
    if (reasonEl) reasonEl.innerText = '';
    badgeEl.classList.add('hidden');
  }

  syncTournamentRuleWarningModal(resolution.ok ? '' : resolution.warningText);

  if (isCurrentDrawUnresolved) {
    state.schedule = [];
    checkInsufficientRinksWarning(false);
    updateEstimatedMatchTime();
    renderMasterRosterTable();
    syncTournamentFormatViewVisibility();
    return;
  }

  state.schedule = generateSchedule();

  let hasInsufficientRinks = !!roundRobinRinkOverflowWarningActive;
  let insufficientRinksCustomMsg = '';
  const activeCount = (resolution.solution && Array.isArray(resolution.solution.activeTeams))
    ? resolution.solution.activeTeams.length
    : 0;
  const availableRinksCount = getTotalConfiguredRinks();

  if (!hasInsufficientRinks && state.selectedTournamentFormat === 'sectionKnockout' && activeCount >= 2 && availableRinksCount > 0) {
    const skRinkUsage = estimateSectionKnockoutRinkUsage(activeCount, state.selectedLifeSystem);
    const postUsage = skRinkUsage.postBracketUsage;
    const sectionNeedsWaves = skRinkUsage.sectionNeedsWaves;
    const postNeedsWaves = skRinkUsage.postBracketNeedsWaves;

    if (sectionNeedsWaves || postNeedsWaves) {
      hasInsufficientRinks = true;
      const postStageParts = [];
      if (postUsage.round1OverflowMatches > 0) {
        postStageParts.push(`Round 1 (${postUsage.round1Matches} matches)`);
      }
      if (postUsage.round2OverflowMatches > 0) {
        const r2Detail = postUsage.losersR1Matches > 0
          ? `Round 2 (${postUsage.round2Matches} concurrent: ${postUsage.winnersR2Matches} Winners + ${postUsage.losersR1Matches} Losers)`
          : `Round 2 (${postUsage.round2Matches} matches)`;
        postStageParts.push(r2Detail);
      }

      if (sectionNeedsWaves && postNeedsWaves) {
        insufficientRinksCustomMsg = `Section Play (${skRinkUsage.totalConcurrentSectionMatches} concurrent matches) and Post-Section Bracket ${postStageParts.join(' & ')} exceed your ${availableRinksCount} available rink${availableRinksCount === 1 ? '' : 's'}. Run overflowing rounds in waves.`;
      } else if (sectionNeedsWaves) {
        insufficientRinksCustomMsg = `Section Play has ${skRinkUsage.totalConcurrentSectionMatches} concurrent matches, exceeding your ${availableRinksCount} available rink${availableRinksCount === 1 ? '' : 's'}. Extra waves have been scheduled.`;
      } else {
        insufficientRinksCustomMsg = `Post-Section Bracket ${postStageParts.join(' & ')} exceed${postStageParts.length > 1 ? '' : 's'} your ${availableRinksCount} available rink${availableRinksCount === 1 ? '' : 's'}. Run bracket matches in waves.`;
      }
    }
  } else if (!hasInsufficientRinks && state.selectedTournamentFormat === 'knockout' && activeCount >= 2 && availableRinksCount > 0) {
    const koUsage = estimateKnockoutRinkUsage(activeCount, state.selectedLifeSystem);
    if (koUsage.waveOverflowMatches > 0) {
      hasInsufficientRinks = true;
      const r1Exceeds = koUsage.round1OverflowMatches > 0;
      const r2Exceeds = koUsage.round2OverflowMatches > 0;
      const r2Label = koUsage.losersR1Matches > 0
        ? `${koUsage.round2Matches} concurrent matches (${koUsage.winnersR2Matches} Winners + ${koUsage.losersR1Matches} Losers)`
        : `${koUsage.round2Matches} matches`;

      if (r1Exceeds && r2Exceeds) {
        insufficientRinksCustomMsg = `Knockout Round 1 (${koUsage.round1Matches} matches) and Round 2 (${r2Label}) exceed your ${availableRinksCount} available rink${availableRinksCount === 1 ? '' : 's'}. Run overflowing rounds in waves.`;
      } else if (r1Exceeds) {
        insufficientRinksCustomMsg = `Knockout Round 1 has ${koUsage.round1Matches} matches, exceeding your ${availableRinksCount} available rink${availableRinksCount === 1 ? '' : 's'}. Run Round 1 matches in waves.`;
      } else {
        insufficientRinksCustomMsg = `Knockout Round 2 has ${r2Label}, exceeding your ${availableRinksCount} available rink${availableRinksCount === 1 ? '' : 's'}. Run Round 2 matches in waves.`;
      }
    }
  }
  checkInsufficientRinksWarning(hasInsufficientRinks, insufficientRinksCustomMsg);

  updateEstimatedMatchTime();
  renderMasterRosterTable();
  syncTournamentFormatViewVisibility();
  renderMatchCards();
  renderScheduleMatrix();

  if (state.selectedTournamentFormat === 'sectionKnockout') {
    checkSectionPlayTieBreakWarning();
  } else {
    clearTieBreakWarningBanner();
  }
}
