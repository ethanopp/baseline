# Peloton field note

**Source of these facts: the fake (`src/server/sources/peloton.fake.ts`) and the community notes only. The owner's real sync has not run yet.** The community notes are https://github.com/edwork/homeassistant-peloton-sensor/blob/master/docs/api.md, licensed Apache-2.0: Baseline adapts the requests and response facts they describe, with attribution in `src/server/sources/peloton.ts`, and copies no code. Every "notes" below means "described in the community notes"; every "guess" means a field name Baseline reads and the fake serves that the notes do not show, which a real sync must confirm or correct. Field names are read in one place, the readers at the top of the normalizer in `src/server/sources/peloton.ts`, so a correction lands there.

## Signing in

Peloton has no public API. Baseline signs in the way Peloton's web and iOS apps do, settled on the owner's account on 2026-12-26:

- `POST https://auth.onepeloton.com/oauth/token` with JSON `grant_type: password`, the apps' client id (in the constants block of `peloton.ts`), `scope: openid offline_access`, username and password. It returns an access token, a refresh token and `expires_in`.
- The Peloton user id is the access token's `http://onepeloton.com/user_id` claim. Connecting makes no other call.
- The password is used once, inside the connect request, and never stored or logged; only the tokens and the user id are kept in `connections`. No token value is logged.
- A sign-in is attempted exactly once, whatever it answers: sign-ins are rate limited per IP (notes). A 429 says to wait a few minutes; `mfa_required` says multi-factor accounts are not supported.
- A refresh (`grant_type: refresh_token`) returns no new refresh token (notes), so the stored one stays in use. When Peloton refuses it (400, 401, 403 or `invalid_grant`), `sources/tokens.ts` forgets both tokens: the Peloton row asks to reconnect, and later scheduled runs stop with "Peloton has no saved token; connect again" without calling Peloton, until the person reconnects in Settings.
- `/oauth/revoke` exists (notes); Baseline does not call it yet.

Every API call sends `Authorization: Bearer <access token>`, `Accept: application/json` and `Peloton-Platform: web`.

## What is stored

