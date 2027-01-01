import { expect, test } from 'bun:test';
import { ALL_MUSCLES, MUSCLES, muscleChoiceOf, muscleOf, musclesInTitle, sharesOf, storedChoice, withChoice } from './muscles';
import { displayName, kindKey, kindLabel, muscleLoads, WARM_UP_KEY, workoutType } from './workout-types';

test('an activity maps to its workout type whatever its spelling; unknown kinds are other', () => {
  for (const kind of ['strength_training', 'strengthTraining', 'Strength Training']) {
    expect(workoutType(kind)).toBe('strength');
  }
  expect(workoutType('indoor_cycling')).toBe('cardio');
  expect(workoutType('running')).toBe('cardio');
  expect(workoutType('yoga')).toBe('other');
  expect(workoutType('something_new')).toBe('other');
});

test('a title that says warm up or cool down makes a warm-up, whatever the activity; any other keeps the activity type', () => {
  for (const title of ['Pre-Ride Warm Up', 'post-run cool down', '5 min Warm-Up Ride', 'Cool-Down Stretch', 'Warmup', '10 min COOLDOWN']) {
    expect(workoutType('cycling', title)).toBe('warmup');
  }
  for (const title of ['30 min Climb Ride', 'Upward Climb', 'Cool Hits Ride', 'Warming Flow', null, undefined]) {
    expect(workoutType('cycling', title)).toBe('cardio');
  }
});

test("a warm-up's Settings entry is the one warm-up key; any other record's is its kind's key", () => {
  expect(WARM_UP_KEY).toBe('warmupcooldown');
  expect(kindKey('cycling', 'warmup')).toBe(WARM_UP_KEY);
  expect(kindKey('Indoor Cycling', 'cardio')).toBe('indoorcycling');
});

test('an activity loads its muscles from the same table; strength loads every muscle, unknown kinds none', () => {
  expect(muscleLoads('Running').muscles).toEqual(['quads', 'hamstrings', 'glutes', 'calves']);
  expect(muscleLoads('Jumping rope').muscles).toEqual(['calves', 'quads', 'shoulders']);
  expect(muscleLoads('strength_training').muscles).toEqual(ALL_MUSCLES);
  expect(muscleLoads('yoga').muscles).toEqual([]);
});

test("a vendor's muscle name maps to a muscle id whatever its spelling; unknown names are null", () => {
  expect(muscleOf('Chest', {})).toBe('chest');
  expect(muscleOf('Quadriceps', {})).toBe('quads');
  expect(muscleOf('Core', {})).toBe('abs');
  expect(muscleOf('Wings', {})).toBeNull();
});

test('one Back muscle: traps, lats, lower back and the old ids all mean back', () => {
  for (const name of ['Back', 'Lower Back', 'lower_back', 'lowerBack', 'Upper Back', 'Lats', 'Latissimus Dorsi', 'Traps', 'Trapezius', 'Rhomboids']) {
    expect(muscleOf(name, {})).toBe('back');
  }
  expect(MUSCLES.filter((m) => /back|lats|traps/i.test(m.id))).toEqual([{ id: 'back', label: 'Back' }]);
});

test("Peloton's muscle names map: low and mid back are back, hips are glutes", () => {
  for (const name of ['low_back', 'Low Back', 'mid_back', 'Mid Back']) expect(muscleOf(name, {})).toBe('back');
  for (const name of ['hips', 'Hips']) expect(muscleOf(name, {})).toBe('glutes');
});

test('reported muscle weights become shares of 1: names of one muscle add up, unknown names and no weight drop out', () => {
  const shares = sharesOf([
    { name: 'glutes', weight: 30 },
    { name: 'low_back', weight: 10 },
    { name: 'mid_back', weight: 5 },
    { name: 'traps', weight: 3 },
    { name: 'lats', weight: 2 },
    { name: 'hip_flexors', weight: 25 },
    { name: 'calves', weight: 0 },
  ], {});
  expect(shares).toEqual({ glutes: 0.6, back: 0.4 });
  expect(sharesOf([{ name: 'hips', weight: 1 }, { name: 'glutes', weight: 1 }], {})).toEqual({ glutes: 1 });
  expect(sharesOf([{ name: 'hip_flexors', weight: 20 }], {})).toBeNull();
  expect(sharesOf([], {})).toBeNull();
});

