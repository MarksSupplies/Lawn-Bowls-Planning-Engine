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
  const effectiveMode = balancingModeOverride || state.balancingMode;
  return effectiveMode === 'optimizeTeamNumbers' ? 5 : 4;
}

export function isTeamBowlAndBowlerValid(formatKey, playerCount, balancingModeOverride = null) {
  const spec = FORMAT_SPECS[formatKey];
  if (!spec) return false;
  if (!Number.isInteger(playerCount) || playerCount < 1) return false;

  const effectiveMode = balancingModeOverride || state.balancingMode;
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

export function calculateAdjustedSectionQualifyingSpots(totalTeamsCount, numSections, baseQualPerSection) {
  const safeSections = Math.max(1, numSections);
  const safeBaseQual = Math.max(1, baseQualPerSection);
  const desiredTotal = safeSections * safeBaseQual;

  if (totalTeamsCount <= 2) {
    return {
      targetTotalSpots: Math.min(totalTeamsCount, desiredTotal),
      perSectionSpots: Array.from({ length: safeSections }, () => Math.min(1, totalTeamsCount))
    };
  }

  const minBracketSpots = (
    state.selectedTournamentFormat === 'sectionKnockout' &&
    state.selectedLifeSystem !== 'singleLife' &&
    totalTeamsCount >= 4
  ) ? 4 : 2;

  let targetTotalSpots = Math.max(minBracketSpots, desiredTotal);
  if (targetTotalSpots > totalTeamsCount) {
    targetTotalSpots = totalTeamsCount;
  }

  if (targetTotalSpots % 2 !== 0) {
    if (targetTotalSpots + 1 <= totalTeamsCount) {
      targetTotalSpots += 1;
    } else {
      targetTotalSpots = Math.max(minBracketSpots, targetTotalSpots - 1);
    }
  }

  const baseSpots = Math.floor(targetTotalSpots / safeSections);
  const remainderSpots = targetTotalSpots % safeSections;
  const perSectionSpots = Array.from({ length: safeSections }, (_, idx) =>
    baseSpots + (idx < remainderSpots ? 1 : 0)
  );

  return { targetTotalSpots, perSectionSpots };
}

export function resolveEffectiveSectionSize(totalTeamsCount) {
  const rawSetting = state.selectedSectionSize || 'bestMatch';
  if (rawSetting !== 'bestMatch') {
    return Math.max(2, parseInt(rawSetting, 10) || 4);
  }
  if (totalTeamsCount <= 4) return Math.max(2, totalTeamsCount);

  const qualMap = { top1: 1, top2: 2, top3: 3, top4: 4 };
  const qualCount = qualMap[state.selectedSectionQualifying] || 2;

  let bestSize = 4;
  let bestScore = Infinity;

  for (let size = 2; size <= 5; size++) {
    const numSec = Math.max(1, Math.ceil(totalTeamsCount / size));
    const maxTeamsInAnySection = Math.ceil(totalTeamsCount / numSec);

    if (maxTeamsInAnySection >= 6) continue;

    const minTeamsInAnySection = Math.floor(totalTeamsCount / numSec);
    const rem = totalTeamsCount % numSec;
    const { targetTotalSpots } = calculateAdjustedSectionQualifyingSpots(totalTeamsCount, numSec, qualCount);
    const qualRem = targetTotalSpots % numSec;
    const desiredTotalQual = numSec * qualCount;
    const qualDiff = Math.abs(targetTotalSpots - desiredTotalQual);

    const isPreferred3or4 = (maxTeamsInAnySection === 3 || maxTeamsInAnySection === 4) && (minTeamsInAnySection === 3 || minTeamsInAnySection === 4);
    const prefPenalty = isPreferred3or4 ? 0 : (size === 3 || size === 4 ? 15 : 40);
    const score = (qualRem * 100) + (qualDiff * 15) + (rem * 10) + prefPenalty;

    if (score < bestScore) {
      bestScore = score;
      bestSize = size;
    }
  }
  return bestSize;
}

export function estimateKnockoutRinkUsage(activeTeamsCount, lifeSystemOverride = null) {
  if (!Number.isInteger(activeTeamsCount) || activeTeamsCount < 2) {
    return {
      availableRinksCount: Math.max(1, getTotalAvailableRinkCountForBestFit()),
      bracketSize: 2,
      round1Matches: 0,
      winnersR2Matches: 0,
      losersR1Matches: 0,
      round2Matches: 0,
      peakConcurrentMatches: 0,
      round1OverflowMatches: 0,
      round2OverflowMatches: 0,
      waveOverflowMatches: 0,
      waveByeSlots: 0
    };
  }
  const availableRinksCount = Math.max(1, getTotalAvailableRinkCountForBestFit());
  const lifeSys = lifeSystemOverride || state.selectedLifeSystem || 'singleLife';
  let bracketSize = 2;
  while (bracketSize < activeTeamsCount) bracketSize *= 2;

  const round1Matches = Math.max(0, activeTeamsCount - (bracketSize / 2));
  const winnersR2Matches = bracketSize >= 4 ? (bracketSize / 4) : 0;
  const losersR1Matches = (lifeSys !== 'singleLife') ? Math.floor(round1Matches / 2) : 0;
  const round2Matches = winnersR2Matches + losersR1Matches;
  const peakConcurrentMatches = Math.max(round1Matches, round2Matches);

  const round1OverflowMatches = Math.max(0, round1Matches - availableRinksCount);
  const round2OverflowMatches = Math.max(0, round2Matches - availableRinksCount);
  const waveOverflowMatches = round1OverflowMatches + round2OverflowMatches;

  return {
    availableRinksCount,
    bracketSize,
    round1Matches,
    winnersR2Matches,
    losersR1Matches,
    round2Matches,
    peakConcurrentMatches,
    round1OverflowMatches,
    round2OverflowMatches,
    waveOverflowMatches,
    waveByeSlots: waveOverflowMatches * 2
  };
}

export function estimateSectionKnockoutRinkUsage(activeTeamsCount, lifeSystemOverride = null) {
  const availableRinksCount = Math.max(1, getTotalAvailableRinkCountForBestFit());
  if (!Number.isInteger(activeTeamsCount) || activeTeamsCount < 2) {
    return {
      availableRinksCount,
      totalConcurrentSectionMatches: 0,
      sectionRoundsCount: 0,
      sectionOverflowMatchesPerRound: 0,
      sectionWaveByeSlots: 0,
      postBracketTargetSpots: 0,
      postBracketUsage: estimateKnockoutRinkUsage(0, lifeSystemOverride),
      sectionNeedsWaves: false,
      postBracketNeedsWaves: false,
      waveOverflowMatches: 0,
      waveByeSlots: 0,
      peakConcurrentMatches: 0
    };
  }

  const rawSetting = state.selectedSectionSize || 'bestMatch';
  const effectiveSectionSize = rawSetting !== 'bestMatch'
    ? Math.max(2, parseInt(rawSetting, 10) || 4)
    : resolveEffectiveSectionSize(activeTeamsCount);
  const numSections = Math.max(1, Math.ceil(activeTeamsCount / effectiveSectionSize));
  const baseSectionSize = Math.floor(activeTeamsCount / numSections);
  const extraTeams = activeTeamsCount % numSections;
  const largestSectionCount = baseSectionSize + (extraTeams > 0 ? 1 : 0);

  let totalConcurrentSectionMatches = 0;
  for (let s = 0; s < numSections; s++) {
    const secCount = baseSectionSize + (s < extraTeams ? 1 : 0);
    if (secCount > 1) {
      totalConcurrentSectionMatches += Math.floor(secCount / 2);
    }
  }

  const sectionRoundsCount = Math.max(0, largestSectionCount - 1);
  const sectionOverflowMatchesPerRound = Math.max(0, totalConcurrentSectionMatches - availableRinksCount);
  const sectionWaveByeSlots = sectionOverflowMatchesPerRound * 2 * Math.max(1, sectionRoundsCount);

  const qualMap = { top1: 1, top2: 2, top3: 3, top4: 4 };
  const qualCount = Math.min(effectiveSectionSize, qualMap[state.selectedSectionQualifying] || 2);
  const { targetTotalSpots } = calculateAdjustedSectionQualifyingSpots(activeTeamsCount, numSections, qualCount);
  const postBracketUsage = estimateKnockoutRinkUsage(targetTotalSpots, lifeSystemOverride);

  const waveOverflowMatches = (sectionOverflowMatchesPerRound * Math.max(1, sectionRoundsCount)) + postBracketUsage.waveOverflowMatches;
  const waveByeSlots = sectionWaveByeSlots + postBracketUsage.waveByeSlots;

  return {
    availableRinksCount,
    totalConcurrentSectionMatches,
    sectionRoundsCount,
    sectionOverflowMatchesPerRound,
    sectionWaveByeSlots,
    postBracketTargetSpots: targetTotalSpots,
    postBracketUsage,
    sectionNeedsWaves: sectionOverflowMatchesPerRound > 0,
    postBracketNeedsWaves: postBracketUsage.waveOverflowMatches > 0,
    waveOverflowMatches,
    waveByeSlots,
    peakConcurrentMatches: Math.max(totalConcurrentSectionMatches, postBracketUsage.peakConcurrentMatches)
  };
}

export function estimateSectionKnockoutByes(activeTeamsCount) {
  if (!Number.isInteger(activeTeamsCount) || activeTeamsCount < 2) {
    return { sectionByesCount: 0, bracketByesCount: 0, totalByesCount: 0 };
  }
  const effectiveSectionSize = resolveEffectiveSectionSize(activeTeamsCount);
  const numSections = Math.max(1, Math.ceil(activeTeamsCount / effectiveSectionSize));
  const largestSectionCount = Math.ceil(activeTeamsCount / numSections);
  const sectionByesCount = Math.max(0, (largestSectionCount * numSections) - activeTeamsCount);

  const qualMap = { top1: 1, top2: 2, top3: 3, top4: 4 };
  const qualCount = Math.min(effectiveSectionSize, qualMap[state.selectedSectionQualifying] || 2);
  const { targetTotalSpots } = calculateAdjustedSectionQualifyingSpots(activeTeamsCount, numSections, qualCount);
  const bracketByesCount = calculateKnockoutBracketByesCount(targetTotalSpots);

  return {
    sectionByesCount,
    bracketByesCount,
    totalByesCount: sectionByesCount + bracketByesCount
  };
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
  const effectiveMode = balancingMode;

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

    const skByes = isSectionKnockout ? estimateSectionKnockoutByes(activeCount) : null;
    const bracketByesCount = skByes ? skByes.bracketByesCount : calculateKnockoutBracketByesCount(activeCount);
    const sectionByesCount = skByes ? skByes.sectionByesCount : 0;
    const totalSectionKnockoutByes = skByes ? skByes.totalByesCount : bracketByesCount;
    const waveByeSlots = isRoundRobin
      ? 0
      : (isSectionKnockout
          ? estimateSectionKnockoutRinkUsage(activeCount).waveByeSlots
          : estimateKnockoutRinkUsage(activeCount).waveByeSlots);
    const totalCombinedByes = isSectionKnockout
      ? (bracketByesCount + sectionByesCount + waveByeSlots)
      : (bracketByesCount + waveByeSlots);

    candidates.push({
      formatKey,
      teams,
      activeTeams: teams.filter(t => !t.isBye),
      byeTeamsCount,
      bracketByesCount,
      sectionByesCount,
      totalSectionKnockoutByes,
      waveByeSlots,
      totalCombinedByes,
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
        if (!isSectionKnockout && evenCounts.length % 2 !== 0) {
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
            const byeNeeded = (!isRoundRobin && !isSectionKnockout && countsWithPartial.length % 2 !== 0) ? 1 : 0;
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
            const byeNeeded = (!isRoundRobin && !isSectionKnockout && countsTrimmed.length % 2 !== 0) ? 1 : 0;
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
        if (!isSectionKnockout && a.totalCombinedByes !== b.totalCombinedByes) {
          return a.totalCombinedByes - b.totalCombinedByes;
        }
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
      } else if (isSectionKnockout) {
        if (a.totalCombinedByes !== b.totalCombinedByes) {
          return a.totalCombinedByes - b.totalCombinedByes;
        }
        if (a.bracketByesCount !== b.bracketByesCount) {
          return a.bracketByesCount - b.bracketByesCount;
        }
        if (a.sectionByesCount !== b.sectionByesCount) {
          return a.sectionByesCount - b.sectionByesCount;
        }
      } else {
        if (a.totalCombinedByes !== b.totalCombinedByes) {
          return a.totalCombinedByes - b.totalCombinedByes;
        }
        if (a.bracketByesCount !== b.bracketByesCount) {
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
  const effectiveMode = balancingModeOverride || state.balancingMode;
  for (let c = 1; c <= 5; c++) {
    if (isTeamBowlAndBowlerValid(formatKey, c, effectiveMode)) return c;
  }
  return spec.targetTeamSize;
}

export function getMaxValidActiveTeamsForFormat(formatKey, totalBowlers, balancingModeOverride = null) {
  const spec = FORMAT_SPECS[formatKey];
  if (!spec || !Number.isInteger(totalBowlers) || totalBowlers < 1) return 0;
  const effectiveMode = balancingModeOverride || state.balancingMode;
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

export function buildBestFitReasonSummary(candidate, tournamentFormat, totalRounds = 3) {
  if (!candidate || !candidate.solution) return '';
  const sol = candidate.solution;
  const activeCount = Array.isArray(sol.activeTeams) ? sol.activeTeams.length : 0;
  const teamsChanged = sol.teamsChangedCount ?? 0;
  const rosterByes = sol.byeTeamsCount || 0;
  const sizePart = teamsChanged === 0 ? 'exact sizes' : `${teamsChanged} altered`;

  if (tournamentFormat === 'knockout') {
    const bracketByes = candidate.bracketByesCount ?? calculateKnockoutBracketByesCount(activeCount);
    const byeLabel = `${bracketByes} bracket bye${bracketByes === 1 ? '' : 's'}`;
    const waveSlots = candidate.waveByeSlots || 0;
    const rinkPart = waveSlots > 0 ? ` • ${waveSlots} wave slot${waveSlots === 1 ? '' : 's'}` : ' • fits rinks';
    return `${activeCount} teams • ${byeLabel}${rinkPart} • ${sizePart}`;
  }

  if (tournamentFormat === 'sectionKnockout') {
    const bracketByes = candidate.bracketByesCount || 0;
    const sectionByes = candidate.sectionByesCount || 0;
    const waveSlots = candidate.waveByeSlots || 0;
    const rinkPart = waveSlots > 0 ? ` • ${waveSlots} wave slot${waveSlots === 1 ? '' : 's'}` : ' • fits rinks';
    return `${activeCount} teams • ${bracketByes} bracket bye${bracketByes === 1 ? '' : 's'} • ${sectionByes} section bye${sectionByes === 1 ? '' : 's'}${rinkPart} • ${sizePart}`;
  }

  const rinkSlots = candidate.rinkShortageByeSlots || 0;
  const repeats = candidate.repeatOpponentsCount ?? calculateRoundRobinMinRepeatOpponents(activeCount, totalRounds);
  const byePart = rosterByes > 0 ? `${rosterByes} bye` : '0 byes';
  const rinkPart = rinkSlots > 0 ? `${rinkSlots} rink-shortage slot${rinkSlots === 1 ? '' : 's'}` : 'fits rinks';
  const repeatPart = repeats === 0 ? '0 repeats' : `${repeats} repeat${repeats === 1 ? '' : 's'}`;

  return `${activeCount} teams • ${sizePart} • ${byePart} • ${rinkPart} • ${repeatPart}`;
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
  const applyRoundRobinStandardByesBestFitPriority = (
    tournamentFormat === 'roundRobin' &&
    balancingMode === 'byes'
  );
  const applyKnockoutOptimizeBracketByesFirst = (
    tournamentFormat === 'knockout' &&
    balancingMode === 'optimizeTeamNumbers'
  );
  const applyKnockoutStandardByesSecondPriority = (
    tournamentFormat === 'knockout' &&
    balancingMode === 'byes'
  );
  const applySectionKnockoutStandardByesPriority = (
    tournamentFormat === 'sectionKnockout' &&
    balancingMode === 'byes'
  );
  const applySectionKnockoutOptimizeTeamsPriority = (
    tournamentFormat === 'sectionKnockout' &&
    balancingMode === 'optimizeTeamNumbers'
  );

  const validSolutions = [];

  for (const cand of BEST_FIT_FORMAT_CANDIDATES) {
    const sol = solveTeamRosterForFormatAndMode(cand.key, totalBowlers, balancingMode, tournamentFormat);
    if (sol && sol.activeTeams.length >= minActiveTeams) {
      const byeBiasPenalty = (balancingMode === 'byes' && sol.usesByes) ? -0.5 : 0;
      const rinkShortageByeSlots = (applyRoundRobinOptimizeBestFitPriority || applyRoundRobinStandardByesBestFitPriority)
        ? estimateRoundRobinRinkShortageByeSlots(sol)
        : 0;
      const rosterByesCount = sol.byeTeamsCount || 0;
      const repeatOpponentsCount = (applyRoundRobinOptimizeBestFitPriority || applyRoundRobinStandardByesBestFitPriority)
        ? calculateRoundRobinMinRepeatOpponents(sol.activeTeams.length, totalRounds)
        : 0;
      const teamsChangedCount = sol.teamsChangedCount ?? 0;
      const hasFiveBowlerTeam = sol.activeTeams.some(t => t.playerCount === 5) ? 1 : 0;

      let bracketByesCount = 0;
      let sectionByesCount = 0;
      let totalSectionKnockoutByes = 0;
      let waveByeSlots = 0;
      let totalCombinedByes = rosterByesCount + rinkShortageByeSlots;

      if (applyKnockoutOptimizeBracketByesFirst || applyKnockoutStandardByesSecondPriority) {
        bracketByesCount = calculateKnockoutBracketByesCount(sol.activeTeams.length);
        waveByeSlots = estimateKnockoutRinkUsage(sol.activeTeams.length).waveByeSlots;
        totalCombinedByes = bracketByesCount + waveByeSlots;
      } else if (applySectionKnockoutStandardByesPriority || applySectionKnockoutOptimizeTeamsPriority) {
        const skByes = estimateSectionKnockoutByes(sol.activeTeams.length);
        bracketByesCount = skByes.bracketByesCount;
        sectionByesCount = skByes.sectionByesCount;
        totalSectionKnockoutByes = skByes.totalByesCount;
        waveByeSlots = estimateSectionKnockoutRinkUsage(sol.activeTeams.length).waveByeSlots;
        totalCombinedByes = bracketByesCount + sectionByesCount + waveByeSlots;
      }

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
        sectionByesCount,
        totalSectionKnockoutByes,
        waveByeSlots,
        totalCombinedByes,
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
  } else if (applyRoundRobinStandardByesBestFitPriority) {
    for (const item of validSolutions) {
      if (item.key === 'singles') {
        const hasTeamFormatAvoidingSingles = validSolutions.some(other =>
          other.key !== 'singles' &&
          (
            other.totalCombinedByes < item.totalCombinedByes ||
            (other.rinkShortageByeSlots <= item.rinkShortageByeSlots && other.teamsChangedCount <= 2)
          )
        );
        if (hasTeamFormatAvoidingSingles) {
          item.avoidSinglesPenalty = 1;
        }
      }
    }
  } else if (applyKnockoutStandardByesSecondPriority || applySectionKnockoutStandardByesPriority) {
    for (const item of validSolutions) {
      if (item.key === 'singles') {
        const hasTeamFormatWithFewerTotalByes = validSolutions.some(other =>
          other.key !== 'singles' &&
          other.totalCombinedByes < item.totalCombinedByes
        );
        if (hasTeamFormatWithFewerTotalByes) {
          item.avoidSinglesPenalty = 1;
        }
      }
    }
  } else if (applyKnockoutOptimizeBracketByesFirst || applySectionKnockoutOptimizeTeamsPriority) {
    for (const item of validSolutions) {
      if (item.key === 'singles') {
        const hasTeamFormatWithEqualOrFewerTotalByes = validSolutions.some(other =>
          other.key !== 'singles' &&
          other.totalCombinedByes <= item.totalCombinedByes
        );
        if (hasTeamFormatWithEqualOrFewerTotalByes) {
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

    if (applyRoundRobinStandardByesBestFitPriority) {
      if (a.avoidSinglesPenalty !== b.avoidSinglesPenalty) {
        return a.avoidSinglesPenalty - b.avoidSinglesPenalty;
      }
      if (a.teamsChangedCount !== b.teamsChangedCount) {
        return a.teamsChangedCount - b.teamsChangedCount;
      }
      if (a.totalCombinedByes !== b.totalCombinedByes) {
        return a.totalCombinedByes - b.totalCombinedByes;
      }
      if (a.rinkShortageByeSlots !== b.rinkShortageByeSlots) {
        return a.rinkShortageByeSlots - b.rinkShortageByeSlots;
      }
      if (a.rosterByesCount !== b.rosterByesCount) {
        return a.rosterByesCount - b.rosterByesCount;
      }
      if (a.repeatOpponentsCount !== b.repeatOpponentsCount) {
        return a.repeatOpponentsCount - b.repeatOpponentsCount;
      }
      if (b.spec.targetTeamSize !== a.spec.targetTeamSize) {
        return b.spec.targetTeamSize - a.spec.targetTeamSize;
      }
      return a.priorityRank - b.priorityRank;
    }

    if (applySectionKnockoutStandardByesPriority) {
      if (a.avoidSinglesPenalty !== b.avoidSinglesPenalty) {
        return a.avoidSinglesPenalty - b.avoidSinglesPenalty;
      }
      if (a.effectiveChangesScore !== b.effectiveChangesScore) {
        return a.effectiveChangesScore - b.effectiveChangesScore;
      }
      if (a.solution.changesCount !== b.solution.changesCount) {
        return a.solution.changesCount - b.solution.changesCount;
      }
      if (a.totalCombinedByes !== b.totalCombinedByes) {
        return a.totalCombinedByes - b.totalCombinedByes;
      }
      if (a.bracketByesCount !== b.bracketByesCount) {
        return a.bracketByesCount - b.bracketByesCount;
      }
      if (a.sectionByesCount !== b.sectionByesCount) {
        return a.sectionByesCount - b.sectionByesCount;
      }
      if (a.waveByeSlots !== b.waveByeSlots) {
        return a.waveByeSlots - b.waveByeSlots;
      }
      if (b.spec.targetTeamSize !== a.spec.targetTeamSize) {
        return b.spec.targetTeamSize - a.spec.targetTeamSize;
      }
      return a.priorityRank - b.priorityRank;
    }

    if (applySectionKnockoutOptimizeTeamsPriority) {
      if (a.totalCombinedByes !== b.totalCombinedByes) {
        return a.totalCombinedByes - b.totalCombinedByes;
      }
      if (a.avoidSinglesPenalty !== b.avoidSinglesPenalty) {
        return a.avoidSinglesPenalty - b.avoidSinglesPenalty;
      }
      if (a.bracketByesCount !== b.bracketByesCount) {
        return a.bracketByesCount - b.bracketByesCount;
      }
      if (a.sectionByesCount !== b.sectionByesCount) {
        return a.sectionByesCount - b.sectionByesCount;
      }
      if (a.waveByeSlots !== b.waveByeSlots) {
        return a.waveByeSlots - b.waveByeSlots;
      }
      if (a.effectiveChangesScore !== b.effectiveChangesScore) {
        return a.effectiveChangesScore - b.effectiveChangesScore;
      }
      if (a.solution.changesCount !== b.solution.changesCount) {
        return a.solution.changesCount - b.solution.changesCount;
      }
      if (b.spec.targetTeamSize !== a.spec.targetTeamSize) {
        return b.spec.targetTeamSize - a.spec.targetTeamSize;
      }
      return a.priorityRank - b.priorityRank;
    }

    if (applyKnockoutOptimizeBracketByesFirst) {
      if (a.totalCombinedByes !== b.totalCombinedByes) {
        return a.totalCombinedByes - b.totalCombinedByes;
      }
      if (a.avoidSinglesPenalty !== b.avoidSinglesPenalty) {
        return a.avoidSinglesPenalty - b.avoidSinglesPenalty;
      }
      if (a.bracketByesCount !== b.bracketByesCount) {
        return a.bracketByesCount - b.bracketByesCount;
      }
      if (a.waveByeSlots !== b.waveByeSlots) {
        return a.waveByeSlots - b.waveByeSlots;
      }
      if (a.effectiveChangesScore !== b.effectiveChangesScore) {
        return a.effectiveChangesScore - b.effectiveChangesScore;
      }
      if (a.solution.changesCount !== b.solution.changesCount) {
        return a.solution.changesCount - b.solution.changesCount;
      }
      if (b.spec.targetTeamSize !== a.spec.targetTeamSize) {
        return b.spec.targetTeamSize - a.spec.targetTeamSize;
      }
      return a.priorityRank - b.priorityRank;
    }

    if (applyKnockoutStandardByesSecondPriority) {
      if (a.avoidSinglesPenalty !== b.avoidSinglesPenalty) {
        return a.avoidSinglesPenalty - b.avoidSinglesPenalty;
      }
      if (a.effectiveChangesScore !== b.effectiveChangesScore) {
        return a.effectiveChangesScore - b.effectiveChangesScore;
      }
      if (a.solution.changesCount !== b.solution.changesCount) {
        return a.solution.changesCount - b.solution.changesCount;
      }
      if (a.totalCombinedByes !== b.totalCombinedByes) {
        return a.totalCombinedByes - b.totalCombinedByes;
      }
      if (a.bracketByesCount !== b.bracketByesCount) {
        return a.bracketByesCount - b.bracketByesCount;
      }
      if (a.waveByeSlots !== b.waveByeSlots) {
        return a.waveByeSlots - b.waveByeSlots;
      }
      if (b.spec.targetTeamSize !== a.spec.targetTeamSize) {
        return b.spec.targetTeamSize - a.spec.targetTeamSize;
      }
      return a.priorityRank - b.priorityRank;
    }

    if (a.effectiveChangesScore !== b.effectiveChangesScore) return a.effectiveChangesScore - b.effectiveChangesScore;
    if (a.solution.changesCount !== b.solution.changesCount) return a.solution.changesCount - b.solution.changesCount;
    if (b.spec.targetTeamSize !== a.spec.targetTeamSize) return b.spec.targetTeamSize - a.spec.targetTeamSize;
    return a.priorityRank - b.priorityRank;
  });

  const winner = validSolutions[0];
  return {
    ...winner,
    reasonSummary: buildBestFitReasonSummary(winner, tournamentFormat, totalRounds)
  };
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
        solution: null,
        reasonSummary: ''
      };
    }
    state.selectedFormat = best.key;
    return {
      ok: true,
      warningText: '',
      resolvedFormatKey: best.key,
      solution: best.solution,
      reasonSummary: best.reasonSummary || ''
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

  const effectiveMode = balancingMode;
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

