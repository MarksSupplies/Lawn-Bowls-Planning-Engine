import {
  FORMAT_SPECS,
  state,
  matchResultStore,
  modeScorecardStore,
  tieBreakPlayoffStore,
  currentDrawResolution,
  isCurrentDrawUnresolved,
  getActiveTieBreakOrder,
  getConfiguredGreens,
  setRoundRobinRinkOverflowWarningActive
} from "../state/store.js";
import {
  calculateEqualTeamBowlDistribution,
  resolveEffectiveSectionSize,
  calculateAdjustedSectionQualifyingSpots,
  parseTeamIndexFromLabel
} from "./rules.js";

export { resolveEffectiveSectionSize, calculateAdjustedSectionQualifyingSpots };

export function generateSchedule() {
  setRoundRobinRinkOverflowWarningActive(false);

  if (isCurrentDrawUnresolved || !currentDrawResolution || !currentDrawResolution.solution) {
    return [];
  }

  const format = FORMAT_SPECS[state.selectedFormat] || FORMAT_SPECS.threeBowlTriples;
  const targetSize = format.targetTeamSize;
  const totalRounds = Math.max(1, parseInt(state.selectedRounds, 10) || 3);
  const isRoundRobin = (state.selectedTournamentFormat === 'roundRobin');
  const resolvedTeams = currentDrawResolution.solution.teams;

  const activeTeams = resolvedTeams.filter(t => !t.isBye);
  const hasByeTeam = resolvedTeams.some(t => t.isBye);
  const teamsList = [...activeTeams];
  if (hasByeTeam) {
    teamsList.push({ label: 'BYE_DUMMY', playerCount: 0, deltaTag: '', isBye: true });
  }
  const effectiveTeams = teamsList.length;

  const teamRinkUsageHistory = {};
  const teamGreenUsageHistory = {};
  const teamOpponentHistory = {};
  teamsList.forEach(t => {
    teamRinkUsageHistory[t.label] = {};
    teamGreenUsageHistory[t.label] = {};
    teamOpponentHistory[t.label] = new Set();
  });

  const availableRinkSlots = [];
  const distinctGreens = new Set();
  const orderedGreens = [];
  const slotsByGreen = {};
  getConfiguredGreens().forEach((g) => {
    const rawName = g.name;
    if (!slotsByGreen[rawName]) {
      slotsByGreen[rawName] = [];
      orderedGreens.push(rawName);
    }
    for (let r = g.startRink; r <= g.endRink; r++) {
      const slotObj = { green: rawName, rink: r };
      availableRinkSlots.push(slotObj);
      slotsByGreen[rawName].push(slotObj);
      distinctGreens.add(rawName);
    }
  });

  const hasMultipleGreens = distinctGreens.size > 1;
  const totalAvailableRinks = Math.max(1, availableRinkSlots.length);

  function selectActiveGreensForRoundRobin(matchCount) {
    if (matchCount <= 0 || orderedGreens.length === 0) return [];
    const active = [orderedGreens[0]];
    let openedCapacity = (slotsByGreen[orderedGreens[0]] || []).length;

    for (let i = 1; i < orderedGreens.length; i++) {
      if (matchCount <= openedCapacity) {
        break;
      }
      const nextGreen = orderedGreens[i];
      active.push(nextGreen);
      openedCapacity += (slotsByGreen[nextGreen] || []).length;
    }
    return active;
  }

  function computeTargetCountsPerGreen(matchCount, activeGreenList) {
    const targets = {};
    activeGreenList.forEach(g => { targets[g] = 0; });
    if (matchCount <= 0 || activeGreenList.length === 0) return targets;

    const baseShare = Math.floor(matchCount / activeGreenList.length);
    let remainder = matchCount % activeGreenList.length;
    let unassigned = matchCount;

    activeGreenList.forEach(g => {
      const cap = (slotsByGreen[g] || []).length;
      const desired = baseShare + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder -= 1;
      const alloc = Math.min(cap, desired);
      targets[g] = alloc;
      unassigned -= alloc;
    });

    while (unassigned > 0) {
      let progressed = false;
      for (let i = 0; i < activeGreenList.length && unassigned > 0; i++) {
        const g = activeGreenList[i];
        const cap = (slotsByGreen[g] || []).length;
        if (targets[g] < cap) {
          targets[g] += 1;
          unassigned -= 1;
          progressed = true;
        }
      }
      if (!progressed) break;
    }

    return targets;
  }

  const fullSchedule = [];

  function buildStandardRoundSchedule() {
    for (let round = 1; round <= totalRounds; round++) {
      const rawPairs = [];
      let byeFixture = null;

      const indices = Array.from({ length: effectiveTeams }, (_, i) => i);
      const shift = (round - 1) % (effectiveTeams - 1 === 0 ? 1 : effectiveTeams - 1);

      const rotated = [indices[0]];
      const rest = indices.slice(1);
      for (let i = 0; i < rest.length; i++) {
        rotated.push(rest[(i + shift) % rest.length]);
      }

      const matchedThisRound = new Set();

      for (let i = 0; i < effectiveTeams; i++) {
        const idxA = rotated[i];
        const teamA = teamsList[idxA];
        if (matchedThisRound.has(teamA.label)) continue;

        for (let j = i + 1; j < effectiveTeams; j++) {
          const idxB = rotated[j];
          const teamB = teamsList[idxB];
          if (matchedThisRound.has(teamB.label)) continue;

          const hasPlayedBefore = teamOpponentHistory[teamA.label].has(teamB.label);

          if (!hasPlayedBefore || round > (effectiveTeams - 1)) {
            matchedThisRound.add(teamA.label);
            matchedThisRound.add(teamB.label);

            teamOpponentHistory[teamA.label].add(teamB.label);
            teamOpponentHistory[teamB.label].add(teamA.label);

            if (teamA.label === 'BYE_DUMMY' || teamB.label === 'BYE_DUMMY') {
              const activeTeam = teamA.label === 'BYE_DUMMY' ? teamB : teamA;
              byeFixture = {
                round,
                greenNumber: 0,
                rinkNumber: 0,
                teamA: activeTeam,
                teamB: { label: 'SIT-OUT BYE', playerCount: 0, deltaTag: '' },
                isBye: true,
                note: `${activeTeam.label} (${activeTeam.playerCount} Bowlers) has a scheduled sit-out bye in Game ${round}.`
              };
            } else {
              rawPairs.push({ teamA, teamB });
            }
            break;
          }
        }
      }

      const assignedRinkIndices = new Set();
      const roundFixtures = [];

      for (const pair of rawPairs) {
        const { teamA, teamB } = pair;
        let bestSlotIndex = -1;
        let minPenalty = 999999;

        for (let slotIdx = 0; slotIdx < availableRinkSlots.length; slotIdx++) {
          if (assignedRinkIndices.has(slotIdx)) continue;

          const slot = availableRinkSlots[slotIdx];
          const rinkKey = `G${slot.green}-R${slot.rink}`;
          const visitsA = teamRinkUsageHistory[teamA.label][rinkKey] || 0;
          const visitsB = teamRinkUsageHistory[teamB.label][rinkKey] || 0;
          const penalty = (visitsA * 10) + (visitsB * 10);

          if (penalty < minPenalty) {
            minPenalty = penalty;
            bestSlotIndex = slotIdx;
          }
        }

        if (bestSlotIndex === -1) {
          bestSlotIndex = roundFixtures.length % (availableRinkSlots.length || 1);
        }
        const chosenSlot = availableRinkSlots[bestSlotIndex] || { green: 'A', rink: 1 };
        assignedRinkIndices.add(bestSlotIndex);

        const rinkKey = `G${chosenSlot.green}-R${chosenSlot.rink}`;
        teamRinkUsageHistory[teamA.label][rinkKey] = (teamRinkUsageHistory[teamA.label][rinkKey] || 0) + 1;
        teamRinkUsageHistory[teamB.label][rinkKey] = (teamRinkUsageHistory[teamB.label][rinkKey] || 0) + 1;

        const distA = calculateEqualTeamBowlDistribution(targetSize, format.bowlsPerPlayer, teamA.playerCount);
        const distB = calculateEqualTeamBowlDistribution(targetSize, format.bowlsPerPlayer, teamB.playerCount);

        roundFixtures.push({
          round,
          greenNumber: chosenSlot.green,
          rinkNumber: chosenSlot.rink,
          teamA: { ...teamA, bowlDist: distA },
          teamB: { ...teamB, bowlDist: distB },
          isBye: false,
          note: `${format.targetTeamSize * format.bowlsPerPlayer} total bowls per team • Equalized across players (max 4 bowls/player).`
        });
      }

      if (byeFixture) roundFixtures.push(byeFixture);
      fullSchedule.push(roundFixtures);
    }

    return fullSchedule;
  }

  if (!isRoundRobin) {
    return buildStandardRoundSchedule();
  }

  function buildRoundRobinSchedule() {
    const activeTeamLabels = activeTeams.map(t => t.label);
    const completedRoundsCount = {};
    const unpairedByeCount = {};
    const totalByeCount = {};
    const lastUnpairedByeRoundByTeam = {};
    activeTeamLabels.forEach(lbl => {
      completedRoundsCount[lbl] = 0;
      unpairedByeCount[lbl] = 0;
      totalByeCount[lbl] = 0;
      lastUnpairedByeRoundByTeam[lbl] = -Infinity;
    });
    let lastSelectedUnpairedByeTeam = null;

    let retainedRinkByePriorityTeamLabels = new Set();
    let previousRoundByeTeamLabels = new Set();

    function scorePairOpponentPreference(teamA, teamB) {
      const playedBefore = teamOpponentHistory[teamA.label].has(teamB.label) ||
                           teamOpponentHistory[teamB.label].has(teamA.label);
      const remA = Math.max(0, totalRounds - (completedRoundsCount[teamA.label] || 0));
      const remB = Math.max(0, totalRounds - (completedRoundsCount[teamB.label] || 0));
      return (playedBefore ? 10000 : 0) - ((remA + remB) * 50);
    }

    function selectBestMatchupsForRound(teamsNeedingRound, priorityByeSet) {
      const pool = [...teamsNeedingRound];
      const chosenMatches = [];
      const usedLabels = new Set();

      function pickOpponentFor(anchorTeam, candidates) {
        let bestIdx = -1;
        let bestScore = Infinity;
        for (let k = 0; k < candidates.length; k++) {
          const cand = candidates[k];
          if (usedLabels.has(cand.label) || cand.label === anchorTeam.label) continue;
          const sc = scorePairOpponentPreference(anchorTeam, cand);
          if (sc < bestScore) {
            bestScore = sc;
            bestIdx = k;
          }
        }
        return bestIdx;
      }

      const priorityAnchors = pool.filter(t => priorityByeSet.has(t.label));
      const otherAnchors = pool.filter(t => !priorityByeSet.has(t.label));
      const orderedAnchors = [...priorityAnchors, ...otherAnchors];

      for (let i = 0; i < orderedAnchors.length; i++) {
        const teamA = orderedAnchors[i];
        if (usedLabels.has(teamA.label)) continue;

        const oppIdx = pickOpponentFor(teamA, pool);
        if (oppIdx !== -1) {
          const teamB = pool[oppIdx];
          usedLabels.add(teamA.label);
          usedLabels.add(teamB.label);
          const isPriorityMatch = priorityByeSet.has(teamA.label) || priorityByeSet.has(teamB.label);
          chosenMatches.push({
            teamA,
            teamB,
            isPriorityMatch
          });
        }
      }

      return chosenMatches;
    }

    function pickTeamForUnpairedBye(candidates, roundNum) {
      if (!candidates || candidates.length === 0) return null;

      const nonRepeatingPool = candidates.filter(c => c.label !== lastSelectedUnpairedByeTeam);
      const pool = nonRepeatingPool.length > 0 ? nonRepeatingPool : candidates;

      const sorted = [...pool].sort((a, b) => {
        const countDiff = (unpairedByeCount[a.label] || 0) - (unpairedByeCount[b.label] || 0);
        if (countDiff !== 0) return countDiff;
        const totalDiff = (totalByeCount[a.label] || 0) - (totalByeCount[b.label] || 0);
        if (totalDiff !== 0) return totalDiff;
        const aRetained = retainedRinkByePriorityTeamLabels.has(a.label) ? 1 : 0;
        const bRetained = retainedRinkByePriorityTeamLabels.has(b.label) ? 1 : 0;
        if (aRetained !== bRetained) return aRetained - bRetained;
        const aHadByeLast = previousRoundByeTeamLabels.has(a.label) ? 1 : 0;
        const bHadByeLast = previousRoundByeTeamLabels.has(b.label) ? 1 : 0;
        if (aHadByeLast !== bHadByeLast) return aHadByeLast - bHadByeLast;
        const lastRoundDiff = (lastUnpairedByeRoundByTeam[a.label] ?? -Infinity) - (lastUnpairedByeRoundByTeam[b.label] ?? -Infinity);
        if (lastRoundDiff !== 0) return lastRoundDiff;
        return activeTeamLabels.indexOf(a.label) - activeTeamLabels.indexOf(b.label);
      });
      const chosen = sorted[0];
      lastSelectedUnpairedByeTeam = chosen.label;
      unpairedByeCount[chosen.label] = (unpairedByeCount[chosen.label] || 0) + 1;
      totalByeCount[chosen.label] = (totalByeCount[chosen.label] || 0) + 1;
      lastUnpairedByeRoundByTeam[chosen.label] = roundNum;
      return chosen;
    }

    let roundIndex = 1;
    const maxSafetyIterations = Math.max(totalRounds * 6, totalRounds + 40);

    while (activeTeamLabels.some(lbl => completedRoundsCount[lbl] < totalRounds) && roundIndex <= maxSafetyIterations) {
      const teamsNeedingRound = activeTeams.filter(t => completedRoundsCount[t.label] < totalRounds);
      if (teamsNeedingRound.length === 0) break;

      const priorityByeSetForRound = new Set([...previousRoundByeTeamLabels, ...retainedRinkByePriorityTeamLabels]);
      const preselectedUnpairedByeTeam = (teamsNeedingRound.length % 2 === 1)
        ? pickTeamForUnpairedBye(teamsNeedingRound, roundIndex)
        : null;
      const teamsToPairForRound = preselectedUnpairedByeTeam
        ? teamsNeedingRound.filter(t => t.label !== preselectedUnpairedByeTeam.label)
        : teamsNeedingRound;
      const roundMatchups = selectBestMatchupsForRound(teamsToPairForRound, priorityByeSetForRound);

      const pairedTeamLabels = new Set();
      roundMatchups.forEach(m => {
        pairedTeamLabels.add(m.teamA.label);
        pairedTeamLabels.add(m.teamB.label);
      });
      const unmatchedTeams = teamsToPairForRound.filter(t => !pairedTeamLabels.has(t.label));

      const exceedsRinkCapacity = roundMatchups.length > totalAvailableRinks;
      if (exceedsRinkCapacity) {
        setRoundRobinRinkOverflowWarningActive(true);
      }

      const sortedMatchups = [...roundMatchups].sort((a, b) => {
        if (a.isPriorityMatch !== b.isPriorityMatch) {
          return a.isPriorityMatch ? -1 : 1;
        }
        return 0;
      });

      const rinkPlayingMatchups = exceedsRinkCapacity
        ? sortedMatchups.slice(0, totalAvailableRinks)
        : sortedMatchups;
      const overflowMatchups = exceedsRinkCapacity
        ? sortedMatchups.slice(totalAvailableRinks)
        : [];

      const assignedRinkIndices = new Set();
      const roundFixtures = [];
      const currentRoundByeLabels = new Set();

      function allocateRoundRobinGreenAndRinks(matchList) {
        const activeRoundGreens = selectActiveGreensForRoundRobin(matchList.length);
        const activeRoundGreenSet = new Set(activeRoundGreens);
        const targetMatchesByGreen = computeTargetCountsPerGreen(matchList.length, activeRoundGreens);
        const assignedCountByGreen = {};
        activeRoundGreens.forEach(g => { assignedCountByGreen[g] = 0; });

        for (let mIdx = 0; mIdx < matchList.length; mIdx++) {
          const { teamA, teamB } = matchList[mIdx];

          let bestSlotIndex = -1;
          let bestPenalty = Infinity;

          for (let slotIdx = 0; slotIdx < availableRinkSlots.length; slotIdx++) {
            if (assignedRinkIndices.has(slotIdx)) continue;

            const slot = availableRinkSlots[slotIdx];
            if (activeRoundGreenSet.size > 0 && !activeRoundGreenSet.has(slot.green)) {
              continue;
            }

            const rinkKey = `G${slot.green}-R${slot.rink}`;
            const greenKey = `${slot.green}`;

            const rinkVisitsA = teamRinkUsageHistory[teamA.label][rinkKey] || 0;
            const rinkVisitsB = teamRinkUsageHistory[teamB.label][rinkKey] || 0;
            const sameRinkPenalty = ((rinkVisitsA > 0 ? 10000 + rinkVisitsA * 1000 : 0) +
                                    (rinkVisitsB > 0 ? 10000 + rinkVisitsB * 1000 : 0));

            let multiGreenBalancePenalty = 0;
            if (activeRoundGreens.length > 1) {
              const currentInGreen = assignedCountByGreen[greenKey] || 0;
              const targetInGreen = targetMatchesByGreen[greenKey] || 0;
              const isOverTarget = currentInGreen >= targetInGreen;
              multiGreenBalancePenalty += (isOverTarget ? 2500 : 0) + (currentInGreen * 250);

              const greenVisitsA = teamGreenUsageHistory[teamA.label][greenKey] || 0;
              const greenVisitsB = teamGreenUsageHistory[teamB.label][greenKey] || 0;
              multiGreenBalancePenalty += (greenVisitsA * 40) + (greenVisitsB * 40);
            } else if (hasMultipleGreens) {
              const greenVisitsA = teamGreenUsageHistory[teamA.label][greenKey] || 0;
              const greenVisitsB = teamGreenUsageHistory[teamB.label][greenKey] || 0;
              multiGreenBalancePenalty += (greenVisitsA * 100) + (greenVisitsB * 100);
            }

            const priorityOrderPenalty = slotIdx * 0.01;
            const totalPenalty = sameRinkPenalty + multiGreenBalancePenalty + priorityOrderPenalty;
            if (totalPenalty < bestPenalty) {
              bestPenalty = totalPenalty;
              bestSlotIndex = slotIdx;
            }
          }

          if (bestSlotIndex === -1) {
            bestSlotIndex = availableRinkSlots.findIndex(
              (s, idx) => !assignedRinkIndices.has(idx) && activeRoundGreenSet.has(s.green)
            );
            if (bestSlotIndex === -1) {
              bestSlotIndex = availableRinkSlots.findIndex((_, idx) => !assignedRinkIndices.has(idx));
            }
            if (bestSlotIndex === -1) {
              bestSlotIndex = mIdx % availableRinkSlots.length;
            }
          }

          const chosenSlot = availableRinkSlots[bestSlotIndex] || { green: 'A', rink: 1 };
          assignedRinkIndices.add(bestSlotIndex);
          assignedCountByGreen[chosenSlot.green] = (assignedCountByGreen[chosenSlot.green] || 0) + 1;

          const rinkKey = `G${chosenSlot.green}-R${chosenSlot.rink}`;
          const greenKey = `${chosenSlot.green}`;

          teamRinkUsageHistory[teamA.label][rinkKey] = (teamRinkUsageHistory[teamA.label][rinkKey] || 0) + 1;
          teamRinkUsageHistory[teamB.label][rinkKey] = (teamRinkUsageHistory[teamB.label][rinkKey] || 0) + 1;
          teamGreenUsageHistory[teamA.label][greenKey] = (teamGreenUsageHistory[teamA.label][greenKey] || 0) + 1;
          teamGreenUsageHistory[teamB.label][greenKey] = (teamGreenUsageHistory[teamB.label][greenKey] || 0) + 1;

          teamOpponentHistory[teamA.label].add(teamB.label);
          teamOpponentHistory[teamB.label].add(teamA.label);

          completedRoundsCount[teamA.label] = (completedRoundsCount[teamA.label] || 0) + 1;
          completedRoundsCount[teamB.label] = (completedRoundsCount[teamB.label] || 0) + 1;

          retainedRinkByePriorityTeamLabels.delete(teamA.label);
          retainedRinkByePriorityTeamLabels.delete(teamB.label);

          const distA = calculateEqualTeamBowlDistribution(targetSize, format.bowlsPerPlayer, teamA.playerCount);
          const distB = calculateEqualTeamBowlDistribution(targetSize, format.bowlsPerPlayer, teamB.playerCount);

          roundFixtures.push({
            round: roundIndex,
            greenNumber: chosenSlot.green,
            rinkNumber: chosenSlot.rink,
            teamA: { ...teamA, bowlDist: distA },
            teamB: { ...teamB, bowlDist: distB },
            isBye: false,
            note: `${format.targetTeamSize * format.bowlsPerPlayer} total bowls per team • Equalized across players (max 4 bowls/player).`
          });
        }
      }

      allocateRoundRobinGreenAndRinks(rinkPlayingMatchups);

      function appendRoundRobinByesForRound() {
        overflowMatchups.forEach(({ teamA, teamB }) => {
          [teamA, teamB].forEach(remTeam => {
            if (completedRoundsCount[remTeam.label] >= totalRounds) return;
            currentRoundByeLabels.add(remTeam.label);
            retainedRinkByePriorityTeamLabels.add(remTeam.label);
            totalByeCount[remTeam.label] = (totalByeCount[remTeam.label] || 0) + 1;
            const distTeam = calculateEqualTeamBowlDistribution(targetSize, format.bowlsPerPlayer, remTeam.playerCount);
            roundFixtures.push({
              round: roundIndex,
              greenNumber: 0,
              rinkNumber: 0,
              teamA: { ...remTeam, bowlDist: distTeam },
              teamB: { label: 'SIT-OUT BYE', playerCount: 0, deltaTag: '', isBye: true },
              isBye: true,
              isRinkShortageBye: true,
              note: `${remTeam.label} (${remTeam.playerCount} Bowlers) allocated a bye in Round ${roundIndex} due to rink availability.`
            });
          });
        });

        const eligibleUnpairedByeTeams = unmatchedTeams.filter(
          t => !currentRoundByeLabels.has(t.label) && completedRoundsCount[t.label] < totalRounds
        );
        const unpairedByeTeam = preselectedUnpairedByeTeam || pickTeamForUnpairedBye(eligibleUnpairedByeTeams, roundIndex);
        if (unpairedByeTeam) {
          currentRoundByeLabels.add(unpairedByeTeam.label);
          completedRoundsCount[unpairedByeTeam.label] = (completedRoundsCount[unpairedByeTeam.label] || 0) + 1;
          retainedRinkByePriorityTeamLabels.delete(unpairedByeTeam.label);
          const distTeam = calculateEqualTeamBowlDistribution(targetSize, format.bowlsPerPlayer, unpairedByeTeam.playerCount);
          roundFixtures.push({
            round: roundIndex,
            greenNumber: 0,
            rinkNumber: 0,
            teamA: { ...unpairedByeTeam, bowlDist: distTeam },
            teamB: { label: 'SIT-OUT BYE', playerCount: 0, deltaTag: '', isBye: true },
            isBye: true,
            isRinkShortageBye: false,
            note: `${unpairedByeTeam.label} (${unpairedByeTeam.playerCount} Bowlers) allocated an unpaired bye in Round ${roundIndex}.`
          });
        }
      }

      appendRoundRobinByesForRound();

      previousRoundByeTeamLabels = currentRoundByeLabels;
      fullSchedule.push(roundFixtures);
      roundIndex += 1;
    }

    return fullSchedule;
  }

  return buildRoundRobinSchedule();
}