test("the owner's choice for a name wins over the shipped mapping, whatever its spelling; ignore counts nowhere", () => {
  const owner = { core: 'obliques', chest: 'ignore', wings: 'back' } as const;
  expect(muscleOf('Core', owner)).toBe('obliques');
  expect(muscleOf('Wings', owner)).toBe('back');
  expect(muscleChoiceOf('Chest', owner)).toBe('ignore');
  expect(muscleOf('Chest', owner)).toBeNull();
  expect(muscleOf('Quadriceps', owner)).toBe('quads');
  expect(muscleChoiceOf('Serratus', owner)).toBeNull();
  expect(
    sharesOf(
      [
        { name: 'core', weight: 1 },
        { name: 'wings', weight: 1 },
        { name: 'chest', weight: 2 },
      ],
      owner,
    ),
  ).toEqual({ obliques: 0.5, back: 0.5 });
});

test('a choice equal to the shipped mapping is not stored; any other is, by name key', () => {
  expect(withChoice({}, 'Serratus', 'chest')).toEqual({ serratus: 'chest' });
  expect(withChoice({}, 'Core', 'ignore')).toEqual({ core: 'ignore' });
  expect(withChoice({ core: 'obliques', serratus: 'chest' }, 'Core', 'abs')).toEqual({ serratus: 'chest' });
  expect(withChoice({ core: 'obliques' }, 'core', 'biceps')).toEqual({ core: 'biceps' });
});

test("Tonal's eleven muscles and no others: inner and outer thigh names, old adductors too, are glutes", () => {
  expect(MUSCLES.map((m) => m.label)).toEqual([
    'Chest', 'Shoulders', 'Biceps', 'Triceps', 'Abs', 'Obliques', 'Quads', 'Back', 'Glutes', 'Hamstrings', 'Calves',
  ]);
  for (const name of ['adductors', 'Adductor', 'inner_thighs', 'abductors', 'Abductor', 'hips']) expect(muscleOf(name, {})).toBe('glutes');
});

test('a forearm name counts toward no muscle, as an ignored name: its share goes to the other muscles', () => {
  for (const name of ['Forearms', 'forearm', 'FOREARM']) {
    expect(muscleChoiceOf(name, {})).toBe('ignore');
    expect(muscleOf(name, {})).toBeNull();
  }
  expect(sharesOf([{ name: 'forearms', weight: 50 }, { name: 'biceps', weight: 30 }, { name: 'back', weight: 10 }], {})).toEqual({
    biceps: 0.75,
    back: 0.25,
  });
  expect(musclesInTitle('Forearm Burner')).toEqual([]);
  // Ignoring it is the shipped mapping, so choosing ignore stores nothing.
  expect(withChoice({}, 'Forearms', 'ignore')).toEqual({});
  // The owner may still map a forearm name to a muscle.
  expect(muscleOf('Forearms', { forearms: 'biceps' })).toBe('biceps');
});

test('a choice stored as forearms, before it was retired, reads as ignored; stored data is not rewritten', () => {
  expect(storedChoice('forearms')).toBe('ignore');
  expect(storedChoice('chest')).toBe('chest');
  expect(storedChoice('ignore')).toBe('ignore');
  for (const bad of ['nope', 'Chest', 'toString', null, 3]) expect(storedChoice(bad)).toBeNull();
  const owner = { grip: 'forearms', pecs: 'biceps' } as const;
  expect(muscleChoiceOf('Grip', owner)).toBe('ignore');
  expect(muscleOf('Pecs', owner)).toBe('biceps');
  expect(sharesOf([{ name: 'grip', weight: 1 }, { name: 'pecs', weight: 1 }], owner)).toEqual({ biceps: 1 });
});

const UPPER = ['chest', 'shoulders', 'biceps', 'triceps', 'back'];
const LOWER = ['quads', 'glutes', 'hamstrings', 'calves'];
/** In MUSCLES order, as musclesInTitle returns them. */
const ordered = (ids: string[]) => ALL_MUSCLES.filter((m) => ids.includes(m));

