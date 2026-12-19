import test from 'node:test';
import assert from 'node:assert/strict';
import {
  state,
  priorityGreens,
  MAX_ROSTER_NAME_LENGTH,
  sanitizeRosterEntryName,
  normalizeLoadedState,
  matchResultStore,
  setDrawResolutionState
} from '../state/store.js';
import {
  buildPendingSectionQualifierPlaceholders,
  getSeededBracketTeams,
  resolveBracketAdvancingTeam,
  resolveBracketLosingTeam,
  computeUpdatedBracketMatchResult,
  computeKnockoutBracketLayout,
  formatBracketTeamBowlersLabel,
  formatBracketSkipName,
  computeEqualizedMatchCardHeights,
  buildDoubleEliminationLosersRounds,
  generateSectionPlayScheduleData,
  getTeamSectionStats,
  computeKnockoutStageScheduleData,
  buildKnockoutBracketTeamScheduleMap
} from './schedule.js';
import {
  calculateKnockoutBracketByesCount,
  calculateRoundRobinMinRepeatOpponents,
  solveTeamRosterForFormatAndMode,
  resolveBestFitSelection,
  estimateKnockoutRinkUsage,
  estimateSectionKnockoutRinkUsage
} from './rules.js';

test('buildPendingSectionQualifierPlaceholders builds section-ordered TBD slots', () => {
  const sectionsStandings = [
    { sectionLetter: 'A', rankedTeams: [] },
    { sectionLetter: 'B', rankedTeams: [] }
  ];
  const placeholders = buildPendingSectionQualifierPlaceholders(sectionsStandings, [2, 2], 4);

  assert.equal(placeholders.length, 4);
  assert.deepEqual(
    placeholders.map(p => p.team.placeholderLabel),
    [
      'TBD • Section A #1',
      'TBD • Section A #2',
      'TBD • Section B #1',
      'TBD • Section B #2'
    ]
  );
  assert.ok(placeholders.every(p => p.team.isPlaceholder === true));
});

test('buildPendingSectionQualifierPlaceholders falls back to targetTotalSpots when standings are empty', () => {
  const placeholders = buildPendingSectionQualifierPlaceholders([], [], 4);
  assert.equal(placeholders.length, 4);
  assert.deepEqual(
    placeholders.map(p => p.team.placeholderLabel),
    [
      'TBD • Qualifier 1',
      'TBD • Qualifier 2',
      'TBD • Qualifier 3',
      'TBD • Qualifier 4'
    ]
  );
});

test('getSeededBracketTeams preserves order for random and interleaves ends for seeded', () => {
  const prevTransition = state.selectedSectionBracketTransition;
  try {
    const placeholders = buildPendingSectionQualifierPlaceholders(
      [{ sectionLetter: 'A' }, { sectionLetter: 'B' }],
      [2, 2],
      4
    );

    state.selectedSectionBracketTransition = 'random';
    const randomTeams = getSeededBracketTeams(placeholders);
    assert.deepEqual(
      randomTeams.map(t => t.label),
      ['Section A #1', 'Section A #2', 'Section B #1', 'Section B #2']
    );

    state.selectedSectionBracketTransition = 'seeded';
    const seededTeams = getSeededBracketTeams(placeholders);
    assert.deepEqual(
      seededTeams.map(t => t.label),
      ['Section A #1', 'Section B #2', 'Section A #2', 'Section B #1']
    );
  } finally {
    state.selectedSectionBracketTransition = prevTransition;
  }
});

test('resolveBracketAdvancingTeam only advances on explicit BYE or win against real opponent', () => {
  const teamA = { label: 'Team A' };
  const teamB = { label: 'Team B' };
  const bye = { label: 'BYE', isBye: true };
  const placeholder = { label: 'Section A #1', isPlaceholder: true };

  // Waiting for previous round winner (null opponent) must NEVER auto-advance
  assert.equal(resolveBracketAdvancingTeam(teamA, null, { winner: '' }), null);
  assert.equal(resolveBracketAdvancingTeam(null, teamB, { winner: '' }), null);
  // Even if stale score record had winner='B', cannot win against a pending null slot
  assert.equal(resolveBracketAdvancingTeam(null, teamB, { winner: 'B' }), null);

  // Explicit BYE opponent auto-advances real team
  assert.equal(resolveBracketAdvancingTeam(teamA, bye, { winner: '' }), teamA);
  assert.equal(resolveBracketAdvancingTeam(bye, teamB, { winner: '' }), teamB);

  // Placeholder against BYE does not prematurely advance
  assert.equal(resolveBracketAdvancingTeam(placeholder, bye, { winner: '' }), null);

  // Real opponent requires winning score
  assert.equal(resolveBracketAdvancingTeam(teamA, teamB, { winner: '' }), null);
  assert.equal(resolveBracketAdvancingTeam(teamA, teamB, { winner: 'A' }), teamA);
  assert.equal(resolveBracketAdvancingTeam(teamA, teamB, { winner: 'B' }), teamB);
  assert.equal(resolveBracketLosingTeam(teamA, teamB, { winner: 'A' }), teamB);
  assert.equal(resolveBracketLosingTeam(teamA, null, { winner: 'A' }), null);
});

test('computeKnockoutBracketLayout tucks QF, SF, and GF halfway left without overlap for 32 teams', () => {
  const heights32 = [
    Array(16).fill(64),
    Array(8).fill(64),
    Array(4).fill(64),
    Array(2).fill(64),
    Array(1).fill(64)
  ];
  const layout = computeKnockoutBracketLayout(heights32, 164);

  assert.deepEqual(layout.colTucked, [false, false, true, true, true]);
  assert.ok(layout.stageWidth < 620, `expected compact 32-team width < 620, got ${layout.stageWidth}`);

  // Verify no two cards overlap in 2D space
  const boxes = [];
  for (let r = 0; r < heights32.length; r++) {
    for (let m = 0; m < heights32[r].length; m++) {
      boxes.push({
        r,
        m,
        left: layout.colLefts[r],
        right: layout.colLefts[r] + 164,
        top: layout.headerZoneHeight + layout.cardTops[r][m],
        bottom: layout.headerZoneHeight + layout.cardBottoms[r][m]
      });
    }
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = a.left < b.right && b.left < a.right;
      const overlapY = a.top < b.bottom && b.top < a.bottom;
      assert.equal(overlapX && overlapY, false, `cards (${a.r},${a.m}) and (${b.r},${b.m}) overlap`);
    }
  }

  // Verify every round >= 1 match has 2 feeder square-bracket connectors
  assert.equal(layout.connectors.length, (8 + 4 + 2 + 1) * 2);
  assert.equal(layout.headerWidth, 78);
  assert.deepEqual(layout.headerRows, [0, 0, 0, 0, 0]);
  assert.deepEqual(
    layout.headerLefts,
    layout.colLefts.map(c => c + Math.round((164 - 78) / 2))
  );
  assert.ok(layout.connectors.every(c => typeof c.pathD === 'string' && c.pathD.startsWith('M ') && c.pathD.includes(' H ') && c.pathD.includes(' V ')));
});

test('computeKnockoutBracketLayout skips tucking when vertical space is insufficient (4 teams)', () => {
  const heights4 = [
    [64, 64],
    [64]
  ];
  const layout = computeKnockoutBracketLayout(heights4, 164);
  assert.deepEqual(layout.colTucked, [false, false]);
  assert.equal(layout.colLefts[1], 164 + 16);
});

