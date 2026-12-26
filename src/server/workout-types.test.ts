import { expect, test } from 'bun:test';
import { ALL_MUSCLES, MUSCLES, muscleOf, musclesInTitle } from './muscles';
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
  expect(muscleOf('Core')).toBe('abs');
  expect(muscleOf('Wings')).toBeNull();
});

test('one Back muscle: traps, lats, lower back and the old ids all mean back', () => {
  for (const name of ['Back', 'Lower Back', 'lower_back', 'lowerBack', 'Upper Back', 'Lats', 'Latissimus Dorsi', 'Traps', 'Trapezius', 'Rhomboids']) {
    expect(muscleOf(name)).toBe('back');
  }
  expect(MUSCLES.filter((m) => /back|lats|traps/i.test(m.id))).toEqual([{ id: 'back', label: 'Back' }]);
});

const UPPER = ['chest', 'shoulders', 'biceps', 'triceps', 'forearms', 'back'];
const LOWER = ['quads', 'adductors', 'glutes', 'hamstrings', 'calves'];
/** In MUSCLES order, as musclesInTitle returns them. */
const ordered = (ids: string[]) => ALL_MUSCLES.filter((m) => ids.includes(m));

test('each title word names its muscles', () => {
  const words: [string, string[]][] = [
    ['Upper Body', UPPER],
    ['Lower Body', LOWER],
    ['Legs', LOWER],
    ['Leg Day', LOWER],
    ['Push', ['chest', 'shoulders', 'triceps']],
    ['Pull', ['back', 'biceps', 'forearms']],
    ['Core', ['abs', 'obliques']],
    ['Arms', ['biceps', 'triceps', 'forearms']],
    ['Arm Blast', ['biceps', 'triceps', 'forearms']],
    ['Full Body', [...ALL_MUSCLES]],
    ['Total Body', [...ALL_MUSCLES]],
  ];
  for (const [title, muscles] of words) expect(musclesInTitle(title)).toEqual(ordered(muscles));
});

test("several words in a title combine, a muscle's own name counts, and two words are read before one", () => {
  expect(musclesInTitle('Upper Body Push')).toEqual(ordered(UPPER));
  expect(musclesInTitle('Core & Arms')).toEqual(['biceps', 'triceps', 'forearms', 'abs', 'obliques']);
  expect(musclesInTitle('Glutes and Hamstrings')).toEqual(['glutes', 'hamstrings']);
  expect(musclesInTitle('Lower Back Rescue')).toEqual(['back']);
  expect(musclesInTitle('Power Hour')).toEqual([]);
});

test('a strength workout loads the muscles its title names, else every muscle; cardio ignores its title', () => {
  expect(muscleLoads('Strength training', 'Push & Pull')).toEqual(ordered(['chest', 'shoulders', 'triceps', 'back', 'biceps', 'forearms']));
  expect(muscleLoads('Strength training', 'Power Hour')).toEqual(ALL_MUSCLES);
  expect(muscleLoads('Strength training', null)).toEqual(ALL_MUSCLES);
  expect(muscleLoads('Running', 'Legs and Arms')).toEqual(muscleLoads('Running'));
});

test("Peloton's discipline slugs map to their type and muscles", () => {
  const rows: [string, string, readonly string[]][] = [
    ['strength', 'strength', ALL_MUSCLES],
    ['caesar', 'cardio', ['back', 'quads', 'glutes', 'hamstrings', 'biceps']],
    ['caesar_bootcamp', 'cardio', ['back', 'quads', 'glutes', 'hamstrings', 'biceps']],
    ['bike_bootcamp', 'cardio', ['quads', 'glutes', 'hamstrings', 'calves', 'abs', 'shoulders']],
    ['circuit', 'cardio', ['quads', 'glutes', 'hamstrings', 'calves', 'abs', 'shoulders']],
    ['cardio', 'cardio', ['quads', 'glutes', 'hamstrings', 'calves', 'abs', 'shoulders']],
  ];
  for (const [kind, type, loads] of rows) expect<unknown>([kind, workoutType(kind), muscleLoads(kind)]).toEqual([kind, type, loads]);
  expect(muscleLoads('strength', '20 min Upper Body Strength')).toEqual(ordered(UPPER));
});