test('each title word names its muscles', () => {
  const words: [string, string[]][] = [
    ['Upper Body', UPPER],
    ['Lower Body', LOWER],
    ['Legs', LOWER],
    ['Leg Day', LOWER],
    ['Push', ['chest', 'shoulders', 'triceps']],
    ['Pull', ['back', 'biceps']],
    ['Core', ['abs', 'obliques']],
    ['Arms', ['biceps', 'triceps']],
    ['Arm Blast', ['biceps', 'triceps']],
    ['Full Body', [...ALL_MUSCLES]],
    ['Total Body', [...ALL_MUSCLES]],
    ['20 min Barre', [...LOWER, 'abs']],
  ];
  for (const [title, muscles] of words) expect(musclesInTitle(title)).toEqual(ordered(muscles));
});

test("several words in a title combine, a muscle's own name counts, and two words are read before one", () => {
  expect(musclesInTitle('Upper Body Push')).toEqual(ordered(UPPER));
  expect(musclesInTitle('Core & Arms')).toEqual(['biceps', 'triceps', 'abs', 'obliques']);
  expect(musclesInTitle('Glutes and Hamstrings')).toEqual(['glutes', 'hamstrings']);
  expect(musclesInTitle('Lower Back Rescue')).toEqual(['back']);
  expect(musclesInTitle('Power Hour')).toEqual([]);
});

test('a strength workout loads the muscles its title names, else every muscle; cardio ignores its title', () => {
  expect(muscleLoads('Strength training', 'Push & Pull').muscles).toEqual(ordered(['chest', 'shoulders', 'triceps', 'back', 'biceps']));
  expect(muscleLoads('Strength training', 'Power Hour').muscles).toEqual(ALL_MUSCLES);
  expect(muscleLoads('Strength training', null).muscles).toEqual(ALL_MUSCLES);
  expect(muscleLoads('Running', 'Legs and Arms').muscles).toEqual(muscleLoads('Running').muscles);
  expect(muscleLoads('Strength training', 'Push & Pull').from).toBe('title');
  expect(muscleLoads('Strength training', 'Power Hour').from).toBe('activity');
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
  for (const [kind, type, loads] of rows) expect<unknown>([kind, workoutType(kind), muscleLoads(kind).muscles]).toEqual([kind, type, loads]);
  expect(muscleLoads('strength', '20 min Upper Body Strength').muscles).toEqual(ordered(UPPER));
});

test('kindLabel shows a raw activity value as Title Case words', () => {
  const cases: [string, string][] = [
    ['walking', 'Walking'],
    ['strengthTraining', 'Strength Training'],
    ['houseWork', 'House Work'],
    ['bike_bootcamp', 'Bike Bootcamp'],
    ['Strength training', 'Strength Training'],
    ['HIIT', 'HIIT'],
    ['HIITWorkout', 'HIIT Workout'],
    ['hip-hop', 'Hip Hop'],
    ['  cross   training ', 'Cross Training'],
    ['unknown', 'Unknown'],
  ];
  for (const [kind, label] of cases) expect(kindLabel(kind)).toBe(label);
});

test("kindLabel reads a source's code names and acronyms as their plain words", () => {
  const cases: [string, string][] = [
    ['caesar', 'Row'],
    ['caesar_bootcamp', 'Row Bootcamp'],
    ['hiit', 'HIIT'],
    ['Hiit', 'HIIT'],
    ['strength_training', 'Strength Training'],
    ['', ''],
  ];
  for (const [kind, label] of cases) expect(kindLabel(kind)).toBe(label);
});

test("displayName keeps a source's title and labels a bare activity", () => {
  expect(displayName(null, 'walking')).toBe('Walking');
  // Oura stores the raw activity as the name of an unlabelled workout.
  expect(displayName('walking', 'walking')).toBe('Walking');
  expect(displayName('30 min Hip Hop Run', 'running')).toBe('30 min Hip Hop Run');
  expect(displayName('Walking', 'walking')).toBe('Walking');
});
