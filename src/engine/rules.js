import {
  FORMAT_SPECS,
  BEST_FIT_FORMAT_CANDIDATES,
  state,
  priorityGreens,
  activeRuleWarningText,
  getTotalConfiguredRinks
} from "../state/store.js";

export function getTotalAvailableRinkCountForBestFit() {
  return getTotalConfiguredRinks();
}

export function estimateRoundRobinRinkShortageByeSlots(solution) {
  if (!solution || !Array.isArray(solution.activeTeams)) return 0;
  const totalRounds = Math.max(1, parseInt(state.selectedRounds, 10) || 3);
  const totalAvailableRinks = Math.max(1, getTotalAvailableRinkCountForBestFit());
  const activeTeams = solution.activeTeams;
  const activeCount = activeTeams.length;
  if (activeCount < 2) return 0;

  const completedRounds = {};
  activeTeams.forEach(t => { completedRounds[t.label] = 0; });

  let rinkShortageByeSlots = 0;
  let iter = 1;
  const maxIter = Math.max(totalRounds * 6, totalRounds + 40);

  while (activeTeams.some(t => completedRounds[t.label] < totalRounds) && iter <= maxIter) {
    const needingRound = activeTeams.filter(t => completedRounds[t.label] < totalRounds);
    if (needingRound.length === 0) break;

    const pairableCount = needingRound.length - (needingRound.length % 2 === 1 ? 1 : 0);
    const matchesThisRound = Math.floor(pairableCount / 2);

    if (matchesThisRound > totalAvailableRinks) {
      const overflowMatches = matchesThisRound - totalAvailableRinks;
      rinkShortageByeSlots += overflowMatches * 2;
    }

    const teamsPlayedThisRound = Math.min(matchesThisRound * 2, totalAvailableRinks * 2);
    for (let i = 0; i < teamsPlayedThisRound && i < needingRound.length; i++) {
      completedRounds[needingRound[i].label] += 1;
    }
    iter += 1;
  }

  return rinkShortageByeSlots;
}

export function getMinimumActiveTeamsRequired() {
  const tFormat = state.selectedTournamentFormat || 'roundRobin';
  const lifeSys = state.selectedLifeSystem || 'singleLife';

  if (tFormat === 'roundRobin') return 2;
  if (tFormat === 'knockout') return (lifeSys === 'singleLife') ? 2 : 4;
  if (tFormat === 'sectionKnockout') return (lifeSys === 'singleLife') ? 4 : 6;
  return 2;
}

export function getCurrentRuleWarningSignature() {
  return [
    activeRuleWarningText,
    state.totalBowlers,
    state.selectedFormat,
    state.isBestFitActive ? '1' : '0',
    state.selectedTournamentFormat,
    state.selectedLifeSystem,
    state.balancingMode,
    state.selectedSectionSize,
    state.selectedSectionQualifying,
    state.selectedRounds,
    JSON.stringify(priorityGreens)
  ].join('|');
}

export function getInsufficientRinksSignature() {
  return [
    state.totalBowlers,
    state.selectedFormat,
    state.isBestFitActive ? '1' : '0',
    state.selectedTournamentFormat,
    state.selectedLifeSystem,
    state.balancingMode,
    state.selectedSectionSize,
    state.selectedSectionQualifying,
    state.selectedRounds,
    JSON.stringify(priorityGreens)
  ].join('|');
}
export function isInlineCombinationResolutionWarning(warningText) {
  return typeof warningText === 'string' && (
    warningText.indexOf('The combination of Bowlers and the Match Format can not be successfully resolved') !== -1 ||
    warningText.indexOf('Insufficient teams to create this type of') !== -1
  );
}

export function isRoundRobinOptimizeBestFitSelected() {
  return !!(
    state.isBestFitActive &&
    state.selectedTournamentFormat === 'roundRobin' &&
    state.balancingMode === 'optimizeTeamNumbers'
  );
}

export function getMaxTeamBowlersCap(balancingModeOverride = null) {
  const effectiveMode = balancingModeOverride || (state.selectedTournamentFormat === 'sectionKnockout' ? 'byes' : state.balancingMode);
  return effectiveMode === 'optimizeTeamNumbers' ? 5 : 4;
}

