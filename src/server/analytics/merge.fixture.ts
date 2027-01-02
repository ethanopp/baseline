import type { Database } from 'bun:sqlite';
import { placeWorkouts, replaceWorkoutSets, upsertWorkoutSummary } from '../db';
import type { SourceId } from '../sources';
import { muscleLoads, workoutType } from '../workout-types';

/**
 * Sessions recorded by several sources, for tests of merged workouts over any connected sources.
 * Every session is on Saturday 13 June 2026, server-local, so it falls in the last complete week
 * (the cardio effort chart and the Weekly view), the muscle map's four days, the KPI bar's 30 days
 * and the heatmap's month.
 */

/** Monday 15 June 2026, server-local noon. */
export const NOW = new Date(2026, 5, 15, 12);
/** The Sunday the sessions' week starts on. */
export const SESSION_WEEK = '2026-06-07';
export const SESSION_DAY = '2026-06-13';

type Rec = {
  source: SourceId;
  vendorId: string;
  /** Seconds after midnight, server-local, on SESSION_DAY. */
  start: number;
  end: number;
  kind: string;
  imported?: boolean;
  effort?: number;
  avgHr?: number;
  output?: number;
  /** Recorded sets, each on this muscle. */
  sets?: number;
};

const h = (hours: number, minutes = 0, seconds = 0) => hours * 3600 + minutes * 60 + seconds;

/**
 * Each session's records, best lead first with shipped ranks (Tonal, Peloton's own, Oura, an
 * imported copy). Every record of a session reports the same duration, so a total that counts a
 * session twice is off by a whole session. Withings records no workouts.
 */
export const SESSIONS: { name: string; durationS: number; records: Rec[] }[] = [
  {
    name: 'a Peloton run and the Oura run recorded during it, 2 minutes apart',
    durationS: 1800,
    records: [
      { source: 'peloton', vendorId: 's1', start: h(9), end: h(9, 30), kind: 'running', imported: false, effort: 50, avgHr: 150, output: 300 },
      { source: 'oura', vendorId: 's1', start: h(8, 58), end: h(9, 30), kind: 'running', avgHr: 148 },
    ],
  },
  {
    name: 'a Tonal lift with recorded sets and the Oura strength workout during it',
    durationS: 2700,
    records: [
      { source: 'tonal', vendorId: 's2', start: h(11), end: h(11, 45), kind: 'Strength training', sets: 3 },
      { source: 'oura', vendorId: 's2', start: h(11, 1), end: h(11, 44), kind: 'strengthTraining' },
    ],
  },
  {
    name: "Peloton's imported copy of Oura's yardwork, 2 seconds off at the start and 10 at the end, under another type",
    durationS: 2400,
    records: [
      { source: 'oura', vendorId: 's3', start: h(14), end: h(14, 40), kind: 'yardwork' },
      { source: 'peloton', vendorId: 's3', start: h(14, 0, 2), end: h(14, 39, 50), kind: 'cardio', imported: true },
    ],
  },
  {
    name: 'an Oura walk',
    durationS: 1800,
    records: [{ source: 'oura', vendorId: 's4', start: h(17), end: h(17, 30), kind: 'walking' }],
  },
  {
    name: 'a Peloton walk starting as the Oura walk ends: back to back, so its own session',
    durationS: 1800,
    records: [{ source: 'peloton', vendorId: 's5', start: h(17, 30), end: h(18), kind: 'walking', imported: false }],
  },
];

const at = (seconds: number) => new Date(new Date(`${SESSION_DAY}T00:00:00`).getTime() + seconds * 1000).toISOString();

/** Store every session's records, Tonal's sets too. */
export function seedMergeSessions(db: Database): void {
  for (const s of SESSIONS) {
    for (const r of s.records) {
      upsertWorkoutSummary(db, {
        source: r.source,
        vendorId: r.vendorId,
        startedAt: at(r.start),
        endedAt: at(r.end),
        kind: r.kind,
        workoutType: workoutType(r.kind),
        name: null,
        durationS: s.durationS,
        calories: null,
        distanceM: null,
        avgHr: r.avgHr ?? null,
        maxHr: null,
        output: r.output ?? null,
        effort: r.effort ?? null,
        custom: null,
        program: null,
        exerciseCount: null,
        volumeKg: null,
        hrSeries: null,
        intensity: null,
        imported: r.imported ?? null,
      });
      if (r.sets) {
        replaceWorkoutSets(db, r.source, r.vendorId, Array.from({ length: r.sets }, () => ({ movementId: 'mv', muscles: ['chest'] })));
      }
    }
  }
}

export type ExpectedSession = {
  lead: SourceId;
  workoutType: string;
  durationS: number;
  loadsMuscles: boolean;
  /** How many records of connected sources it holds. */
  records: number;
};

/**
 * The person's manual choices the tests make: `split` separates the first session (the Peloton run
 * and the Oura run) into its records; `merge` joins the back-to-back walks (the last two sessions)
 * into one.
 */
export type HandChoices = { split?: boolean; merge?: boolean };

type Session = (typeof SESSIONS)[number];

/** The sessions as the person's choices leave them, each record still best lead first. */
function sessionsAfter(choices: HandChoices): Session[] {
  const [run, lift, yardwork, ouraWalk, pelotonWalk] = SESSIONS as [Session, Session, Session, Session, Session];
  return [
    ...(choices.split ? run.records.map((r) => ({ ...run, records: [r] })) : [run]),
    lift,
    yardwork,
    // Peloton's own walk leads, as the shipped Workout name order says.
    ...(choices.merge ? [{ ...ouraWalk, records: [...pelotonWalk.records, ...ouraWalk.records] }] : [ouraWalk, pelotonWalk]),
  ];
}

/** Store the person's choices, as made with every source connected. */
export function applyHandChoices(db: Database, choices: HandChoices): void {
  // The sessions the choices made: the unchanged ones are SESSIONS' own.
  const groups = sessionsAfter(choices).filter((s) => !SESSIONS.includes(s));
  placeWorkouts(db, groups.map((s) => s.records.map((r) => ({ source: r.source, vendorId: r.vendorId }))));
}

/**
 * The workouts the connected sources' records make: one per session any of them recorded, led by
 * its best record, after the person's choices.
 */
export function expectedSessions(connected: readonly SourceId[], choices: HandChoices = {}): ExpectedSession[] {
  return sessionsAfter(choices).flatMap((s) => {
    const records = s.records.filter((r) => connected.includes(r.source));
    const lead = records[0];
    if (!lead) return [];
    return [
      {
        lead: lead.source,
        workoutType: workoutType(lead.kind),
        durationS: s.durationS,
        loadsMuscles: Boolean(lead.sets) || muscleLoads(lead.kind).muscles.length > 0,
        records: records.length,
      },
    ];
  });
}
