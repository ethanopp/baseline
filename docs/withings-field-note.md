# Withings field note

What Baseline's Withings sync asks for, where each kind of data is kept, and what a real account returned. Every scope (`user.info,user.metrics,user.activity,user.sleepevents`) is requested when connecting, and every kind below is fetched for the full history Withings allows and stored as received in `raw_records` (one row per record, keyed by `source`, `kind` and Withings' own id). Weights and the other body measures are also copied, value and unit unchanged, into `body_measures`. At the end of every sync, even one a rate limit stopped, the daily sleep score and steps are rebuilt from the raw records into `daily_scores`: a night with several sleep summaries keeps the longest sleep's score, and a day with several devices keeps the most steps, never their sum. The screen shows only the 30 latest weights.

| Data type | Withings endpoint | `raw_records.kind` | Stored | Account had it |
| --- | --- | --- | --- | --- |
| Weight | `measure` `getmeas` (type 1) | `measure_group` | yes, as received; also `body_measures` | not yet observed |
| Fat, muscle, bone and other body measures | `measure` `getmeas` (every other type) | `measure_group` | yes, as received; also `body_measures` | not yet observed |
| Measure objectives (category 2) | `measure` `getmeas` | `measure_group` | yes, as received (not in `body_measures`) | not yet observed |
| Daily activity | `v2/measure` `getactivity` | `activity_day` | yes, as received; steps in `daily_scores` | not yet observed |
| Intraday activity | `v2/measure` `getintradayactivity` (one call per day) | `intraday_activity` | yes, as received | not yet observed |
| Workouts | `v2/measure` `getworkouts` | `workout` | yes, as received | not yet observed |
| Sleep summary | `v2/sleep` `getsummary` | `sleep_summary` | yes, as received; sleep score in `daily_scores` | not yet observed |
| Sleep series | `v2/sleep` `get` (one call per day) | `sleep_series` | yes, as received | not yet observed |
| ECG and heart records (incl. blood pressure) | `v2/heart` `list` | `heart_record` | yes, as received | not yet observed |
| ECG signals | `v2/heart` `get` | `heart_signal` | yes, as received | not yet observed |
| Devices | `v2/user` `getdevice` | `device` | yes, as received | not yet observed |

Intraday activity and sleep series are fetched one day at a time, for every calendar day from the earliest daily activity or sleep summary to today (days without data included, two requests per day), with the requests a sync has left after everything else (about 100 per sync). A long history fills in over several syncs. Each sync that stops early records how many days are left in the sync log:

```sql
SELECT finished_at, message FROM sync_runs WHERE source='withings' ORDER BY id DESC LIMIT 1;
```

A message `history backfill: <n> days left` means it is still filling in; an empty message means the history is complete.

## Filling in the last column

After connecting a real account and letting a sync finish, run this against `data/app.db` and replace `not yet observed` with what it shows (a kind missing from the result means the account had none):

```sql
SELECT kind, count(*) FROM raw_records WHERE source='withings' GROUP BY kind;
```

In the container, the first query can be run with:

```sh
docker exec baseline bun -e "import { Database } from 'bun:sqlite'; console.table(new Database('/app/data/app.db', { readonly: true }).query(\"SELECT kind, count(*) AS n FROM raw_records WHERE source='withings' GROUP BY kind\").all())"
```

## Body measure types

Every type a measure group holds is stored in `body_measures` (value and unit as received; the value shown is value × 10^unit). The app reads the types below, through the measure registry (`MEASURES` in `src/server/analytics/measures.ts`); every other type, for example fat-free mass (5), fat mass (8) and hydration (77), is stored but not shown. A view appears only for a type the scale has reported.

| Type | Measure | Unit | Shown | Owner's scale reports it |
| --- | --- | --- | --- | --- |
| 1 | Weight | kg | weight list, Overview tile | not yet observed |
| 6 | Fat ratio | % | Overview tile, Body page | not yet observed |
| 76 | Muscle mass | kg | Overview tile, Body page | not yet observed |
| 88 | Bone mass | kg | Overview tile, Body page | not yet observed |

For the body measure types the scale reports, replace `not yet observed` with yes or no from:

```sql
SELECT type, count(*) FROM body_measures WHERE source='withings' GROUP BY type;
```

In the container:

```sh
docker exec baseline bun -e "import { Database } from 'bun:sqlite'; console.table(new Database('/app/data/app.db', { readonly: true }).query(\"SELECT type, count(*) AS n FROM body_measures WHERE source='withings' GROUP BY type\").all())"
```