export function isTeamBowlAndBowlerValid(formatKey, playerCount, balancingModeOverride = null) {
  const spec = FORMAT_SPECS[formatKey];
  if (!spec) return false;
  if (!Number.isInteger(playerCount) || playerCount < 1) return false;

  const effectiveMode = balancingModeOverride || (state.selectedTournamentFormat === 'sectionKnockout' ? 'byes' : state.balancingMode);
  const maxBowlersAllowed = getMaxTeamBowlersCap(effectiveMode);

  if (playerCount > maxBowlersAllowed) return false;
  if (playerCount === 5 && effectiveMode !== 'optimizeTeamNumbers') return false;
  if (Math.abs(playerCount - spec.targetTeamSize) > 1) return false;
  if (formatKey === 'singles' && playerCount !== 1) return false;

  const totalTeamBowls = spec.targetTeamSize * spec.bowlsPerPlayer;
  const dist = calculateEqualTeamBowlDistribution(spec.targetTeamSize, spec.bowlsPerPlayer, playerCount);
  if (dist.totalTeamBowls !== totalTeamBowls) return false;
  if (dist.perPlayerBowls.some(bowls => bowls > 4)) return false;

  return true;
}

export function calculateKnockoutBracketByesCount(activeTeamCount) {
  if (!Number.isInteger(activeTeamCount) || activeTeamCount < 2) return 0;
  let bracketSize = 2;
  while (bracketSize < activeTeamCount) bracketSize *= 2;
  return bracketSize - activeTeamCount;
}