test('computeKnockoutBracketLayout appends Ultimate Winner column without breaking QF/SF/GF tucking', () => {
  const heights32WithWinner = [
    Array(16).fill(64),
    Array(8).fill(64),
    Array(4).fill(64),
    Array(2).fill(64),
    Array(1).fill(64),
    Array(1).fill(64)
  ];
  const layout = computeKnockoutBracketLayout(heights32WithWinner, 164, { hasWinnerColumn: true });

  assert.deepEqual(layout.colTucked, [false, false, true, true, true, false]);
  assert.deepEqual(layout.headerRows, [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(
    layout.headerLefts,
    layout.colLefts.map(c => c + Math.round((164 - layout.headerWidth) / 2))
  );
  // 16 -> 8 (16 connectors), 8 -> 4 (8), 4 -> 2 (4), 2 -> 1 (2), 1 -> Champion (1)
  assert.equal(layout.connectors.length, (8 + 4 + 2 + 1) * 2 + 1);
  const champConn = layout.connectors[layout.connectors.length - 1];
  assert.equal(champConn.fromRound, 4);
  assert.equal(champConn.toRound, 5);
  assert.equal(layout.cardCenters[5][0], layout.cardCenters[4][0]);
});

test('computeUpdatedBracketMatchResult handles W/L auto-opponent, toggles, BYE, and pending guards', () => {
  // Real match: entering W for A gives winner A (so B gets L)
  const aWins = computeUpdatedBracketMatchResult({ scoreA: '', scoreB: '', winner: '' }, 'A', 'W');
  assert.equal(aWins.winner, 'A');

  // Entering L for A gives winner B (opponent gets W)
  const aLoses = computeUpdatedBracketMatchResult({ scoreA: '', scoreB: '', winner: '' }, 'A', 'L');
  assert.equal(aLoses.winner, 'B');

  // Entering L for B gives winner A (opponent gets W)
  const bLoses = computeUpdatedBracketMatchResult({ scoreA: '', scoreB: '', winner: '' }, 'B', 'L');
  assert.equal(bLoses.winner, 'A');

  // Clicking active outcome toggles back to ''
  const cleared = computeUpdatedBracketMatchResult({ scoreA: '', scoreB: '', winner: 'A' }, 'A', 'W');
  assert.equal(cleared.winner, '');

  // BYE match always gives W to the real team
  const byeWinA = computeUpdatedBracketMatchResult({ scoreA: '', scoreB: '', winner: '' }, 'A', 'L', {
    isByeMatch: true,
    hasRealA: true,
    hasRealB: false
  });
  assert.equal(byeWinA.winner, 'A');

  // Pending opponent stays undecided
  const pending = computeUpdatedBracketMatchResult({ scoreA: '', scoreB: '', winner: '' }, 'A', 'W', {
    hasRealA: true,
    hasRealB: false
  });
  assert.equal(pending.winner, '');
});

test('formatBracketTeamBowlersLabel formats singular and plural bowler counts properly', () => {
  assert.equal(formatBracketTeamBowlersLabel({ label: 'Team E', playerCount: 1 }, 1), '1 Bowler');
  assert.equal(formatBracketTeamBowlersLabel({ label: 'Team E', playerCount: 2 }, 2), '2 Bowlers');
  assert.equal(formatBracketTeamBowlersLabel({ label: 'Team E', playerCount: 3 }, 3), '3 Bowlers');
  assert.equal(formatBracketTeamBowlersLabel({ label: 'Team E', playerCount: 4 }, 4), '4 Bowlers');
  assert.equal(formatBracketTeamBowlersLabel({ label: 'Team E', bowlDist: { totalTeamBowls: 8, perPlayerBowls: [4, 4] } }, 2), '2 Bowlers');
  assert.equal(formatBracketTeamBowlersLabel({ label: 'Team E' }, 1), '1 Bowler');
  assert.equal(formatBracketTeamBowlersLabel({ label: 'Team E' }, 3), '3 Bowlers');
});

test('formatBracketSkipName capitalizes only the first letter of each name part', () => {
  assert.equal(formatBracketSkipName('JOHN SMITH'), 'John Smith');
  assert.equal(formatBracketSkipName('john smith'), 'John Smith');
  assert.equal(formatBracketSkipName('MARK'), 'Mark');
  assert.equal(formatBracketSkipName('  alex   brown  '), 'Alex Brown');
  assert.equal(formatBracketSkipName(''), '');
});

test('Master Roster entries are limited to 13 characters including spaces', () => {
  assert.equal(MAX_ROSTER_NAME_LENGTH, 13);
  assert.equal(sanitizeRosterEntryName('Christopher J'), 'Christopher J');
  assert.equal(sanitizeRosterEntryName('Christopher J.').length, 13);
  assert.equal(sanitizeRosterEntryName('Christopher J.'), 'Christopher J');
  assert.equal(sanitizeRosterEntryName('A B C D E F G H'), 'A B C D E F G');

  const normalized = normalizeLoadedState({
    state: {},
    masterRoster: [['Very Long Skip Name', 'Long Lead Name Here', 'Short', '12345 789012345']]
  });
  assert.equal(normalized.masterRoster[0][0], 'Very Long Ski');
  assert.equal(normalized.masterRoster[0][1], 'Long Lead Nam');
  assert.equal(normalized.masterRoster[0][2], 'Short');
  assert.equal(normalized.masterRoster[0][3], '12345 7890123');
});

test('computeEqualizedMatchCardHeights equalizes all match cards to largest card while leaving champions card unchanged', () => {
  const unevenHeights = [
    [72, 80, 80, 88], // R1: BYE card is 72, one card with skips is 88
    [80, 88],        // R2
    [80],            // Grand Final
    [52]             // Champion Card
  ];

  const equalized = computeEqualizedMatchCardHeights(unevenHeights, true);

  // All match cards become 88px (the size of the largest card)
  assert.deepEqual(equalized[0], [88, 88, 88, 88]);
  assert.deepEqual(equalized[1], [88, 88]);
  assert.deepEqual(equalized[2], [88]);
  // The champions card remains its natural 52px
  assert.deepEqual(equalized[3], [52]);
});

test('calculateKnockoutBracketByesCount computes power-of-2 padding byes accurately', () => {
  assert.equal(calculateKnockoutBracketByesCount(2), 0);
  assert.equal(calculateKnockoutBracketByesCount(3), 1);
  assert.equal(calculateKnockoutBracketByesCount(4), 0);
  assert.equal(calculateKnockoutBracketByesCount(5), 3);
  assert.equal(calculateKnockoutBracketByesCount(7), 1);
  assert.equal(calculateKnockoutBracketByesCount(8), 0);
  assert.equal(calculateKnockoutBracketByesCount(10), 6);
  assert.equal(calculateKnockoutBracketByesCount(16), 0);
});

test('Knockout Brackets with Optimize Teams prioritizes minimum Bracket Byes', () => {
  const prevTotal = state.totalBowlers;
  const prevTournamentFormat = state.selectedTournamentFormat;
  const prevLife = state.selectedLifeSystem;
  const prevMode = state.balancingMode;
  try {
    state.selectedTournamentFormat = 'knockout';
    state.selectedLifeSystem = 'singleLife';

    // 30 bowlers, Fours: Optimize Teams selects 8 teams (0 Bracket Byes) instead of 7 teams (1 Bracket Bye)
    const foursOpt30 = solveTeamRosterForFormatAndMode('fours', 30, 'optimizeTeamNumbers', 'knockout');
    assert.equal(foursOpt30.activeTeams.length, 8);
    assert.equal(foursOpt30.bracketByesCount, 0);
    assert.deepEqual(foursOpt30.activeTeams.map(t => t.playerCount), [4, 4, 4, 4, 4, 4, 3, 3]);

    // 30 bowlers, 3 Bowl Triples: Optimize Teams selects 8 teams (0 Bracket Byes), while Standard Byes keeps 10 teams (6 Bracket Byes)
    const triplesOpt30 = solveTeamRosterForFormatAndMode('threeBowlTriples', 30, 'optimizeTeamNumbers', 'knockout');
    assert.equal(triplesOpt30.activeTeams.length, 8);
    assert.equal(triplesOpt30.bracketByesCount, 0);

    const triplesStd30 = solveTeamRosterForFormatAndMode('threeBowlTriples', 30, 'byes', 'knockout');
    assert.equal(triplesStd30.activeTeams.length, 10);
    assert.equal(calculateKnockoutBracketByesCount(triplesStd30.activeTeams.length), 6);

    // 17 bowlers, Fours: Optimize Teams forms 4 teams [5, 4, 4, 4] (0 Bracket Byes)
    const foursOpt17 = solveTeamRosterForFormatAndMode('fours', 17, 'optimizeTeamNumbers', 'knockout');
    assert.equal(foursOpt17.activeTeams.length, 4);
    assert.equal(foursOpt17.bracketByesCount, 0);

    // 30 bowlers, Best Fit + Optimize Teams in Knockout selects Fours (0 Bracket Byes, fewest changes among 0-bye options)
    state.totalBowlers = 30;
    state.balancingMode = 'optimizeTeamNumbers';
    const bestFit30 = resolveBestFitSelection();
    assert.equal(bestFit30.key, 'fours');
    assert.equal(bestFit30.bracketByesCount, 0);
    assert.equal(bestFit30.solution.activeTeams.length, 8);

    // Knockout + Standard Byes + Best Fit: 1st priority = minimum team changes, 2nd priority = minimum Bracket Byes
    state.balancingMode = 'byes';

    // 30 bowlers: Pairs (0 changes, 1 Bracket Bye) beats Triples (0 changes, 6 Bracket Byes) and Fours (2 changes, 0 Bracket Byes)
    state.totalBowlers = 30;
    const stdBestFit30 = resolveBestFitSelection();
    assert.equal(stdBestFit30.key, 'twoBowlPairs');
    assert.equal(stdBestFit30.solution.changesCount, 0);
    assert.equal(stdBestFit30.bracketByesCount, 1);

    // 24 bowlers: 3 Bowl Triples (0 changes, 0 Bracket Byes) beats Fours (0 changes, 2 Bracket Byes)
    state.totalBowlers = 24;
    const stdBestFit24 = resolveBestFitSelection();
    assert.equal(stdBestFit24.key, 'threeBowlTriples');
    assert.equal(stdBestFit24.solution.changesCount, 0);
    assert.equal(stdBestFit24.bracketByesCount, 0);

    // 12 bowlers: 3 Bowl Triples (0 changes, 0 Bracket Byes) beats Fours (0 changes, 1 Bracket Bye)
    state.totalBowlers = 12;
    const stdBestFit12 = resolveBestFitSelection();
    assert.equal(stdBestFit12.key, 'threeBowlTriples');
    assert.equal(stdBestFit12.solution.changesCount, 0);
    assert.equal(stdBestFit12.bracketByesCount, 0);

    // 23 bowlers: avoids Singles (9 Bracket Byes) in favor of 2 Bowl Triples (1 change, 0 Bracket Byes)
    state.totalBowlers = 23;
    const stdBestFit23 = resolveBestFitSelection();
    assert.equal(stdBestFit23.key, 'twoBowlTriples');
    assert.equal(stdBestFit23.bracketByesCount, 0);
    assert.equal(stdBestFit23.solution.activeTeams.length, 8);

    // 20 bowlers: Fours (0 changes, 3 Bracket Byes) beats 2 Bowl Triples (1 change, 1 Bracket Bye)
    state.totalBowlers = 20;
    const stdBestFit20 = resolveBestFitSelection();
    assert.equal(stdBestFit20.key, 'fours');
    assert.equal(stdBestFit20.solution.changesCount, 0);
    assert.equal(stdBestFit20.bracketByesCount, 3);
  } finally {
    state.totalBowlers = prevTotal;
    state.selectedTournamentFormat = prevTournamentFormat;
    state.selectedLifeSystem = prevLife;
    state.balancingMode = prevMode;
  }
});

test('calculateRoundRobinMinRepeatOpponents computes minimum repeat games per team', () => {
  assert.equal(calculateRoundRobinMinRepeatOpponents(4, 3), 0);
  assert.equal(calculateRoundRobinMinRepeatOpponents(2, 3), 2);
  assert.equal(calculateRoundRobinMinRepeatOpponents(4, 4), 1);
  assert.equal(calculateRoundRobinMinRepeatOpponents(6, 5), 0);
});

test('Round Robin with Best Fit and Optimize Teams follows 8-step priority order', () => {
  const prevTotal = state.totalBowlers;
  const prevTournamentFormat = state.selectedTournamentFormat;
  const prevMode = state.balancingMode;
  const prevRounds = state.selectedRounds;
  const prevEndRink0 = priorityGreens[0].endRink;
  try {
    state.selectedTournamentFormat = 'roundRobin';
    state.balancingMode = 'optimizeTeamNumbers';
    state.selectedRounds = 3;
    priorityGreens[0].endRink = 8;

    // 10 bowlers on 8 rinks: avoids Singles via <= 2 altered teams -> 2 Bowl Triples (4 teams, 0 byes, 0 repeats)
    state.totalBowlers = 10;
    const bf10R8 = resolveBestFitSelection();
    assert.equal(bf10R8.key, 'twoBowlTriples');
    assert.equal(bf10R8.rosterByesCount, 0);
    assert.equal(bf10R8.repeatOpponentsCount, 0);

    // 10 bowlers on 4 rinks: 0 roster byes beats 3 Bowl Triples (1 roster bye)
    priorityGreens[0].endRink = 4;
    const bf10R4 = resolveBestFitSelection();
    assert.equal(bf10R4.key, 'twoBowlTriples');
    assert.equal(bf10R4.rosterByesCount, 0);

    // 14 bowlers on 8 rinks: avoids Singles -> 2 Bowl Fours (4 teams, 2 altered)
    priorityGreens[0].endRink = 8;
    state.totalBowlers = 14;
    const bf14 = resolveBestFitSelection();
    assert.equal(bf14.key, 'fours');
    assert.equal(bf14.solution.activeTeams.length, 4);

    // 8 & 9 bowlers on 8 rinks, 3 rounds: avoids 2-team Fours rematches -> 4 Bowl Pairs (4 teams, 0 repeats)
    state.totalBowlers = 8;
    const bf8 = resolveBestFitSelection();
    assert.equal(bf8.key, 'twoBowlPairs');
    assert.equal(bf8.repeatOpponentsCount, 0);

    state.totalBowlers = 9;
    const bf9 = resolveBestFitSelection();
    assert.equal(bf9.key, 'twoBowlPairs');
    assert.equal(bf9.repeatOpponentsCount, 0);

    // 15 bowlers, 4 rounds: 4 Bowl Pairs (6 teams, 0 repeats) beats Fours (4 teams, 1 repeat)
    state.selectedRounds = 4;
    state.totalBowlers = 15;
    const bf15R4 = resolveBestFitSelection();
    assert.equal(bf15R4.key, 'twoBowlPairs');
    assert.equal(bf15R4.repeatOpponentsCount, 0);

    // 17 & 25 bowlers, 3 rounds, 8 rinks: avoids 5-bowler Fours teams when standard-cap formats tie
    state.selectedRounds = 3;
    state.totalBowlers = 17;
    const bf17 = resolveBestFitSelection();
    assert.equal(bf17.key, 'twoBowlTriples');
    assert.equal(bf17.hasFiveBowlerTeam, 0);

    state.totalBowlers = 25;
    const bf25 = resolveBestFitSelection();
    assert.equal(bf25.key, 'threeBowlTriples');
    assert.equal(bf25.hasFiveBowlerTeam, 0);

    // 33 bowlers on 4 rinks: keeps 5-bowler Fours (8 teams = 4 matches) to avoid rink-shortage byes
    priorityGreens[0].endRink = 4;
    state.totalBowlers = 33;
    const bf33R4 = resolveBestFitSelection();
    assert.equal(bf33R4.key, 'fours');
    assert.equal(bf33R4.rinkShortageByeSlots, 0);
    assert.equal(bf33R4.hasFiveBowlerTeam, 1);

    // 33 bowlers on 8 rinks: sufficient rinks -> avoids 5-bowler team via 4 Bowl Pairs
    priorityGreens[0].endRink = 8;
    const bf33R8 = resolveBestFitSelection();
    assert.equal(bf33R8.key, 'twoBowlPairs');
    assert.equal(bf33R8.rinkShortageByeSlots, 0);
    assert.equal(bf33R8.hasFiveBowlerTeam, 0);
  } finally {
    state.totalBowlers = prevTotal;
    state.selectedTournamentFormat = prevTournamentFormat;
    state.balancingMode = prevMode;
    state.selectedRounds = prevRounds;
    priorityGreens[0].endRink = prevEndRink0;
  }
});

test('Round Robin with Best Fit and Standard Byes avoids rink shortages and singles while keeping exact team sizes first', () => {
  const prevTotal = state.totalBowlers;
  const prevTournamentFormat = state.selectedTournamentFormat;
  const prevMode = state.balancingMode;
  const prevRounds = state.selectedRounds;
  const prevEndRink0 = priorityGreens[0].endRink;
  try {
    state.selectedTournamentFormat = 'roundRobin';
    state.balancingMode = 'byes';
    state.selectedRounds = 3;
    priorityGreens[0].endRink = 8;

    // 10 bowlers on 8 rinks: avoids Singles and keeps exact 2v2 team sizes (5 teams + 1 bye)
    state.totalBowlers = 10;
    const bf10 = resolveBestFitSelection();
    assert.equal(bf10.key, 'twoBowlPairs');
    assert.equal(bf10.teamsChangedCount, 0);
    assert.equal(bf10.rinkShortageByeSlots, 0);
    assert.match(bf10.reasonSummary, /exact sizes/);

    // 14 bowlers on 8 rinks: exact 2v2 team sizes (0 altered + 1 bye) beats Fours (2 altered + 0 byes) and Singles
    state.totalBowlers = 14;
    const bf14 = resolveBestFitSelection();
    assert.equal(bf14.key, 'twoBowlPairs');
    assert.equal(bf14.teamsChangedCount, 0);

    // 17 bowlers on 8 rinks: avoids Singles via 2 Bowl Triples (1 altered)
    state.totalBowlers = 17;
    const bf17 = resolveBestFitSelection();
    assert.equal(bf17.key, 'twoBowlTriples');
    assert.equal(bf17.rinkShortageByeSlots, 0);

    // 20 bowlers on 8 rinks: exact 2v2 (0 byes) beats exact 4v4 (1 bye)
    state.totalBowlers = 20;
    const bf20R8 = resolveBestFitSelection();
    assert.equal(bf20R8.key, 'twoBowlPairs');
    assert.equal(bf20R8.teamsChangedCount, 0);
    assert.equal(bf20R8.rosterByesCount, 0);

    // 20 bowlers on 3 rinks: avoids rink shortage by picking 2 Bowl Fours (2 matches <= 3 rinks)
    priorityGreens[0].endRink = 3;
    const bf20R3 = resolveBestFitSelection();
    assert.equal(bf20R3.key, 'fours');
    assert.equal(bf20R3.rinkShortageByeSlots, 0);
    assert.equal(bf20R3.teamsChangedCount, 0);

    // 3 bowlers: only Singles is valid
    priorityGreens[0].endRink = 8;
    state.totalBowlers = 3;
    const bf3 = resolveBestFitSelection();
    assert.equal(bf3.key, 'singles');
  } finally {
    state.totalBowlers = prevTotal;
    state.selectedTournamentFormat = prevTournamentFormat;
    state.balancingMode = prevMode;
    state.selectedRounds = prevRounds;
    priorityGreens[0].endRink = prevEndRink0;
  }
});

test('normalizeLoadedState upgrades legacy sectionSize 1 to 2', () => {
  const normalized = normalizeLoadedState({
    state: { selectedSectionSize: '1' },
    masterRoster: []
  });
  assert.equal(normalized.state.selectedSectionSize, '2');
});

test('Section Play + Knockout with Best Fit prioritizes minimum team changes before knockout and section byes while avoiding singles', () => {
  const prevTotal = state.totalBowlers;
  const prevTournamentFormat = state.selectedTournamentFormat;
  const prevMode = state.balancingMode;
  const prevSecSize = state.selectedSectionSize;
  const prevSecQual = state.selectedSectionQualifying;
  const prevLife = state.selectedLifeSystem;
  try {
    state.selectedTournamentFormat = 'sectionKnockout';
    state.balancingMode = 'byes';
    state.selectedSectionSize = 'bestMatch';
    state.selectedSectionQualifying = 'top2';
    state.selectedLifeSystem = 'singleLife';

    // 23 bowlers: avoids Singles (5 total byes) and selects 2 Bowl Fours (1 altered, 0 bracket byes, 0 section byes)
    state.totalBowlers = 23;
    const bf23 = resolveBestFitSelection();
    assert.equal(bf23.key, 'fours');
    assert.equal(bf23.teamsChangedCount, 1);
    assert.equal(bf23.bracketByesCount, 0);
    assert.equal(bf23.sectionByesCount, 0);

    // 20 bowlers: exact team sizes (Fours, 0 altered, 1 section bye) beats 3 Bowl Triples (2 altered, 0 byes)
    state.totalBowlers = 20;
    const bf20 = resolveBestFitSelection();
    assert.equal(bf20.key, 'fours');
    assert.equal(bf20.teamsChangedCount, 0);
    assert.equal(bf20.bracketByesCount, 0);
    assert.equal(bf20.sectionByesCount, 1);

    // 30 bowlers: exact team sizes (3 Bowl Triples, 0 altered, 2 bracket + 2 section byes) beats Fours (2 altered, 0 byes) and Singles (12 byes)
    state.totalBowlers = 30;
    const bf30 = resolveBestFitSelection();
    assert.equal(bf30.key, 'threeBowlTriples');
    assert.equal(bf30.teamsChangedCount, 0);
    assert.equal(bf30.bracketByesCount, 2);
    assert.equal(bf30.sectionByesCount, 2);
  } finally {
    state.totalBowlers = prevTotal;
    state.selectedTournamentFormat = prevTournamentFormat;
    state.balancingMode = prevMode;
    state.selectedSectionSize = prevSecSize;
    state.selectedSectionQualifying = prevSecQual;
    state.selectedLifeSystem = prevLife;
  }
});

test('Section Play + Knockout with Optimize Team Numbers eliminates Bracket and Section Byes in manual and Best Fit modes', () => {
  const prevTotal = state.totalBowlers;
  const prevTournamentFormat = state.selectedTournamentFormat;
  const prevMode = state.balancingMode;
  const prevSecSize = state.selectedSectionSize;
  const prevSecQual = state.selectedSectionQualifying;
  const prevLife = state.selectedLifeSystem;
  try {
    state.selectedTournamentFormat = 'sectionKnockout';
    state.selectedSectionSize = 'bestMatch';
    state.selectedSectionQualifying = 'top2';
    state.selectedLifeSystem = 'singleLife';

    // 38 bowlers, 2 Bowl Triples: Standard Byes uses 13 teams (3 section byes); Optimize Teams uses 12 teams (0 byes)
    const twoTriplesStd38 = solveTeamRosterForFormatAndMode('twoBowlTriples', 38, 'byes', 'sectionKnockout');
    assert.equal(twoTriplesStd38.activeTeams.length, 13);
    assert.equal(twoTriplesStd38.sectionByesCount, 3);
    assert.equal(twoTriplesStd38.bracketByesCount, 0);

    const twoTriplesOpt38 = solveTeamRosterForFormatAndMode('twoBowlTriples', 38, 'optimizeTeamNumbers', 'sectionKnockout');
    assert.equal(twoTriplesOpt38.activeTeams.length, 12);
    assert.equal(twoTriplesOpt38.sectionByesCount, 0);
    assert.equal(twoTriplesOpt38.bracketByesCount, 0);
    assert.deepEqual(twoTriplesOpt38.activeTeams.map(t => t.playerCount), [4, 4, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);

    // 20 bowlers, Fours: Optimize Teams adjusts from 5 teams (1 section bye) to 6 teams (0 section + 0 bracket byes)
    const foursOpt20 = solveTeamRosterForFormatAndMode('fours', 20, 'optimizeTeamNumbers', 'sectionKnockout');
    assert.equal(foursOpt20.activeTeams.length, 6);
    assert.equal(foursOpt20.totalSectionKnockoutByes, 0);

    // 30 bowlers, 3 Bowl Triples: Optimize Teams adjusts from 10 teams (4 total byes) to 8 teams (0 total byes)
    const triplesOpt30 = solveTeamRosterForFormatAndMode('threeBowlTriples', 30, 'optimizeTeamNumbers', 'sectionKnockout');
    assert.equal(triplesOpt30.activeTeams.length, 8);
    assert.equal(triplesOpt30.totalSectionKnockoutByes, 0);

    // 17 bowlers, Fours: Optimize Teams allows a 5-bowler team to form 4 teams with 0 byes
    const foursOpt17 = solveTeamRosterForFormatAndMode('fours', 17, 'optimizeTeamNumbers', 'sectionKnockout');
    assert.equal(foursOpt17.activeTeams.length, 4);
    assert.equal(foursOpt17.totalSectionKnockoutByes, 0);
    assert.deepEqual(foursOpt17.activeTeams.map(t => t.playerCount), [5, 4, 4, 4]);

    // Best Fit + Optimize Team Numbers eliminates all byes and avoids Singles across bowler counts
    state.balancingMode = 'optimizeTeamNumbers';
    for (const [bowlers, expectedFormat, expectedTeams] of [
      [17, 'fours', 4],
      [20, 'threeBowlTriples', 6],
      [23, 'fours', 6],
      [30, 'fours', 8],
      [38, 'threeBowlTriples', 12]
    ]) {
      state.totalBowlers = bowlers;
      const bf = resolveBestFitSelection();
      assert.equal(bf.key, expectedFormat);
      assert.equal(bf.solution.activeTeams.length, expectedTeams);
      assert.equal(bf.totalSectionKnockoutByes, 0);
    }
  } finally {
    state.totalBowlers = prevTotal;
    state.selectedTournamentFormat = prevTournamentFormat;
    state.balancingMode = prevMode;
    state.selectedSectionSize = prevSecSize;
    state.selectedSectionQualifying = prevSecQual;
    state.selectedLifeSystem = prevLife;
  }
});

test('Rink capacity checks account for Single/Double Life Round 2 overlap, independent Section/Post-Section stages, and Best Fit wave avoidance', () => {
  const prevTotal = state.totalBowlers;
  const prevTournamentFormat = state.selectedTournamentFormat;
  const prevMode = state.balancingMode;
  const prevSecSize = state.selectedSectionSize;
  const prevSecQual = state.selectedSectionQualifying;
  const prevLife = state.selectedLifeSystem;
  const prevRounds = state.selectedRounds;
  const prevEndRink0 = priorityGreens[0].endRink;
  try {
    priorityGreens[0].endRink = 4;

    // Double Life Knockout: 12 teams on 4 rinks fits R1 (4 matches), but R2 needs 6 rinks (4 Winners + 2 Losers)
    const koDouble12 = estimateKnockoutRinkUsage(12, 'doubleLife');
    assert.equal(koDouble12.round1Matches, 4);
    assert.equal(koDouble12.round1OverflowMatches, 0);
    assert.equal(koDouble12.winnersR2Matches, 4);
    assert.equal(koDouble12.losersR1Matches, 2);
    assert.equal(koDouble12.round2Matches, 6);
    assert.equal(koDouble12.round2OverflowMatches, 2);
    assert.equal(koDouble12.waveByeSlots, 4);

    // Single Life vs Double Life on 12 teams, 4 rinks: Single Life R2 only needs 4 rinks (0 overflow)
    const koSingle12 = estimateKnockoutRinkUsage(12, 'singleLife');
    assert.equal(koSingle12.round2Matches, 4);
    assert.equal(koSingle12.waveOverflowMatches, 0);

    // Section Play + Knockout stages evaluated independently (not summed):
    // 12 teams (4 sections of 3) on 4 rinks: Section Play needs 4 concurrent rinks (fits); Post-Section (8 qualifiers, doubleLife) needs 4 rinks in R1 and 2+2=4 in R2 (fits)
    state.selectedSectionSize = 'bestMatch';
    state.selectedSectionQualifying = 'top2';
    const skUsage12 = estimateSectionKnockoutRinkUsage(12, 'doubleLife');
    assert.equal(skUsage12.totalConcurrentSectionMatches, 4);
    assert.equal(skUsage12.sectionNeedsWaves, false);
    assert.equal(skUsage12.postBracketNeedsWaves, false);
    assert.equal(skUsage12.waveByeSlots, 0);

    // Round Robin + Standard Byes + Best Fit: 30 bowlers on 4 rinks keeps exact team sizes (3 Bowl Triples, 0 altered) before minimizing rinks/byes
    state.selectedTournamentFormat = 'roundRobin';
    state.balancingMode = 'byes';
    state.selectedRounds = 3;
    state.totalBowlers = 30;
    const rrStd30R4 = resolveBestFitSelection();
    assert.equal(rrStd30R4.key, 'threeBowlTriples');
    assert.equal(rrStd30R4.teamsChangedCount, 0);

    // Knockout + Standard Byes + Best Fit: 24 bowlers on 4 rinks in Double Life avoids wave overflow in R2
    // Pairs (12 teams: 0 altered, 4 bracket + 4 wave = 8 total) vs 3 Bowl Triples (8 teams: 0 altered, 0 bracket + 0 wave = 0 total)
    state.selectedTournamentFormat = 'knockout';
    state.selectedLifeSystem = 'doubleLife';
    state.totalBowlers = 24;
    const koStd24R4 = resolveBestFitSelection();
    assert.equal(koStd24R4.key, 'threeBowlTriples');
    assert.equal(koStd24R4.teamsChangedCount, 0);
    assert.equal(koStd24R4.totalCombinedByes, 0);

    // Section Play + Knockout + Standard Byes + Best Fit: 20 bowlers on 4 rinks keeps exact sizes (0 altered) and minimizes Bracket + Section + Wave byes
    // Pairs (10 teams: 0 altered, 0 bracket + 2 section = 2) vs Fours (5 teams: 0 altered, 0 bracket + 1 section = 1)
    state.selectedTournamentFormat = 'sectionKnockout';
    state.selectedLifeSystem = 'singleLife';
    state.totalBowlers = 20;
    const skStd20R4 = resolveBestFitSelection();
    assert.equal(skStd20R4.key, 'fours');
    assert.equal(skStd20R4.teamsChangedCount, 0);
    assert.equal(skStd20R4.totalCombinedByes, 1);

    // Knockout + Optimize Team Numbers + Best Fit: 16 bowlers on 2 rinks picks Fours (4 teams -> 2 matches <= 2 rinks, 0 total byes) over Pairs (8 teams -> 4 matches > 2 rinks)
    priorityGreens[0].endRink = 2;
    state.selectedTournamentFormat = 'knockout';
    state.balancingMode = 'optimizeTeamNumbers';
    state.totalBowlers = 16;
    const koOpt16R2 = resolveBestFitSelection();
    assert.equal(koOpt16R2.key, 'fours');
    assert.equal(koOpt16R2.totalCombinedByes, 0);

    // Section Play + Knockout + Optimize Team Numbers + Best Fit: 24 bowlers on 3 rinks picks Fours (6 teams -> 2 sections of 3 -> 2 concurrent matches <= 3 rinks, 0 byes)
    priorityGreens[0].endRink = 3;
    state.selectedTournamentFormat = 'sectionKnockout';
    state.balancingMode = 'optimizeTeamNumbers';
    state.totalBowlers = 24;
    const skOpt24R3 = resolveBestFitSelection();
    assert.equal(skOpt24R3.key, 'fours');
    assert.equal(skOpt24R3.totalCombinedByes, 0);
  } finally {
    state.totalBowlers = prevTotal;
    state.selectedTournamentFormat = prevTournamentFormat;
    state.balancingMode = prevMode;
    state.selectedSectionSize = prevSecSize;
    state.selectedSectionQualifying = prevSecQual;
    state.selectedLifeSystem = prevLife;
    state.selectedRounds = prevRounds;
    priorityGreens[0].endRink = prevEndRink0;
  }
});

test('buildDoubleEliminationLosersRounds constructs full multi-round Losers/Plate tree and BYE propagation', () => {
  const mkTeam = (n) => ({ label: `Team ${n}` });

  // 8-team bracket: W1 (4 matches), W2 (2 matches), W3 (1 match) -> 4 Losers rounds [2, 2, 1, 1]
  const scores8 = {
    'R1-M1': { winner: 'A' }, // T1 beats T2 -> T2 drops to LB-R1-M1 (A)
    'R1-M2': { winner: 'A' }, // T3 beats T4 -> T4 drops to LB-R1-M1 (B)
    'R1-M3': { winner: 'B' }, // T6 beats T5 -> T5 drops to LB-R1-M2 (A)
    'R1-M4': { winner: 'A' }, // T7 beats T8 -> T8 drops to LB-R1-M2 (B)
    'R2-M1': { winner: 'A' }, // T1 beats T3 -> T3 drops to LB-R2-M2 (cross-paired)
    'R2-M2': { winner: 'B' }, // T7 beats T6 -> T6 drops to LB-R2-M1 (cross-paired)
    'R3-M1': { winner: 'A' }, // T1 beats T7 -> T7 drops to LB-R4-M1
    'LB-R1-M1': { winner: 'A' }, // T2 beats T4
    'LB-R1-M2': { winner: 'B' }, // T8 beats T5
    'LB-R2-M1': { winner: 'A' }, // T2 beats T6
    'LB-R2-M2': { winner: 'B' }, // T3 beats T8
    'LB-R3-M1': { winner: 'B' }, // T3 beats T2
    'LB-R4-M1': { winner: 'A' }  // T3 beats T7 -> Losers Champion
  };
  const winners8 = [
    {
      roundNum: 1,
      matches: [
        { matchId: 'R1-M1', teamA: mkTeam(1), teamB: mkTeam(2), isByeMatch: false },
        { matchId: 'R1-M2', teamA: mkTeam(3), teamB: mkTeam(4), isByeMatch: false },
        { matchId: 'R1-M3', teamA: mkTeam(5), teamB: mkTeam(6), isByeMatch: false },
        { matchId: 'R1-M4', teamA: mkTeam(7), teamB: mkTeam(8), isByeMatch: false }
      ]
    },
    {
      roundNum: 2,
      matches: [
        { matchId: 'R2-M1', teamA: mkTeam(1), teamB: mkTeam(3), isByeMatch: false },
        { matchId: 'R2-M2', teamA: mkTeam(6), teamB: mkTeam(7), isByeMatch: false }
      ]
    },
    {
      roundNum: 3,
      matches: [
        { matchId: 'R3-M1', teamA: mkTeam(1), teamB: mkTeam(7), isByeMatch: false }
      ]
    }
  ];

  const getRec8 = (id) => scores8[id] || { winner: '' };
  const res8 = buildDoubleEliminationLosersRounds(winners8, getRec8, false);
  assert.equal(res8.losersRounds.length, 4);
  assert.deepEqual(res8.losersRounds.map(r => r.matches.length), [2, 2, 1, 1]);
  assert.deepEqual(res8.losersRounds.map(r => r.title), ['Losers R1', 'Losers R2', 'Losers Semi', 'Losers Final']);
  assert.equal(res8.losersRounds[1].matches[0].teamB.label, 'Team 6');
  assert.equal(res8.losersRounds[1].matches[1].teamB.label, 'Team 3');
  assert.equal(res8.losersChampion?.label, 'Team 3');

  const plate8 = buildDoubleEliminationLosersRounds(winners8, getRec8, true);
  assert.deepEqual(plate8.losersRounds.map(r => r.title), ['Plate R1', 'Plate R2', 'Plate Semi', 'Plate Final']);
  assert.equal(plate8.losersChampion?.label, 'Team 3');

  // 10-team / 16-slot bracket: the 2 actual R1 losers (Team 9 and Team 10) play each other in LB-R1-M1!
  const winners16Bye = [
    {
      roundNum: 1,
      matches: [
        { matchId: 'R1-M1', teamA: mkTeam(1), teamB: { label: 'BYE', isBye: true }, isByeMatch: true },
        { matchId: 'R1-M2', teamA: mkTeam(8), teamB: mkTeam(9), isByeMatch: false },
        { matchId: 'R1-M3', teamA: mkTeam(4), teamB: { label: 'BYE', isBye: true }, isByeMatch: true },
        { matchId: 'R1-M4', teamA: mkTeam(5), teamB: { label: 'BYE', isBye: true }, isByeMatch: true },
        { matchId: 'R1-M5', teamA: mkTeam(2), teamB: { label: 'BYE', isBye: true }, isByeMatch: true },
        { matchId: 'R1-M6', teamA: mkTeam(7), teamB: mkTeam(10), isByeMatch: false },
        { matchId: 'R1-M7', teamA: mkTeam(3), teamB: { label: 'BYE', isBye: true }, isByeMatch: true },
        { matchId: 'R1-M8', teamA: mkTeam(6), teamB: { label: 'BYE', isBye: true }, isByeMatch: true }
      ]
    },
    {
      roundNum: 2,
      matches: [
        { matchId: 'R2-M1', teamA: mkTeam(1), teamB: mkTeam(8), isByeMatch: false },
        { matchId: 'R2-M2', teamA: mkTeam(4), teamB: mkTeam(5), isByeMatch: false },
        { matchId: 'R2-M3', teamA: mkTeam(2), teamB: mkTeam(7), isByeMatch: false },
        { matchId: 'R2-M4', teamA: mkTeam(3), teamB: mkTeam(6), isByeMatch: false }
      ]
    },
    { roundNum: 3, matches: [{ matchId: 'R3-M1' }, { matchId: 'R3-M2' }] },
    { roundNum: 4, matches: [{ matchId: 'R4-M1' }] }
  ];
  const scores16 = {
    'R1-M2': { winner: 'A' }, // T9 loses
    'R1-M6': { winner: 'A' }, // T10 loses
    'LB-R1-M1': { winner: 'A' }, // T9 beats T10
    'R2-M1': { winner: 'A' }, // T8 loses -> cross-paired to LB-R2-M4 (A is BYE -> auto-advance!)
    'R2-M2': { winner: 'A' }, // T5 loses -> cross-paired to LB-R2-M3 (A is BYE -> auto-advance!)
    'R2-M3': { winner: 'A' }, // T7 loses -> cross-paired to LB-R2-M2 (A is BYE -> auto-advance!)
    'R2-M4': { winner: 'A' }  // T6 loses -> cross-paired to LB-R2-M1 (A is LB-R1-M1 winner T9)
  };
  const res16 = buildDoubleEliminationLosersRounds(winners16Bye, (id) => scores16[id] || { winner: '' }, false);
  assert.equal(res16.losersRounds.length, 6);
  assert.deepEqual(res16.losersRounds.map(r => r.matches.length), [1, 4, 2, 2, 1, 1]);
  assert.deepEqual(res16.r1FeedTargets, [0]);
  assert.equal(res16.losersRounds[0].matches[0].isByeMatch, false);
  assert.equal(res16.losersRounds[0].matches[0].teamA?.label, 'Team 9');
  assert.equal(res16.losersRounds[0].matches[0].teamB?.label, 'Team 10');
  assert.equal(res16.losersRounds[0].matches[0].winnerTeam?.label, 'Team 9');
  assert.equal(res16.losersRounds[1].matches[0].isByeMatch, false);
  assert.equal(res16.losersRounds[1].matches[0].teamA?.label, 'Team 9');
  assert.equal(res16.losersRounds[1].matches[0].teamB?.label, 'Team 6');
  assert.equal(res16.losersRounds[1].matches[1].isByeMatch, true);
  assert.equal(res16.losersRounds[1].matches[1].winnerTeam?.label, 'Team 7');
  assert.equal(res16.losersRounds[1].matches[3].isByeMatch, true);
  assert.equal(res16.losersRounds[1].matches[3].winnerTeam?.label, 'Team 8');

  // 18-team / 32-slot bracket (e.g. 18 bowlers Singles): 2 W1 matches -> 1 real LB-R1 match feeding LB-R2-M1 (8 matches)
  const winners32_18 = [
    {
      roundNum: 1,
      matches: Array.from({ length: 16 }, (_, idx) => {
        if (idx === 1) return { matchId: 'R1-M2', teamA: mkTeam(16), teamB: mkTeam(17), isByeMatch: false };
        if (idx === 9) return { matchId: 'R1-M10', teamA: mkTeam(15), teamB: mkTeam(18), isByeMatch: false };
        return { matchId: `R1-M${idx + 1}`, teamA: mkTeam(idx + 1), teamB: { label: 'BYE', isBye: true }, isByeMatch: true };
      })
    },
    { roundNum: 2, matches: Array.from({ length: 8 }, (_, idx) => ({ matchId: `R2-M${idx + 1}`, teamA: mkTeam(1), teamB: mkTeam(2), isByeMatch: false })) },
    { roundNum: 3, matches: Array.from({ length: 4 }, (_, idx) => ({ matchId: `R3-M${idx + 1}` })) },
    { roundNum: 4, matches: Array.from({ length: 2 }, (_, idx) => ({ matchId: `R4-M${idx + 1}` })) },
    { roundNum: 5, matches: [{ matchId: 'R5-M1' }] }
  ];
  const res18 = buildDoubleEliminationLosersRounds(
    winners32_18,
    (id) => (id === 'R1-M2' || id === 'R1-M10' ? { winner: 'A' } : { winner: '' }),
    false
  );
  assert.equal(res18.losersRounds.length, 8);
  assert.deepEqual(res18.losersRounds.map(r => r.matches.length), [1, 8, 4, 4, 2, 2, 1, 1]);
  assert.deepEqual(res18.r1FeedTargets, [0]);
  assert.equal(res18.losersRounds[0].matches[0].isByeMatch, false);
  assert.equal(res18.losersRounds[0].matches[0].teamA?.label, 'Team 17');
  assert.equal(res18.losersRounds[0].matches[0].teamB?.label, 'Team 18');

  // 19-team / 32-slot bracket (3 real W1 matches): 1 real LB-R1 match + 1 BYE spread evenly to LB-R2 [0, 4]
  const winners32_19 = [
    {
      roundNum: 1,
      matches: Array.from({ length: 16 }, (_, idx) => {
        if (idx === 1 || idx === 5 || idx === 9) {
          return { matchId: `R1-M${idx + 1}`, teamA: mkTeam(10 + idx), teamB: mkTeam(20 + idx), isByeMatch: false };
        }
        return { matchId: `R1-M${idx + 1}`, teamA: mkTeam(idx + 1), teamB: { label: 'BYE', isBye: true }, isByeMatch: true };
      })
    },
    { roundNum: 2, matches: Array.from({ length: 8 }, (_, idx) => ({ matchId: `R2-M${idx + 1}`, teamA: mkTeam(1), teamB: mkTeam(2), isByeMatch: false })) },
    { roundNum: 3, matches: Array.from({ length: 4 }, (_, idx) => ({ matchId: `R3-M${idx + 1}` })) },
    { roundNum: 4, matches: Array.from({ length: 2 }, (_, idx) => ({ matchId: `R4-M${idx + 1}` })) },
    { roundNum: 5, matches: [{ matchId: 'R5-M1' }] }
  ];
  const res19 = buildDoubleEliminationLosersRounds(winners32_19, () => ({ winner: 'A' }), false);
  assert.deepEqual(res19.losersRounds.map(r => r.matches.length), [2, 8, 4, 4, 2, 2, 1, 1]);
  assert.deepEqual(res19.r1FeedTargets, [0, 4]);
  assert.equal(res19.losersRounds[0].matches[0].isByeMatch, false);
  assert.equal(res19.losersRounds[0].matches[1].isByeMatch, true);
});

test('computeKnockoutBracketLayout aligns mixed 1-to-1, 2-to-1, and compacted LB-R1 Losers Bracket columns cleanly without overlap', () => {
  const heights = [
    [90, 90, 90, 90], // LB-R1 (4)
    [90, 90, 90, 90], // LB-R2 (4, 1-to-1)
    [90, 90],         // LB-R3 (2, 2-to-1)
    [90, 90],         // LB-R4 (2, 1-to-1)
    [90],             // LB-R5 (1, 2-to-1)
    [90],             // LB-R6 (1, 1-to-1)
    [76]              // Losers Winner (1, 1-to-1)
  ];
  const layout = computeKnockoutBracketLayout(heights, 164, {
    hasWinnerColumn: true,
    allowAllHalvingTuck: true
  });

  // Every 1-to-1 column stays horizontally aligned with its predecessor
  assert.equal(layout.cardCenters[1][0], layout.cardCenters[0][0]);
  assert.equal(layout.cardCenters[3][1], layout.cardCenters[2][1]);
  assert.equal(layout.cardCenters[5][0], layout.cardCenters[4][0]);
  assert.equal(layout.cardCenters[6][0], layout.cardCenters[5][0]);

  // Every pair of rendered cards has zero 2D bounding-box overlap
  const boxes = [];
  for (let r = 0; r < heights.length; r++) {
    for (let m = 0; m < heights[r].length; m++) {
      boxes.push({
        r,
        m,
        left: layout.colLefts[r],
        right: layout.colLefts[r] + 164,
        top: layout.cardTops[r][m],
        bottom: layout.cardBottoms[r][m]
      });
    }
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapsX = a.left < b.right && a.right > b.left;
      const overlapsY = a.top < b.bottom && a.bottom > b.top;
      assert.equal(overlapsX && overlapsY, false, `Unexpected overlap between R${a.r}-M${a.m} and R${b.r}-M${b.m}`);
    }
  }

  // Compacted 18-team Losers Bracket: LB-R1 (1 card) feeds LB-R2 (8 cards) at index 0
  const heights18 = [
    [90],                             // LB-R1 (1)
    [90, 90, 90, 90, 90, 90, 90, 90], // LB-R2 (8)
    [90, 90, 90, 90],                 // LB-R3 (4)
    [90, 90, 90, 90],                 // LB-R4 (4)
    [90, 90],                         // LB-R5 (2)
    [90, 90],                         // LB-R6 (2)
    [90],                             // LB-R7 (1)
    [90],                             // LB-R8 (1)
    [76]                              // Losers Winner (1)
  ];
  const layout18 = computeKnockoutBracketLayout(heights18, 164, {
    hasWinnerColumn: true,
    allowAllHalvingTuck: true,
    r1FeedTargets: [0]
  });
  assert.equal(layout18.cardCenters[0][0], layout18.cardCenters[1][0]);
  assert.equal(layout18.colTucked[1], false);
  const r0ToR1Connectors = layout18.connectors.filter(c => c.fromRound === 0 && c.toRound === 1);
  assert.equal(r0ToR1Connectors.length, 1);
  assert.equal(r0ToR1Connectors[0].toMatch, 0);
});

test('generateSectionPlayScheduleData schedules wave byes from the last team backwards and awards 0 points for wave byes', () => {
  const prevFormat = state.selectedFormat;
  const prevTourneyFormat = state.selectedTournamentFormat;
  const prevBowlers = state.totalBowlers;
  const prevSectionSize = state.selectedSectionSize;
  const prevGreens = state.greensAvailable;
  const prevRinks = state.rinksPerGreen;

  const syncDraw = () => {
    const sol = solveTeamRosterForFormatAndMode(
      state.selectedFormat,
      state.totalBowlers,
      state.balancingMode,
      state.selectedTournamentFormat
    );
    setDrawResolutionState({ ok: Boolean(sol), solution: sol });
  };

  try {
    state.selectedTournamentFormat = 'sectionKnockout';
    state.selectedFormat = 'twoBowlPairs';
    state.totalBowlers = 16; // 8 teams -> 2 sections of 4 teams (Team A..D, Team E..H)
    state.selectedSectionSize = 'bestMatch';
    state.greensAvailable = 1;
    state.rinksPerGreen = 8;
    syncDraw();

    const twoRinkSlots = [{ green: 'A', rink: 1 }, { green: 'A', rink: 2 }];
    const { teamScheduleMap } = generateSectionPlayScheduleData({
      availableRinksCount: 2,
      availableRinkSlots: twoRinkSlots
    });

    // Wave 1 plays 2 matches (Teams A..D); Teams H, G, F, E overflow to Wave Bye first
    ['Team A', 'Team B', 'Team C', 'Team D'].forEach((label) => {
      assert.equal(teamScheduleMap[label].games[0].isWaveBye, false);
    });

    ['Team E', 'Team F', 'Team G', 'Team H'].forEach((label) => {
      const firstRow = teamScheduleMap[label].games[0];
      assert.equal(firstRow.isWaveBye, true);
      assert.equal(firstRow.opponent, 'WAVE BYE');
      assert.equal(firstRow.gameNum, null);
    });

    // Every team still plays all 3 section matches with no trailing Wave Bye after its final match
    Object.values(teamScheduleMap).forEach((entry) => {
      const realGames = entry.games.filter(g => !g.isWaveBye);
      assert.equal(realGames.length, 3);
      assert.equal(entry.games[entry.games.length - 1].isWaveBye, false);
    });

    // Wave byes award 0 points and do not count as played results
    const statsTeamH = getTeamSectionStats('Team H', teamScheduleMap['Team H'].games);
    assert.equal(statsTeamH.wins, 0);
    assert.equal(statsTeamH.draws, 0);
    assert.equal(statsTeamH.losses, 0);
    assert.equal(statsTeamH.matchPoints, 0);
    assert.equal(statsTeamH.hasAnyResult, false);

    // On 4 rinks (sufficient for all 4 concurrent matches), zero wave byes occur
    const fourRinkSlots = [
      { green: 'A', rink: 1 },
      { green: 'A', rink: 2 },
      { green: 'A', rink: 3 },
      { green: 'A', rink: 4 }
    ];
    const fourRinkRes = generateSectionPlayScheduleData({
      availableRinksCount: 4,
      availableRinkSlots: fourRinkSlots
    });
    Object.values(fourRinkRes.teamScheduleMap).forEach((entry) => {
      assert.equal(entry.games.some(g => g.isWaveBye), false);
      assert.equal(entry.games.length, 3);
    });
  } finally {
    state.selectedFormat = prevFormat;
    state.selectedTournamentFormat = prevTourneyFormat;
    state.totalBowlers = prevBowlers;
    state.selectedSectionSize = prevSectionSize;
    state.greensAvailable = prevGreens;
    state.rinksPerGreen = prevRinks;
    syncDraw();
  }
});

test('computeKnockoutStageScheduleData and buildKnockoutBracketTeamScheduleMap add wave byes from the last team backwards in Single and Double Life', () => {
  const prevKo5 = matchResultStore['KO_SC_Team 5'];
  const prevKo1 = matchResultStore['KO_SC_Team 1'];
  try {
    const eightTeams = Array.from({ length: 8 }, (_, idx) => ({ label: `Team ${idx + 1}`, bowlers: [] }));

    // 8 teams Single Life on 2 rinks: Round 1 has 4 matches -> 2 waves
    const stage8 = computeKnockoutStageScheduleData(eightTeams, 8, 3, 'singleLife', { availableRinksCount: 2 });
    assert.equal(stage8.stagesByKey['W_1'].wavesCount, 2);
    assert.equal(stage8.stagesByKey['S_2'].wavesCount, 1);
    assert.equal(stage8.stagesByKey['S_3'].wavesCount, 1);

    // Team 1 vs Team 8 is match R1-M1 (contains Team 8 so highest maxTeamPos -> Wave 2)
    //Wait: check exact wave assignments on scorecard
    const singleLifeMap = buildKnockoutBracketTeamScheduleMap(eightTeams, 8, 3, 'singleLife', { availableRinksCount: 2 });
    assert.equal(singleLifeMap.totalScorecardRounds, 4); // 2 waves R1 + 1 Semi + 1 Final
    assert.equal(singleLifeMap.teamRoundStatus['Team 8'][1].isWaveBye, true);
    assert.equal(singleLifeMap.teamRoundStatus['Team 8'][1].shortLabel, 'WAVE BYE');
    assert.equal(singleLifeMap.teamRoundStatus['Team 8'][2].isWaveBye, false);
    assert.equal(singleLifeMap.teamRoundStatus['Team 8'][2].waveNumber, 2);

    // Sufficient rinks (4) produces 0 wave byes
    const sufficientMap = buildKnockoutBracketTeamScheduleMap(eightTeams, 8, 3, 'singleLife', { availableRinksCount: 4 });
    assert.equal(sufficientMap.totalScorecardRounds, 3);
    eightTeams.forEach((t) => {
      assert.equal(Object.values(sufficientMap.teamRoundStatus[t.label]).some(s => s.isWaveBye), false);
    });

    // 12 teams Double Life on 4 rinks:
    // W1 has 4 matches (fits on 4 rinks -> 1 wave), S_2 has 4 W2 + 2 LB-R1 = 6 matches -> 2 waves (LB-R1 waits in Wave 2)
    const twelveTeams = Array.from({ length: 12 }, (_, idx) => ({ label: `Team ${idx + 1}`, bowlers: [] }));
    const stage12 = computeKnockoutStageScheduleData(twelveTeams, 16, 4, 'doubleLife', { availableRinksCount: 4 });
    assert.equal(stage12.stagesByKey['W_1'].wavesCount, 1);
    assert.equal(stage12.stagesByKey['S_2'].wavesCount, 2);

    // Team 5 loses W1 (R1-M1 vs Team 12) and enters LB-R1 in S_2 -> gets WAVE BYE in S_2 Wave 1, plays LB-R1 in Wave 2
    matchResultStore['KO_SC_Team 5'] = { 1: { outcome: 'L' } };
    matchResultStore['KO_SC_Team 1'] = { 1: { outcome: 'W' } };
    const doubleLifeMap = buildKnockoutBracketTeamScheduleMap(twelveTeams, 16, 4, 'doubleLife', { availableRinksCount: 4 });
    assert.equal(doubleLifeMap.teamRoundStatus['Team 5'][1].isWaveBye, false);
    assert.equal(doubleLifeMap.teamRoundStatus['Team 5'][2].isWaveBye, true);
    assert.equal(doubleLifeMap.teamRoundStatus['Team 5'][2].shortLabel, 'WAVE BYE');
    assert.equal(doubleLifeMap.teamRoundStatus['Team 5'][3].isWaveBye, false);
    assert.equal(doubleLifeMap.teamRoundStatus['Team 5'][3].resolvedRoundLabel, 'Elimination R1');
    assert.equal(doubleLifeMap.teamRoundStatus['Team 5'][3].waveNumber, 2);
  } finally {
    if (prevKo5 === undefined) delete matchResultStore['KO_SC_Team 5'];
    else matchResultStore['KO_SC_Team 5'] = prevKo5;
    if (prevKo1 === undefined) delete matchResultStore['KO_SC_Team 1'];
    else matchResultStore['KO_SC_Team 1'] = prevKo1;
  }
});

test('Post Section Play Bracket scorecards schedule wave byes from the last qualifier backwards for pending and resolved qualifiers', () => {
  // Pending qualifiers: Section A #1..#4, Section B #1..#4 on 2 rinks
  const pendingQualifiers = [
    { label: 'Section A #1', isPlaceholder: true },
    { label: 'Section B #1', isPlaceholder: true },
    { label: 'Section A #2', isPlaceholder: true },
    { label: 'Section B #2', isPlaceholder: true },
    { label: 'Section A #3', isPlaceholder: true },
    { label: 'Section B #3', isPlaceholder: true },
    { label: 'Section A #4', isPlaceholder: true },
    { label: 'Section B #4', isPlaceholder: true }
  ];
  const pendingMap = buildKnockoutBracketTeamScheduleMap(pendingQualifiers, 8, 3, 'singleLife', {
    availableRinksCount: 2,
    scorePrefix: 'PS_KO_SC_'
  });
  assert.equal(pendingMap.teamRoundStatus['Section B #4'][1].isWaveBye, true);
  assert.equal(pendingMap.teamRoundStatus['Section B #4'][2].isWaveBye, false);
  assert.equal(pendingMap.teamRoundStatus['Section B #4'][2].waveNumber, 2);

  // Resolved Section Play teams (both numeric Team 1..8 and alphabetic Team A..H): last team overflows to Wave 2 -> gets WAVE BYE in Row 1
  const resolvedQualifiers = [
    { label: 'Team 1' },
    { label: 'Team 5' },
    { label: 'Team 2' },
    { label: 'Team 6' },
    { label: 'Team 3' },
    { label: 'Team 7' },
    { label: 'Team 4' },
    { label: 'Team 8' }
  ];
  const resolvedMap = buildKnockoutBracketTeamScheduleMap(resolvedQualifiers, 8, 3, 'singleLife', {
    availableRinksCount: 2,
    scorePrefix: 'PS_KO_SC_'
  });
  assert.equal(resolvedMap.teamRoundStatus['Team 8'][1].isWaveBye, true);
  assert.equal(resolvedMap.teamRoundStatus['Team 8'][2].isWaveBye, false);
  assert.equal(resolvedMap.teamRoundStatus['Team 8'][2].waveNumber, 2);

  const alphaQualifiers = [
    { label: 'Team A' },
    { label: 'Team E' },
    { label: 'Team B' },
    { label: 'Team F' },
    { label: 'Team C' },
    { label: 'Team G' },
    { label: 'Team D' },
    { label: 'Team H' }
  ];
  const alphaMap = buildKnockoutBracketTeamScheduleMap(alphaQualifiers, 8, 3, 'singleLife', {
    availableRinksCount: 2,
    scorePrefix: 'PS_KO_SC_'
  });
  assert.equal(alphaMap.teamRoundStatus['Team H'][1].isWaveBye, true);
  assert.equal(alphaMap.teamRoundStatus['Team H'][2].isWaveBye, false);
  assert.equal(alphaMap.teamRoundStatus['Team H'][2].waveNumber, 2);
});