Everything is stored as received in `raw_records` (`source = 'peloton'`). These kind names are stable; later views read them (the workout sheet's Performance charts read `performance_graph`). The Cardio page reads only the common record.

| Data | Endpoint | `raw_records.kind` | Keyed by | Source of the shape |
| --- | --- | --- | --- | --- |
| User | `/api/me` | `user` | user id | notes |
| Settings | `/api/user/{userId}/settings` | `settings` | user id | **guess**: a 403 or 404 is tolerated and the sync log says `not offered: settings` |
| Overview (totals) | `/api/user/{userId}/overview` | `overview` | user id | **guess**: tolerated like settings |
| Workouts, with the class and instructor joined | `/api/user/{userId}/workouts?joins=ride,ride.instructor&limit=100&page=<n>&sort_by=-created`, `data` and `total` in the response | `workout` | workout `id` | notes |
| Workout details | `/api/workout/{workoutId}?joins=ride,ride.instructor` | `workout_detail` | workout id | notes |
| Performance graph (output, cadence, resistance, heart rate over time) | `/api/workout/{workoutId}/performance_graph?every_n=5` | `performance_graph` | workout id | notes |
| Class details, with the muscles the class works (`ride.muscle_group_score`) | `/api/ride/{rideId}/details`, for each distinct class a completed workout took (the list workout's `ride.id`, else `ride_id`) | `ride_details` | class (ride) id | the library scan (`docs/peloton-strength-note.md`): served, 197 of 200 sampled strength classes carry muscle scores |

From those, each sync rebuilds `workout_summaries`: one common record per `COMPLETE` workout, its kind the `fitness_discipline` slug as received (typed through `src/server/workout-types.ts`: `cycling`, `running`, `walking`, `caesar` (the Row), `caesar_bootcamp`, `bike_bootcamp`, `circuit` and `cardio` are cardio; `strength` is strength; `yoga`, `stretching`, `meditation` and anything unlisted are other). Peloton records no sets, so it writes no `workout_sets` or `strength_sets`; it writes the class's muscle scores as `muscle_shares` (see Muscles below), and the soreness map and Strength page split a class's estimated sets by them, falling back to the class title only when there are none. What Peloton's strength class library holds (title words, muscle fields) is in `docs/peloton-strength-note.md`, produced by `scripts/peloton-scan.ts`.

## Throttle and resume

- One pause of 500 ms (`PAUSE_MS`) before every API call after a run's first, through `ctx.sleep`, to keep the load on the unofficial API gentle. With about 1,000 workouts, two calls each plus one per distinct class, the first sync takes roughly 17 to 25 minutes; later syncs fetch only what is new.
- The workout list is walked through `sources/walk.ts`, told it is newest first: once in full with its offset saved per page in `sync_cursors` (`peloton`, `workout`), then from the newest, stopping at the first page with nothing new. **That assumes `sort_by=-created` lists newest first.** About once a day (`RECONCILE_EVERY_HOURS`, 20 hours after the last complete read) it reads the whole list instead, one request per 100 workouts with the usual pause; when that read reached the end and its distinct workout ids equal the response's `total`, the stored workouts it did not list (deleted on Peloton) are marked in `gone_at_source` and leave Workout History and every count, their records kept; a later listing brings them back, and a read that fails part way marks nothing. **`total` is from the community notes and unchecked on the owner's data;** without it the proof falls back to reaching an empty page. The full read does not depend on the order.
- Details and graphs are fetched once per completed workout, and class details once per distinct class, newest first, each stored as it arrives: the stored records are the resume point, so a run cut short (an error, a 429) never fetches them again. A 403 or 404 skips that workout or class.
- A workout still in progress gets no details or graph. It is the newest, so the next run's first page stores it again as `COMPLETE`, and then its details are fetched.
- A 429 fails the run with "Peloton rate limit reached; the sync resumes where it stopped next time".

## The fields

| Field | Status | Where |
| --- | --- | --- |
| Start, end | notes; the owner's data (2026-12-27) | workout `start_time`, `end_time` (unix seconds). A start the person backed out of is still `COMPLETE`, with `end_time` equal to `start_time` (13 workouts) or a few seconds after it (24 under 60 s, the longest 52 s). The end is stored as received (never before the start), never padded to the class's length |
| Planned length | notes | class `ride.duration` (seconds), stored as `workout_summaries.planned_s`; merging's restart rule reads it, and it is never shown or counted as time run |
| Status | notes | workout `status` (`COMPLETE`, `IN_PROGRESS`) |
| Imported copy | the owner's data (2026-12-26) | workout `is_peloton_originated_workout`: `false` on copies Peloton imported from Apple Health (`device_type: apple_health`, `ride.id` all zeros), 175 of 1,056 workouts. Stored as `workout_summaries.imported` (false is 1, true is 0, absent is NULL); merging ranks an imported copy below every original and matches it to another source's workout that starts within 5 seconds of it and overlaps it by at least half of the shorter, whatever the type |
| Discipline | notes | workout `fitness_discipline` (slug) |
| Class name | notes | `ride.title` (detail, else list) |
| Instructor | notes | `ride.instructor`, stored only |
| Muscles | the library scan | `ride.muscle_group_score[]`: `muscle_group` (else `display_name`) and `percentage`, from the class details, else the workout's joined `ride`; stored as reported, each name with its percentage (a repeated name added up), in `workout_summaries.muscle_shares`, and read as shares of 1 through `sharesOf` in `src/server/muscles.ts` (`core` is abs, `low_back`, `mid_back`, `traps` and `lats` are back, `hips` is glutes, unless the owner chose otherwise in Settings' Muscle names). With neither, the class title decides (`TITLE_WORDS`) |
| Total output (kJ) | notes | detail `total_work` in joules ÷ 1000, else the graph's `summaries[slug=total_output]` in kJ; 0 is no value |
| Calories | notes | graph `summaries[slug=calories]` (or `total_calories`), kcal |
| Distance | notes | graph `summaries[slug=distance]` with its `display_unit` (`mi`, `km`, `m`), stored in metres; 0 is no value |
| **Output, cadence, resistance, heart rate over time** | **guess, open** | graph `metrics[]` with `slug` and `values`, each value paired with `seconds_since_pedaling_start` at the same index (a guess). Read by `performanceMetrics` for the workout sheet's Performance charts, only for the slugs in `PERFORMANCE_METRICS` (`output`, `cadence`, `resistance`, `heart_rate`); a heart rate of 0 is dropped, other zeros kept; a metric with fewer than two samples gets no chart |
| Effort score (Strive Score) on the workout? | the owner's data | detail `effort_zones.total_effort_points`, else the graph's. Rare: of the owner's 34 cardio workouts in 26 weeks only 1 carries it, though 29 have an average heart rate. A stored Strive Score is kept but no longer scores a workout: every workout is scored by Baseline's calibrated heart rate score (`workoutEffort` in `analytics/cardio-effort.ts`); the muscle map uses its heart rate or duration |
| **Heart rate with the workout, or only in the graph?** | **guess, open** | only the graph's `metrics[slug=heart_rate]` is read: `average_value` and `max_value` for the common record's average and maximum, and `values` paired with `seconds_since_pedaling_start` (a guess) for `hr_series` |
| **Birthday or maximum heart rate?** | **guess, open** | `/api/me` `birthday` and `customized_max_heart_rate`, settings `max_heart_rate`: stored only, never used to fill the `maxHeartRate` setting |

## To confirm on the first real sync

Run each against `data/app.db` and fix the readers in `peloton.ts`, the fake and this note to match.

- [ ] Is the workout list newest first?
  `SELECT vendor_id, json_extract(payload, '$.start_time') FROM raw_records WHERE source = 'peloton' AND kind = 'workout' ORDER BY rowid LIMIT 5;`
- [ ] Does a workout carry a Strive Score, and where?
  `SELECT DISTINCT j.key FROM raw_records, json_each(payload) j WHERE source = 'peloton' AND kind IN ('workout_detail', 'performance_graph');`
  then `SELECT json_extract(payload, '$.effort_zones') FROM raw_records WHERE source = 'peloton' AND kind = 'workout_detail' LIMIT 3;`
- [ ] Does heart rate come with the workout, or only in the graph?
  `SELECT DISTINCT j.key FROM raw_records, json_each(payload) j WHERE source = 'peloton' AND kind = 'workout';` (look for heart-rate fields) and
  `SELECT json_extract(m.value, '$.slug') FROM raw_records, json_each(json_extract(payload, '$.metrics')) m WHERE source = 'peloton' AND kind = 'performance_graph' GROUP BY 1;`
- [ ] Is the graph's clock `seconds_since_pedaling_start`, one entry per sample?
  `SELECT json_array_length(json_extract(payload, '$.seconds_since_pedaling_start')) FROM raw_records WHERE source = 'peloton' AND kind = 'performance_graph' LIMIT 3;`
- [ ] Which performance metrics does each discipline carry (the sheet charts `output`, `cadence`, `resistance`, `heart_rate` only)?
  `SELECT json_extract(w.payload, '$.fitness_discipline'), json_extract(m.value, '$.slug'), count(*) FROM raw_records g JOIN raw_records w ON w.source = 'peloton' AND w.kind = 'workout' AND w.vendor_id = g.vendor_id, json_each(json_extract(g.payload, '$.metrics')) m WHERE g.source = 'peloton' AND g.kind = 'performance_graph' GROUP BY 1, 2;`
- [ ] Does each metric's `values` line up with the time axis, one value per entry? If not, the fix is in `performanceMetrics`.
  `SELECT json_array_length(json_extract(payload, '$.seconds_since_pedaling_start')), json_array_length(json_extract(m.value, '$.values')), json_extract(m.value, '$.slug') FROM raw_records, json_each(json_extract(payload, '$.metrics')) m WHERE source = 'peloton' AND kind = 'performance_graph' LIMIT 12;`
- [ ] Is a birthday or maximum heart rate available?
  `SELECT DISTINCT j.key FROM raw_records, json_each(payload) j WHERE source = 'peloton' AND kind IN ('user', 'settings');`
- [ ] Which disciplines occur, so `workout-types.ts` covers them?
  `SELECT json_extract(payload, '$.fitness_discipline'), count(*) FROM raw_records WHERE source = 'peloton' AND kind = 'workout' GROUP BY 1;`
- [ ] Are settings and overview served? The last Peloton row of `sync_runs` says `not offered: …` when not.
- [ ] How does a heart-rate score from Oura's samples compare with one from Peloton's graph, for the same workout? Each sample counts until the next one, at most `HR_SAMPLE_MAX_S` (60 s), so sparse samples cover less of a workout, and cardio they cover under a quarter of is estimated instead. A merged workout is scored on the series of whichever record covers most of it, the heart-rate measure's top source (Oura by default) only breaking ties (a stored Strive Score no longer scores it). First compare sample density for Peloton cardio records overlapping an Oura record:
  `SELECT p.vendor_id, json_array_length(p.hr_series), p.duration_s, json_array_length(o.hr_series), o.duration_s FROM workout_summaries p JOIN workout_summaries o ON o.source = 'oura' AND o.started_at < p.ended_at AND p.started_at < o.ended_at WHERE p.source = 'peloton' AND p.workout_type = 'cardio' AND p.hr_series IS NOT NULL AND o.hr_series IS NOT NULL;`
  then score both series of those workouts with `heartRateScore` (`analytics/cardio-effort.ts`) and decide whether `HR_SAMPLE_MAX_S` needs tuning, or Peloton should lead heart rate in Measure sources.
- [ ] How many cardio records have an average heart rate but no samples? While Oura is connected they take Oura's all-day samples over their time and are scored from those; otherwise they are estimated from their type and length (no Oura mark, so moderate), since one average would put the whole workout in one zone:
  `SELECT source, count(*) FROM workout_summaries WHERE workout_type = 'cardio' AND avg_hr IS NOT NULL AND hr_series IS NULL GROUP BY 1;`
- [ ] Do the owner's strength classes get their muscles? Close to the count of Peloton strength workouts (about 98% by the scan) when class details are served for them; 0 means neither the class details nor the joined ride carry scores for stored classes:
  `SELECT count(*) FROM workout_summaries WHERE source = 'peloton' AND workout_type = 'strength' AND muscle_shares IS NOT NULL;`