export function solveTeamRosterForFormatAndMode(formatKey, totalBowlers, balancingMode, tournamentFormat) {
  const spec = FORMAT_SPECS[formatKey];
  if (!spec || !Number.isInteger(totalBowlers) || totalBowlers < 2) {
    return null;
  }

  const targetSize = spec.targetTeamSize;
  const bowlsPerPlayer = spec.bowlsPerPlayer;
  const totalTeamBowls = targetSize * bowlsPerPlayer;
  const minActiveTeams = getMinimumActiveTeamsRequired();
  const isRoundRobin = (tournamentFormat === 'roundRobin');
  const isSectionKnockout = (tournamentFormat === 'sectionKnockout');
  const effectiveMode = isSectionKnockout ? 'byes' : balancingMode;

  if (!isTeamBowlAndBowlerValid(formatKey, targetSize, effectiveMode)) {
    return null;
  }

  const candidates = [];

  function evaluateCandidate(activeCounts, byeTeamsCount, strategyLabel, usesByes, changesCount) {
    const activeCount = activeCounts.length;
    if (activeCount < minActiveTeams) return;

    const sumBowlers = activeCounts.reduce((acc, c) => acc + c, 0);
    if (sumBowlers !== totalBowlers) return;

    for (const c of activeCounts) {
      if (!isTeamBowlAndBowlerValid(formatKey, c, effectiveMode)) return;
    }

    const totalSlots = activeCount + byeTeamsCount;
    const evenTeamPenalty = (totalSlots % 2 === 0 ? 0 : 1);
    const maxDelta = activeCounts.reduce((mx, c) => Math.max(mx, Math.abs(c - targetSize)), 0);
    const totalDelta = activeCounts.reduce((sm, c) => sm + Math.abs(c - targetSize), 0);
    const teamsChangedCount = activeCounts.filter(c => c !== targetSize).length;

    if (maxDelta > 1) return;
    if (teamsChangedCount * 5 > activeCount * 4) return;

    const teams = activeCounts.map((count, idx) => {
      const dist = calculateEqualTeamBowlDistribution(targetSize, bowlsPerPlayer, count);
      const diff = count - targetSize;
      const deltaTag = diff === 0 ? '' : (diff > 0 ? `+${diff}` : `${diff}`);
      return {
        label: getTeamLabel(idx),
        playerCount: count,
        deltaTag,
        bowlDist: dist,
        isBye: false
      };
    });

    for (let b = 0; b < byeTeamsCount; b++) {
      teams.push({
        label: byeTeamsCount === 1 ? 'BYE' : `BYE_${b + 1}`,
        playerCount: 0,
        bowls: 0,
        deltaTag: '',
        bowlDist: { totalTeamBowls: 0, perPlayerBowls: [] },
        isBye: true
      });
    }

    const bracketByesCount = calculateKnockoutBracketByesCount(activeCount);

    candidates.push({
      formatKey,
      teams,
      activeTeams: teams.filter(t => !t.isBye),
      byeTeamsCount,
      bracketByesCount,
      usesByes,
      evenTeamPenalty,
      teamsChangedCount,
      totalDelta,
      maxDelta,
      changesCount: changesCount !== undefined ? changesCount : totalDelta,
      strategyLabel
    });
  }

  const minQByCap = Math.ceil(totalBowlers / getMaxTeamBowlersCap(effectiveMode));
  const minQ = Math.max(minActiveTeams, minQByCap, 2);
  const maxQ = Math.min(160, totalBowlers);

  if (isRoundRobin && effectiveMode === 'optimizeTeamNumbers' && targetSize >= 2 && targetSize <= 4) {
    const fullTeamsCount = Math.floor(totalBowlers / targetSize);
    const rrOptimizeCandidates = [];

    function evaluateRoundRobinOptimizeOption(activeCounts, byeCount, tier, strategyLabel, changesCount) {
      const activeCount = activeCounts.length;
      if (activeCount < minActiveTeams) return;
      if (activeCounts.reduce((acc, c) => acc + c, 0) !== totalBowlers) return;

      for (const c of activeCounts) {
        if (Math.abs(c - targetSize) > 1 || !isTeamBowlAndBowlerValid(formatKey, c, effectiveMode)) return;
      }

      const alteredTeamsCount = activeCounts.filter(c => c !== targetSize).length;
      const totalTeamsCount = activeCount + byeCount;
      if (totalTeamsCount <= 0 || totalTeamsCount % 2 !== 0) return;

      if (alteredTeamsCount * 5 > activeCount * 4) return;

      const teams = activeCounts.map((count, idx) => {
        const dist = calculateEqualTeamBowlDistribution(targetSize, bowlsPerPlayer, count);
        const diff = count - targetSize;
        const deltaTag = diff === 0 ? '' : (diff > 0 ? `+${diff}` : `${diff}`);
        return {
          label: getTeamLabel(idx),
          playerCount: count,
          deltaTag,
          bowlDist: dist,
          isBye: false
        };
      });

      const baseByesPerTeam = byeCount > 0 ? Math.floor(byeCount / activeCount) : 0;
      const extraByeRemainder = byeCount > 0 ? (byeCount % activeCount) : 0;
      const perTeamByeAllocations = Array.from({ length: activeCount }, (_, idx) =>
        baseByesPerTeam + (idx < extraByeRemainder ? 1 : 0)
      );

      for (let b = 0; b < byeCount; b++) {
        teams.push({
          label: byeCount === 1 ? 'BYE' : `BYE_${b + 1}`,
          playerCount: 0,
          bowls: 0,
          deltaTag: '',
          bowlDist: { totalTeamBowls: 0, perPlayerBowls: [] },
          isBye: true
        });
      }

      const maxDelta = activeCounts.reduce((mx, c) => Math.max(mx, Math.abs(c - targetSize)), 0);
      const totalDelta = activeCounts.reduce((sm, c) => sm + Math.abs(c - targetSize), 0);

      rrOptimizeCandidates.push({
        formatKey,
        teams,
        activeTeams: teams.filter(t => !t.isBye),
        byeTeamsCount: byeCount,
        perTeamByeAllocations,
        usesByes: byeCount > 0,
        evenTeamPenalty: 0,
        teamsChangedCount: alteredTeamsCount,
        totalDelta,
        maxDelta,
        changesCount: changesCount !== undefined ? changesCount : (alteredTeamsCount + byeCount),
        rrOptimizeTier: tier,
        strategyLabel
      });
    }

    function buildCountsForTargetActiveCount(targetActiveCount) {
      if (targetActiveCount < minActiveTeams) return null;
      const minTeamSize = Math.max(1, targetSize - 1);
      const maxTeamSize = Math.min(getMaxTeamBowlersCap(effectiveMode), targetSize + 1);
      if (minTeamSize > maxTeamSize) return null;
      if (totalBowlers < targetActiveCount * minTeamSize || totalBowlers > targetActiveCount * maxTeamSize) {
        return null;
      }

      const counts = Array.from({ length: targetActiveCount }, () =>
        Math.max(minTeamSize, Math.min(maxTeamSize, targetSize))
      );
      let sum = counts.reduce((acc, c) => acc + c, 0);

      if (sum < totalBowlers) {
        for (let i = 0; i < targetActiveCount && sum < totalBowlers; i++) {
          while (counts[i] < maxTeamSize && sum < totalBowlers && isTeamBowlAndBowlerValid(formatKey, counts[i] + 1, effectiveMode)) {
            counts[i] += 1;
            sum += 1;
          }
        }
      }

      if (sum > totalBowlers) {
        for (let i = targetActiveCount - 1; i >= 0 && sum > totalBowlers; i--) {
          while (counts[i] > minTeamSize && sum > totalBowlers && isTeamBowlAndBowlerValid(formatKey, counts[i] - 1, effectiveMode)) {
            counts[i] -= 1;
            sum -= 1;
          }
        }
      }

      return sum === totalBowlers ? counts : null;
    }

    for (let k = Math.max(minActiveTeams, fullTeamsCount - 2); k <= fullTeamsCount + 3; k++) {
      if (k % 2 === 0) {
        const counts = buildCountsForTargetActiveCount(k);
        if (counts) {
          const altered = counts.filter(c => c !== targetSize).length;
          const label = k < fullTeamsCount
            ? 'Remainder & Bowlers Absorbed to Decrease Teams to Even Total'
            : (k > fullTeamsCount
                ? 'Remainder & Bowlers Added to Form Extra Teams for Even Total'
                : 'Remainder Distributed Across Teams for Even Total');
          evaluateRoundRobinOptimizeOption(counts, 0, 1, label, altered);
        }
      }
    }

    if (rrOptimizeCandidates.length === 0) {
      for (let k = Math.max(minActiveTeams, fullTeamsCount - 2); k <= fullTeamsCount + 3; k++) {
        const counts = buildCountsForTargetActiveCount(k);
        if (!counts) continue;
        const altered = counts.filter(c => c !== targetSize).length;
        if ((k + 1) % 2 === 0) {
          evaluateRoundRobinOptimizeOption(
            counts,
            1,
            2,
            'Penultimate Bye Added (1 Bye/Round Rotated by Fewest Byes)',
            altered + 1
          );
        }
      }
    }

    if (rrOptimizeCandidates.length === 0) return null;

    rrOptimizeCandidates.sort((a, b) => {
      if (a.rrOptimizeTier !== b.rrOptimizeTier) return a.rrOptimizeTier - b.rrOptimizeTier;
      if (a.changesCount !== b.changesCount) return a.changesCount - b.changesCount;
      if (a.byeTeamsCount !== b.byeTeamsCount) return a.byeTeamsCount - b.byeTeamsCount;
      if (a.totalDelta !== b.totalDelta) return a.totalDelta - b.totalDelta;
      return a.teams.length - b.teams.length;
    });

    return rrOptimizeCandidates[0];
  }

  for (let q = minQ; q <= maxQ; q++) {
    const base = Math.floor(totalBowlers / q);
    const rem = totalBowlers % q;

    const evenCounts = [];
    let validEven = true;
    for (let i = 0; i < q; i++) {
      const c = base + (i < rem ? 1 : 0);
      if (Math.abs(c - targetSize) > 1 || !isTeamBowlAndBowlerValid(formatKey, c, effectiveMode)) {
        validEven = false;
        break;
      }
      evenCounts.push(c);
    }

    if (validEven) {
      const evenChanges = evenCounts.filter(c => c !== targetSize).length;
      if (!isRoundRobin) {
        evaluateCandidate(evenCounts, 0, 'Even Active Teams (No Bye)', false, evenChanges);
        if (evenCounts.length % 2 !== 0) {
          evaluateCandidate(evenCounts, 1, 'Even Active Teams + 1 Bye', true, evenChanges + 1);
        }
      } else if (evenCounts.length % 2 === 0) {
        evaluateCandidate(evenCounts, 0, 'Even Team Count (Round Robin)', false, evenChanges);
      } else {
        evaluateCandidate(evenCounts, 1, 'Even Team Count via Bye (Round Robin)', true, evenChanges + 1);
      }
    }

    if (rem > 0 && targetSize >= 2 && targetSize <= 4) {
      const fullTeamsCount = Math.floor(totalBowlers / targetSize);
      if (fullTeamsCount >= 1) {
        if (Math.abs(rem - targetSize) <= 1 && isTeamBowlAndBowlerValid(formatKey, rem, effectiveMode)) {
          const countsWithPartial = Array.from({ length: fullTeamsCount }, () => targetSize).concat([rem]);
          if (countsWithPartial.length >= minActiveTeams) {
            const byeNeeded = (!isRoundRobin && countsWithPartial.length % 2 !== 0) ? 1 : 0;
            if (!isRoundRobin || countsWithPartial.length % 2 === 0 || byeNeeded === 1) {
              evaluateCandidate(countsWithPartial, byeNeeded, 'Exact Teams + Remainder Team', byeNeeded > 0, 1 + byeNeeded);
            }
            if (isRoundRobin && countsWithPartial.length % 2 !== 0) {
              evaluateCandidate(countsWithPartial, 1, 'Exact Teams + Remainder Team + Bye', true, 2);
            }
          }
        }

        if (fullTeamsCount >= rem && isTeamBowlAndBowlerValid(formatKey, targetSize - 1, effectiveMode)) {
          const countsTrimmed = [];
          for (let i = 0; i < fullTeamsCount; i++) {
            countsTrimmed.push(i < rem ? (targetSize - 1) : targetSize);
          }
          if (countsTrimmed.length >= minActiveTeams) {
            const byeNeeded = (!isRoundRobin && countsTrimmed.length % 2 !== 0) ? 1 : 0;
            if (!isRoundRobin || countsTrimmed.length % 2 === 0 || byeNeeded === 1) {
              evaluateCandidate(countsTrimmed, byeNeeded, 'Trimmed Teams (-1 Bowler)', byeNeeded > 0, rem + byeNeeded);
            }
            if (isRoundRobin && countsTrimmed.length % 2 !== 0) {
              evaluateCandidate(countsTrimmed, 1, 'Trimmed Teams (-1 Bowler) + Bye', true, rem + 1);
            }
          }
        }
      }
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (effectiveMode === 'byes') {
      if (isRoundRobin) {
        if (a.evenTeamPenalty !== b.evenTeamPenalty) return a.evenTeamPenalty - b.evenTeamPenalty;
        if (a.changesCount !== b.changesCount) return a.changesCount - b.changesCount;
        if (a.byeTeamsCount !== b.byeTeamsCount) return a.byeTeamsCount - b.byeTeamsCount;
      } else {
        if (a.changesCount !== b.changesCount) return a.changesCount - b.changesCount;
        if (!isSectionKnockout && a.bracketByesCount !== b.bracketByesCount) {
          return a.bracketByesCount - b.bracketByesCount;
        }
        const aUnevenWithBye = (a.teams.length % 2 !== 0 && a.byeTeamsCount === 1) ? 0 : 1;
        const bUnevenWithBye = (b.teams.length % 2 !== 0 && b.byeTeamsCount === 1) ? 0 : 1;
        if (aUnevenWithBye !== bUnevenWithBye) return aUnevenWithBye - bUnevenWithBye;
        if (a.byeTeamsCount !== b.byeTeamsCount) return a.byeTeamsCount - b.byeTeamsCount;
      }
    } else {
      if (isRoundRobin) {
        if (a.evenTeamPenalty !== b.evenTeamPenalty) return a.evenTeamPenalty - b.evenTeamPenalty;
      } else {
        if (!isSectionKnockout && a.bracketByesCount !== b.bracketByesCount) {
          return a.bracketByesCount - b.bracketByesCount;
        }
        const aUnevenWithBye = (a.teams.length % 2 !== 0 && a.byeTeamsCount === 1) ? 0 : 1;
        const bUnevenWithBye = (b.teams.length % 2 !== 0 && b.byeTeamsCount === 1) ? 0 : 1;
        if (aUnevenWithBye !== bUnevenWithBye) return aUnevenWithBye - bUnevenWithBye;
      }
      if (a.byeTeamsCount !== b.byeTeamsCount) return a.byeTeamsCount - b.byeTeamsCount;
      if (a.changesCount !== b.changesCount) return a.changesCount - b.changesCount;
    }

    if (a.totalDelta !== b.totalDelta) return a.totalDelta - b.totalDelta;
    return a.teams.length - b.teams.length;
  });

  return candidates[0];
}