export function isSectionPlayByeGame(teamLabel, matchNum) {
  if (!teamLabel || !teamLabel.startsWith('SEC_SC_')) return false;
  const actualTeamLabel = teamLabel.replace(/^SEC_SC_/, '');
  const { teamScheduleMap } = generateSectionPlayScheduleData();
  const entry = teamScheduleMap[actualTeamLabel];
  if (!entry || !entry.games) return false;
  const gameInfo = entry.games[matchNum - 1];
  return !!(gameInfo && gameInfo.isBye && !gameInfo.isWaveBye);
}

export function isSectionPlayWaveByeGame(teamLabel, matchNum) {
  if (!teamLabel || !teamLabel.startsWith('SEC_SC_')) return false;
  const actualTeamLabel = teamLabel.replace(/^SEC_SC_/, '');
  const { teamScheduleMap } = generateSectionPlayScheduleData();
  const entry = teamScheduleMap[actualTeamLabel];
  if (!entry || !entry.games) return false;
  const gameInfo = entry.games[matchNum - 1];
  return !!(gameInfo && gameInfo.isWaveBye);
}

export function getOutcomePoints(outcome, winPoints, drawPoints) {
  if (outcome === 'W') return winPoints;
  if (outcome === 'D') return drawPoints;
  return 0;
}

export function calculateSectionPlayTeams() {
  if (isCurrentDrawUnresolved || !currentDrawResolution) {
    return [];
  }
  if (currentDrawResolution.solution && Array.isArray(currentDrawResolution.solution.activeTeams)) {
    return currentDrawResolution.solution.activeTeams;
  }
  return [];
}



