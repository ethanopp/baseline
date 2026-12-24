import { expect, test } from 'bun:test';
import { workoutType } from './workout-types';

test('an activity maps to its workout type whatever its spelling; unknown kinds are other', () => {
  for (const kind of ['strength_training', 'strengthTraining', 'Strength Training']) {
    expect(workoutType(kind)).toBe('strength');
  }
  expect(workoutType('indoor_cycling')).toBe('cardio');
  expect(workoutType('running')).toBe('cardio');
  expect(workoutType('yoga')).toBe('other');
  expect(workoutType('something_new')).toBe('other');
});