export function getMinValidTeamSizeForFormat(formatKey, balancingModeOverride = null) {
  const spec = FORMAT_SPECS[formatKey];
  if (!spec) return 1;
  const effectiveMode = balancingModeOverride || (state.selectedTournamentFormat === 'sectionKnockout' ? 'byes' : state.balancingMode);
  for (let c = 1; c <= 5; c++) {
    if (isTeamBowlAndBowlerValid(formatKey, c, effectiveMode)) return c;
  }
  return spec.targetTeamSize;
}

export function getMaxValidActiveTeamsForFormat(formatKey, totalBowlers, balancingModeOverride = null) {
  const spec = FORMAT_SPECS[formatKey];
  if (!spec || !Number.isInteger(totalBowlers) || totalBowlers < 1) return 0;
  const effectiveMode = balancingModeOverride || (state.selectedTournamentFormat === 'sectionKnockout' ? 'byes' : state.balancingMode);
  const maxBowlersAllowed = getMaxTeamBowlersCap(effectiveMode);
  const minQ = Math.max(1, Math.ceil(totalBowlers / maxBowlersAllowed));
  for (let q = Math.min(160, totalBowlers); q >= minQ; q--) {
    const base = Math.floor(totalBowlers / q);
    const rem = totalBowlers % q;
    let ok = true;
    let changedCount = 0;
    for (let i = 0; i < q; i++) {
      const c = base + (i < rem ? 1 : 0);
      if (!isTeamBowlAndBowlerValid(formatKey, c, effectiveMode)) {
        ok = false;
        break;
      }
      if (c !== spec.targetTeamSize) {
        changedCount++;
      }
    }
    if (ok && changedCount * 5 <= q * 4) return q;
  }
  return 0;
}

