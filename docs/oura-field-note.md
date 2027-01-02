# Oura field note

What Baseline's Oura sync asks for, where each kind of data is kept, and what a real account returned. Baseline connects with OAuth2 and asks for every scope (`email personal daily heartrate workout tag session spo2 heart_health stress ring_configuration`) at once. `stress` and `ring_configuration` are not in Oura's published spec (OpenAPI 1.44): others found them against real accounts ([oura-rs#12](https://github.com/yoshiori/oura-rs/pull/12)). They report that without them `daily_resilience` (needs `stress`), `ring_configuration` and `ring_battery_level` (both need `ring_configuration`) are refused, and that Oura answers a missing scope with 401 `Token is not authorized access <scope> scope.` Every endpoint below is fetched for the full history (date-range endpoints from 2015-01-01) and stored as received in `raw_records` (one row per document, keyed by `source`, `kind` and Oura's own `id`). Heart rate and ring battery come as samples. They are stored one row per UTC date, with `vendor_id` the date and the payload that day's samples as received.

From the raw records, each sync also rebuilds:
- `daily_scores`: sleep, readiness and activity score by day, from `daily_sleep`, `daily_readiness` and `daily_activity`, and steps from `daily_activity`; resting heart rate and HRV from `sleep` (`lowest_heart_rate` and `average_hrv` of the day's `long_sleep` period, the longest by `total_sleep_duration` when there are several; naps and rest periods are left out); VO2 max from `vO2_max` (`vo2_max`);
- `workout_summaries`: one common record per Oura workout.

The facts below come from Oura's published API spec (OpenAPI 1.44). The last column and the answers below record what the owner's account returned after a real connect (2026-12-24); birthday and max heart rate were not checked on the account.

| Data type | Oura endpoint | `raw_records.kind` | Stored | Account had it |
| --- | --- | --- | --- | --- |
| Personal info (age, weight, height, sex, email) | `personal_info` | `personal_info` | yes, as received | yes |
| Ring configuration | `ring_configuration` | `ring_configuration` | yes, as received | refused (not shared) on 2026-12-24: needs the `ring_configuration` scope, not asked for then; not yet confirmed on this account |
| Workouts | `workout` | `workout` | yes, as received; also `workout_summaries` | yes |
| Daily activity | `daily_activity` | `daily_activity` | yes, as received; score and steps in `daily_scores` | yes |
| Daily sleep | `daily_sleep` | `daily_sleep` | yes, as received; score in `daily_scores` | yes |
| Daily readiness | `daily_readiness` | `daily_readiness` | yes, as received; score in `daily_scores` | yes |
| Daily stress | `daily_stress` | `daily_stress` | yes, as received | yes |
| Daily resilience | `daily_resilience` | `daily_resilience` | yes, as received | refused (not shared) on 2026-12-24: needs the `stress` scope, not asked for then; not yet confirmed on this account |
| Daily SpO2 | `daily_spo2` | `daily_spo2` | yes, as received | yes |
| Cardiovascular age | `daily_cardiovascular_age` | `daily_cardiovascular_age` | yes, as received | yes |
| VO2 max | `vO2_max` | `vO2_max` | yes, as received; `vo2_max` in `daily_scores` | no records; not refused |
| Sleep periods | `sleep` | `sleep` | yes, as received; the long sleep's resting heart rate and HRV in `daily_scores` | yes |
| Bedtime guidance | `sleep_time` | `sleep_time` | yes, as received | yes |
| Sessions (meditation, breathing) | `session` | `session` | yes, as received | yes |
| Tags | `tag` | `tag` | yes, as received | yes |
| Enhanced tags | `enhanced_tag` | `enhanced_tag` | yes, as received | yes |
| Rest mode periods | `rest_mode_period` | `rest_mode_period` | yes, as received | yes |
| Heart rate (samples) | `heartrate` | `heartrate_day` | yes, as received, one row per UTC date | yes |
| Ring battery level (samples) | `ring_battery_level` | `battery_day` | yes, as received, one row per UTC date | refused (not shared) on 2026-12-24: needs the `ring_configuration` scope, not asked for then; not yet confirmed on this account |

Oura's token response does not say which data types the person approved, so Baseline learns it from each endpoint. An endpoint that refuses (HTTP 403, or 401 once the token has been refreshed in that sync) is skipped. Every other endpoint still syncs, and the sync log records `not shared: <endpoints>`. The sync fails only when Oura refuses and answers nothing, for example after the membership ends. Then the Oura row shows `Oura refused every data type; the membership may have ended, or connect again`.

Deletions: each sync reads a date-range endpoint from a week before its last pass, so it cannot see a document that is gone. So once a day (`reconcileDue`, 20 hours after the last complete read, kept as `reconciledAt` in the endpoint's cursor) the endpoints that feed something read their whole history from 2015-01-01 instead. When that pass started at its first page in that run, reached the last page and listed something, the stored documents it did not list are marked in `gone_at_source`, and listed ones unmarked. A pass that fails, is rate-limited, resumes from a saved `next_token` or restarts after Oura rejects one marks nothing, and the next run is still due. Marked records are kept and come back when Oura lists them again.
- Reflected: `workout` (family `workout`: the workout leaves Workout History and every count) and `daily_activity`, `daily_sleep`, `daily_readiness`, `vO2_max` and `sleep` (family `record`: the document stops feeding `daily_scores`; a night whose main long sleep is gone takes its resting heart rate and HRV from its next longest long sleep). Confirmed against the fake (`oura.fake.ts`) only.
- Not reflected: the other date-range endpoints (they feed nothing), the `heartrate` and `ring_battery_level` samples, `ring_configuration` and `personal_info`.
- **Unconfirmed on a real account:** whether Oura ever removes a daily document (deleting a workout in the app is the case known to happen); how Oura pages a full-history range (the fake pages by `next_token`); and that document ids are unique across endpoints (`gone_at_source` keys a mark by source, family and id, so two documents from different endpoints with one id would share it; real ids look like UUIDs).

## The questions

- **Do workouts come with an effort score?** No. Confirmed on the owner's account: a workout record has only `id`, `activity`, `calories`, `day`, `distance`, `end_datetime`, `intensity`, `label`, `source` and `start_datetime`. Of these, `intensity` is `easy`, `moderate` or `hard`, and none is on a numeric effort scale. `workout_summaries.effort` and `output` are null for Oura. The Overview's cardio effort card scores Oura's workouts from their heart-rate samples instead (`analytics/cardio-effort.ts`), once a max heart rate or birthday is set. A cardio workout whose samples cover under a quarter of it, or that cannot be scored from them, is estimated from its type, its `intensity` (moderate without one) and its length. Both are Baseline's reverse engineering of Oura's Cardio Effort, to be replaced by Oura's own values once its API offers them (issue #88).
- **Does heart rate come with the workout, or only as samples?** Only as samples. Confirmed on the owner's account: the workout record carries no heart rate field, so a workout's average and maximum heart rate are taken from the `heartrate` samples whose timestamp falls inside the workout, start and end included. Samples arrive about every 5 minutes, so these figures are coarse. The sample sources seen on the owner's account were `awake`, `live`, `rest` and `workout`. A workout with no samples in its window has no heart rate: on the owner's account most workouts get heart rate from samples, but a substantial share have none.
- **Is a birthday or max heart rate available?** No, per Oura's spec; not checked on the owner's account. `personal_info` has `age` (whole years), `weight`, `height`, `biological_sex` and `email`, but no birthday and no max heart rate.
- **Are workouts imported into Oura from Apple Health returned?** No. Seen on the owner's account on 2026-12-21: a strength session the Oura app showed as "Imported from Health" was not among the synced workouts.
- **Which `activity` values do workouts use?** The spec does not list them. The workout type table (`src/server/workout-types.ts`) is seeded from known names, and an unknown name counts as `other`. The values seen on the owner's account, by the type the table gives them: cardio (`cycling`, `hiking`, `running`, `swimming`, `walking`), strength (`strengthTraining`) and other (`flexibility`, `houseWork`, `other`, `stretching`, `yardwork`, `yoga`). The table already types every one of these as shown, so no correction was needed.

## Checking an account again

After connecting an account and letting a sync finish, run these against `data/app.db`. They show what the account has; a kind missing from the result means the account had none.

```sql
SELECT kind, count(*) FROM raw_records WHERE source='oura' GROUP BY kind;
```

In the container:

```sh
docker exec baseline bun -e "import { Database } from 'bun:sqlite'; console.table(new Database('/app/data/app.db', { readonly: true }).query(\"SELECT kind, count(*) AS n FROM raw_records WHERE source='oura' GROUP BY kind\").all())"
```

Sleep periods by type, and how many carry the resting heart rate and HRV fields the Cardio page reads (field names from Oura's spec, not yet checked on the owner's account):

```sql
SELECT json_extract(payload,'$.type') t, count(*), count(json_extract(payload,'$.lowest_heart_rate')), count(json_extract(payload,'$.average_hrv')) FROM raw_records WHERE source='oura' AND kind='sleep' GROUP BY t;
```

Workouts with and without heart rate, and the workout kinds (to check the type table):

```sql
SELECT avg_hr IS NOT NULL AS has_hr, count(*) FROM workout_summaries WHERE source='oura' GROUP BY has_hr;
SELECT DISTINCT kind, workout_type FROM workout_summaries WHERE source='oura' ORDER BY kind;
```

Whether any workout record carries heart rate or an effort field of its own (fields the spec does not list):

```sql
SELECT DISTINCT key FROM raw_records, json_each(raw_records.payload) WHERE source='oura' AND kind='workout';
```

Heart-rate sample sources (whether workouts have denser samples):

```sql
SELECT json_extract(s.value, '$.source') AS sample_source, count(*)
FROM raw_records, json_each(raw_records.payload) AS s
WHERE source='oura' AND kind='heartrate_day' GROUP BY sample_source;
```

The latest sync's result (a rate limit, a data type not shared, or nothing):

```sql
SELECT finished_at, ok, message FROM sync_runs WHERE source='oura' ORDER BY id DESC LIMIT 1;
```