export function getSectionPlayGroups() {
  const teams = calculateSectionPlayTeams();
  if (teams.length === 0) {
    return {
      teams: [],
      sectionSize: 4,
      numSections: 0,
      rawSections: [],
      paddedSections: [],
      largestSectionCount: 0,
      smallestSectionCount: 0,
      sectionsHaveUnequalCounts: false
    };
  }

  const rawSetting = state.selectedSectionSize || 'bestMatch';
  let numSections;
  let sectionSize;
  const rawSections = [];
  let largestSectionCount = 0;
  let smallestSectionCount = Infinity;
  let teamCursor = 0;

  if (rawSetting !== 'bestMatch') {
    sectionSize = Math.max(2, parseInt(rawSetting, 10) || 4);
    numSections = Math.max(1, Math.ceil(teams.length / sectionSize));
    const baseSectionSize = Math.floor(teams.length / numSections);
    const extraTeams = teams.length % numSections;
    for (let s = 0; s < numSections; s++) {
      const sectionLetter = String.fromCharCode(65 + s);
      const countForThisSection = baseSectionSize + (s < extraTeams ? 1 : 0);
      const sectionTeams = teams.slice(teamCursor, teamCursor + countForThisSection);
      teamCursor += sectionTeams.length;
      largestSectionCount = Math.max(largestSectionCount, sectionTeams.length);
      smallestSectionCount = Math.min(smallestSectionCount, sectionTeams.length);
      rawSections.push({ sectionLetter, teams: sectionTeams });
    }
  } else {
    sectionSize = resolveEffectiveSectionSize(teams.length);
    numSections = Math.max(1, Math.ceil(teams.length / sectionSize));
    const baseSectionSize = Math.floor(teams.length / numSections);
    const extraTeams = teams.length % numSections;
    for (let s = 0; s < numSections; s++) {
      const sectionLetter = String.fromCharCode(65 + s);
      const countForThisSection = baseSectionSize + (s < extraTeams ? 1 : 0);
      const sectionTeams = teams.slice(teamCursor, teamCursor + countForThisSection);
      teamCursor += sectionTeams.length;
      largestSectionCount = Math.max(largestSectionCount, sectionTeams.length);
      smallestSectionCount = Math.min(smallestSectionCount, sectionTeams.length);
      rawSections.push({ sectionLetter, teams: sectionTeams });
    }
    sectionSize = Math.max(sectionSize, largestSectionCount);
  }

  if (!isFinite(smallestSectionCount)) smallestSectionCount = 0;
  const sectionsHaveUnequalCounts = (numSections > 1 && smallestSectionCount < largestSectionCount);

  const paddedSections = rawSections.map(({ sectionLetter, teams: secTeams }) => {
    const paddedTeams = [...secTeams];
    if (sectionsHaveUnequalCounts) {
      let byeIndex = 1;
      while (paddedTeams.length < largestSectionCount) {
        paddedTeams.push({
          label: `BYE_${sectionLetter}_${byeIndex}`,
          displayOpponent: 'BYE',
          playerCount: 0,
          deltaTag: '',
          isBye: true
        });
        byeIndex++;
      }
    }
    return { sectionLetter, teams: paddedTeams };
  });

  return {
    teams,
    sectionSize,
    numSections,
    rawSections,
    paddedSections,
    largestSectionCount,
    smallestSectionCount,
    sectionsHaveUnequalCounts
  };
}

export function getAvailablePriorityRinkSlots() {
  const slots = [];
  getConfiguredGreens().forEach((g) => {
    for (let r = g.startRink; r <= g.endRink; r++) {
      slots.push({ green: g.name, rink: r });
    }
  });
  return slots;
}

export function buildSectionRoundRobinPairings(sectionTeams, sectionLetter) {
  const count = sectionTeams.length;
  if (count < 2) return [];

  const list = [...sectionTeams];
  if (list.length % 2 !== 0) list.push(null);
  const n = list.length;
  const totalRounds = n - 1;
  const rot = list.slice(1);
  const pairings = [];

  for (let r = 0; r < totalRounds; r++) {
    const roundList = [list[0], ...rot];
    for (let m = 0; m < n / 2; m++) {
      const teamA = roundList[m];
      const teamB = roundList[n - 1 - m];
      if (teamA && teamB) {
        pairings.push({ sectionLetter, roundNum: r + 1, teamA, teamB });
      }
    }
    rot.unshift(rot.pop());
  }
  return pairings;
}

export function generateSectionPlayScheduleData(options = {}) {
  const {
    teams,
    paddedSections
  } = getSectionPlayGroups();

  if (teams.length === 0) {
    return { sections: [], teamScheduleMap: {} };
  }

  const availableRinkSlots = Array.isArray(options.availableRinkSlots) && options.availableRinkSlots.length > 0
    ? options.availableRinkSlots
    : getAvailablePriorityRinkSlots();
  const totalRinksCount = Math.max(
    1,
    parseInt(options.availableRinksCount, 10) || availableRinkSlots.length || 1
  );

  const sections = [];
  const remainingMatchesBySection = [];
  const teamScheduleMap = {};
  const gamesScheduledCount = {};
  const teamRinkUsageHistory = {};
  const teamOrderIndexByLabel = new Map();
  const orderedActiveTeams = [];

  paddedSections.forEach(({ sectionLetter, teams: paddedSectionTeams }) => {
    paddedSectionTeams.forEach(t => {
      if (!t.isBye) {
        teamScheduleMap[t.label] = {
          team: t,
          sectionLetter,
          games: []
        };
        gamesScheduledCount[t.label] = 0;
        teamRinkUsageHistory[t.label] = {};
        teamOrderIndexByLabel.set(t.label, parseTeamIndexFromLabel(t.label));
        orderedActiveTeams.push(t);
      }
    });

    sections.push({ sectionLetter, teams: paddedSectionTeams });
    remainingMatchesBySection.push(buildSectionRoundRobinPairings(paddedSectionTeams, sectionLetter));
  });

  let nextRinkPoolCursor = 0;
  let retainedWaveByePriority = new Set();
  let safetyCounter = 0;
  const maxWaves = Math.max(100, orderedActiveTeams.length * 10);

  while (remainingMatchesBySection.some(list => list.length > 0) && safetyCounter < maxWaves) {
    safetyCounter++;

    const waveRealCandidates = [];
    remainingMatchesBySection.forEach((remList, sIdx) => {
      remList.forEach((m, matchIdx) => {
        if (m.teamA.isBye || m.teamB.isBye) return;
        waveRealCandidates.push({ sIdx, matchIdx, match: m });
      });
    });

    waveRealCandidates.sort((a, b) => {
      const mA = a.match;
      const mB = b.match;
      const prioA = (retainedWaveByePriority.has(mA.teamA.label) ? 1 : 0) + (retainedWaveByePriority.has(mA.teamB.label) ? 1 : 0);
      const prioB = (retainedWaveByePriority.has(mB.teamA.label) ? 1 : 0) + (retainedWaveByePriority.has(mB.teamB.label) ? 1 : 0);
      if (prioB !== prioA) return prioB - prioA;

      const gamesSumA = gamesScheduledCount[mA.teamA.label] + gamesScheduledCount[mA.teamB.label];
      const gamesSumB = gamesScheduledCount[mB.teamA.label] + gamesScheduledCount[mB.teamB.label];
      if (gamesSumA !== gamesSumB) return gamesSumA - gamesSumB;

      const minGamesA = Math.min(gamesScheduledCount[mA.teamA.label], gamesScheduledCount[mA.teamB.label]);
      const minGamesB = Math.min(gamesScheduledCount[mB.teamA.label], gamesScheduledCount[mB.teamB.label]);
      if (minGamesA !== minGamesB) return minGamesA - minGamesB;

      if (mA.roundNum !== mB.roundNum) return mA.roundNum - mB.roundNum;

      const idxA1 = teamOrderIndexByLabel.get(mA.teamA.label) ?? 0;
      const idxA2 = teamOrderIndexByLabel.get(mA.teamB.label) ?? 0;
      const maxA = Math.max(idxA1, idxA2);
      const minA = Math.min(idxA1, idxA2);

      const idxB1 = teamOrderIndexByLabel.get(mB.teamA.label) ?? 0;
      const idxB2 = teamOrderIndexByLabel.get(mB.teamB.label) ?? 0;
      const maxB = Math.max(idxB1, idxB2);
      const minB = Math.min(idxB1, idxB2);

      if (maxA !== maxB) return maxA - maxB;
      return minA - minB;
    });

    const waveRealMatches = [];
    const busyTeamsInWave = new Set();
    const removedIndicesBySection = new Map();

    for (let i = 0; i < waveRealCandidates.length && waveRealMatches.length < totalRinksCount; i++) {
      const cand = waveRealCandidates[i];
      const m = cand.match;
      if (busyTeamsInWave.has(m.teamA.label) || busyTeamsInWave.has(m.teamB.label)) continue;

      busyTeamsInWave.add(m.teamA.label);
      busyTeamsInWave.add(m.teamB.label);
      waveRealMatches.push(m);
      if (!removedIndicesBySection.has(cand.sIdx)) {
        removedIndicesBySection.set(cand.sIdx, new Set());
      }
      removedIndicesBySection.get(cand.sIdx).add(cand.matchIdx);
    }

    removedIndicesBySection.forEach((idxSet, sIdx) => {
      remainingMatchesBySection[sIdx] = remainingMatchesBySection[sIdx].filter((_, idx) => !idxSet.has(idx));
    });

    const activeTeamsWithRemaining = new Set();
    remainingMatchesBySection.forEach(list => {
      list.forEach(m => {
        if (!m.teamA.isBye) activeTeamsWithRemaining.add(m.teamA.label);
        if (!m.teamB.isBye) activeTeamsWithRemaining.add(m.teamB.label);
      });
    });

    let minGamesAmongRemaining = Infinity;
    activeTeamsWithRemaining.forEach(lbl => {
      minGamesAmongRemaining = Math.min(minGamesAmongRemaining, gamesScheduledCount[lbl] || 0);
    });
    if (!isFinite(minGamesAmongRemaining)) minGamesAmongRemaining = 0;

    const waveByeMatches = [];
    remainingMatchesBySection.forEach((remList, sIdx) => {
      const kept = [];
      for (let i = 0; i < remList.length; i++) {
        const m = remList[i];
        const isByeMatch = !!(m.teamA.isBye || m.teamB.isBye);
        if (!isByeMatch) {
          kept.push(m);
          continue;
        }
        const activeTeam = m.teamA.isBye ? m.teamB : m.teamA;
        const canTakeByeThisWave = !busyTeamsInWave.has(activeTeam.label) &&
          (waveRealMatches.length === 0 || (gamesScheduledCount[activeTeam.label] || 0) <= minGamesAmongRemaining);
        if (canTakeByeThisWave) {
          busyTeamsInWave.add(activeTeam.label);
          waveByeMatches.push(m);
        } else {
          kept.push(m);
        }
      }
      remainingMatchesBySection[sIdx] = kept;
    });

    if (waveRealMatches.length === 0 && waveByeMatches.length === 0) {
      break;
    }

    if (waveRealMatches.length > 0) {
      const waveSlots = [];
      for (let i = 0; i < waveRealMatches.length; i++) {
        waveSlots.push(availableRinkSlots[(nextRinkPoolCursor + i) % availableRinkSlots.length] || { green: 'A', rink: (i + 1) });
      }
      nextRinkPoolCursor = (nextRinkPoolCursor + waveRealMatches.length) % Math.max(1, availableRinkSlots.length);

      const usedSlotIndices = new Set();
      const orderedMatchIndices = waveRealMatches
        .map((_, idx) => idx)
        .sort((idxA, idxB) => {
          const mA = waveRealMatches[idxA];
          const mB = waveRealMatches[idxB];
          const histA = Object.keys(teamRinkUsageHistory[mA.teamA.label]).length +
                        Object.keys(teamRinkUsageHistory[mA.teamB.label]).length;
          const histB = Object.keys(teamRinkUsageHistory[mB.teamA.label]).length +
                        Object.keys(teamRinkUsageHistory[mB.teamB.label]).length;
          if (histB !== histA) return histB - histA;
          return idxA - idxB;
        });

      const assignedSlotForMatch = new Array(waveRealMatches.length);
      orderedMatchIndices.forEach((mIdx) => {
        const match = waveRealMatches[mIdx];
        let bestSlotIdx = -1;
        let bestPenalty = Infinity;

        for (let slotIdx = 0; slotIdx < waveSlots.length; slotIdx++) {
          if (usedSlotIndices.has(slotIdx)) continue;
          const slot = waveSlots[slotIdx];
          const rinkKey = `G${slot.green}-R${slot.rink}`;
          const visitsA = teamRinkUsageHistory[match.teamA.label][rinkKey] || 0;
          const visitsB = teamRinkUsageHistory[match.teamB.label][rinkKey] || 0;
          const repeatPenalty = ((visitsA * visitsA) + (visitsB * visitsB)) * 100 + ((visitsA + visitsB) * 10);

          if (repeatPenalty < bestPenalty) {
            bestPenalty = repeatPenalty;
            bestSlotIdx = slotIdx;
          }
        }

        if (bestSlotIdx === -1) bestSlotIdx = 0;
        usedSlotIndices.add(bestSlotIdx);
        assignedSlotForMatch[mIdx] = waveSlots[bestSlotIdx];
      });

      waveRealMatches.forEach((match, mIdx) => {
        const chosenSlot = assignedSlotForMatch[mIdx] || availableRinkSlots[0] || { green: 'A', rink: 1 };
        const rinkKey = `G${chosenSlot.green}-R${chosenSlot.rink}`;

        teamRinkUsageHistory[match.teamA.label][rinkKey] = (teamRinkUsageHistory[match.teamA.label][rinkKey] || 0) + 1;
        gamesScheduledCount[match.teamA.label] += 1;
        teamScheduleMap[match.teamA.label].games.push({
          gameNum: gamesScheduledCount[match.teamA.label],
          green: chosenSlot.green,
          rink: chosenSlot.rink,
          opponent: match.teamB.label,
          isBye: false,
          isWaveBye: false
        });

        teamRinkUsageHistory[match.teamB.label][rinkKey] = (teamRinkUsageHistory[match.teamB.label][rinkKey] || 0) + 1;
        gamesScheduledCount[match.teamB.label] += 1;
        teamScheduleMap[match.teamB.label].games.push({
          gameNum: gamesScheduledCount[match.teamB.label],
          green: chosenSlot.green,
          rink: chosenSlot.rink,
          opponent: match.teamA.label,
          isBye: false,
          isWaveBye: false
        });
      });
    }

    waveByeMatches.forEach((match) => {
      const activeTeam = match.teamA.isBye ? match.teamB : match.teamA;
      gamesScheduledCount[activeTeam.label] += 1;
      teamScheduleMap[activeTeam.label].games.push({
        gameNum: gamesScheduledCount[activeTeam.label],
        green: '--',
        rink: '--',
        opponent: 'BYE',
        isBye: true,
        isWaveBye: false
      });
    });

    const teamsStillNeedingMatchesAfterWave = new Set();
    remainingMatchesBySection.forEach(list => {
      list.forEach(m => {
        if (!m.teamA.isBye) teamsStillNeedingMatchesAfterWave.add(m.teamA.label);
        if (!m.teamB.isBye) teamsStillNeedingMatchesAfterWave.add(m.teamB.label);
      });
    });

    const nextRetainedWaveByePriority = new Set();
    orderedActiveTeams.forEach((t) => {
      if (!busyTeamsInWave.has(t.label) && teamsStillNeedingMatchesAfterWave.has(t.label)) {
        teamScheduleMap[t.label].games.push({
          gameNum: null,
          green: 'BYE',
          rink: 'WAVE',
          opponent: 'RINK BYE',
          isBye: false,
          isWaveBye: true
        });
        nextRetainedWaveByePriority.add(t.label);
      }
    });
    retainedWaveByePriority = nextRetainedWaveByePriority;
  }

  return { sections, teamScheduleMap };
}