export function canFormAnyValidTeamsForFormat(formatKey, totalBowlers) {
  return getMaxValidActiveTeamsForFormat(formatKey, totalBowlers) > 0;
}

export function calculateRoundRobinMinRepeatOpponents(activeTeamCount, totalRounds) {
  const safeRounds = Math.max(1, parseInt(totalRounds, 10) || 1);
  if (!Number.isInteger(activeTeamCount) || activeTeamCount <= 1) return safeRounds;
  return Math.max(0, safeRounds - (activeTeamCount - 1));
}

export function resolveBestFitSelection() {
  const totalBowlers = state.totalBowlers;
  const tournamentFormat = state.selectedTournamentFormat || 'roundRobin';
  const balancingMode = state.balancingMode || 'optimizeTeamNumbers';
  const minActiveTeams = getMinimumActiveTeamsRequired();
  const totalRounds = Math.max(1, parseInt(state.selectedRounds, 10) || 3);
  const applyRoundRobinOptimizeBestFitPriority = (
    tournamentFormat === 'roundRobin' &&
    balancingMode === 'optimizeTeamNumbers'
  );
  const applyKnockoutOptimizeBracketByesFirst = (
    tournamentFormat === 'knockout' &&
    balancingMode === 'optimizeTeamNumbers'
  );
  const applyKnockoutStandardByesSecondPriority = (
    tournamentFormat === 'knockout' &&
    balancingMode === 'byes'
  );

  const validSolutions = [];

  for (const cand of BEST_FIT_FORMAT_CANDIDATES) {
    const sol = solveTeamRosterForFormatAndMode(cand.key, totalBowlers, balancingMode, tournamentFormat);
    if (sol && sol.activeTeams.length >= minActiveTeams) {
      const byeBiasPenalty = (balancingMode === 'byes' && sol.usesByes) ? -0.5 : 0;
      const rinkShortageByeSlots = applyRoundRobinOptimizeBestFitPriority
        ? estimateRoundRobinRinkShortageByeSlots(sol)
        : 0;
      const rosterByesCount = sol.byeTeamsCount || 0;
      const repeatOpponentsCount = applyRoundRobinOptimizeBestFitPriority
        ? calculateRoundRobinMinRepeatOpponents(sol.activeTeams.length, totalRounds)
        : 0;
      const teamsChangedCount = sol.teamsChangedCount ?? 0;
      const hasFiveBowlerTeam = sol.activeTeams.some(t => t.playerCount === 5) ? 1 : 0;
      const bracketByesCount = (applyKnockoutOptimizeBracketByesFirst || applyKnockoutStandardByesSecondPriority)
        ? calculateKnockoutBracketByesCount(sol.activeTeams.length)
        : 0;
      validSolutions.push({
        ...cand,
        solution: sol,
        rinkShortageByeSlots,
        rosterByesCount,
        repeatOpponentsCount,
        teamsChangedCount,
        hasFiveBowlerTeam,
        avoidSinglesPenalty: 0,
        bracketByesCount,
        effectiveChangesScore: sol.changesCount + byeBiasPenalty
      });
    }
  }

  if (validSolutions.length === 0) return null;

  if (applyRoundRobinOptimizeBestFitPriority) {
    for (const item of validSolutions) {
      if (item.key === 'singles') {
        const hasTeamFormatWithinTwoChanges = validSolutions.some(other =>
          other.key !== 'singles' &&
          other.rinkShortageByeSlots === item.rinkShortageByeSlots &&
          other.rosterByesCount === item.rosterByesCount &&
          other.teamsChangedCount <= 2
        );
        if (hasTeamFormatWithinTwoChanges) {
          item.avoidSinglesPenalty = 1;
        }
      }
    }
  }

  validSolutions.sort((a, b) => {
    if (applyRoundRobinOptimizeBestFitPriority) {
      if (a.rinkShortageByeSlots !== b.rinkShortageByeSlots) {
        return a.rinkShortageByeSlots - b.rinkShortageByeSlots;
      }
      if (a.rosterByesCount !== b.rosterByesCount) {
        return a.rosterByesCount - b.rosterByesCount;
      }
      if (a.avoidSinglesPenalty !== b.avoidSinglesPenalty) {
        return a.avoidSinglesPenalty - b.avoidSinglesPenalty;
      }
      if (a.repeatOpponentsCount !== b.repeatOpponentsCount) {
        return a.repeatOpponentsCount - b.repeatOpponentsCount;
      }
      if (a.teamsChangedCount !== b.teamsChangedCount) {
        return a.teamsChangedCount - b.teamsChangedCount;
      }
      if (a.hasFiveBowlerTeam !== b.hasFiveBowlerTeam) {
        return a.hasFiveBowlerTeam - b.hasFiveBowlerTeam;
      }
      if (b.spec.targetTeamSize !== a.spec.targetTeamSize) {
        return b.spec.targetTeamSize - a.spec.targetTeamSize;
      }
      return a.priorityRank - b.priorityRank;
    }

    if (applyKnockoutOptimizeBracketByesFirst && a.bracketByesCount !== b.bracketByesCount) {
      return a.bracketByesCount - b.bracketByesCount;
    }
    if (a.effectiveChangesScore !== b.effectiveChangesScore) return a.effectiveChangesScore - b.effectiveChangesScore;
    if (a.solution.changesCount !== b.solution.changesCount) return a.solution.changesCount - b.solution.changesCount;
    if (applyKnockoutStandardByesSecondPriority && a.bracketByesCount !== b.bracketByesCount) {
      return a.bracketByesCount - b.bracketByesCount;
    }
    if (b.spec.targetTeamSize !== a.spec.targetTeamSize) return b.spec.targetTeamSize - a.spec.targetTeamSize;
    return a.priorityRank - b.priorityRank;
  });

  return validSolutions[0];
}

