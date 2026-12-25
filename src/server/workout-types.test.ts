import { expect, test } from 'bun:test';
import { ALL_MUSCLES, muscleOf } from './muscles';
import { muscleLoads, workoutType } from './workout-types';

test('an activity maps to its workout type whatever its spelling; unknown kinds are other', () => {
  for (const kind of ['strength_training', 'strengthTraining', 'Strength Training']) {
    expect(workoutType(kind)).toBe('strength');
  }
  expect(workoutType('indoor_cycling')).toBe('cardio');
  expect(workoutType('running')).toBe('cardio');
  expect(workoutType('yoga')).toBe('other');
  expect(workoutType('something_new')).toBe('other');
});

test('an activity loads its muscles from the same table; strength loads every muscle, unknown kinds none', () => {
  expect(muscleLoads('Running')).toEqual(['quads', 'hamstrings', 'glutes', 'calves']);
  expect(muscleLoads('strength_training')).toEqual(ALL_MUSCLES);
  expect(muscleLoads('yoga')).toEqual([]);
});

test("a vendor's muscle name maps to a muscle id whatever its spelling; unknown names are null", () => {
  expect(muscleOf('Chest')).toBe('chest');
  expect(muscleOf('Quadriceps')).toBe('quads');
  expect(muscleOf('Lower Back')).toBe('lowerBack');
  expect(muscleOf('lower_back')).toBe('lowerBack');
  expect(muscleOf('Back')).toBe('lats');
  expect(muscleOf('Core')).toBe('abs');
  expect(muscleOf('Wings')).toBeNull();
});
