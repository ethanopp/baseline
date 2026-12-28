# Withings field note

What Baseline's Withings sync asks for, where each kind of data is kept, and what a real account returned. Every scope (`user.info,user.metrics,user.activity,user.sleepevents`) is requested when connecting, and every kind below is fetched for the full history Withings allows and stored as received in `raw_records` (one row per record, keyed by `source`, `kind` and Withings' own id). At the end of every sync, even one a rate limit stopped, and at startup, weights and the other body measures are rebuilt, value and unit unchanged, into `body_measures`, and the daily sleep score and steps into `daily_scores`, from the raw records not marked gone at the source (below): a night with several sleep summaries keeps the longest sleep's score, and a day with several devices keeps the most steps, never their sum. The screen shows only the 30 latest weights.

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

## Records deleted in Withings

Withings' lists are read by what changed since the last sync (`lastupdate`), and a deleted record is simply not in that answer, so it would stay. Once a day (about every 20 hours) each list is therefore also read by date range, and a stored record filed inside the range that the read did not list is marked gone at the source (`gone_at_source`). It is kept, stops showing and counting, and comes back if a later range read lists it again. A failed, rate-limited or unfinished read, or one that listed nothing at all, hides nothing.

| Kind | Read by | Reflected in |
| --- | --- | --- |
| Measure groups (`measure_group`) | `getmeas` `startdate`/`enddate` | body measure charts, weight list, Overview body tiles |
| Daily activity (`activity_day`) | `getactivity` `startdateymd`/`enddateymd` | steps in `daily_scores` |
| Sleep summaries (`sleep_summary`) | `getsummary` `startdateymd`/`enddateymd` | sleep score in `daily_scores` |
| Workouts (`workout`) | `getworkouts` `startdateymd`/`enddateymd` | marked only: Withings workouts are not counted anywhere yet |
| Heart records (`heart_record`) | `list` `startdate`/`enddate` | marked only: nothing is built from them yet |

Each daily pass reads the last 30 days (`RECONCILE_RECENT_DAYS`) and one older 365-day window (`RECONCILE_SWEEP_DAYS`), which moves back a pass at a time to the earliest stored record and then starts again, so a deletion in the last month shows within about a day and an older one within one sweep. Each request asks one day more at each end; only records dated inside the range can be marked. A pass stops when 10 requests (`RECONCILE_KEEP_BUDGET`) are left for the rest of the sync, and carries on next time. Intraday activity, sleep series, ECG signals and devices are not reconciled.

Not yet confirmed against the real API: that a range read leaves out a deleted measure group (the case the fake models), workout, sleep summary, activity day or heart record, and that `startdateymd`/`enddateymd` select activity, workouts and sleep summaries by their `date`. Check with a real account by deleting a test weigh-in in the app and, a day later:

```sql
SELECT kind, vendor_id, gone_at FROM gone_at_source WHERE source='withings';
```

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
