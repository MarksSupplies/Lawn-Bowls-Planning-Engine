import test from 'node:test';
import assert from 'node:assert/strict';
import {
  state,
  priorityGreens,
  MAX_ROSTER_NAME_LENGTH,
  sanitizeRosterEntryName,
  normalizeLoadedState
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
  computeEqualizedMatchCardHeights
} from './schedule.js';
import {
  calculateKnockoutBracketByesCount,
  calculateRoundRobinMinRepeatOpponents,
  solveTeamRosterForFormatAndMode,
  resolveBestFitSelection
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



