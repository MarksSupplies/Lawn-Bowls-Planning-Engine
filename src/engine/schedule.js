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
import { calculateEqualTeamBowlDistribution } from "./rules.js";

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
  return !!(gameInfo && gameInfo.isBye);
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
        pairings.push({ sectionLetter, teamA, teamB });
      }
    }
    rot.unshift(rot.pop());
  }
  return pairings;
}

export function generateSectionPlayScheduleData() {
  const {
    teams,
    paddedSections,
    numSections,
    largestSectionCount
  } = getSectionPlayGroups();

  if (teams.length === 0) {
    return { sections: [], teamScheduleMap: {} };
  }

  const availableRinkSlots = getAvailablePriorityRinkSlots();
  const totalRinksCount = Math.max(1, availableRinkSlots.length);

  const sections = [];
  const remainingMatchesBySection = [];
  const teamScheduleMap = {};
  const gamesScheduledCount = {};
  const teamRinkUsageHistory = {};
  const maxGamesPerTeam = Math.max(0, largestSectionCount - 1);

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
      }
    });

    sections.push({ sectionLetter, teams: paddedSectionTeams });
    remainingMatchesBySection.push(buildSectionRoundRobinPairings(paddedSectionTeams, sectionLetter));
  });

  let nextRinkPoolCursor = 0;

  for (let targetGameNum = 1; targetGameNum <= maxGamesPerTeam; targetGameNum++) {
    let safetyCounter = 0;
    while (safetyCounter < 500) {
      safetyCounter++;

      const anyTeamNeedsTargetGame = sections.some((sec, sIdx) =>
        remainingMatchesBySection[sIdx].length > 0 &&
        sec.teams.some(t => !t.isBye && gamesScheduledCount[t.label] < targetGameNum)
      );
      if (!anyTeamNeedsTargetGame) break;

      const waveMatches = [];
      const busyTeamsInWave = new Set();

      for (let sIdx = 0; sIdx < numSections; sIdx++) {
        if (waveMatches.length >= totalRinksCount) break;
        const remList = remainingMatchesBySection[sIdx];
        const matchIdx = remList.findIndex(m =>
          !busyTeamsInWave.has(m.teamA.label) &&
          !busyTeamsInWave.has(m.teamB.label) &&
          ((!m.teamA.isBye && gamesScheduledCount[m.teamA.label] < targetGameNum) ||
           (!m.teamB.isBye && gamesScheduledCount[m.teamB.label] < targetGameNum))
        );
        if (matchIdx !== -1) {
          const [chosenMatch] = remList.splice(matchIdx, 1);
          busyTeamsInWave.add(chosenMatch.teamA.label);
          busyTeamsInWave.add(chosenMatch.teamB.label);
          waveMatches.push(chosenMatch);
        }
      }

      while (waveMatches.length < totalRinksCount) {
        let addedInPass = false;
        for (let sIdx = 0; sIdx < numSections; sIdx++) {
          if (waveMatches.length >= totalRinksCount) break;
          const remList = remainingMatchesBySection[sIdx];
          const matchIdx = remList.findIndex(m =>
            !busyTeamsInWave.has(m.teamA.label) &&
            !busyTeamsInWave.has(m.teamB.label) &&
            ((!m.teamA.isBye && gamesScheduledCount[m.teamA.label] < targetGameNum) ||
             (!m.teamB.isBye && gamesScheduledCount[m.teamB.label] < targetGameNum))
          );
          if (matchIdx !== -1) {
            const [chosenMatch] = remList.splice(matchIdx, 1);
            busyTeamsInWave.add(chosenMatch.teamA.label);
            busyTeamsInWave.add(chosenMatch.teamB.label);
            waveMatches.push(chosenMatch);
            addedInPass = true;
          }
        }
        if (!addedInPass) break;
      }

      if (waveMatches.length === 0) break;

      const waveSlots = [];
      for (let i = 0; i < waveMatches.length; i++) {
        waveSlots.push(availableRinkSlots[(nextRinkPoolCursor + i) % totalRinksCount]);
      }
      nextRinkPoolCursor = (nextRinkPoolCursor + waveMatches.length) % totalRinksCount;

      const usedSlotIndices = new Set();

      const orderedMatchIndices = waveMatches
        .map((_, idx) => idx)
        .sort((idxA, idxB) => {
          const mA = waveMatches[idxA];
          const mB = waveMatches[idxB];
          const histA = (mA.teamA.isBye ? 0 : Object.keys(teamRinkUsageHistory[mA.teamA.label]).length) +
                        (mA.teamB.isBye ? 0 : Object.keys(teamRinkUsageHistory[mA.teamB.label]).length);
          const histB = (mB.teamA.isBye ? 0 : Object.keys(teamRinkUsageHistory[mB.teamA.label]).length) +
                        (mB.teamB.isBye ? 0 : Object.keys(teamRinkUsageHistory[mB.teamB.label]).length);
          if (histB !== histA) return histB - histA;
          return idxA - idxB;
        });

      const assignedSlotForMatch = new Array(waveMatches.length);

      orderedMatchIndices.forEach((mIdx) => {
        const match = waveMatches[mIdx];
        let bestSlotIdx = -1;
        let bestPenalty = Infinity;

        for (let slotIdx = 0; slotIdx < waveSlots.length; slotIdx++) {
          if (usedSlotIndices.has(slotIdx)) continue;
          const slot = waveSlots[slotIdx];
          const rinkKey = `G${slot.green}-R${slot.rink}`;
          const visitsA = match.teamA.isBye ? 0 : (teamRinkUsageHistory[match.teamA.label][rinkKey] || 0);
          const visitsB = match.teamB.isBye ? 0 : (teamRinkUsageHistory[match.teamB.label][rinkKey] || 0);
          const repeatPenalty = ((visitsA * visitsA) + (visitsB * visitsB)) * 100 + ((visitsA + visitsB) * 10);

          if (repeatPenalty < bestPenalty) {
            bestPenalty = repeatPenalty;
            bestSlotIdx = slotIdx;
          }
        }

        usedSlotIndices.add(bestSlotIdx);
        assignedSlotForMatch[mIdx] = waveSlots[bestSlotIdx];
      });

      waveMatches.forEach((match, mIdx) => {
        const isByeMatch = !!(match.teamA.isBye || match.teamB.isBye);
        const chosenSlot = assignedSlotForMatch[mIdx] || availableRinkSlots[0];
        const rinkKey = `G${chosenSlot.green}-R${chosenSlot.rink}`;

        if (!match.teamA.isBye) {
          if (!isByeMatch) {
            teamRinkUsageHistory[match.teamA.label][rinkKey] = (teamRinkUsageHistory[match.teamA.label][rinkKey] || 0) + 1;
          }
          gamesScheduledCount[match.teamA.label] += 1;
          teamScheduleMap[match.teamA.label].games.push({
            gameNum: gamesScheduledCount[match.teamA.label],
            green: isByeMatch ? '--' : chosenSlot.green,
            rink: isByeMatch ? '--' : chosenSlot.rink,
            opponent: match.teamB.isBye ? 'BYE' : match.teamB.label,
            isBye: match.teamB.isBye
          });
        }

        if (!match.teamB.isBye) {
          if (!isByeMatch) {
            teamRinkUsageHistory[match.teamB.label][rinkKey] = (teamRinkUsageHistory[match.teamB.label][rinkKey] || 0) + 1;
          }
          gamesScheduledCount[match.teamB.label] += 1;
          teamScheduleMap[match.teamB.label].games.push({
            gameNum: gamesScheduledCount[match.teamB.label],
            green: isByeMatch ? '--' : chosenSlot.green,
            rink: isByeMatch ? '--' : chosenSlot.rink,
            opponent: match.teamA.isBye ? 'BYE' : match.teamA.label,
            isBye: match.teamA.isBye
          });
        }
      });
    }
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

export function buildKnockoutBracketTeamScheduleMap(knockoutTeams, bracketSize, baseBracketRounds, lifeSys = 'singleLife') {
  const seedOrder = getBracketSeedingOrderForSize(bracketSize);
  const seededSlots = seedOrder.map(seedNum => {
    const teamIdx = seedNum - 1;
    return teamIdx < knockoutTeams.length ? knockoutTeams[teamIdx] : { label: 'BYE', isBye: true };
  });

  const isSingleLife = (lifeSys === 'singleLife');
  const isWinningLoserFinal = (lifeSys === 'doubleLife');
  const isPlateDoubleLife = (lifeSys === 'doubleLifePlate');
  const keepBothLivesInFinal = (state.selectedFinalLives !== 'resetToOneLife');

  const getWinnersRoundName = (r) => {
    if (r === baseBracketRounds) return isWinningLoserFinal ? 'Winners Final' : 'Grand Final';
    if (r === baseBracketRounds - 1) return 'Semi-Final';
    if (r === baseBracketRounds - 2) return 'Quarter-Final';
    return `Round ${r}`;
  };

  const losersRoundsCount = baseBracketRounds <= 1 ? 1 : 2 * (baseBracketRounds - 1);
  const getLosersRoundName = (lr) => {
    if (lr === losersRoundsCount) {
      return isPlateDoubleLife ? 'Plate Final' : 'Life #2 Final';
    }
    return `Elimination R${lr}`;
  };

  const extraFinalRounds = isWinningLoserFinal ? (keepBothLivesInFinal ? 2 : 1) : 0;
  const totalScorecardRounds = isSingleLife
    ? baseBracketRounds
    : (baseBracketRounds + losersRoundsCount + extraFinalRounds);

  const roundNames = [];
  for (let r = 1; r <= totalScorecardRounds; r++) {
    if (isSingleLife) {
      roundNames.push(getWinnersRoundName(r));
    } else {
      roundNames.push(r === 1 ? getWinnersRoundName(1) : `${r}`);
    }
  }

  const teamRoundStatus = {};
  knockoutTeams.forEach(t => {
    teamRoundStatus[t.label] = {};
  });

  let currentMatchCount = bracketSize / 2;
  for (let r = 0; r < baseBracketRounds; r++) {
    const roundNum = r + 1;
    const rName = getWinnersRoundName(roundNum);
    for (let m = 0; m < currentMatchCount; m++) {
      const matchId = `R${roundNum}-M${m + 1}`;
      if (r === 0) {
        const slotA = seededSlots[m * 2];
        const slotB = seededSlots[m * 2 + 1];
        if (!slotA.isBye && slotB.isBye) {
          teamRoundStatus[slotA.label][roundNum] = { status: 'BYE', shortLabel: rName, detail: `${rName} (${matchId} Auto-Advance)` };
        } else if (slotA.isBye && !slotB.isBye) {
          teamRoundStatus[slotB.label][roundNum] = { status: 'BYE', shortLabel: rName, detail: `${rName} (${matchId} Auto-Advance)` };
        } else if (!slotA.isBye && !slotB.isBye) {
          teamRoundStatus[slotA.label][roundNum] = { status: matchId, shortLabel: rName, detail: `${rName} vs ${slotB.label}` };
          teamRoundStatus[slotB.label][roundNum] = { status: matchId, shortLabel: rName, detail: `${rName} vs ${slotA.label}` };
        }
      }
    }
    currentMatchCount /= 2;
  }

  if (!isSingleLife) {
    knockoutTeams.forEach(t => {
      const storeKeyPrefix = `KO_SC_${t.label}`;
      const teamStore = matchResultStore[storeKeyPrefix] || {};

      let bracketState = 'WINNERS';
      let winnersRound = 1;
      let losersRound = 0;
      let hadLossBeforeFinal = false;

      for (let m = 1; m <= totalScorecardRounds; m++) {
        const existingInfo = teamRoundStatus[t.label][m] || {};
        let resolvedLabel = m === 1 ? getWinnersRoundName(1) : `${m}`;

        if (m === 1) resolvedLabel = getWinnersRoundName(1);
        else if (bracketState === 'WINNERS') resolvedLabel = getWinnersRoundName(winnersRound);
        else if (bracketState === 'LOSERS') resolvedLabel = getLosersRoundName(losersRound);
        else if (bracketState === 'GRAND_FINAL') resolvedLabel = 'Grand Final';
        else if (bracketState === 'GRAND_FINAL_REPLAY') resolvedLabel = 'If 1st Loss Final';
        else if (bracketState === 'DONE') resolvedLabel = '--';

        teamRoundStatus[t.label][m] = {
          ...existingInfo,
          resolvedRoundLabel: resolvedLabel
        };

        const outcome = (teamStore[m] && teamStore[m].outcome) || '';
        const isAutoBye = (m === 1 && existingInfo.status === 'BYE');

        if (bracketState === 'DONE') continue;

        if (outcome === 'W' || isAutoBye) {
          if (bracketState === 'WINNERS') {
            if (winnersRound < baseBracketRounds) winnersRound += 1;
            else if (isWinningLoserFinal) bracketState = 'GRAND_FINAL';
            else bracketState = 'DONE';
          } else if (bracketState === 'LOSERS') {
            if (losersRound < losersRoundsCount) losersRound += 1;
            else if (isWinningLoserFinal) bracketState = 'GRAND_FINAL';
            else bracketState = 'DONE';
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
            losersRound = winnersRound === 1 ? 1 : Math.min(losersRoundsCount, 2 * (winnersRound - 1));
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
  }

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
      if (!g || g.isBye || g.opponent !== labelB) return;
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
        if (!g || g.isBye) return;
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
  let maxBottom = Math.max(0, cursorY - r1Gap);

  for (let rIdx = 1; rIdx < totalRounds; rIdx++) {
    const heights = roundCardHeights[rIdx] || [];
    cardTops[rIdx] = [];
    cardBottoms[rIdx] = [];
    cardCenters[rIdx] = [];

    for (let m = 0; m < heights.length; m++) {
      const h = heights[m] || 64;
      const upperCenter = cardCenters[rIdx - 1][m * 2] ?? 0;
      const lowerCenter = cardCenters[rIdx - 1][m * 2 + 1] ?? upperCenter;
      const desiredCenter = (upperCenter + lowerCenter) / 2;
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
    const isEligibleRound = !isWinnerCol && (roundNum >= matchRoundCount - 2);
    const matchCount = (roundCardHeights[rIdx] || []).length;

    let allCardsFitVertically = matchCount > 0;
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
    const fRight = colLefts[rIdx - 1] + cardWidth;
    const tLeft = colLefts[rIdx];
    const tRight = tLeft + cardWidth;
    const isTucked = colTucked[rIdx];

    for (let m = 0; m < matchCount; m++) {
      const tTop = headerZoneHeight + cardTops[rIdx][m];
      const tBottom = headerZoneHeight + cardBottoms[rIdx][m];
      const tCenterY = Math.round(headerZoneHeight + cardCenters[rIdx][m]);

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