export function getBracketSeedingOrderForSize(size) {
  const rounds = Math.log2(size) - 1;
  let seeds = [1, 2];
  for (let i = 0; i < rounds; i++) {
    const nextSeeds = [];
    for (let j = 0; j < seeds.length; j++) {
      nextSeeds.push(seeds[j]);
      nextSeeds.push(2 * seeds.length + 1 - seeds[j]);
    }
    seeds = nextSeeds;
  }
  return seeds;
}

function getKnockoutWaveSortPos(teamObj, fallbackIdx = 0) {
  if (!teamObj || teamObj.isBye) return -1;
  const lbl = String(teamObj.label || '').trim();
  if (/^Team\s+[A-Z]+$/i.test(lbl)) {
    const suffix = lbl.replace(/^Team\s+/i, '').toUpperCase();
    return parseTeamIndexFromLabel(`Team ${suffix}`);
  }
  const numMatch = lbl.match(/^Team\s+(\d+)$/i);
  if (numMatch) {
    return Math.max(0, (parseInt(numMatch[1], 10) || 1) - 1);
  }
  const secMatch = lbl.match(/^Section\s+([A-Z])\s+#(\d+)$/i);
  if (secMatch) {
    const secIdx = secMatch[1].toUpperCase().charCodeAt(0) - 65;
    const rankNum = parseInt(secMatch[2], 10) || 1;
    return (rankNum * 100) + secIdx;
  }
  const qualMatch = lbl.match(/^Qualifier\s+(\d+)$/i);
  if (qualMatch) {
    return Math.max(0, (parseInt(qualMatch[1], 10) || 1) - 1);
  }
  return fallbackIdx;
}

export function computeKnockoutStageScheduleData(knockoutTeams, bracketSize, baseBracketRounds, lifeSys = 'singleLife', options = {}) {
  const safeTeams = Array.isArray(knockoutTeams) ? knockoutTeams.filter(t => t && !t.isBye) : [];
  const seedOrder = getBracketSeedingOrderForSize(bracketSize);
  const seededSlots = seedOrder.map(seedNum => {
    const teamIdx = seedNum - 1;
    return teamIdx < safeTeams.length ? safeTeams[teamIdx] : { label: 'BYE', isBye: true };
  });

  const configuredSlots = Array.isArray(options.availableRinkSlots) && options.availableRinkSlots.length > 0
    ? options.availableRinkSlots
    : getAvailablePriorityRinkSlots();
  const explicitRinksCount = parseInt(options.availableRinksCount, 10);
  const totalRinksCount = Math.max(
    1,
    !isNaN(explicitRinksCount) && explicitRinksCount > 0 ? explicitRinksCount : (configuredSlots.length || 1)
  );
  const availableRinkSlots = configuredSlots.length >= totalRinksCount
    ? configuredSlots.slice(0, totalRinksCount)
    : Array.from({ length: totalRinksCount }, (_, idx) => configuredSlots[idx % Math.max(1, configuredSlots.length)] || { green: 'A', rink: idx + 1 });

  const teamWavePosByLabel = new Map();
  safeTeams.forEach((t, idx) => {
    teamWavePosByLabel.set(t.label, getKnockoutWaveSortPos(t, idx));
  });

  const isSingleLife = (lifeSys === 'singleLife');
  const isPlateDoubleLife = (lifeSys === 'doubleLifePlate');

  const winnersRounds = [];
  const wSubtreePositions = [];
  let currentMatchCount = bracketSize / 2;

  for (let r = 0; r < baseBracketRounds; r++) {
    const roundNum = r + 1;
    const matches = [];
    const roundPositions = [];

    for (let m = 0; m < currentMatchCount; m++) {
      const matchId = `R${roundNum}-M${m + 1}`;
      if (r === 0) {
        const slotA = seededSlots[m * 2];
        const slotB = seededSlots[m * 2 + 1];
        const isByeMatch = !!(slotA.isBye || slotB.isBye);
        const positions = [];
        if (slotA && !slotA.isBye) positions.push(teamWavePosByLabel.get(slotA.label) ?? (m * 2));
        if (slotB && !slotB.isBye) positions.push(teamWavePosByLabel.get(slotB.label) ?? (m * 2 + 1));
        roundPositions.push(positions);
        matches.push({
          matchId,
          teamA: slotA,
          teamB: slotB,
          isByeMatch
        });
      } else {
        const leftPos = (wSubtreePositions[r - 1] && wSubtreePositions[r - 1][m * 2]) || [];
        const rightPos = (wSubtreePositions[r - 1] && wSubtreePositions[r - 1][m * 2 + 1]) || [];
        roundPositions.push([...leftPos, ...rightPos]);
        matches.push({
          matchId,
          teamA: null,
          teamB: null,
          isByeMatch: false
        });
      }
    }

    winnersRounds.push({ roundNum, matches });
    wSubtreePositions.push(roundPositions);
    currentMatchCount /= 2;
  }

  const realW1MatchesMeta = [];
  winnersRounds[0].matches.forEach((m, idx) => {
    if (!m.isByeMatch) realW1MatchesMeta.push({ matchId: m.matchId, w1Idx: idx });
  });

  const losersResult = !isSingleLife
    ? buildDoubleEliminationLosersRounds(winnersRounds, () => ({ winner: '' }), isPlateDoubleLife)
    : { losersRounds: [], losersChampion: null, r1FeedTargets: [] };
  const losersRounds = losersResult.losersRounds || [];
  const r1FeedTargets = losersResult.r1FeedTargets || [];
  const losersRoundsCount = losersRounds.length;

  const lSubtreePositions = [];
  for (let lrIdx = 0; lrIdx < losersRoundsCount; lrIdx++) {
    const lr = lrIdx + 1;
    const lrMatches = losersRounds[lrIdx].matches || [];
    const lrPosList = [];

    if (lr === 1) {
      if (realW1MatchesMeta.length > 0 && realW1MatchesMeta.length < winnersRounds[0].matches.length) {
        for (let m = 0; m < lrMatches.length; m++) {
          const metaA = realW1MatchesMeta[m * 2];
          const metaB = realW1MatchesMeta[m * 2 + 1];
          const posA = metaA ? (wSubtreePositions[0][metaA.w1Idx] || []) : [];
          const posB = metaB ? (wSubtreePositions[0][metaB.w1Idx] || []) : [];
          lrPosList.push([...posA, ...posB]);
        }
      } else {
        for (let m = 0; m < lrMatches.length; m++) {
          const posA = wSubtreePositions[0][m * 2] || [];
          const posB = wSubtreePositions[0][m * 2 + 1] || [];
          lrPosList.push([...posA, ...posB]);
        }
      }
    } else if (lr % 2 === 0) {
      const winnersRoundIdx = lr / 2;
      const wDropPos = wSubtreePositions[winnersRoundIdx] || [];
      const prevMatches = losersRounds[lrIdx - 1].matches || [];
      const prevPosList = lSubtreePositions[lrIdx - 1] || [];
      const prevPosByTarget = new Map();
      if (lr === 2 && r1FeedTargets.length === prevMatches.length) {
        prevMatches.forEach((_, idx) => {
          const targetIdx = Math.min(lrMatches.length - 1, Math.max(0, r1FeedTargets[idx] ?? idx));
          prevPosByTarget.set(targetIdx, prevPosList[idx] || []);
        });
      } else {
        prevMatches.forEach((_, idx) => {
          prevPosByTarget.set(idx, prevPosList[idx] || []);
        });
      }

      for (let m = 0; m < lrMatches.length; m++) {
        const wIdx = lrMatches.length - 1 - m;
        const posA = prevPosByTarget.get(m) || [];
        const posB = wDropPos[wIdx] || [];
        lrPosList.push([...posA, ...posB]);
      }
    } else {
      const prevPosList = lSubtreePositions[lrIdx - 1] || [];
      for (let m = 0; m < lrMatches.length; m++) {
        const posA = prevPosList[m * 2] || [];
        const posB = prevPosList[m * 2 + 1] || [];
        lrPosList.push([...posA, ...posB]);
      }
    }

    lSubtreePositions.push(lrPosList);
  }

  const stagesByKey = {};
  const matchScheduleById = {};

  function assignWavesForStage(stageKey, stageEntries) {
    const sorted = [...stageEntries].sort((a, b) => {
      if (a.isLosersBracket !== b.isLosersBracket) return a.isLosersBracket ? 1 : -1;
      if (a.maxTeamPos !== b.maxTeamPos) return a.maxTeamPos - b.maxTeamPos;
      if (a.minTeamPos !== b.minTeamPos) return a.minTeamPos - b.minTeamPos;
      return a.originalOrder - b.originalOrder;
    });

    const wavesCount = Math.max(1, Math.ceil(sorted.length / totalRinksCount));
    const matchWaveById = {};

    sorted.forEach((entry, idx) => {
      const waveIdx = Math.floor(idx / totalRinksCount);
      const slotIdx = idx % totalRinksCount;
      const chosenSlot = availableRinkSlots[slotIdx] || { green: 'A', rink: slotIdx + 1 };
      matchWaveById[entry.matchId] = waveIdx;
      matchScheduleById[entry.matchId] = {
        stageKey,
        waveIdx,
        waveNumber: waveIdx + 1,
        wavesCount,
        green: chosenSlot.green,
        rink: chosenSlot.rink
      };
    });

    stagesByKey[stageKey] = { stageKey, wavesCount, matchWaveById };
  }

  function makeEntry(matchId, positions, isLosersBracket, originalOrder) {
    const validPos = (positions || []).filter(p => typeof p === 'number' && p >= 0);
    return {
      matchId,
      isLosersBracket,
      maxTeamPos: validPos.length > 0 ? Math.max(...validPos) : 0,
      minTeamPos: validPos.length > 0 ? Math.min(...validPos) : 0,
      originalOrder
    };
  }

  const stage1Entries = [];
  winnersRounds[0].matches.forEach((m, idx) => {
    if (!m.isByeMatch) {
      stage1Entries.push(makeEntry(m.matchId, wSubtreePositions[0][idx], false, idx));
    }
  });
  assignWavesForStage('W_1', stage1Entries);

  for (let k = 2; k <= baseBracketRounds; k++) {
    const entries = [];
    let order = 0;
    (winnersRounds[k - 1].matches || []).forEach((wm, idx) => {
      if (!wm.isByeMatch) {
        entries.push(makeEntry(wm.matchId, wSubtreePositions[k - 1][idx], false, order++));
      }
    });
    if (!isSingleLife && (k - 1) <= losersRoundsCount) {
      const lrIdx = k - 2;
      (losersRounds[lrIdx].matches || []).forEach((lm, idx) => {
        if (!lm.isByeMatch) {
          entries.push(makeEntry(lm.matchId, lSubtreePositions[lrIdx][idx], true, order++));
        }
      });
    }
    assignWavesForStage(`S_${k}`, entries);
  }

  if (!isSingleLife) {
    for (let lr = baseBracketRounds; lr <= losersRoundsCount; lr++) {
      const lrIdx = lr - 1;
      const entries = [];
      let order = 0;
      (losersRounds[lrIdx].matches || []).forEach((lm, idx) => {
        if (!lm.isByeMatch) {
          entries.push(makeEntry(lm.matchId, lSubtreePositions[lrIdx][idx], true, order++));
        }
      });
      assignWavesForStage(`L_${lr}`, entries);
    }
  }

  return {
    seededSlots,
    winnersRounds,
    losersRounds,
    r1FeedTargets,
    losersRoundsCount,
    stagesByKey,
    matchScheduleById,
    totalRinksCount
  };
}

export function buildKnockoutBracketTeamScheduleMap(knockoutTeams, bracketSize, baseBracketRounds, lifeSys = 'singleLife', options = {}) {
  const safeTeams = Array.isArray(knockoutTeams) ? knockoutTeams : [];
  const {
    seededSlots,
    winnersRounds,
    losersRounds,
    r1FeedTargets,
    losersRoundsCount,
    stagesByKey,
    matchScheduleById
  } = computeKnockoutStageScheduleData(safeTeams, bracketSize, baseBracketRounds, lifeSys, options);

  const isSingleLife = (lifeSys === 'singleLife');
  const isWinningLoserFinal = (lifeSys === 'doubleLife');
  const isPlateDoubleLife = (lifeSys === 'doubleLifePlate');
  const keepBothLivesInFinal = (state.selectedFinalLives !== 'resetToOneLife');
  const scorePrefix = options.scorePrefix || 'KO_SC_';

  const getWinnersRoundName = (r) => {
    if (r === baseBracketRounds) return isWinningLoserFinal ? 'Winners Final' : 'Grand Final';
    if (r === baseBracketRounds - 1) return 'Semi-Final';
    if (r === baseBracketRounds - 2) return 'Quarter-Final';
    return `Round ${r}`;
  };

  const getLosersRoundName = (lr) => {
    if (lr === losersRoundsCount) {
      return isPlateDoubleLife ? 'Plate Final' : 'Life #2 Final';
    }
    return `Elimination R${lr}`;
  };

  const seedSlotIdxByLabel = new Map();
  seededSlots.forEach((slot, sIdx) => {
    if (slot && !slot.isBye && slot.label) {
      seedSlotIdxByLabel.set(slot.label, sIdx);
    }
  });

  const realW1MatchIds = (winnersRounds[0]?.matches || [])
    .filter(m => !m.isByeMatch)
    .map(m => m.matchId);

  const teamRoundStatus = {};
  safeTeams.forEach(t => {
    teamRoundStatus[t.label] = {};
  });

  if (isSingleLife) {
    const roundNames = [];
    for (let r = 1; r <= baseBracketRounds; r++) {
      const stageKey = r === 1 ? 'W_1' : `S_${r}`;
      const wavesCount = (stagesByKey[stageKey] && stagesByKey[stageKey].wavesCount) || 1;
      const rName = getWinnersRoundName(r);
      for (let w = 0; w < wavesCount; w++) {
        roundNames.push(rName);
      }
    }
    const totalScorecardRounds = roundNames.length;

    safeTeams.forEach(t => {
      const sIdx = seedSlotIdxByLabel.get(t.label) ?? 0;
      let rowCursor = 1;

      for (let r = 1; r <= baseBracketRounds; r++) {
        const stageKey = r === 1 ? 'W_1' : `S_${r}`;
        const stage = stagesByKey[stageKey] || { wavesCount: 1, matchWaveById: {} };
        const wavesCount = stage.wavesCount || 1;
        const mIdx = Math.floor(sIdx / (2 ** r));
        const wm = winnersRounds[r - 1]?.matches?.[mIdx];
        const rName = getWinnersRoundName(r);
        const isR1Bye = !!(r === 1 && wm && wm.isByeMatch);
        const matchInfo = wm && !isR1Bye ? matchScheduleById[wm.matchId] : null;
        const teamWaveIdx = isR1Bye ? 0 : (stage.matchWaveById[wm?.matchId] ?? 0);

        for (let w = 0; w < wavesCount; w++) {
          if (w === teamWaveIdx) {
            teamRoundStatus[t.label][rowCursor] = {
              status: isR1Bye ? 'BYE' : (wm ? wm.matchId : `R${r}-M${mIdx + 1}`),
              shortLabel: rName,
              resolvedRoundLabel: rName,
              isWaveBye: false,
              waveNumber: wavesCount > 1 ? (w + 1) : null,
              totalStageWaves: wavesCount,
              green: matchInfo ? matchInfo.green : null,
              rink: matchInfo ? matchInfo.rink : null
            };
          } else {
            teamRoundStatus[t.label][rowCursor] = {
              status: 'WAVE_BYE',
              shortLabel: 'RINK BYE',
              resolvedRoundLabel: 'RINK BYE',
              isWaveBye: true,
              waveNumber: w + 1,
              totalStageWaves: wavesCount
            };
          }
          rowCursor++;
        }
      }
    });

    return { teamRoundStatus, roundNames, totalScorecardRounds };
  }

  let extraWaveRows = 0;
  Object.values(stagesByKey).forEach(st => {
    extraWaveRows += Math.max(0, (st.wavesCount || 1) - 1);
  });

  const extraFinalRounds = isWinningLoserFinal ? (keepBothLivesInFinal ? 2 : 1) : 0;
  const totalScorecardRounds = baseBracketRounds + losersRoundsCount + extraFinalRounds + extraWaveRows;

  const roundNames = [];
  for (let r = 1; r <= totalScorecardRounds; r++) {
    roundNames.push(r === 1 ? getWinnersRoundName(1) : `${r}`);
  }

  safeTeams.forEach(t => {
    const storeKeyPrefix = `${scorePrefix}${t.label}`;
    const teamStore = matchResultStore[storeKeyPrefix] || {};
    const sIdx = seedSlotIdxByLabel.get(t.label) ?? 0;

    let bracketState = 'WINNERS';
    let winnersRound = 1;
    let losersRound = 0;
    let losersMatchIdx = 0;
    let hadLossBeforeFinal = false;
    let rowCursor = 1;

    while (rowCursor <= totalScorecardRounds) {
      if (bracketState === 'DONE') {
        teamRoundStatus[t.label][rowCursor] = {
          resolvedRoundLabel: '--',
          isWaveBye: false
        };
        rowCursor++;
        continue;
      }

      let stageKey = 'GF';
      let roundLabel = 'Grand Final';
      let matchId = '';
      let isAutoBye = false;

      if (bracketState === 'WINNERS') {
        stageKey = winnersRound === 1 ? 'W_1' : `S_${winnersRound}`;
        roundLabel = getWinnersRoundName(winnersRound);
        const mIdx = Math.floor(sIdx / (2 ** winnersRound));
        const wm = winnersRounds[winnersRound - 1]?.matches?.[mIdx];
        matchId = wm ? wm.matchId : `R${winnersRound}-M${mIdx + 1}`;
        isAutoBye = !!(winnersRound === 1 && wm && wm.isByeMatch);
      } else if (bracketState === 'LOSERS') {
        stageKey = losersRound < baseBracketRounds ? `S_${losersRound + 1}` : `L_${losersRound}`;
        roundLabel = getLosersRoundName(losersRound);
        const lm = losersRounds[losersRound - 1]?.matches?.[losersMatchIdx];
        matchId = lm ? lm.matchId : `LB-R${losersRound}-M${losersMatchIdx + 1}`;
        isAutoBye = false;
      } else if (bracketState === 'GRAND_FINAL') {
        stageKey = 'GF';
        roundLabel = 'Grand Final';
        matchId = 'WIN-LOSER-FINAL';
      } else if (bracketState === 'GRAND_FINAL_REPLAY') {
        stageKey = 'GFR';
        roundLabel = 'If 1st Loss Final';
        matchId = 'WIN-LOSER-RESET';
      }

      const stage = stagesByKey[stageKey] || { wavesCount: 1, matchWaveById: {} };
      const wavesCount = stage.wavesCount || 1;
      const matchInfo = !isAutoBye && matchId ? matchScheduleById[matchId] : null;
      const teamWaveIdx = (isAutoBye || stage.matchWaveById[matchId] === undefined) ? 0 : stage.matchWaveById[matchId];

      let playRow = rowCursor;
      for (let w = 0; w < wavesCount && rowCursor <= totalScorecardRounds; w++) {
        if (w === teamWaveIdx) {
          playRow = rowCursor;
          teamRoundStatus[t.label][playRow] = {
            status: isAutoBye ? 'BYE' : matchId,
            shortLabel: roundLabel,
            resolvedRoundLabel: roundLabel,
            isWaveBye: false,
            waveNumber: wavesCount > 1 ? (w + 1) : null,
            totalStageWaves: wavesCount,
            green: matchInfo ? matchInfo.green : null,
            rink: matchInfo ? matchInfo.rink : null
          };
        } else {
          teamRoundStatus[t.label][rowCursor] = {
            status: 'WAVE_BYE',
            shortLabel: 'RINK BYE',
            resolvedRoundLabel: 'RINK BYE',
            isWaveBye: true,
            waveNumber: w + 1,
            totalStageWaves: wavesCount
          };
        }
        rowCursor++;
      }

      const outcome = (teamStore[playRow] && teamStore[playRow].outcome) || '';

      if (outcome === 'W' || isAutoBye) {
        if (bracketState === 'WINNERS') {
          if (winnersRound < baseBracketRounds) winnersRound += 1;
          else if (isWinningLoserFinal) bracketState = 'GRAND_FINAL';
          else bracketState = 'DONE';
        } else if (bracketState === 'LOSERS') {
          if (losersRound < losersRoundsCount) {
            const nextLr = losersRound + 1;
            if (nextLr % 2 === 0) {
              if (losersRound === 1 && r1FeedTargets.length > losersMatchIdx) {
                losersMatchIdx = r1FeedTargets[losersMatchIdx] ?? losersMatchIdx;
              }
            } else {
              losersMatchIdx = Math.floor(losersMatchIdx / 2);
            }
            losersRound = nextLr;
          } else if (isWinningLoserFinal) {
            bracketState = 'GRAND_FINAL';
          } else {
            bracketState = 'DONE';
          }
        } else if (bracketState === 'GRAND_FINAL') {
          if (hadLossBeforeFinal && keepBothLivesInFinal) bracketState = 'GRAND_FINAL_REPLAY';
          else bracketState = 'DONE';
        } else if (bracketState === 'GRAND_FINAL_REPLAY') {
          bracketState = 'DONE';
        }
      } else if (outcome === 'L') {
        if (bracketState === 'WINNERS') {
          hadLossBeforeFinal = true;
          bracketState = 'LOSERS';
          const wMatchIdx = Math.floor(sIdx / (2 ** winnersRound));
          if (winnersRound === 1) {
            const w1Matches = winnersRounds[0]?.matches || [];
            if (realW1MatchIds.length > 0 && realW1MatchIds.length < w1Matches.length) {
              const realIdx = Math.max(0, realW1MatchIds.indexOf(`R1-M${wMatchIdx + 1}`));
              losersMatchIdx = Math.floor(realIdx / 2);
            } else {
              losersMatchIdx = Math.floor(wMatchIdx / 2);
            }
            losersRound = 1;
          } else {
            losersRound = Math.min(losersRoundsCount, 2 * (winnersRound - 1));
            const targetRoundMatches = (losersRounds[losersRound - 1] && losersRounds[losersRound - 1].matches) || [];
            losersMatchIdx = Math.max(0, Math.min(targetRoundMatches.length - 1, targetRoundMatches.length - 1 - wMatchIdx));
          }
        } else if (bracketState === 'GRAND_FINAL') {
          if (!hadLossBeforeFinal && keepBothLivesInFinal) {
            hadLossBeforeFinal = true;
            bracketState = 'GRAND_FINAL_REPLAY';
          } else {
            bracketState = 'DONE';
          }
        } else if (bracketState === 'LOSERS' || bracketState === 'GRAND_FINAL_REPLAY') {
          bracketState = 'DONE';
        }
      } else {
        break;
      }
    }
  });

  return { teamRoundStatus, roundNames, totalScorecardRounds };
}

export function calculateKnockoutTeamDistribution() {
  if (isCurrentDrawUnresolved || !currentDrawResolution || !currentDrawResolution.solution) {
    return { teams: [], totalTeamBowls: 0, targetTeamSize: 3 };
  }

  const format = FORMAT_SPECS[state.selectedFormat] || FORMAT_SPECS.threeBowlTriples;
  const targetTeamSize = format.targetTeamSize;
  const totalTeamBowls = targetTeamSize * format.bowlsPerPlayer;
  const teams = currentDrawResolution.solution.teams.map(t => ({
    ...t,
    bowls: t.isBye ? 0 : totalTeamBowls
  }));

  return { teams, totalTeamBowls, targetTeamSize };
}

export function getMatchScoreRecord(matchId) {
  return modeScorecardStore[matchId] || { scoreA: '', scoreB: '', winner: '' };
}



export function getTeamSectionStats(teamLabel, sectionGames) {
  const storeKeyPrefix = `SEC_SC_${teamLabel}`;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let endsWon = 0;
  let ptsFor = 0;
  let ptsAgainst = 0;
  let hasAnyResult = false;

  let winPoints = 3;
  let drawPoints = 1;
  if (state.selectedMatchPoints === '4_2') {
    winPoints = 4;
    drawPoints = 2;
  } else if (state.selectedMatchPoints === '2_1') {
    winPoints = 2;
    drawPoints = 1;
  }

  (sectionGames || []).forEach((g, idx) => {
    if (g && g.isWaveBye) return;
    const matchNum = idx + 1;
    const isByeGame = !!(g && g.isBye);
    const stored = (matchResultStore[storeKeyPrefix] && matchResultStore[storeKeyPrefix][matchNum]) || {};
    const outcome = isByeGame ? 'W' : (stored.outcome || '');
    const endsVal = isByeGame ? 0 : (stored.ends !== '' && stored.ends !== undefined ? (parseInt(stored.ends, 10) || 0) : 0);
    const forVal = isByeGame ? 0 : (stored.ptsFor !== '' && stored.ptsFor !== undefined ? (parseInt(stored.ptsFor, 10) || 0) : 0);
    const agstVal = isByeGame ? 0 : (stored.ptsAgainst !== '' && stored.ptsAgainst !== undefined ? (parseInt(stored.ptsAgainst, 10) || 0) : 0);

    if (outcome || (!isByeGame && (stored.ends || stored.ptsFor || stored.ptsAgainst))) {
      hasAnyResult = true;
    }
    if (outcome === 'W') wins += 1;
    else if (outcome === 'D') draws += 1;
    else if (outcome === 'L') losses += 1;

    endsWon += endsVal;
    ptsFor += forVal;
    ptsAgainst += agstVal;
  });

  const matchPoints = (wins * winPoints) + (draws * drawPoints);
  const ptsDiff = ptsFor - ptsAgainst;

  return {
    teamLabel,
    wins,
    draws,
    losses,
    matchPoints,
    endsWon,
    ptsFor,
    ptsAgainst,
    ptsDiff,
    hasAnyResult
  };
}

export function getSectionPlayStandingsBySection() {
  const { rawSections, largestSectionCount } = getSectionPlayGroups();
  const { teamScheduleMap } = generateSectionPlayScheduleData();
  const order = getActiveTieBreakOrder();
  const hasHeadToHeadPriority = order.includes('head_to_head_winner');

  function getHeadToHeadPointsBetween(labelA, labelB) {
    const gamesA = (teamScheduleMap[labelA] && teamScheduleMap[labelA].games) || [];
    let ptsA = 0;
    let ptsB = 0;
    let playedCount = 0;

    let winPoints = 3;
    let drawPoints = 1;
    if (state.selectedMatchPoints === '4_2') {
      winPoints = 4;
      drawPoints = 2;
    } else if (state.selectedMatchPoints === '2_1') {
      winPoints = 2;
      drawPoints = 1;
    }

    gamesA.forEach((g, idx) => {
      if (!g || g.isBye || g.isWaveBye || g.opponent !== labelB) return;
      const mNum = idx + 1;
      const recA = (matchResultStore[`SEC_SC_${labelA}`] && matchResultStore[`SEC_SC_${labelA}`][mNum]) || {};
      const recB = (matchResultStore[`SEC_SC_${labelB}`] && matchResultStore[`SEC_SC_${labelB}`][mNum]) || {};
      if (recA.outcome === 'W') ptsA += winPoints;
      else if (recA.outcome === 'D') ptsA += drawPoints;
      if (recB.outcome === 'W') ptsB += winPoints;
      else if (recB.outcome === 'D') ptsB += drawPoints;
      playedCount += 1;
    });

    return { playedCount, ptsA, ptsB };
  }

  return rawSections.map((sec) => {
    const sectionSizeForThisSec = sec.teams.length;
    const isLargerSection = sectionSizeForThisSec > largestSectionCount || (rawSections.some(r => r.teams.length < sectionSizeForThisSec));
    const entries = sec.teams.map((t) => {
      const games = (teamScheduleMap[t.label] && teamScheduleMap[t.label].games) || [];
      const stats = getTeamSectionStats(t.label, games);
      return {
        team: t,
        sectionLetter: sec.sectionLetter,
        sectionSize: sectionSizeForThisSec,
        isLargerSection,
        stats
      };
    });

    entries.sort((a, b) => {
      for (const criterion of order) {
        if (criterion === 'game_points') {
          if (b.stats.matchPoints !== a.stats.matchPoints) return b.stats.matchPoints - a.stats.matchPoints;
          if (b.stats.wins !== a.stats.wins) return b.stats.wins - a.stats.wins;
        } else if (criterion === 'points_differential') {
          if (b.stats.ptsDiff !== a.stats.ptsDiff) return b.stats.ptsDiff - a.stats.ptsDiff;
        } else if (criterion === 'larger_section_bias') {
          if (b.sectionSize !== a.sectionSize) return b.sectionSize - a.sectionSize;
        } else if (criterion === 'head_to_head_winner' && hasHeadToHeadPriority) {
          const h2h = getHeadToHeadPointsBetween(a.team.label, b.team.label);
          if (h2h.playedCount > 0 && h2h.ptsA !== h2h.ptsB) {
            return h2h.ptsB - h2h.ptsA;
          }
        } else if (criterion === 'winning_ends') {
          if (b.stats.endsWon !== a.stats.endsWon) return b.stats.endsWon - a.stats.endsWon;
        } else if (criterion === 'points_for') {
          if (b.stats.ptsFor !== a.stats.ptsFor) return b.stats.ptsFor - a.stats.ptsFor;
        } else if (criterion === 'one_end_play_off') {
          const playoffKey = `${sec.sectionLetter}:${a.team.label}|${b.team.label}`;
          const reverseKey = `${sec.sectionLetter}:${b.team.label}|${a.team.label}`;
          const pData = tieBreakPlayoffStore[playoffKey] || tieBreakPlayoffStore[reverseKey];
          if (pData && pData.winnerLabel) {
            if (pData.winnerLabel === a.team.label) return -1;
            if (pData.winnerLabel === b.team.label) return 1;
          }
        }
      }
      return a.team.label.localeCompare(b.team.label, undefined, { numeric: true });
    });

    return {
      sectionLetter: sec.sectionLetter,
      sectionSize: sectionSizeForThisSec,
      rankedTeams: entries
    };
  });
}

export function getResolvedSectionQualifyingAllocations() {
  const { teams, numSections } = getSectionPlayGroups();
  const sectionSize = resolveEffectiveSectionSize(teams.length);
  const qualMap = { top1: 1, top2: 2, top3: 3, top4: 4 };
  const qualCount = Math.min(sectionSize, qualMap[state.selectedSectionQualifying] || 2);
  const { targetTotalSpots, perSectionSpots } = calculateAdjustedSectionQualifyingSpots(teams.length, numSections, qualCount);

  const sectionsStandings = getSectionPlayStandingsBySection();
  const order = getActiveTieBreakOrder();
  const hasOneEndPlayOffEnabled = order.includes('one_end_play_off');
  const { teamScheduleMap } = generateSectionPlayScheduleData();
  const sectionEffectiveEntries = [];
  const unresolvedTies = [];
  const allQualifiers = [];
  const allNonQualifiers = [];
  let allSectionsHaveResults = sectionsStandings.length > 0;
  let allNonByeMatchesCompleted = sectionsStandings.length > 0;

  sectionsStandings.forEach((sec, sIdx) => {
    const spots = perSectionSpots[sIdx] || 0;
    const ranked = [...sec.rankedTeams];
    const secHasResult = ranked.some(r => r.stats.hasAnyResult);
    if (!secHasResult) allSectionsHaveResults = false;

    ranked.forEach((entry) => {
      const games = (teamScheduleMap[entry.team.label] && teamScheduleMap[entry.team.label].games) || [];
      const storeKeyPrefix = `SEC_SC_${entry.team.label}`;
      games.forEach((g, idx) => {
        if (!g || g.isBye || g.isWaveBye) return;
        const matchNum = idx + 1;
        const stored = (matchResultStore[storeKeyPrefix] && matchResultStore[storeKeyPrefix][matchNum]) || {};
        const hasOutcome = !!(stored.outcome && String(stored.outcome).trim() !== '');
        if (!hasOutcome) {
          allNonByeMatchesCompleted = false;
        }
      });
    });

    if (spots > 0 && ranked.length > spots && secHasResult && allNonByeMatchesCompleted && hasOneEndPlayOffEnabled) {
      const cutIdx = spots - 1;
      const boundaryEntry = ranked[cutIdx];
      const tiedGroup = ranked.filter(entry =>
        entry.stats.matchPoints === boundaryEntry.stats.matchPoints &&
        entry.stats.ptsDiff === boundaryEntry.stats.ptsDiff &&
        entry.stats.endsWon === boundaryEntry.stats.endsWon &&
        entry.stats.ptsFor === boundaryEntry.stats.ptsFor
      );

      if (tiedGroup.length > 1) {
        const firstTiedIdx = ranked.findIndex(e => e.team.label === tiedGroup[0].team.label);
        const lastTiedIdx = ranked.map(e => e.team.label).lastIndexOf(tiedGroup[tiedGroup.length - 1].team.label);
        const spotsAvailableInTiedRange = Math.max(0, spots - firstTiedIdx);

        if (spotsAvailableInTiedRange < tiedGroup.length) {
          const tiedLabels = tiedGroup.map(g => g.team.label);
          const playoffId = `SEC_${sec.sectionLetter}_SPOT_${spots}_${tiedLabels.join('_VS_')}`;
          const savedPlayoff = tieBreakPlayoffStore[playoffId] || {};

          const winCounts = {};
          tiedLabels.forEach(lbl => { winCounts[lbl] = 0; });
          if (Array.isArray(savedPlayoff.results)) {
            savedPlayoff.results.forEach(r => {
              if (r && r.winnerLabel && winCounts[r.winnerLabel] !== undefined) {
                winCounts[r.winnerLabel] += 1;
              }
            });
          }

          const playoffResolved = Object.values(winCounts).some(w => w >= 1);

          if (!playoffResolved) {
            unresolvedTies.push({
              playoffId,
              sectionLetter: sec.sectionLetter,
              spotsNeeded: spotsAvailableInTiedRange,
              tiedEntries: tiedGroup,
              savedPlayoff
            });
            for (let k = firstTiedIdx; k <= lastTiedIdx; k++) {
              ranked[k] = { ...ranked[k], pendingPlayoffTie: true, isQualified: false };
            }
          } else {
            const sortedTied = [...tiedGroup].sort((x, y) => {
              const wx = winCounts[x.team.label] || 0;
              const wy = winCounts[y.team.label] || 0;
              if (wy !== wx) return wy - wx;
              return x.team.label.localeCompare(y.team.label, undefined, { numeric: true });
            });
            for (let offset = 0; offset < tiedGroup.length; offset++) {
              ranked[firstTiedIdx + offset] = sortedTied[offset];
            }
          }
        }
      }
    }

    sectionEffectiveEntries.push(ranked);

    ranked.forEach((entry, rIdx) => {
      const qualifies = allSectionsHaveResults && allNonByeMatchesCompleted && !entry.pendingPlayoffTie && rIdx < spots;
      if (qualifies) {
        allQualifiers.push({ ...entry, sectionRank: rIdx + 1 });
      } else {
        allNonQualifiers.push({ ...entry, sectionRank: rIdx + 1 });
      }
    });
  });

  const qualificationDetermined = allSectionsHaveResults && allNonByeMatchesCompleted && unresolvedTies.length === 0;

  return {
    targetTotalSpots,
    perSectionSpots,
    sectionsStandings,
    sectionEffectiveEntries,
    unresolvedTies,
    allQualifiers,
    allNonQualifiers,
    qualificationDetermined,
    allNonByeMatchesCompleted
  };
}

export function computeTieBreakSignature(unresolvedTies) {
  if (!unresolvedTies || unresolvedTies.length === 0) return '';
  return unresolvedTies
    .map(t => `${t.sectionLetter}:${t.tiedEntries.map(e => e.team.label).join(',')}:${t.spotsNeeded}`)
    .join('|');
}

export function getSeededBracketTeams(qualifiers) {
  const list = Array.isArray(qualifiers) ? [...qualifiers] : [];
  if (state.selectedSectionBracketTransition !== 'seeded') {
    return list.map(q => q.team);
  }
  const seeded = [];
  let left = 0;
  let right = list.length - 1;
  while (left <= right) {
    if (left === right) {
      seeded.push(list[left].team);
    } else {
      seeded.push(list[left].team);
      seeded.push(list[right].team);
    }
    left++;
    right--;
  }
  return seeded;
}

export function buildPendingSectionQualifierPlaceholders(sectionsStandings, perSectionSpots, targetTotalSpots = 0) {
  const placeholders = [];
  (sectionsStandings || []).forEach((sec, sIdx) => {
    const spots = (perSectionSpots && perSectionSpots[sIdx]) || 0;
    for (let rank = 1; rank <= spots; rank++) {
      const label = `Section ${sec.sectionLetter} #${rank}`;
      placeholders.push({
        team: {
          label,
          placeholderLabel: `TBD • ${label}`,
          isPlaceholder: true
        },
        sectionLetter: sec.sectionLetter,
        sectionRank: rank
      });
    }
  });

  if (placeholders.length === 0 && targetTotalSpots > 0) {
    for (let idx = 0; idx < targetTotalSpots; idx++) {
      const label = `Qualifier ${idx + 1}`;
      placeholders.push({
        team: {
          label,
          placeholderLabel: `TBD • ${label}`,
          isPlaceholder: true
        },
        sectionRank: idx + 1
      });
    }
  }

  return placeholders;
}

export function isBracketRealTeam(team) {
  return Boolean(team && !team.isBye && !team.isPlaceholder);
}

export function isBracketByeSlot(team) {
  return Boolean(team && team.isBye === true);
}

export function resolveBracketAdvancingTeam(teamA, teamB, scoreRec) {
  const rec = scoreRec || { winner: '' };
  const realA = isBracketRealTeam(teamA);
  const realB = isBracketRealTeam(teamB);

  if (realA && realB) {
    if (rec.winner === 'A') return teamA;
    if (rec.winner === 'B') return teamB;
    return null;
  }

  if (realA && isBracketByeSlot(teamB)) return teamA;
  if (realB && isBracketByeSlot(teamA)) return teamB;
  if (isBracketByeSlot(teamA) && isBracketByeSlot(teamB)) {
    return { label: 'BYE', isBye: true };
  }

  return null;
}

export function resolveBracketLosingTeam(teamA, teamB, scoreRec) {
  const rec = scoreRec || { winner: '' };
  if (isBracketRealTeam(teamA) && isBracketRealTeam(teamB)) {
    if (rec.winner === 'A') return teamB;
    if (rec.winner === 'B') return teamA;
  }
  return null;
}

export function computeUpdatedBracketMatchResult(currentRecord, side, outcome, options = {}) {
  const rec = currentRecord || { scoreA: '', scoreB: '', winner: '' };
  const hasRealA = options.hasRealA !== false;
  const hasRealB = options.hasRealB !== false;
  const isByeMatch = options.isByeMatch === true;

  if (isByeMatch) {
    if (hasRealA && !hasRealB) return { ...rec, winner: 'A' };
    if (hasRealB && !hasRealA) return { ...rec, winner: 'B' };
    return { ...rec, winner: '' };
  }

  if (!hasRealA || !hasRealB) {
    return { ...rec, winner: '' };
  }

  const normalizedOutcome = String(outcome || '').toUpperCase();
  if (normalizedOutcome !== 'W' && normalizedOutcome !== 'L') {
    return { ...rec };
  }

  let targetWinner = '';
  if (side === 'A') {
    targetWinner = normalizedOutcome === 'W' ? 'A' : 'B';
  } else if (side === 'B') {
    targetWinner = normalizedOutcome === 'W' ? 'B' : 'A';
  }

  const allowToggle = options.toggle !== false;
  const nextWinner = (allowToggle && rec.winner === targetWinner) ? '' : targetWinner;
  return {
    ...rec,
    winner: nextWinner
  };
}

export function computeEqualizedMatchCardHeights(roundCardHeights, hasWinnerColumn = false) {
  if (!Array.isArray(roundCardHeights) || roundCardHeights.length === 0) return [];
  const matchRoundCount = (hasWinnerColumn && roundCardHeights.length >= 2)
    ? roundCardHeights.length - 1
    : roundCardHeights.length;

  let maxH = 0;
  for (let r = 0; r < matchRoundCount; r++) {
    const row = roundCardHeights[r] || [];
    for (let m = 0; m < row.length; m++) {
      if ((row[m] || 0) > maxH) {
        maxH = row[m];
      }
    }
  }

  return roundCardHeights.map((row, r) => {
    if (hasWinnerColumn && r === roundCardHeights.length - 1) {
      return [...row];
    }
    return row.map(() => maxH || 64);
  });
}

export function computeKnockoutBracketLayout(roundCardHeights, cardWidth, options = {}) {
  const totalRounds = Array.isArray(roundCardHeights) ? roundCardHeights.length : 0;
  if (totalRounds === 0 || cardWidth <= 0) {
    return {
      cardTops: [],
      cardBottoms: [],
      cardCenters: [],
      colLefts: [],
      colTucked: [],
      headerWidth: 0,
      headerLefts: [],
      headerRows: [],
      headerZoneHeight: 0,
      totalCardsHeight: 0,
      stageWidth: 0,
      stageHeight: 0,
      connectors: []
    };
  }

  const r1Gap = options.r1Gap ?? 4;
  const colGap = options.colGap ?? 16;
  const minVertClearance = options.minVertClearance ?? 3;
  const minPrev2Gap = options.minPrev2Gap ?? 4;
  const headerRowHeight = options.headerRowHeight ?? 22;
  const hasWinnerColumn = Boolean(options.hasWinnerColumn && totalRounds >= 2);
  const matchRoundCount = hasWinnerColumn ? totalRounds - 1 : totalRounds;

  const cardTops = [];
  const cardBottoms = [];
  const cardCenters = [];

  const r0Heights = roundCardHeights[0] || [];
  const r1Heights = roundCardHeights[1] || [];
  const hasCompactedR1 = totalRounds >= 2 && r1Heights.length > r0Heights.length && r0Heights.length > 0;
  let maxBottom = 0;

  if (hasCompactedR1) {
    cardTops[1] = [];
    cardBottoms[1] = [];
    cardCenters[1] = [];
    let cursorY = 0;
    for (let m = 0; m < r1Heights.length; m++) {
      const h = r1Heights[m] || 64;
      cardTops[1][m] = cursorY;
      cardBottoms[1][m] = cursorY + h;
      cardCenters[1][m] = cursorY + h / 2;
      cursorY += h + r1Gap;
    }
    maxBottom = Math.max(0, cursorY - r1Gap);

    const targets = Array.isArray(options.r1FeedTargets) && options.r1FeedTargets.length === r0Heights.length
      ? options.r1FeedTargets
      : Array.from({ length: r0Heights.length }, (_, idx) => idx);

    cardTops[0] = [];
    cardBottoms[0] = [];
    cardCenters[0] = [];
    for (let m = 0; m < r0Heights.length; m++) {
      const h = r0Heights[m] || 64;
      const targetIdx = Math.min(r1Heights.length - 1, Math.max(0, targets[m] ?? m));
      let top = (cardCenters[1][targetIdx] ?? 0) - h / 2;
      if (m > 0) {
        const minTop = cardBottoms[0][m - 1] + r1Gap;
        if (top < minTop) top = minTop;
      }
      cardTops[0][m] = top;
      cardBottoms[0][m] = top + h;
      cardCenters[0][m] = top + h / 2;
      maxBottom = Math.max(maxBottom, top + h);
    }
  } else {
    cardTops[0] = [];
    cardBottoms[0] = [];
    cardCenters[0] = [];

    let cursorY = 0;
    for (let m = 0; m < r0Heights.length; m++) {
      const h = r0Heights[m] || 64;
      cardTops[0][m] = cursorY;
      cardBottoms[0][m] = cursorY + h;
      cardCenters[0][m] = cursorY + h / 2;
      cursorY += h + r1Gap;
    }
    maxBottom = Math.max(0, cursorY - r1Gap);
  }

  for (let rIdx = hasCompactedR1 ? 2 : 1; rIdx < totalRounds; rIdx++) {
    const prevHeights = roundCardHeights[rIdx - 1] || [];
    const heights = roundCardHeights[rIdx] || [];
    const isOneToOne = heights.length === prevHeights.length;
    cardTops[rIdx] = [];
    cardBottoms[rIdx] = [];
    cardCenters[rIdx] = [];

    for (let m = 0; m < heights.length; m++) {
      const h = heights[m] || 64;
      let desiredCenter = 0;
      if (isOneToOne) {
        desiredCenter = cardCenters[rIdx - 1][m] ?? 0;
      } else {
        const upperCenter = cardCenters[rIdx - 1][m * 2] ?? 0;
        const lowerCenter = cardCenters[rIdx - 1][m * 2 + 1] ?? upperCenter;
        desiredCenter = (upperCenter + lowerCenter) / 2;
      }
      let top = desiredCenter - h / 2;
      if (m > 0) {
        const minTop = cardBottoms[rIdx][m - 1] + 4;
        if (top < minTop) top = minTop;
      }
      cardTops[rIdx][m] = top;
      cardBottoms[rIdx][m] = top + h;
      cardCenters[rIdx][m] = top + h / 2;
      maxBottom = Math.max(maxBottom, top + h);
    }
  }

  const colLefts = [0];
  const colTucked = [false];

  for (let rIdx = 1; rIdx < totalRounds; rIdx++) {
    const roundNum = rIdx + 1;
    const isWinnerCol = hasWinnerColumn && rIdx === totalRounds - 1;
    const prevMatchCount = (roundCardHeights[rIdx - 1] || []).length;
    const matchCount = (roundCardHeights[rIdx] || []).length;
    const isHalving = matchCount < prevMatchCount;
    const isEligibleRound = !isWinnerCol && isHalving && (options.allowAllHalvingTuck ? rIdx >= 1 : (roundNum >= matchRoundCount - 2));

    let allCardsFitVertically = matchCount > 0 && isEligibleRound;
    if (allCardsFitVertically) {
      for (let m = 0; m < matchCount; m++) {
        const upperBottom = cardBottoms[rIdx - 1][m * 2];
        const lowerTop = cardTops[rIdx - 1][m * 2 + 1];
        const myTop = cardTops[rIdx][m];
        const myBottom = cardBottoms[rIdx][m];
        if (
          upperBottom === undefined ||
          lowerTop === undefined ||
          myTop < upperBottom + minVertClearance ||
          myBottom > lowerTop - minVertClearance
        ) {
          allCardsFitVertically = false;
          break;
        }
      }
    }

    let tuckedLeft = colLefts[rIdx - 1] + Math.round(cardWidth / 2);
    if (rIdx >= 2) {
      tuckedLeft = Math.max(tuckedLeft, colLefts[rIdx - 2] + cardWidth + minPrev2Gap);
    }

    if (isEligibleRound && allCardsFitVertically && tuckedLeft < colLefts[rIdx - 1] + cardWidth - 8) {
      colLefts[rIdx] = tuckedLeft;
      colTucked[rIdx] = true;
    } else {
      colLefts[rIdx] = colLefts[rIdx - 1] + cardWidth + colGap;
      colTucked[rIdx] = false;
    }
  }

  const headerWidth = Math.max(44, Math.floor(cardWidth / 2) - 4);
  const headerOffset = Math.round((cardWidth - headerWidth) / 2);
  const headerLefts = colLefts.map(cLeft => cLeft + headerOffset);
  const headerRows = [0];
  let row0Right = headerLefts[0] + headerWidth;
  let anyRow1 = false;
  for (let rIdx = 1; rIdx < totalRounds; rIdx++) {
    if (headerLefts[rIdx] >= row0Right + 2) {
      headerRows[rIdx] = 0;
      row0Right = headerLefts[rIdx] + headerWidth;
    } else {
      headerRows[rIdx] = 1;
      anyRow1 = true;
    }
  }

  const headerZoneHeight = anyRow1 ? (headerRowHeight * 2 + 10) : (headerRowHeight + 6);
  const stageWidth = colLefts[totalRounds - 1] + cardWidth;
  const stageHeight = headerZoneHeight + maxBottom;

  const connectors = [];
  for (let rIdx = 1; rIdx < totalRounds; rIdx++) {
    const prevMatchCount = (roundCardHeights[rIdx - 1] || []).length;
    const matchCount = (roundCardHeights[rIdx] || []).length;
    const isOneToOne = (matchCount === prevMatchCount);
    const fRight = colLefts[rIdx - 1] + cardWidth;
    const tLeft = colLefts[rIdx];
    const tRight = tLeft + cardWidth;
    const isTucked = colTucked[rIdx];

    if (rIdx === 1 && matchCount > prevMatchCount) {
      const targets = Array.isArray(options.r1FeedTargets) && options.r1FeedTargets.length === prevMatchCount
        ? options.r1FeedTargets
        : Array.from({ length: prevMatchCount }, (_, idx) => idx);
      const midX = Math.round((fRight + tLeft) / 2);
      for (let i = 0; i < prevMatchCount; i++) {
        const targetMatch = Math.min(matchCount - 1, Math.max(0, targets[i] ?? i));
        const fCenterY = Math.round(headerZoneHeight + cardCenters[0][i]);
        const tCenterY = Math.round(headerZoneHeight + cardCenters[1][targetMatch]);
        connectors.push({
          fromRound: 0,
          fromMatch: i,
          toRound: 1,
          toMatch: targetMatch,
          slotSide: 'A',
          x1: fRight,
          y1: fCenterY,
          x2: tLeft,
          y2: tCenterY,
          pathD: `M ${fRight} ${fCenterY} H ${midX} V ${tCenterY} H ${tLeft}`
        });
      }
      continue;
    }

    for (let m = 0; m < matchCount; m++) {
      const tTop = headerZoneHeight + cardTops[rIdx][m];
      const tBottom = headerZoneHeight + cardBottoms[rIdx][m];
      const tCenterY = Math.round(headerZoneHeight + cardCenters[rIdx][m]);

      if (isOneToOne) {
        const fCenterY = Math.round(headerZoneHeight + cardCenters[rIdx - 1][m]);
        const midX = Math.round((fRight + tLeft) / 2);
        connectors.push({
          fromRound: rIdx - 1,
          fromMatch: m,
          toRound: rIdx,
          toMatch: m,
          slotSide: 'A',
          x1: fRight,
          y1: fCenterY,
          x2: tLeft,
          y2: tCenterY,
          pathD: `M ${fRight} ${fCenterY} H ${midX} V ${tCenterY} H ${tLeft}`
        });
        continue;
      }

      const hasFeeder1 = m * 2 < prevMatchCount;
      const hasFeeder2 = m * 2 + 1 < prevMatchCount;
      const f1CenterY = hasFeeder1 ? Math.round(headerZoneHeight + cardCenters[rIdx - 1][m * 2]) : tCenterY;
      const f2CenterY = hasFeeder2 ? Math.round(headerZoneHeight + cardCenters[rIdx - 1][m * 2 + 1]) : tCenterY;

      if (isTucked && hasFeeder1 && hasFeeder2) {
        const attachX = Math.round((fRight + tRight) / 2);
        connectors.push({
          fromRound: rIdx - 1,
          fromMatch: m * 2,
          toRound: rIdx,
          toMatch: m,
          slotSide: 'A',
          x1: fRight,
          y1: f1CenterY,
          x2: attachX,
          y2: tTop,
          pathD: `M ${fRight} ${f1CenterY} H ${attachX} V ${tTop}`
        });
        connectors.push({
          fromRound: rIdx - 1,
          fromMatch: m * 2 + 1,
          toRound: rIdx,
          toMatch: m,
          slotSide: 'B',
          x1: fRight,
          y1: f2CenterY,
          x2: attachX,
          y2: tBottom,
          pathD: `M ${fRight} ${f2CenterY} H ${attachX} V ${tBottom}`
        });
      } else {
        const midX = Math.round((fRight + tLeft) / 2);
        if (hasFeeder1) {
          connectors.push({
            fromRound: rIdx - 1,
            fromMatch: m * 2,
            toRound: rIdx,
            toMatch: m,
            slotSide: 'A',
            x1: fRight,
            y1: f1CenterY,
            x2: tLeft,
            y2: tCenterY,
            pathD: `M ${fRight} ${f1CenterY} H ${midX} V ${tCenterY} H ${tLeft}`
          });
        }
        if (hasFeeder2) {
          connectors.push({
            fromRound: rIdx - 1,
            fromMatch: m * 2 + 1,
            toRound: rIdx,
            toMatch: m,
            slotSide: 'B',
            x1: fRight,
            y1: f2CenterY,
            x2: tLeft,
            y2: tCenterY,
            pathD: `M ${fRight} ${f2CenterY} H ${midX} V ${tCenterY} H ${tLeft}`
          });
        }
      }
    }
  }

  return {
    cardTops,
    cardBottoms,
    cardCenters,
    colLefts,
    colTucked,
    headerWidth,
    headerLefts,
    headerRows,
    headerZoneHeight,
    totalCardsHeight: maxBottom,
    stageWidth,
    stageHeight,
    connectors
  };
}

export function formatBracketTeamBowlersLabel(teamObj, fallbackTeamSize = 1) {
  const rawCount = (teamObj && typeof teamObj.playerCount === 'number' && teamObj.playerCount > 0)
    ? teamObj.playerCount
    : ((teamObj && teamObj.bowlDist && Array.isArray(teamObj.bowlDist.perPlayerBowls) && teamObj.bowlDist.perPlayerBowls.length > 0)
      ? teamObj.bowlDist.perPlayerBowls.length
      : Math.max(1, Number(fallbackTeamSize) || 1));
  return `${rawCount} Bowler${rawCount === 1 ? '' : 's'}`;
}

export function formatBracketSkipName(rawName) {
  const trimmed = String(rawName || '').trim();
  if (!trimmed) return '';
  return trimmed
    .toLowerCase()
    .split(/\s+/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function buildDoubleEliminationLosersRounds(winnersRounds, getScoreRecFn, isPlateDoubleLife = false) {
  const totalWinnersRounds = Array.isArray(winnersRounds) ? winnersRounds.length : 0;
  if (totalWinnersRounds < 2) {
    return { losersRounds: [], losersChampion: null, r1FeedTargets: [] };
  }

  const getScoreRec = typeof getScoreRecFn === 'function'
    ? getScoreRecFn
    : (() => ({ scoreA: '', scoreB: '', winner: '' }));

  const losersRoundsCount = 2 * (totalWinnersRounds - 1);
  const losersRounds = [];
  let r1FeedTargets = [];

  const getLosersRoundTitle = (lr) => {
    if (lr === losersRoundsCount) {
      return isPlateDoubleLife ? 'Plate Final' : 'Losers Final';
    }
    if (lr === losersRoundsCount - 1) {
      return isPlateDoubleLife ? 'Plate Semi' : 'Losers Semi';
    }
    return isPlateDoubleLife ? `Plate R${lr}` : `Losers R${lr}`;
  };

  for (let lr = 1; lr <= losersRoundsCount; lr++) {
    const roundMatches = [];

    if (lr === 1) {
      const w1Matches = (winnersRounds[0] && winnersRounds[0].matches) ? winnersRounds[0].matches : [];
      const realW1Matches = w1Matches.filter(m => m && !m.isByeMatch);
      const w2Count = (winnersRounds[1] && winnersRounds[1].matches)
        ? winnersRounds[1].matches.length
        : Math.floor(w1Matches.length / 2);

      if (realW1Matches.length > 0 && realW1Matches.length < w1Matches.length) {
        // Pair actual non-BYE Round 1 losers against each other so they get a real match in LB-R1
        const pairCount = Math.ceil(realW1Matches.length / 2);
        for (let m = 0; m < pairCount; m++) {
          const wmA = realW1Matches[m * 2];
          const wmB = realW1Matches[m * 2 + 1] || null;
          const matchId = `LB-R1-M${m + 1}`;
          const teamA = resolveBracketLosingTeam(wmA.teamA, wmA.teamB, getScoreRec(wmA.matchId));
          const teamB = wmB
            ? resolveBracketLosingTeam(wmB.teamA, wmB.teamB, getScoreRec(wmB.matchId))
            : { label: 'BYE', isBye: true };
          const isByeMatch = !wmB || isBracketByeSlot(teamA) || isBracketByeSlot(teamB);
          const winnerTeam = resolveBracketAdvancingTeam(teamA, teamB, getScoreRec(matchId));

          roundMatches.push({
            matchId,
            teamA,
            teamB,
            placeholderA: `Loser ${wmA.matchId}`,
            placeholderB: wmB ? `Loser ${wmB.matchId}` : 'BYE',
            isByeMatch,
            winnerTeam
          });
        }
        r1FeedTargets = Array.from({ length: pairCount }, (_, idx) => (
          pairCount >= w2Count ? idx : Math.floor((idx * w2Count) / pairCount)
        ));
      } else {
        const pairCount = Math.floor(w1Matches.length / 2);
        for (let m = 0; m < pairCount; m++) {
          const wmA = w1Matches[m * 2];
          const wmB = w1Matches[m * 2 + 1];
          const matchId = `LB-R1-M${m + 1}`;
          const teamA = wmA.isByeMatch
            ? { label: 'BYE', isBye: true }
            : resolveBracketLosingTeam(wmA.teamA, wmA.teamB, getScoreRec(wmA.matchId));
          const teamB = wmB.isByeMatch
            ? { label: 'BYE', isBye: true }
            : resolveBracketLosingTeam(wmB.teamA, wmB.teamB, getScoreRec(wmB.matchId));
          const isByeMatch = isBracketByeSlot(teamA) || isBracketByeSlot(teamB);
          const winnerTeam = resolveBracketAdvancingTeam(teamA, teamB, getScoreRec(matchId));

          roundMatches.push({
            matchId,
            teamA,
            teamB,
            placeholderA: wmA.isByeMatch ? 'BYE' : `Loser ${wmA.matchId}`,
            placeholderB: wmB.isByeMatch ? 'BYE' : `Loser ${wmB.matchId}`,
            isByeMatch,
            winnerTeam
          });
        }
        r1FeedTargets = Array.from({ length: pairCount }, (_, idx) => idx);
      }
    } else if (lr % 2 === 0) {
      const prevMatches = losersRounds[lr - 2].matches;
      const winnersRoundIdx = lr / 2;
      const wDropMatches = (winnersRounds[winnersRoundIdx] && winnersRounds[winnersRoundIdx].matches)
        ? winnersRounds[winnersRoundIdx].matches
        : [];
      const count = Math.max(prevMatches.length, wDropMatches.length);

      const prevFeederByTarget = new Map();
      if (lr === 2 && r1FeedTargets.length === prevMatches.length) {
        prevMatches.forEach((pm, idx) => {
          const targetIdx = Math.min(count - 1, Math.max(0, r1FeedTargets[idx] ?? idx));
          prevFeederByTarget.set(targetIdx, pm);
        });
      } else {
        prevMatches.forEach((pm, idx) => {
          prevFeederByTarget.set(idx, pm);
        });
      }

      for (let m = 0; m < count; m++) {
        const prevM = prevFeederByTarget.get(m) || null;
        const wIdx = count - 1 - m;
        const wMatch = wDropMatches[wIdx];
        const matchId = `LB-R${lr}-M${m + 1}`;

        const teamA = prevM ? prevM.winnerTeam : { label: 'BYE', isBye: true };
        const placeholderA = prevM ? `Winner ${prevM.matchId}` : 'BYE';
        let teamB = null;
        let placeholderB = 'BYE';
        if (wMatch) {
          teamB = wMatch.isByeMatch
            ? { label: 'BYE', isBye: true }
            : resolveBracketLosingTeam(wMatch.teamA, wMatch.teamB, getScoreRec(wMatch.matchId));
          placeholderB = wMatch.isByeMatch ? 'BYE' : `Loser ${wMatch.matchId}`;
        } else {
          teamB = { label: 'BYE', isBye: true };
        }

        const isByeMatch = isBracketByeSlot(teamA) || isBracketByeSlot(teamB);
        const winnerTeam = resolveBracketAdvancingTeam(teamA, teamB, getScoreRec(matchId));

        roundMatches.push({
          matchId,
          teamA,
          teamB,
          placeholderA,
          placeholderB,
          isByeMatch,
          winnerTeam
        });
      }
    } else {
      const prevMatches = losersRounds[lr - 2].matches;
      const pairCount = Math.floor(prevMatches.length / 2);
      for (let m = 0; m < pairCount; m++) {
        const pmA = prevMatches[m * 2];
        const pmB = prevMatches[m * 2 + 1];
        const matchId = `LB-R${lr}-M${m + 1}`;

        const teamA = pmA ? pmA.winnerTeam : null;
        const teamB = pmB ? pmB.winnerTeam : null;
        const isByeMatch = isBracketByeSlot(teamA) || isBracketByeSlot(teamB);
        const winnerTeam = resolveBracketAdvancingTeam(teamA, teamB, getScoreRec(matchId));

        roundMatches.push({
          matchId,
          teamA,
          teamB,
          placeholderA: pmA ? `Winner ${pmA.matchId}` : 'TBD',
          placeholderB: pmB ? `Winner ${pmB.matchId}` : 'TBD',
          isByeMatch,
          winnerTeam
        });
      }
    }

    losersRounds.push({
      roundNum: lr,
      title: getLosersRoundTitle(lr),
      matches: roundMatches
    });
  }

  const finalRound = losersRounds[losersRounds.length - 1];
  const losersChampion = (finalRound && finalRound.matches[0]) ? finalRound.matches[0].winnerTeam : null;
  return { losersRounds, losersChampion, r1FeedTargets };
}