export function evaluateTournamentSetupRules() {
  const minActiveTeams = getMinimumActiveTeamsRequired();
  const totalBowlers = state.totalBowlers;
  const tournamentFormat = state.selectedTournamentFormat || 'roundRobin';
  const balancingMode = state.balancingMode || 'optimizeTeamNumbers';

  if (state.isBestFitActive) {
    const best = resolveBestFitSelection();
    if (!best) {
      return {
        ok: false,
        warningText: 'Insufficient teams to create this type of tournament.',
        resolvedFormatKey: state.selectedFormat,
        solution: null
      };
    }
    state.selectedFormat = best.key;
    return {
      ok: true,
      warningText: '',
      resolvedFormatKey: best.key,
      solution: best.solution
    };
  }

  const manualKey = state.selectedFormat || 'threeBowlTriples';
  const manualSolution = solveTeamRosterForFormatAndMode(manualKey, totalBowlers, balancingMode, tournamentFormat);

  if (manualSolution && manualSolution.activeTeams.length >= minActiveTeams) {
    return {
      ok: true,
      warningText: '',
      resolvedFormatKey: manualKey,
      solution: manualSolution
    };
  }

  const effectiveMode = (tournamentFormat === 'sectionKnockout') ? 'byes' : balancingMode;
  const minValidSize = getMinValidTeamSizeForFormat(manualKey, effectiveMode);
  const maxValidTeams = getMaxValidActiveTeamsForFormat(manualKey, totalBowlers, effectiveMode);

  if (totalBowlers < minActiveTeams * minValidSize || (maxValidTeams > 0 && maxValidTeams < minActiveTeams)) {
    return {
      ok: false,
      warningText: 'Insufficient teams to create this type of tournament.',
      resolvedFormatKey: manualKey,
      solution: null
    };
  }

  if (tournamentFormat === 'roundRobin' && balancingMode === 'optimizeTeamNumbers') {
    return {
      ok: false,
      warningText: 'The combination of Bowlers and the Match Format can not be successfully resolved. Try using the Best Fit option.',
      resolvedFormatKey: manualKey,
      solution: null
    };
  }

  if (!canFormAnyValidTeamsForFormat(manualKey, totalBowlers)) {
    return {
      ok: false,
      warningText: 'The combination of Bowlers and the Match Format can not be successfully resolved. Try using the Best Fit option in the Match Format.',
      resolvedFormatKey: manualKey,
      solution: null
    };
  }

  return {
    ok: false,
    warningText: 'Insufficient teams to create this type of tournament.',
    resolvedFormatKey: manualKey,
    solution: null
  };
}

