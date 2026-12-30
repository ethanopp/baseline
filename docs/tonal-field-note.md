# Tonal field note

**Source of these facts: the fake (`src/server/sources/tonal.fake.ts`) and toneget's code and README sample, except the per-set field names and value types, which come from the owner's real data: the names are the recorded key list `src/server/sources/tonal.set-keys.ts` (names only, no values copied), and a test fails if the reader reads a set field not on it.** The movement's equipment fields follow the community client ts-tonal-client's movement type (https://github.com/dlwiest/ts-tonal-client, `src/types/movements.ts`), marked "community client" below. Every "present" below means "present in toneget's sample or code"; every "fake only" means a field name Baseline guessed and the fake serves, which a real sync must confirm or correct. Field names are read in one place, the readers in `src/server/sources/tonal.ts` (per-set names in its `SET_FIELDS` table), so a correction lands there.

Tonal has no public API. Baseline signs in the way Tonal's app does (Auth0 password grant against `tonal.auth0.com` with Tonal's public client id and scope `openid profile email offline_access`), as toneget does (https://github.com/curlrequests/toneget, MIT). The password is used once; only the refresh token is stored. API calls carry the id token. toneget never refreshes, so whether Auth0 rotates the refresh token is unknown: Baseline keeps the old one when no new one comes back.

## What is stored

Everything is stored as received in `raw_records` (`source = 'tonal'`). These kind names are stable; later views read them.

| Data | Endpoint | `raw_records.kind` | Keyed by | Source of the shape |
| --- | --- | --- | --- | --- |
| User | `/v6/users/userinfo` | `user` | user id | toneget |
| Profile (totals) | `/v6/users/{userId}/profile` | `profile` | user id | toneget |
| Workout activities, with every set inline (`workoutSetActivity`) | `/v6/users/{userId}/workout-activities`, paged by `pg-offset`/`pg-limit` headers, `pg-total` in the response | `workout_activity` | activity `id` | toneget |
| Workout details (title, type) | `/v6/workouts/{workoutId}` | `workout` | workout id | toneget |
| Movements | `/v6/movements` | `movement` | movement `id` | **guess**: not in toneget. A 403 or 404 is tolerated and the sync log says `not offered: movements` |
| Strength score history | `/v6/users/{userId}/strength-scores/history?limit=5000&endDate=<today>` | `strength_score_history` | entry `id`, else its date | toneget |
| Current strength scores (regions, muscles) | `/v6/users/{userId}/strength-scores/current` | `strength_score_current` | user id (one record, the array as received) | toneget |
| Muscle readiness (0 to 100 per muscle, 100 recovered) | `/v6/users/{userId}/muscle-readiness/current` | `muscle_readiness` | user id (one record, the object as received; `fetched_at` is when it was read) | **community client** (ts-tonal-client's `getMuscleReadiness` and `TonalMuscleReadiness`: one object of eleven muscle names to a score, no Forearms), **unconfirmed on a real account**. Read last; a 403 or 404 is tolerated and the sync log says `not offered: muscle readiness`; any other error keeps the rest of the sync, which still succeeds, and shows on Tonal's status line |

From those, each sync also rebuilds:
- `workout_summaries`: one common record per activity, kind `Strength training`, typed `strength`.
- `daily_scores.strength_score`: the overall score, the last history entry of each server-local day.
- `strength_sets`: one row per set with a `movementId` (movement, the activity's start, weight (per cable), Tonal's set volume and estimated one-rep max in kg, reps, the set's duration in seconds), replaced per activity. Warm-up sets are stored like any other. A set of the movement named `Rest` is stored without its duration, since a pause is no training.
- `movements`: one row per movement record (name, `muscleGroups` as a JSON array, `[]` when absent, equipment: on the machine (`onMachine`), the attachment `onMachineInfo.accessory`, else `Machine`; then any `offMachineAccessory`, joined with `, `, as in `Handles, Bench`; null off the machine with no accessory).
- `daily_scores.strength_upper`, `strength_lower`, `strength_core`: the region scores from the same entry as the overall one.
- `muscle_scores`: each muscle's current score and region (upper, lower or core), from `strength_score_current`, replaced whole on each sync. Muscles under any other region (such as `Overall`) are skipped; with no current record the old rows stay.
- `muscle_readiness`: each muscle's readiness score as Tonal named it, with `read_at` the raw record's `fetched_at`, replaced whole from the `muscle_readiness` record. With no record the old rows stay. Names are read into the twelve muscles through `muscleOf` on read (`analytics/readiness.ts`); levels and how old a reading may be are `READINESS_LEVELS` and `READINESS_MAX_AGE_MS` in `analytics/muscle-load.ts`. `bun run readiness` prints the stored reading.

The workout list is **oldest first** (observed on the owner's account, 2026-12-28), so new workouts arrive at its end. It is walked through `sources/walk.ts` as an oldest-first list: once in full with its offset saved per page in `sync_cursors` (`tonal`, `workout_activity`), the cursor then holding where the list ended. After that, each sync reads from `TAIL_OVERLAP` (20) workouts before that saved end to the end. If the first workout it reads is not one already stored (more workouts were deleted than the overlap), it reads the list again from the start. A cursor saved by the earlier newest-first walk (`offset` 0) gives one full read, which picks up any workouts it missed.

Deletions: Tonal stops listing a workout the person deletes, and only a read of the whole list can show that. So about once a day (`RECONCILE_EVERY_HOURS`, 20 hours after the last complete read, kept as `reconciledAt` in the same cursor) the sync reads the list whole from offset 0, about 3 requests for 250 workouts, which also stores a workout that arrived late anywhere in the list. Only when that read reached the end and its distinct activity ids equal `pg-total` are the stored activities it did not list marked in `gone_at_source`; from then on they leave Workout History, every count, and the workout sheet's "how many times" and "last time" and Effort by movement (which read activities through `tonalActivities`, which joins `connectedWorkouts`). The Strength page's movement list reads `strength_sets` directly and still lists a deleted workout's sets. Their raw records and summaries are kept, and a later listing brings them back unchanged. A read that fails or is rate-limited part way marks nothing and is tried again on the next run. A 403 or 404 on a workout (template) detail is not taken as deletion. A review once saw 3 deletions and 1 addition take the count from 250 to 251 on the fake: that came from deleted activities never being reflected (their raw records stayed and were normalized every run), not from the walk. **Unconfirmed:** that `pg-total` counts exactly the listed workouts after a deletion on the real API (the header name is from toneget).

## The fields

| Field | Status | Where |
| --- | --- | --- |
| Movement | present | set `movementId` |
| Weight (lb) | present (real data) | set `avgWeight`, Tonal's average resistance **per cable**; 0 or less means no value. `baseWeight`, `minWeight` and `maxWeight` are present but not read |
| Set volume (lb) | present (real data) | set `totalOnMachineVolume`, else `volume` when it is absent (ts-tonal-client's fallback). Tonal's own figure, which adds up to the workout's `totalVolume`; never `avgWeight` × `repCount`, since weight is per cable. Per-set `totalVolume` is present but not read |
| Reps | present | set `repCount` |
| Set duration (s) | present (real data) | set `duration`, seconds; on 8,937 of 9,302 of the owner's sets (2026-12-30), 31 s on average. 0 or absent means no value; the sets without one, `Rest` entries aside, have no reps and no volume (skipped) |
| Estimated one-rep max | present | set `oneRepMax` |
| Range of motion | present (real data) | set `rom`, a number; 0 means not measured (read as no value). Unit unconfirmed: shown as received, with no unit |
| Power | present (real data) | set `maxConPower`, the peak, a number; 0 means not measured (read as no value). Unit unconfirmed: shown as "Peak power" with no unit. toneget also trims `velAtMaxConPower` and `weightAtMaxConPower` (not read) |
| Time under tension | fake only | set `timeUnderTension` (not read) |
| Reps in reserve | present (real data) | set `repsInReserve`, a decimal or null |
| Target reps | present (real data) | set `prescribedReps`; absent on some sets |
| Warm-up flag | present (real data) | set `warmUp`, a boolean (1 / 0 also accepted) |
| Mode (eccentric, chains, …) | present, not read | set `weightControlMode`, a numeric code of unknown meaning; no mode is shown |
| Effort percent | none | Tonal's sets have no effort percent |
| Work | present (real data) | set `totalConcentricWork`, a number; 0 means not measured (read as no value). Unit unconfirmed: shown with no unit |
| Consistency | none, not read | set `inconsistencyScore` is -1 when not measured and higher is worse; no consistency is shown |
| Muscle group | fake only | movement `muscleGroups`; depends on the guessed movements endpoint |
| Equipment | community client | movement `onMachine` (boolean), `onMachineInfo.accessory`, `offMachineAccessory` |
| Skill level | unknown | not in toneget or the fake |
| Workout start | present | activity `beginTime` |
| Workout end / duration | fake only | activity `endTime`, else `beginTime` + `totalDuration` (else `duration`) seconds |
| Volume (lb) | present | activity `totalVolume` |
| Custom flag | present (rule) | activity `workoutType`: anything outside `PROGRAM`, `ON_DEMAND`, `QUICK_FIT`, `LIVE`, `MOVEMENT`, `ASSESSMENT` is the person's own (toneget's rule) |
| Program or category | present | activity `workoutType` (`PROGRAM`, `ON_DEMAND`, …); stored as the common record's `program` as a readable category (`Program`, `On demand`, …, from the table in `tonal.ts`) for catalogue workouts, null for custom ones. A program's own name is unknown |
| Workout name | present | workout detail `title` (else `name`) |
| Number of exercises | derived | distinct `movementId` among the sets |
| Calories, heart rate | unknown | not read; the common record leaves them null |
| Strength score: overall, upper, lower, core | present | history entry `overall`, `upper`, `lower`, `core` |
| Strength score date | fake only | history entry `activityTime` (else `createdAt`) |
| Strength score per region and muscle | present | current: `strengthBodyRegion` + `score`, each with `familyActivity[]` of `strengthFamily` + `score` (+ `updatedAt`) |

## Is it enough?

- **Strength page** (score tiles and region scores): yes, if the real data matches toneget. Tiles and charts from `strength_score_history` (`overall`, `upper`, `lower`, `core`). The history date field is the open question. Each muscle's score from `strength_score_current` is stored but no longer shown.
- **Time and volume by muscle** (Strength page): from each set's stored duration and volume in `strength_sets` (Tonal's own figures; volume is not `avgWeight` × `repCount`) and `movements`. The movement's first listed muscle group gets the whole set and every other half, each read through `muscleOf`. A movement with no muscle group (the movements endpoint is missing or names none) is in no row. The rows do not add up to the activity's `totalVolume`, which the Volume figure shows.
- **Movement list** (Strength page, best value per movement): yes. Built from `strength_sets` and `movements` by `analytics/movements.ts`. The value is decided per movement over all its stored sets: Tonal's `oneRepMax` when any set of that movement has one, else the heaviest `avgWeight` (per cable); a workout's value is the highest among its sets. `oneRepMax` is assumed to be in pounds like `avgWeight` (unconfirmed). Every set counts here, warm-ups too. Movement names, muscle groups and equipment need the movements endpoint; without a movement record the row shows `Movement <id>` and no muscle group.
- **Soreness map** (sets per muscle): only if the movements endpoint exists and carries muscle groups: sets give `movementId`, and the muscles come from the movement record. The normalizer writes every set to the common `workout_sets` table with its movement's `muscleGroups` as Tonal named them; they are read into Baseline's muscles through `muscleOf` (`src/server/muscles.ts`, where a name real data uses is added as an alias, and the owner's choices in Settings' Muscle names win). A name neither knows is not counted, and Settings flags it. Without the endpoint the sets have no muscles, and the map estimates Tonal workouts like any other (shown as "estimated" in its drill-down).

- **Workout detail sheet** (choosing a Tonal workout in Workout History): from the stored `workout_activity` payloads, read by `readTonalActivity` in `tonal.ts` and loaded by `analytics/tonal-activities.ts`, the one place a view reads Tonal's raw activities, only those with a workout record Tonal still lists (Effort by movement reuses it). "How many times" and "last time" key on the activity's `workoutId`; an activity without one has neither. Tiles: duration, `totalVolume`, the sum of set work, sets, reps and distinct movements. The per-set columns are warm-up, weight, reps (done/target), volume, 1RM, RIR, ROM, peak power and work. Volume is Tonal's own per set (the exercise total adds those); weight is per cable, which the sheet says once in a line above the exercises. The table shows a column only when some set of that workout has the field, so a field Tonal does not send, or sends as "not measured", gives no column and no zero. A unit that is not confirmed is not shown: ROM, peak power and work are bare numbers. Warm-up sets are marked, and counted everywhere except Effort by movement.
- **Effort by movement** (Strength page's movement list): from the same activities, through `analytics/effort-by-movement.ts`, using each set's `repsInReserve` and `warmUp` as `SET_FIELDS` reads them. Over the last 30 days, a set counts when it has a movement and an estimate and is not a warm-up; the zone cutoffs (easy at 4 or more reps in reserve, optimal from 1, max below), the room-to-push share and the window are in `analytics/effort-zones.ts`. The figures sit under each movement's row in the list; with no counted set the rows show no effort. Warm-ups are left out here only; they still count everywhere else.

## To confirm on the first real sync

Run each against `data/app.db` and fix the readers in `tonal.ts`, the fake and this note to match.

Read a value's type with `json_type`, as in `SELECT json_type(s.value, '$.warmUp') …`, never from a query's printed value: SQLite prints JSON `true` / `false` as `1` / `0`, which is how the warm-up flag was once recorded wrongly as a number (issue #81, corrected in #141).

- [x] Is the workout list newest first? No: oldest first (observed 2026-12-28).
  `SELECT vendor_id, json_extract(payload, '$.beginTime') FROM raw_records WHERE source = 'tonal' AND kind = 'workout_activity' ORDER BY rowid LIMIT 5;`
- [x] What fields does a set have? Checked on the owner's data (see the fields table): `prescribedReps`, `warmUp`, `rom`, `maxConPower`, `totalConcentricWork`, `repsInReserve`, `weightControlMode`, `inconsistencyScore`, and (key list of 2026-12-27) `avgWeight`, `baseWeight`, `minWeight`, `maxWeight`, `volume`, `totalVolume`, `totalOnMachineVolume`, but no `weight`; and `duration` (2026-12-30); no effort percent. The names are kept in `src/server/sources/tonal.set-keys.ts`. Still open:
  - the units of `rom`, `maxConPower` and `totalConcentricWork` (shown with no unit until known);
  - what each `weightControlMode` code means (not read until known);
  - the name of time under tension, if Tonal sends it;
  - is there a skill level?
  `SELECT DISTINCT j.key FROM raw_records, json_each(json_extract(payload, '$.workoutSetActivity[0]')) j WHERE source = 'tonal' AND kind = 'workout_activity';`
  A set's first entry may not carry every key; to see every key any set has:
  `SELECT DISTINCT j.key FROM raw_records, json_each(json_extract(payload, '$.workoutSetActivity')) s, json_each(s.value) j WHERE source = 'tonal' AND kind = 'workout_activity';`
- [ ] Is `oneRepMax` in pounds, like `avgWeight`? Compare it with the weight of the same set (a one-rep max well below it means it is not):
  `SELECT json_extract(s.value, '$.movementId'), json_extract(s.value, '$.avgWeight'), json_extract(s.value, '$.repCount'), json_extract(s.value, '$.oneRepMax') FROM raw_records, json_each(json_extract(payload, '$.workoutSetActivity')) s WHERE source = 'tonal' AND kind = 'workout_activity' LIMIT 20;`
- [x] Should the normalizer skip warm-up sets? No: warm-ups (`warmUp`, a boolean) count everywhere except Effort by movement, and the sheet marks them.
- [ ] What fields does an activity have (end time, duration, calories, heart rate)?
  `SELECT DISTINCT j.key FROM raw_records, json_each(payload) j WHERE source = 'tonal' AND kind = 'workout_activity';`
- [ ] Does the movements endpoint exist, and does it carry muscle groups?
  `SELECT count(*), json_extract(payload, '$.muscleGroups') FROM raw_records WHERE source = 'tonal' AND kind = 'movement' LIMIT 1;`
  and the last Tonal row of `sync_runs` (`not offered: movements` means it does not).
- [ ] Which equipment values occur (is an empty `offMachineAccessory` `''` or missing; any placeholder such as `None`)?
  `SELECT json_extract(payload,'$.onMachine'), json_extract(payload,'$.onMachineInfo.accessory'), json_extract(payload,'$.offMachineAccessory'), count(*) FROM raw_records WHERE source='tonal' AND kind='movement' GROUP BY 1,2,3;`
- [ ] Which `workoutType` values occur, and where a program's name lives?
  `SELECT json_extract(payload, '$.workoutType'), count(*) FROM raw_records WHERE source = 'tonal' AND kind = 'workout_activity' GROUP BY 1;`
- [ ] What fields does a strength-score history entry have (its date field)?
  `SELECT DISTINCT j.key FROM raw_records, json_each(payload) j WHERE source = 'tonal' AND kind = 'strength_score_history';`
- [ ] Does the muscle readiness endpoint exist, and is its shape one object of muscle name to score? Run `bun run readiness` and compare each score with the Tonal app; `not offered: muscle readiness` in the last Tonal row of `sync_runs` means Tonal refused it.
  `SELECT payload, fetched_at FROM raw_records WHERE source = 'tonal' AND kind = 'muscle_readiness';`
- [ ] Does a refresh return a new refresh token? Compare `connections.refresh_token` for `tonal` before and after a sync more than a day after connecting.
