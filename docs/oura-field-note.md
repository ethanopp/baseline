# Oura field note

What Baseline's Oura sync asks for, where each kind of data is kept, and what a real account returned. Baseline connects with OAuth2 and asks for every scope (`email personal daily heartrate workout tag session spo2 heart_health`) at once. Every endpoint below is fetched for the full history (date-range endpoints from 2015-01-01) and stored as received in `raw_records` (one row per document, keyed by `source`, `kind` and Oura's own `id`). Heart rate and ring battery come as samples. They are stored one row per UTC date, with `vendor_id` the date and the payload that day's samples as received.

From the raw records, each sync also rebuilds:
- `daily_scores`: sleep, readiness and activity score by day, from `daily_sleep`, `daily_readiness` and `daily_activity`, and steps from `daily_activity`;
- `workout_summaries`: one common record per Oura workout.

The facts below come from Oura's published API spec (OpenAPI 1.44). The last column, and the answers marked *to confirm*, are filled in from the owner's account after a real connect.

| Data type | Oura endpoint | `raw_records.kind` | Stored | Account had it |
| --- | --- | --- | --- | --- |
| Personal info (age, weight, height, sex, email) | `personal_info` | `personal_info` | yes, as received | not yet observed |
| Ring configuration | `ring_configuration` | `ring_configuration` | yes, as received | not yet observed |
| Workouts | `workout` | `workout` | yes, as received; also `workout_summaries` | not yet observed |
| Daily activity | `daily_activity` | `daily_activity` | yes, as received; score and steps in `daily_scores` | not yet observed |
| Daily sleep | `daily_sleep` | `daily_sleep` | yes, as received; score in `daily_scores` | not yet observed |
| Daily readiness | `daily_readiness` | `daily_readiness` | yes, as received; score in `daily_scores` | not yet observed |
| Daily stress | `daily_stress` | `daily_stress` | yes, as received | not yet observed |
| Daily resilience | `daily_resilience` | `daily_resilience` | yes, as received | not yet observed |
| Daily SpO2 | `daily_spo2` | `daily_spo2` | yes, as received | not yet observed |
| Cardiovascular age | `daily_cardiovascular_age` | `daily_cardiovascular_age` | yes, as received | not yet observed |
| VO2 max | `vO2_max` | `vO2_max` | yes, as received | not yet observed |
| Sleep periods | `sleep` | `sleep` | yes, as received | not yet observed |
| Bedtime guidance | `sleep_time` | `sleep_time` | yes, as received | not yet observed |
| Sessions (meditation, breathing) | `session` | `session` | yes, as received | not yet observed |
| Tags | `tag` | `tag` | yes, as received | not yet observed |
| Enhanced tags | `enhanced_tag` | `enhanced_tag` | yes, as received | not yet observed |
| Rest mode periods | `rest_mode_period` | `rest_mode_period` | yes, as received | not yet observed |
| Heart rate (samples) | `heartrate` | `heartrate_day` | yes, as received, one row per UTC date | not yet observed |
| Ring battery level (samples) | `ring_battery_level` | `battery_day` | yes, as received, one row per UTC date | not yet observed |

Oura's token response does not say which data types the person approved, so Baseline learns it from each endpoint. An endpoint that refuses (HTTP 403, or 401 once the token has been refreshed in that sync) is skipped. Every other endpoint still syncs, and the sync log records `not shared: <endpoints>`. The sync fails only when Oura refuses and answers nothing, for example after the membership ends. Then the Oura row shows `Oura refused every data type; the membership may have ended, or connect again`.

## The questions

- **Do workouts come with an effort score?** No, per Oura's spec. *To confirm on the owner's account.* A workout has `intensity` (`easy`, `moderate` or `hard`), `calories`, `distance`, `activity` and `label`, and nothing on a numeric effort scale. `workout_summaries.effort` and `output` are null for Oura. So with Oura alone the Overview's cardio effort card is absent; it appears once a source that stores an effort (Peloton's Strive Score) is connected. To confirm on the owner's data, `SELECT count(effort) FROM workout_summaries WHERE source='oura';` answers 0.
- **Does heart rate come with the workout, or only as samples?** Only as samples, per Oura's spec. *To confirm on the owner's account.* A workout record has no heart rate, so a workout's average and maximum heart rate are taken from the `heartrate` samples whose timestamp falls inside the workout, start and end included. Samples arrive about every 5 minutes, so these figures are coarse. Samples tagged `source: 'workout'` may be denser during workouts; the queries below show what the account has. A workout with no samples in its window has no heart rate.
- **Is a birthday or max heart rate available?** No, per Oura's spec. *To confirm on the owner's account.* `personal_info` has `age` (whole years), `weight`, `height`, `biological_sex` and `email`, but no birthday and no max heart rate.
- **Which `activity` values do workouts use?** The spec does not list them. The workout type table (`src/server/workout-types.ts`) is seeded from known names, and an unknown name counts as `other`. Correct the table from the kinds the account shows.

## Filling in the last column

After connecting a real account and letting a sync finish, run these against `data/app.db`. Replace `not yet observed` with what they show; a kind missing from the result means the account had none.

```sql
SELECT kind, count(*) FROM raw_records WHERE source='oura' GROUP BY kind;
```

In the container:

```sh
docker exec baseline bun -e "import { Database } from 'bun:sqlite'; console.table(new Database('/app/data/app.db', { readonly: true }).query(\"SELECT kind, count(*) AS n FROM raw_records WHERE source='oura' GROUP BY kind\").all())"
```

Workouts with and without heart rate, and the workout kinds (to correct the type table):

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