export function getTeamLabel(index) {
  let result = '';
  let i = index;
  while (i >= 0) {
    result = String.fromCharCode(65 + (i % 26)) + result;
    i = Math.floor(i / 26) - 1;
  }
  return 'Team ' + result;
}

export function parseTeamIndexFromLabel(label) {
  if (!label || !label.startsWith('Team ')) return 0;
  const letters = label.replace('Team ', '').trim();
  let index = 0;
  for (let i = 0; i < letters.length; i++) {
    index = index * 26 + (letters.charCodeAt(i) - 65 + 1);
  }
  return index - 1;
}

export function formatDurationString(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;

  if (hours > 0 && mins > 0) return `${hours} hr${hours > 1 ? 's' : ''} ${mins} mins`;
  if (hours > 0) return `${hours} hr${hours > 1 ? 's' : ''}`;
  return `${mins} mins`;
}

export function getTeamFormatMinutesPerEnd(formatKey) {
  if (formatKey === 'twoBowlPairs') return 8;
  if (formatKey === 'twoBowlTriples') return 7;
  if (formatKey === 'threeBowlTriples') return 10;
  if (formatKey === 'fours') return 10;
  return 10;
}

export function calculateEqualTeamBowlDistribution(targetTeamSize, bowlsPerPlayer, playerCount) {
  const totalTeamBowls = targetTeamSize * bowlsPerPlayer;
  if (playerCount <= 0) return { totalTeamBowls: 0, perPlayerBowls: [] };
  const base = Math.floor(totalTeamBowls / playerCount);
  const remainder = totalTeamBowls % playerCount;
  const perPlayerBowls = [];
  for (let i = 0; i < playerCount; i++) {
    perPlayerBowls.push(base + (i < remainder ? 1 : 0));
  }
  return { totalTeamBowls, perPlayerBowls };
}

