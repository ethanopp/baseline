# How every figure is calculated

This page says, in plain language, how Baseline works out each figure it shows and which rules decide it. It describes what the app does today. The names are the ones on the screens.

Baseline's estimates are approximate. They are for comparing your own training with your own past, and they are not medical advice.

Each rule ends with where its numbers come from:

| Origin | What it means |
| --- | --- |
| **Vendor** | The figure or the rule comes from Oura, Tonal, Peloton or Withings. |
| **Published** | A scientific or other published source, linked. |
| **Community** | Another project's work, linked. Not official. |
| **Fitted by the owner** | Calibrated by this project's owner. Not checked on anyone else. |
| **Reverse engineered from Oura** | Fitted by the owner to figures Oura gave. Not Oura's formula, so it can differ from Oura's own figures. To be replaced by Oura's values once Oura's API offers them. |
| **Draft** | A first guess, to tune as more data is compared. |
| **Baseline's choice** | A deliberate rule or default, with no outside source recorded. |

**Tonal and Peloton are unofficial.** Neither has a public way to read your data. Baseline reads it the way their own apps do, so any figure from them may stop, change or be misread without notice.

On this page:

- [The date filter](#the-date-filter)
- [Overview](#overview): score and body tiles, workout totals, activity heatmap, muscle load, cardio effort
- [Strength](#strength): the region filter, strength scores, muscles, movements and their effort
- [Cardio](#cardio): headline figures, fitness trend, distance, heart rate zones, body signals
- [Body](#body)
- [Workout History](#workout-history): the workout window, ignored records, duplicates, merging
- [Settings](#settings): which source wins, workout types, heart rate, muscle names, units
- [Rules that look alike](#rules-that-look-alike)

## The date filter

Each page has one filter: 30 days, 90 days, 1 year (365 days) or all time. It opens on 90 days. Today is one of the days counted.

- **Days and weeks.** A day starts and ends at midnight in the server's time zone. A week runs from Sunday to Saturday. A workout belongs to the day it started.
- **Totals and averages** (workouts, training time, volume, distance, output, average heart rate, muscle rows) cover the days in the range. Their change is against the period of the same length just before. All time has nothing before it, so it shows no change.
- **Measurements** (scores, weight and body composition, resting heart rate, HRV, one-rep max and heaviest set) change from where they stood when the range began: the last reading before it, else the first in it. For all time, that is the first reading ever.
- **A new figure** follows one of these two rules. The [fitness trend](#fitness-trend) and [distance this year](#distance-this-year) keep their own.
- **How changes are shown.** Changes are in whole percent. Body fat is already a percentage, so its change is in percentage points, to one decimal. A dash means there is nothing to compare with. That includes a comparison with zero.
- **Colours.** Up is green and down is orange. For body fat and resting heart rate it is the other way round. Weight and average heart rate have no good or bad direction.

These keep a period of their own and ignore the filter: the activity heatmap (52 weeks), muscle load (four days), distance this year, a movement's current value (its latest workout, whatever the range; its change follows the filter) and a movement's sets by effort (30 days).

*Origin: Baseline's choice.*

## Overview

### Score and body tiles

Sleep score, readiness, activity score, weight, body fat, muscle mass, bone mass and strength score each show the newest reading in the range. With no reading in the range the tile shows a dash, never an older value. A day counts once, by its newest reading.

**One source supplies the whole tile**, so two vendors' scales are never mixed. It is the highest source in [Measure sources](#measure-sources) with a reading in the last 30 days, today included. If no source has one, it is the source with the newest reading. When two or more connected sources report the figure, the tile names the one used.

The values are the vendor's own:

- Sleep score: Oura's or Withings'. When Withings has several sleeps on one date, the longest sleep's score is used.
- Readiness and activity score: Oura's.
- Weight and body composition: Withings'. Goals set in the Withings app are not readings and are left out.
- Strength score: Tonal's, the last one of each day.

*Origin: the values are Vendor (Tonal's unofficial). The 30 days are Baseline's choice.*

### Workout totals

**Workouts**, **Training time** and **Volume** add up every counted workout in the range. A session that two sources recorded [counts once](#one-session-two-sources). [Unticked workout types](#workout-types-and-excluded-workouts) are left out.

- Training time adds up the workouts' durations.
- Volume adds up the weight lifted, as [Tonal reports it](#set-weight-and-volume). Only Tonal reports volume.
- With workouts from two or more sources, the split under a total credits each workout to the source that names it, even when another source supplied the figure.

*Origin: the figures are Vendor. What is counted is Baseline's choice.*

### Activity heatmap

One square a day for the current week and the 51 before it. The shade is the day's total training time, rounded to whole minutes:

| Training that day | Shade |
| --- | --- |
| 0 minutes | none |
| 1 to 29 minutes | 1 (lightest) |
| 30 to 59 minutes | 2 |
| 60 to 89 minutes | 3 |
| 90 minutes or more | 4 (darkest) |

*Origin: Draft.*

### Muscle load

Each of Tonal's eleven muscles, every muscle but forearms, is **fresh**, **recovering** or **fatigued**. The level comes from Tonal's reading or from Baseline's estimate, never a blend. Forearms stays a muscle everywhere else, and a workout's sets are still split over it as below, but the card gives it no level, as Tonal's fatigue chart shows none. The card shows each muscle's level only: Tonal's score and the set count below decide the level but are not shown, not on hover and not in screen-reader labels.

**Tonal's reading comes first.** Tonal scores each muscle's readiness from 0 to 100, where 100 is recovered. Baseline uses it while it is no more than 24 hours old:

| Tonal's score | Level |
| --- | --- |
| 30 or less | Fatigued |
| More than 30, up to 70 | Recovering |
| More than 70 | Fresh |

If two of Tonal's names mean the same muscle, the lower score is used. Tonal only partly accounts for workouts done elsewhere, so a ride on another machine may not change a level.

*Origin: the scores are Vendor, unofficial. Tonal publishes no cut-offs for them. The 30 and 70 are a Draft and still being worked out: the owner's choice, retuned whenever the owner's Tonal app disagrees. The 24 hours are a Draft.*

**Otherwise Baseline estimates it from sets.** This is used without Tonal, when its reading is too old, or for a muscle it gave no score. Baseline adds up the sets each muscle did today and in the three days before:

| Sets in four days | Level |
| --- | --- |
| Up to 5 | Fresh |
| More than 5, up to 10 | Recovering |
| More than 10 | Fatigued |

*Origin: Vendor, [Tonal's article on active recovery](https://tonal.com/blogs/all/active-recovery-features), which gives these as approximate.*

**Counting sets.** A workout with recorded sets counts them as they are, warm-up sets too. Each set counts as one whole set for every muscle its movement works. If none of its movements names a muscle Baseline knows, the workout is estimated like the ones below.

**Turning other workouts into sets.** A run or a class has no sets, so Baseline gives it points, and 10 points make one set. It uses the first of these that it can:

1. **Effort reported by the source.** In practice this is Peloton's Strive Score. A workout equal to your usual one gets 60 points, one with twice the effort gets 120, and so on. "Usual" is the median (the middle value) of that source's workouts in the 180 days before. It needs at least 5 of them.
2. **Heart rate.** This needs your max heart rate or birthday, and samples recorded with the workout itself. Each sample stands for an equal share of the workout. Each minute earns points by its share of max heart rate:

   | Share of max heart rate | Points a minute |
   | --- | --- |
   | Under 50% | 0 |
   | 50% to under 60% | 1 |
   | 60% to under 70% | 2 |
   | 70% to under 80% | 3 |
   | 80% to under 90% | 4 |
   | 90% or more | 5 |

3. **Length.** 60 points for every 30 minutes. Oura marks workouts easy, moderate or hard: easy earns half, hard one and a half times. A workout with no mark counts as moderate, and one with no length counts as 30 minutes. A [merged workout](#one-session-two-sources) keeps Oura's mark, whichever source names it, so a Peloton ride Oura marked hard counts as hard.

From a birthday, max heart rate here is 220 minus your age, a common but approximate formula.

*Origin: Draft. 220 minus age is Published: it is the older formula that [Tanaka and others (2001)](https://pubmed.ncbi.nlm.nih.gov/11153730/) set out to improve.*

#### Which muscles a workout works

Baseline uses the first of these that applies:

1. **Recorded sets:** the muscles Tonal lists for each movement.
2. **Shares the source reported:** Peloton says what share of a class each muscle takes. The workout's sets are split by those shares. Names that Baseline does not know, or that you chose to [ignore](#muscle-names), are left out, and the remaining shares are scaled up to cover the whole workout. If no name is left, the next step applies.
3. **The title, for strength workouts only:** the muscles its words name (below), in equal shares.
4. **The activity:** the muscles in the [activity table](#activity-table), in equal shares. An activity that is not in the table loads no muscle, whatever its source reports.

| Words in the title | Muscles |
| --- | --- |
| Upper body | Chest, shoulders, back, biceps, triceps, forearms |
| Lower body, leg, legs | Quads, glutes, hamstrings, calves |
| Push | Chest, shoulders, triceps |
| Pull | Back, biceps, forearms |
| Core | Abs, obliques |
| Arm, arms | Biceps, triceps, forearms |
| Barre | Quads, glutes, hamstrings, calves, abs |
| Full body, total body | All twelve |
| A muscle's own name | That muscle |

Several matches are combined. Two words are read together first, so "Lower Back" means back. A strength title with no such word loads all twelve muscles.

*Origin: the sets and shares are Vendor, unofficial. The word list is Baseline's choice, checked against Peloton's class titles. The activity table is a Draft.*

### Cardio effort

Effort is Baseline's own score for how hard a workout was, from your heart rate and its length. Longer and harder both raise it, and hard minutes count for much more than easy ones. It is an estimate, not a vendor's score. The same score appears here, on the Cardio page and in the workout window.

**Reverse engineered, for now.** For cardio, both the heart rate formula below and the estimate for cardio without enough heart rate are Baseline's attempt to reverse engineer Oura's Cardio Effort, fitted on estimates Oura gave for test entries (2027-01-02). They are not Oura's formula, and their figures can differ from Oura's. Once Oura's API offers its own values ([issue #88](https://github.com/ethanopp/baseline/issues/88)), Baseline will show those instead, and keep this only for workouts Oura does not cover.

Only cardio and strength workouts are scored.

**The score, step by step:**

1. For each heart rate sample, find how far it sits between your resting heart rate (0) and your max heart rate (1). Call this *reserve*. It never goes below 0 or above 1.
2. Take 0.1425 off the reserve, so very light effort counts nothing.
3. Multiply by a factor that rises steeply with the reserve, and by the minutes the sample lasted.
4. Add up all samples, then scale the total.

Written out:

> reserve = (heart rate − resting) ÷ (max − resting)
>
> effort = 0.9558 × ( sum of: minutes × (reserve − 0.1425, never below 0) × e^(2.1071 × reserve) ) ^ 0.8994

A made-up example: resting 60, max 180, and 30 minutes at a steady 132 with a sample every few seconds. The reserve is 0.6 and the effort is about 31.

*Origin: Reverse engineered from Oura.*

**What goes into it:**

- **How long a sample lasts.** Until the next sample, but at most 60 seconds, and never past the end of the workout. Samples far apart therefore cover only part of a workout, and it scores lower. *Origin: Draft.*
- **Resting heart rate.** The median of your last 14 daily readings up to the day of the workout, or 60 if there are none. *Origin: part of the formula Reverse engineered from Oura.*
- **Max heart rate.** The number set in [Settings](#max-heart-rate-or-birthday). With a birthday instead, it is 208 − 0.7 × your age on that day. *Origin: Published, [Tanaka and others, 2001](https://pubmed.ncbi.nlm.nih.gov/11153730/). It is an average across people, so your own maximum can differ.*
- **Workouts without heart rate of their own.** With Oura connected, they take the samples Oura recorded through the day between the workout's start and end. The average heart rate comes from those samples too, if the workout had none. These samples count toward the quarter a cardio workout needs, and the half a strength workout needs, to be scored from heart rate. *Origin: Baseline's choice.*
- **A workout two sources recorded** is scored from the heart rate of whichever record covers most of it (see [One session, two sources](#one-session-two-sources)).

**Strength without enough heart rate, marked "Est."** If the samples cover less than half of a strength workout, or no heart rate score can be made, its effort is estimated from its length: 0.56 × minutes + 2.7. A made-up 40-minute workout would get about 25. *Origin: Fitted by the owner.*

**Cardio without enough heart rate, marked "Est."** If the samples cover less than a quarter of a cardio workout, or it has none, or no heart rate score can be made (no max heart rate or birthday, or a max not above your resting one), its effort is estimated from its type, Oura's easy, moderate or hard mark, and its length. It counts in the weekly chart like any other score. The table gives the effort of a 30-minute workout:

| Type | Easy | Moderate | Hard |
| --- | --- | --- | --- |
| Running | 45 | 46 | 52 |
| Walking, cycling and any other cardio | 11 | 20 | 52 |

> effort = the table's value × (minutes ÷ 30) ^ 0.77

A workout without Oura's mark counts as moderate. Running is any activity the [activity table](#activity-table) puts in the Run family; every other cardio activity uses the walking row. A made-up 60-minute hard walk would get 52 × 2^0.77, about 89; a 45-minute ride with no mark, 20 × 1.5^0.77, about 27. A merged workout keeps Oura's mark, whichever record names it. *Origin: Reverse engineered from Oura.*

**Not scored.** A cardio or strength workout with no length gets a dash, never a zero or a guess. Without a max heart rate or birthday, cardio is estimated, but the card still asks for one when a cardio workout has heart rate, since heart rate cannot score it without one.

**The weekly chart** adds up the week's cardio and strength scores. It starts at the first week with a score, and shows every week with a day in the range.

- **Your usual range** is the middle half (25th to 75th percentile) of the 12 weeks before. Weeks without workouts count as zero. There is no range until 12 weeks have passed.
- A week is **above** or **below** your usual range only when it is past an end. Exactly on the end is within.
- **"So far"** marks the current week. It is still adding up, so it is not called above, within or below.

*Origin: the usual range is a Draft. The rest is Baseline's choice.*

## Strength

### Region filter

All, Upper, Lower and Core narrow every figure on the page.

| Region | Muscles |
| --- | --- |
| Upper | Chest, back, shoulders, biceps, triceps, forearms |
| Lower | Glutes, quads, hamstrings, calves |
| Core | Abs, obliques |

- **A movement belongs to the region of its first listed muscle**, read with [your muscle names](#muscle-names). A movement whose first name is unknown or ignored, or that lists no muscle, shows only under All.
- **Sessions** count the workouts with at least one movement from the region. For a workout without recorded sets, a session counts when its [estimated share](#which-muscles-a-workout-works) is on at least one of the region's muscles.
- **Training time and volume** add up only those movements' recorded set time and volume. For a workout without sets, they add the workout's length times its shares on the region's muscles, and no volume. So a region never counts a set twice. The three regions do not add up to All, because All uses each workout's own duration and Tonal's workout volume.
- **Muscle rows** show only the region's muscles. Their figures are the same as under All, credited [as usual](#muscles). Their percent is of the time in the rows shown. Rows under a source's own name show only under All.
- **The changes and the marks** use the period before, narrowed the same way.
- **The movement list and its effort** show only the region's movements. If the selected movement is not in the region, the region's most recently trained movement is selected instead.
- **Strength scores** show only the region's score, its figure and line (Upper → upper body, Lower → lower body, Core → core). All shows all four.

A made-up example: one workout has a 40-second set of a movement that lists chest, then triceps, and a 30-second set of a movement that lists glutes, then back. Under Upper, training time is 40 seconds. Back's half credit from the second movement does not count toward it. The Back row still shows 15 seconds under Upper, and Upper's percent is of 75 seconds (chest 40, triceps 20, back 15). Under Lower, training time is 30 seconds, and only Glutes has time.

*Origin: Baseline's choice.*

### Strength scores

Overall, upper body, lower body and core are Tonal's own scores. Each day keeps its last one. The large figure is the latest score in the chosen range, or a dash when the range has none. The change follows [the date filter's rule](#the-date-filter).

*Origin: Vendor, unofficial.*

### Sessions, training time and volume

These cover every connected source's counted strength workouts in the range, not only Tonal's. Training time adds up their durations. Volume adds up the volume of those that report one. A strength class titled as a warm-up or cool-down is not a strength workout here: it has [a type of its own](#workout-types-and-excluded-workouts).

Each shows its percent change as [the date filter](#the-date-filter)'s totals do. The change is a dash when the period before has none of the figure, or has zero. A range with no strength workout shows a dash for every figure, Sessions included.

*Origin: the figures are Vendor. What is counted is Baseline's choice.*

### Set weight and volume

- **A set's weight** is Tonal's average weight on one cable. A two-handed movement is not doubled.
- **A set's volume** is Tonal's figure for the weight moved on the machine. If that is missing, it is Tonal's other volume figure for the set. It is never worked out as weight × reps, because the weight is for one cable.
- **A workout's volume** is Tonal's own total for the workout. It can differ from the sets added up.
- Tonal reports pounds, which Baseline converts to kilograms to store. A weight, volume or one-rep max of zero on a set means "no value".

*Origin: Vendor, unofficial.*

### Muscles

Each muscle's time and volume in the range, from the same workouts as the totals above.

**Workouts with recorded sets.** The first muscle Tonal lists for a movement gets all of a set's time and volume. Every other muscle listed gets **half**. Two names for the same muscle are credited once. A made-up example: a 40-second set that lists chest, then triceps, gives chest 40 seconds and triceps 20.

- Time is the time Tonal recorded for each set, so rest between sets does not count. Tonal's "Rest" entries and sets with no recorded time add none.
- Warm-up sets count.
- A movement with no muscle listed adds nothing to any muscle.

**Workouts without recorded sets**, such as a Peloton strength class. The workout's whole length is spread over its muscles, by [the shares, title or activity](#which-muscles-a-workout-works). They add no volume.

**The percent** is a muscle's share of all the shown muscles' time added together (with a [region](#region-filter) chosen, only that region's rows). Because of the half credits, that sum is not the same as the training time above it.

**The marks on the bars.** The mark on the time bar is the muscle's time in the period of the same length just before, credited the same way, so time from classes without sets counts. The mark on the volume bar is its volume in that period. A muscle with nothing in the range but something before still gets a bar, empty, to carry the mark. All time has no period before, so it has no marks. Each bar's tip gives the figure for the range and the one for the period before.

**Names Baseline does not know, or that you chose to ignore.** In recorded sets, such a name keeps a row of its own here, under the source's name. In a class's reported shares it gets no row: it is [left out, and its time goes to the class's other muscles](#which-muscles-a-workout-works).

*Origin: time and volume are Vendor, unofficial. The half credit and the rest are Baseline's choice.*

### Movements and trends

This list comes from Tonal's sets. It is ordered by the day each movement was last trained, newest first, then by name.

- **Est. 1RM** (estimated one-rep max) is Tonal's estimate of the most you could lift once. It is used if any set of the movement has one. Its unit is unconfirmed; Baseline reads it as pounds.
- **Heaviest** is used for a movement with no such estimate. It is the highest set weight, [on one cable](#set-weight-and-volume).
- **A movement's value** is its current one: the highest estimate (or heaviest set) in its latest workout that has one, not its highest ever. A made-up example: 65 kg two months ago and 60 kg in the latest workout shows 60 kg.
- **Its change** follows [the date filter](#the-date-filter)'s rule for measurements, with each workout's value as a reading. With no workout in the range, or only one workout to compare, there is no change.
- **The chart** has one point per workout, the highest value in that workout. **Range** is the lowest and highest point in the chosen dates. **Change** is the list row's change, shown as a weight with the row's percent beside it, for example "+5.0 lb (12%)", so the two never disagree. The percent is the row's figure, written without a sign because the weight's sign gives the direction. With no percent (a starting value of 0) only the weight is shown. It can be measured from a workout before the chart's first point.

Warm-up sets count. The list and its values use **every Tonal set ever stored**, including workouts of an unticked type, workouts shorter than your minimum, and workouts since deleted in Tonal.

*Origin: the values are Vendor, unofficial. How the current value and the changes are picked is Baseline's choice.*

### Sets by effort and effort tags

Tonal estimates how many more reps you could have done in each set (reps in reserve). Over the last 30 days, today included:

| Reps left | Effort |
| --- | --- |
| 4 or more | Easy |
| 1 to less than 4 | Optimal |
| Less than 1 | Max |

Each movement with counted sets carries one tag, checked in this order:

1. **Room to push** when 60% or more of its sets were easy.
2. **At the limit** when 40% or more were max.
3. **On target** otherwise.

So a movement that is both, such as 3 easy and 2 max of 5 sets, has room to push. The list can be narrowed to one tag. The selected movement's card shows its sets by zone as a bar, with each zone's name and share written in its segment; a zone with no sets has no segment.

Warm-up sets and sets without an estimate are left out here. Workouts deleted in Tonal are left out too, but unticked types and short workouts are not.

*Origin: the reps left are Vendor, unofficial. The effort bands, the 30 days and the order of the tags are Baseline's choice. The 60% and the 40% are Drafts.*

## Cardio

The workout figures on this page count cardio workouts only. The one exception is [cardio effort](#cardio-effort), which includes strength while the type filter is on All.

### Type filter

**Run** is running and treadmill running. **Walk** is walking and hiking. **Ride** is cycling, indoor cycling and mountain biking. Other cardio, such as rowing, shows only under All.

A type narrows every workout figure on the page, including the weekly effort and its usual range. It does not change the body signals.

*Origin: Baseline's choice.*

### Headline figures

- **Time**, **Distance** and **Output** are totals, and **Workouts** is a count. Output leaves out a workout whose average power would be more than 600 watts, which no person can hold.
- **Avg heart rate** is the plain average of the workouts' own averages. A long workout counts the same as a short one.

*Origin: the figures are Vendor. The averages are Baseline's choice. The 600 watts are a Draft.*

### Fitness trend

A line for each kind of cardio workout:

- **Per heartbeat:** output divided by average heart rate. More output for the same heart rate suggests better fitness.
- **Output:** total output in kilojoules.
- **Pace:** time divided by distance. Lower is faster.

A line needs at least 3 workouts in the range that have what the measure needs. The range is cut into 7-day steps from its first day (for all time, from the first cardio workout). Each point is the average of a step's workouts, and steps without one are skipped. Points show the percent change from the line's first point.

Values that no person can produce are left out: average power over 600 watts, speed over 20 metres a second, or, for "Per heartbeat", an average heart rate under 30 or over 230.

*Origin: Draft.*

### Distance this year

The distance of your cardio workouts added up from January 1 to today, beside last year's up to the same date. Last year's line appears only if it had any distance by then. A February 29 workout last year is counted from March 1.

*Origin: the distances are Vendor. The comparison is Baseline's choice.*

### Heart rate zones

Time spent in six zones, 0 to 5, as Oura's app shows them. Each zone starts at a share of max heart rate, rounded down to a whole bpm, and includes that bpm:

| Zone | Starts at |
| --- | --- |
| 0 | Below zone 1 |
| 1 | 50% of max heart rate |
| 2 | 60% |
| 3 | 70% |
| 4 | 80% |
| 5 | 90% |

*Origin: Vendor, Oura's heart rate zones, checked against Oura's app at ages 20, 35, 50 and 70.*

- **Max heart rate** is the number in Settings. With a birthday instead, it is 208 − 0.7 × your age in whole years on the day of the workout, rounded down to a whole bpm. This is the effort score's formula, rounded. *Origin: Published, [Tanaka and others, 2001](https://pubmed.ncbi.nlm.nih.gov/11153730/).*
- **An example.** At 35, max heart rate is 208 − 24.5 = 183.5, so 183. Zone 1 starts at 91 bpm (50% is 91.5), zone 2 at 109, zone 3 at 128, zone 4 at 146 and zone 5 at 164. Under 91 bpm is zone 0.
- **Each zone's bpm range** is shown beside it. On the card they are today's. Each workout's time is still placed by the zones of its own day, so over a range that spans a birthday, a zone's time can come from slightly different bpm. A workout's own zones show the ranges for its day.
- **Each sample** counts until the next one, at most 60 seconds, as for effort. *Origin: Draft.*
- **Workouts without heart rate of their own** use Oura's samples from through the day, as for effort.
- **"Without heart rate"** is the workout time that no sample covers: a whole workout without samples, the time before the first sample, and long gaps between samples.
- **Percentages** are of the time in zones, not of the whole workout.
- With no max heart rate or birthday set, the card asks for one.

### Body signals

Resting heart rate and heart rate variability (HRV) come from Oura's long sleep: its lowest heart rate and its average HRV. With several long sleeps on one day, the longest is used. Naps are not.

- **The line and the large figure** are a 28-day average: each day's reading averaged with those of the 27 days before it. Days without a reading are skipped. The large figure is the latest average in the chosen range, or a dash when the range has none.
- **The band is your usual range:** the middle half (25th to 75th percentile) of the single-day readings in the 60 days before that day. It needs at least 30 readings.
- **VO2 max** is the source's latest value as sent, or a dash when that value is from before the chosen range. It appears only once a source has sent one.

Each day uses the highest source in [Measure sources](#measure-sources) that has a reading that day.

*Origin: the readings are Vendor. The 28 days, 60 days, 30 readings and middle half are Drafts.*

## Body

Weight, body fat, muscle mass and bone mass, as your scale sent them.

- **Each day's value** is the newest reading of that day, from the highest source in Measure sources that has one that day.
- **The large figure** is the latest reading in the chosen range, or a dash when the range has none.
- **The line under it** gives the number of days with a reading, the lowest and the highest, all within the range.
- **The change** follows [the date filter's rule](#the-date-filter).

*Origin: the readings are Vendor. The rest is Baseline's choice.*

## Workout History

The list shows every workout that started in the chosen range, newest first. That includes [unticked types](#workout-types-and-excluded-workouts), marked Excluded. The source filter shows every workout that source recorded, even when another source names it.

A **custom** mark means Tonal's workout type is not one of its catalogue types. The exercise count is the number of different movements Tonal lists.

### Where a workout's own figures come from

- **Duration** is the time from start to end. For a Peloton class it is the time you were in it, not the length of the class. Tonal's stated length is used only when it gives no end time.
- **Average heart rate** is the source's own. When Oura sends none with a workout, it is the average of Oura's samples during it.
- **Calories** and **distance** are the source's own. Tonal supplies neither, nor heart rate.
- **Output** is Peloton's total work, in kilojoules.
- **In the list**, each row shows the workout's distance (in km, or miles when weights are in lb, to two decimals) and average heart rate (whole bpm): the same figures as the workout window, from the source merging chose. A row shows neither when no source has one; a source's 0 is [no figure](#one-session-two-sources).

*Origin: Vendor (Tonal's and Peloton's unofficial).*

### The workout window

- **Effort** is [Baseline's score](#cardio-effort). It is not the vendor's.
- **Each figure** names the source it came from, with the other sources' own figures beside it.
- **Heart rate zones** appear for cardio, by [the Cardio page's rule](#heart-rate-zones).
- **Tonal workouts:** "#2 of 5" is this session's place among all your sessions of the same Tonal workout. "vs last time" compares its volume with the session before. Both use every such session Tonal still lists, even unticked or short ones. The sets, reps and exercises include warm-ups and any "Rest" Tonal lists. Range of motion, peak power and work are shown as sent, without a unit, because Tonal does not say what it is.
- **Peloton workouts:** the average and peak above each chart come from the points on that chart. A metric needs at least two points. A heart rate of zero is treated as no reading. For the other metrics, zero is real, such as coasting.

*Origin: the figures are Vendor, unofficial. Effort and zones are as described in their sections.*

### Records that are ignored

These appear nowhere in Workout History, and in no total:

1. **Deleted at the source.** Baseline checks each source's full list about once a day. Deleted readings, such as a sleep or a weight, leave their figures the same way, but one older than about a month in Withings can take longer to go.
2. **Shorter than the minimum** in [Settings](#minimum-workout-length), 3 minutes unless you change it.
3. **A class you backed out of and restarted.** It ran for less than half the class's planned length, and the same source started a class of the same name no later than 15 minutes after it ended.

Peloton workouts that Peloton does not mark as complete are not read at all.

The exceptions are Tonal's [movements](#movements-and-trends) and [sets by effort](#sets-by-effort-and-effort-tags).

*Origin: the half and the 15 minutes are Drafts. The rest is Baseline's choice.*

### Duplicate records from one source

Two records from the same source are copies of one session when their starts are within 60 seconds of each other and so are their ends.

Peloton can also hold a copy it imported from another app. A copy with no such match joins the Peloton original it overlaps most, if the overlap is at least half of the shorter one.

One record is kept: an original before an imported copy, then the one with more figures (a 0 heart rate or distance is [none](#one-session-two-sources)), then the longer, then the earlier. Figures it lacks are filled in from the others.

*Origin: Draft.*

### One session, two sources

When two sources record the same session, Baseline merges them into one workout, so nothing is counted twice. Records from different sources merge when either is true:

- They overlap by at least **half of the shorter one** and are the same type of workout. For the type Other, the activity's name must match too.
- One is an imported copy, the starts are within **5 seconds**, and they overlap by at least half of the shorter one. The type and the end do not matter then; the original still names the workout and gives its type.

A merged workout never holds two records from one source. Sessions done back to back do not overlap, so they stay apart.

**Which record supplies what:**

- An original always beats an imported copy, whatever the order in Settings, except for the heart rate samples, below.
- After that, each figure comes from the highest source in [Measure sources](#measure-sources) that has it. One workout can take its duration from Peloton and its heart rate from Oura.
- A source's average or max heart rate or distance of 0 counts as no figure, since sources send 0 for what they did not measure, so the next source that has one supplies it, whatever the order. A workout only one source recorded then has none, in the list, the workout window and the Cardio page alike. Other figures, such as output and calories, keep a 0.
- The heart rate samples, which the effort score, the heart rate zones and the muscle load read, come from the record whose samples cover the largest share of the workout, an imported copy included. When two cover the same share, an original wins, and then the order in Measure sources decides. Average and max heart rate still follow Measure sources, so they can come from another record than the samples.
- Workout name has its own row in Measure sources. The highest source in it supplies the name, the start and end times, the type, any muscle shares, and Tonal's custom mark, program and exercise count. If another source has one of these, it is not used. Oura's easy, moderate or hard mark is the exception: the workout keeps it whichever source names it, since only Oura sends one.

**By hand.** The workout window can merge a workout with one from another source that starts within 12 hours of it, or split a merged one. Your choice always wins over these rules, and later syncs keep it.

No record is ever changed or deleted by merging.

*Origin: the overlap, 5 seconds and 12 hours are Drafts. The rest is Baseline's choice.*

## Settings

### Measure sources

This decides which source wins when two or more report the same thing. A measure is listed only when at least two connected sources have it. You can change any order. These are the defaults:

| Measure | Default order |
| --- | --- |
| Weight, body fat, muscle mass, bone mass | Withings |
| Sleep score | Oura, Withings |
| Readiness, activity score | Oura (the only source) |
| Steps | Oura, Withings |
| Resting heart rate, HRV, VO2 max | Oura (the only source) |
| Heart rate in a workout | Oura, Peloton |
| Calories in a workout | Peloton, Oura |
| Workout duration | Tonal, Peloton, Oura |
| Distance | Peloton, Oura |
| Output | Peloton (the only source) |
| Effort reported by a source (used only for [muscle load](#muscle-load)) | Peloton (the only source) |
| Volume | Tonal (the only source) |
| Workout name | Tonal, Peloton, Oura |
| Strength score | Tonal (the only source) |

The order is used in two ways. The Overview's tiles take [one source for the whole figure](#score-and-body-tiles). Body, Body signals and the resting heart rate behind the effort score choose day by day. In a merged workout, [originals come before imported copies](#one-session-two-sources) whatever the order, except for the heart rate samples.

Steps can be ordered, but no screen shows them yet. When Withings has several devices on one day, the highest count is used, never the sum. Withings' workouts are stored but not shown.

A disconnected source's data is hidden, not deleted. It returns when you reconnect.

*Origin: Draft.*

### Workout types and excluded workouts

Unticking a type takes its workouts out of every total and chart, except Tonal's [movements](#movements-and-trends) and [sets by effort](#sets-by-effort-and-effort-tags). They stay in Workout History, marked Excluded. Ticking it again brings them back. A merged workout follows the type of the record that names it.

A type seen for the first time counts. The one exception is **Warm-up & cool-down**, which starts unticked. It holds every workout whose title says warm up or cool down, whatever the activity.

*Origin: Baseline's choice.*

#### Activity table

The activity's name decides a workout's type, and the muscles it loads when nothing better is known:

| Activity | Type | Muscles |
| --- | --- | --- |
| Strength, strength training, weightlifting, weights, functional training, cross training, CrossFit, bodyweight | Strength | All twelve |
| Running, treadmill running, walking, hiking, stair climbing, StairMaster, elliptical | Cardio | Quads, hamstrings, glutes, calves |
| Cycling, indoor cycling, mountain biking | Cardio | Quads, glutes, calves |
| Rowing, Peloton Row and Row bootcamp | Cardio | Back, quads, glutes, hamstrings, biceps |
| HIIT, Peloton bike bootcamp, circuit and cardio classes | Cardio | Quads, glutes, hamstrings, calves, abs, shoulders |
| Swimming | Cardio | Shoulders, back, triceps, abs |
| Cross-country skiing | Cardio | Quads, glutes, hamstrings, back, triceps, abs |
| Dancing | Cardio | Quads, glutes, calves |
| Boxing | Cardio | Shoulders, chest, triceps, abs, obliques, calves |
| Jumping rope | Cardio | Calves, quads, shoulders, forearms |
| Anything else | Other | None |

*Origin: Draft.*

### Minimum workout length

Workouts shorter than this, from start to end, are [ignored](#records-that-are-ignored). The default is 3 minutes. You can set 0 to 60, and 0 keeps every workout. Emptying the field puts back 3 minutes.

*Origin: Baseline's choice.*

### Max heart rate or birthday

You can enter your max heart rate (100 to 230) or your birthday (from 1900-01-01 to today). Emptying the field removes it. A number is used as it is everywhere. A birthday gives your age in whole years on the day of each workout, and then different formulas apply: [208 − 0.7 × age for effort, the same rounded down to whole bpm for zones, and 220 − age for muscle load](#rules-that-look-alike).

With neither, there are no heart rate zones, cardio effort is estimated from type, Oura's mark and length, and strength effort is estimated from length.

*Origin: the 100 to 230 limits are Baseline's choice. The formulas are Published, as linked in their sections.*

### Muscle names

Each source has its own names for muscles. Baseline reads them all as Tonal's twelve: chest, shoulders, biceps, triceps, forearms, abs, obliques, quads, back, glutes, hamstrings and calves. Spelling, capitals and spaces do not matter. Besides obvious short forms such as "quad" or "pecs":

| Name | Counts as |
| --- | --- |
| Delts, deltoids | Shoulders |
| Core, abdominals | Abs |
| Traps, trapezius, lats, latissimus dorsi, rhomboids, and upper, mid, lower or low back | Back |
| Hips, adductors, abductors, inner thighs | Glutes |

You can move any name to another muscle, or ignore it, and past workouts follow. A name that is new to Baseline is not counted in muscle load until you choose a muscle for it. On the Strength page, a name from recorded sets [keeps a row of its own](#muscles) instead. A new or ignored name in a class's reported shares is left out on both, and [the other muscles take its part](#which-muscles-a-workout-works).

"Core" is read differently in a workout's title, where it means abs and obliques.

*Origin: Baseline's choice.*

### Units and rounding

Figures are stored in metric units and converted only for display. Rounding happens at the end. The one figure decided by a rounded number is the heatmap's shade.

- Choosing **lb** shows distances in miles. Choosing **kg** shows kilometres. The default is lb.
- 1 kg is 2.20462262 lb, and 1 mile is 1,609.344 metres.
- Weights have one decimal. A headline total from 1,000 up is shortened, such as "145K".
- Training time is in hours to one decimal. Single workouts, and a muscle's time under an hour, are in whole minutes.
- Distances have two decimals, and VO2 max has one. Scores, effort, output, calories and heart rate are whole numbers.

*Origin: the conversion factors are standard definitions. The rounding is Baseline's choice.*

## Rules that look alike

Some figures sound the same but follow different rules:

| What | Here | There |
| --- | --- | --- |
| Max heart rate from a birthday | Effort score: 208 − 0.7 × age; heart rate zones: the same, rounded down | Muscle load: 220 − age |
| Heart rate bands | Heart rate zones: 50, 60, 70, 80 and 90% of max, rounded down to whole bpm | Muscle load: 50, 60, 70, 80 and 90% of max, not rounded |
| Effort estimated without enough heart rate | Strength: under half covered, from length | Cardio: under a quarter covered, from type, Oura's mark and length |
| Time a heart rate sample stands for | Effort and zones: until the next sample, at most 60 seconds | Muscle load: an equal share of the workout |
| Heart rate borrowed from Oura's day | Effort and zones: yes | Muscle load: no |
| Credit for a set's muscles | Strength page: the first muscle in full, the others half | Muscle load: a full set for each muscle |
| Which region counts a set | Strength region filter, totals and lists: the movement's first muscle's region | Strength region filter, muscle rows: each muscle's own region |
| "Effort" | Effort score: Baseline's own | Muscle load: the source's own, compared with your usual |
| Usual range | Weekly effort: the 12 weeks before | Body signals: the 60 days before |
| Choosing a source | Overview tiles: one source for the whole figure | Body and Body signals: day by day |
