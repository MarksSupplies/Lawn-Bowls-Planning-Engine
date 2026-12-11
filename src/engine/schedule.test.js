import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../state/store.js';
import {
  buildPendingSectionQualifierPlaceholders,
  getSeededBracketTeams
} from './schedule.js';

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
