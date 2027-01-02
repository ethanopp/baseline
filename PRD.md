# Baseline: a self-hosted performance dashboard for your own fitness data

> **Release:** first release · **Kind:** web app (a personal tool that anyone can self-host) · **Owner:** Ethan Oppenheim

## Problem

A person who tracks their training and health with several services has their data split across apps: for example Oura (sleep, readiness, activity), Tonal (strength), Peloton (cardio) and Withings (weight and body composition). To judge how their own performance is trending they have to open each app, and no app can show the others' data next to its own. That is slow enough that people skip it, so they never see trends across sources.

## Evidence

- The owner uses all four services today, and the data lives only inside each vendor's app (the owner's own statement). The owner is the first user and the first test of the product.
- Assumption: other people who use some mix of these four services have the same problem and would run their own copy. Validate by sharing the project once Phase 2 is merged and seeing whether anyone else gets it running.
- The owner often does a Peloton treadmill class while recording live heart rate on the Oura ring, so one session is recorded twice, by two sources (the owner's own statement).
- Assumption: reviewing the four apps takes several minutes on a few days a week for the owner. Validate by counting for one week before release, or accept that the bet's own numbers will answer this.
- Tonal's own help pages say it estimates a one-rep max for each movement and builds its strength score (overall, upper body, lower body, core) from those. What the data pulled from Tonal contains is not confirmed: the reference code reads strength scores, and a one-rep max appears only in its README example. retone's workout detail screenshot shows per-set one-rep max, effort percent, reps in reserve, range of motion, power, work and consistency, so the data very likely has them (retone may compute some). Assumption: enough exists for the views below; Phase 4 records which fields real data has, and the views fall back as written.
- Assumption: Oura and Withings expose official APIs for personal data; Tonal and Peloton do not and need unofficial access that can break. Validate in Phases 2 to 5 as each source is connected.
- The owner wants to ask questions of their own data in plain language, through their own AI agent, using their own Claude subscription. Anthropic's terms allow a person to sign in to Claude Code with their own subscription for ordinary individual use, but they also say developers may not collect, store or route a person's Claude login. Whether a self-hosted personal tool that saves its owner's own token counts as that is not clear from the wording. Decision: the app supports it as an opt-in, unofficial connection, handled like Tonal and Peloton (isolated, warned about in the app and README, and it may stop working or be restricted), with MCP from the person's own Claude Code as the fully allowed route. A pay-per-use API key is deliberately not offered because of its cost.
- Reference for the Tonal data: the MIT-licensed project `curlrequests/toneget` shows how Tonal's login and workout endpoints behave. Reference for the look and feel: retone.fit (a Tonal analytics dashboard), via four screenshots (Overview, Movements, Strength, Insights) whose style is written up in `design.md`.

## Why build it, and why now

Checking several apps is the cost of not having one view, and it is exactly the kind of chore that gets skipped. This is a personal performance tool: a person's body and training data stays on their own server and they decide how long it is kept, which hosted dashboards cannot offer. The sources can be pulled automatically, so once connected the dashboard is always current and costs nothing to open.

## Users and the job

- **Primary user:** an individual who trains and tracks themselves with some of Oura, Tonal, Peloton and Withings, runs the app on their own server, and views it from a laptop or phone browser. Each copy serves exactly one person. The owner is the first such user, with all four sources.
- **Job:** When I want to know how my own training, recovery and body are trending, I want to open one page with all my connected sources up to date, so I can judge my performance without opening each app.
- **Not for:** teams or coaches viewing several people in one place; anyone who wants a hosted service.

## The bet

- **Hypothesis:** If we ship this release, a person who uses these services will open one dashboard to review their performance instead of each app, because it is always current and shows all their sources together. The release is judged on the owner's own copy, the first user (a sample of one).
- **Signal:** The number of days the dashboard was used (opened in a browser, or queried over MCP, for example by asking an AI agent a question about the data) in the last 28 days, and the hours since the last successful sync for each source.
- **Command:** `bun run stats` prints one line `days_opened_28d: <n>`, then one line per source (withings, oura, tonal, peloton) reading `<source>: <h>h since last successful sync`, `<source>: never synced` (connected, not yet synced) or `<source>: not connected`. Phase 1 builds this command; it prints `days_opened_28d: 0` and four `not connected` lines when nothing is set up.
- **Threshold:** `days_opened_28d` is at least 20 and every connected source shows 24h or less since its last successful sync at the end of the window.
- **Window:** 4 weeks, starting the day all of the owner's sources are connected (all four on the owner's copy).
- **Wrong if:** `days_opened_28d` is below 10, or any connected source shows more than 72h since its last successful sync at the end of the window.

## Outcome

- A person connects each of their accounts once, from the app, and never has to touch them again.
- The dashboard syncs on its own and shows how fresh each source is, and which one failed and why.
- One Overview, in a layout like retone.fit's, shows a KPI bar, a year of activity, a muscle soreness map and a cardio effort trend, each built from every connected source's data together, and it is usable on a phone.
- A Strength page (strength scores, weekly volume by muscle group) and a Movements page (per-movement progress), a Cardio page (a fitness trend by workout type, and the weekly cardio effort) and a Weekly view that lines up training, sleep, readiness and weight by week.
- It runs as one container on the person's own server and keeps its data across restarts and upgrades.
- A session recorded by two sources shows as one workout that counts once, and for any measure two sources both report, the person can choose which source wins, starting from defaults the app ships.
- Rule-based insights over the person's own data (imbalances, effort zones, a next best action, records and milestones) that work with no AI connected.
- An optional assistant: the person's own AI agent can read their data over MCP (for example from Claude Code), and an in-app chat answers questions about it. Both are off until the person turns them on, and read-only.
- Detail on demand: body composition trends from Withings, per-set effort for a chosen Tonal workout, and output, cadence, resistance and heart rate over a chosen Peloton workout.
- Someone with only some of the four sources gets a dashboard that shows just those: no empty pages, no blank charts, no errors for the sources they don't have.

## Invariants

- **Runs where:** as a single Linux container on a person's own server, one person per copy. No account sign-up, no hosted service.
- **Every source is optional:** any subset of the four, including just one, gives a working dashboard. Nothing is shown for a source that is not connected: its pages, tiles, charts and menu entries do not appear. A chart that combines sources uses only the connected ones, and is left out if it needs a source that is missing. With nothing connected, the dashboard offers to connect a source.
- **Bring your own credentials:** each person registers their own vendor developer apps; the project ships no vendor secrets.
- **Your data stays yours:** all fetched data and tokens stay on the person's own server. The app talks only to the four vendors' services, and sends nothing to any other service, with one opt-in exception: if the person turns on the in-app chat, the data a question needs goes to the AI provider they chose, and the app says so before the first question. With MCP on, data goes to the agent the person connects.
- **Read-only toward vendors:** the app never changes anything in a vendor account (no pushing workouts, no edits).
- **No stored passwords:** vendor passwords are used at most once to obtain tokens and are never saved; tokens are.
- **Pull everything, once:** each source's sync takes every kind of data its API offers for the person's account, for as far back as the API allows, and stores it as received, so adding a view later never needs a new connection, a new permission prompt or a data model change. A first sync cut short by a rate limit resumes where it stopped and never blocks another source.
- **One source failing never blocks another:** a broken Tonal or Peloton sync leaves the other sources syncing and shows the failure on screen.
- **Works without keys:** the app starts and passes its tests with no vendor credentials set. A source with missing credentials says what to add to turn it on.
- **Home network only:** the web app has no sign-in and is meant for a home network or VPN. It stores vendor tokens, so it is not to be exposed to the internet, and the README says so. The one exception is the MCP endpoint, which refuses any request without an access token the person generated.
- **AI is opt-in and read-only:** nothing AI-related runs or shows until the person turns it on; the app ships no AI key; an agent, over MCP or in the chat, can only read the person's data and never change anything in the app or any vendor account; and the only login the app saves is one the person chooses to give it (see the Assistant), never one it asks for by default.
- **Open source:** the repository is public under the MIT licence and holds no personal data or vendor secrets.
- **Nothing is counted twice, nothing is thrown away:** any measure reported by more than one source (a workout, heart rate, calories, sleep, weight, effort) counts once everywhere, every source's own data is kept, and the person decides in settings which source wins for each measure, starting from defaults the app ships.
- **Phone-friendly:** every screen works at 390 px wide with no sideways scrolling.

## Acceptance

- [ ] From a fresh container, a person with all four accounts can connect all four sources from the app and see data from each on the overview.
- [ ] After a restart of the container, all data and connections are still there with nothing to re-enter.
- [ ] With the container left alone for 24 hours, `bun run stats` shows 24h or less since the last successful sync for each connected source.
- [ ] Making one source fail (for example a wrong token) shows an error on that source's status line and does not stop the others from syncing.
- [ ] With any subset of the four sources connected, including one source or none, every screen loads with no errors, and nothing appears for a source that is not connected.
- [ ] The Strength, Cardio and Weekly views show the person's real data for the last 12 weeks, and the weekly numbers match what the vendors' own apps show for the same weeks.
- [ ] A session recorded by two sources (for example a Peloton class and an Oura workout) appears as one workout, counts once in every total, and each of its measures comes from the source the person ranked first for it.
- [ ] The Overview shows, top to bottom, a full-width Next best action card (only when Tonal's data supports it), a full-width KPI bar, a full-width activity heatmap, then the muscle soreness map beside the cardio effort chart, and the figures are built from every connected source's data with duplicate workouts counted once.
- [ ] With MCP on, the person's own Claude Code answers "how has my weight changed in the last 30 days" from the app's data, and with the chat configured, the in-app chat answers the same question; with neither configured, no AI screen or setting beyond the Assistant section appears and nothing is sent anywhere.
- [ ] `bun run stats` prints the format in the bet.

## Phases

Phases go to the factory one at a time, each sliced into a few work items. Each phase leaves the product working. Phases 1 to 6 are the core and the bet window starts after Phase 6, because until duplicate workouts are merged a session recorded by two sources can show twice; Phases 7 to 11 add depth (detail views, insights, records, and the AI assistant) and are not needed for the window to start.

### Phase 1: The service, running on your own server

- **Proves:** the whole path works before any data source exists: it is built automatically, deployed to a home server with one command, keeps its data across restarts, and the bet is measured.
- **Outcome:** Every merged change is built into a container image automatically; a person pulls and runs it on their server and opens a dashboard that offers to connect a source. The bet's numbers start counting.
- **Acceptance:**
  - [ ] The app starts with one command. With nothing connected and no vendor credentials set it still starts, and the dashboard offers to connect a source instead of showing an error.
  - [ ] `bun run stats` exists and prints the bet's format; opening the dashboard once makes it print `days_opened_28d: 1`, and it still prints 1 after the app is restarted.
  - [ ] One command runs every test (never calling a real vendor), and CI runs it on every pull request.
  - [ ] The app runs as a single container started with one documented command, and data persists when the container is stopped and started again.
  - [ ] On every pull request, CI builds the container image without publishing it, starts it, and fails the pull request if the app does not report ready; when a change merges to the main branch, CI publishes the image to a registry the home server can pull from, tagged with the commit and as the latest, so a person can run the app on a new machine with one pull-and-run command and no source code.
- **Before Phase 2 is filed:** Phase 1 is merged and the published image is pulled and running on the owner's server, with the dashboard reachable from a laptop.

### Phase 2: Withings, end to end

- **Proves:** a real source works through the deployed service: connect with OAuth, sync on its own, store, show, and report how fresh it is.
- **Outcome:** A person connects their Withings account from the running service, it syncs by itself, and they see their latest weight readings and how fresh they are. The bet's freshness numbers start counting.
- **Acceptance:**
  - [ ] With Withings credentials set, the user can click Connect, approve access, click Sync, and see their 30 most recent weight readings (date and weight in pounds, the default unit) newest first; after restarting the app they are still shown without connecting again.
  - [ ] With no Withings credentials set, the Connect button explains which variables to add, and the rest of the app is unaffected.
  - [ ] A sync runs automatically on a schedule (default every 6 hours, adjustable); with the interval set to 1 minute, a new Withings reading appears without any click.
  - [ ] Withings shows "synced <n> hours ago", or the last error message when its last sync failed, and `bun run stats` prints `withings: <h>h since last successful sync` from the same record.
  - [ ] Sync takes everything the Withings account offers (weight and every body measure the scale reports, plus activity, sleep and heart rate where the account has them) for the full history Withings allows, stored as received, with all permissions requested when connecting; the screen still shows only the 30 latest weights. A short note in the repository lists each data type, whether the account had it, and that it is stored.
  - [ ] Tests use a fake Withings, never the real one.
  - [ ] A README lets someone who has not seen the project start the container and says how to get Withings credentials. It states that the app has no login and must not be exposed to the internet, and warns that Tonal and Peloton access is unofficial, may break, and may conflict with those services' terms. The repository includes an MIT licence file.
- **Before Phase 3 is filed:** Phase 2 is merged and the owner has connected a real Withings account on the server, seen real weight readings, and seen a sync run on its own.

### Phase 3: Oura and the overview

- **Proves:** a second official source fits, and the Overview works as one shared view built from measures, not from sources.
- **Outcome:** A person connects Oura and sees one Overview with a KPI bar, a year of activity and a cardio effort trend, on desktop and phone.
- **Acceptance:**
  - [ ] The user can connect Oura from the app; sync takes everything Oura offers for the account (full history, stored as received, all permissions requested when connecting); Oura shows "synced <n> hours ago" (or its last error) and has its line in `bun run stats`; a short note in the repository lists each data type, whether the account had it, and whether workouts come with an effort score and heart rate.
  - [ ] The app has a top bar and a tab bar of icon-and-label tabs (Overview, plus one for each page that exists for the connected sources), with the current tab underlined; on a phone the tab bar scrolls sideways within its own row and the page does not.
  - [ ] **KPI bar** (full width): one tile per measure that at least one connected source reports, covering: training (workouts, training time and, where a source reports it, volume), body (weight, and body fat when reported), recovery (sleep score, readiness) and activity (Oura's activity score), plus Tonal's strength score once Tonal is connected. The tiles sit in two labelled sections with a divider between them. **Latest**: sleep score, readiness, activity score, weight, body fat and, once Tonal is connected, strength score, each showing its newest reading; a score's change is against its average over the last 30 days, and weight, body fat and strength score compare with the last reading of the 30 days before. **Last 30 days**: workouts, training time and volume, each a total compared with the 30 days before. Changes are green up, orange down, weight neutral. A tile's value comes from the source the person ranked first for that measure, with a small tag naming the source when more than one reports it. Workout tiles count every connected training source, with merged workouts counted once. More than four tiles wrap onto further rows (two per row on a phone).
  - [ ] **Activity heatmap** (full width, under the KPI bar): one square per day for the trailing 52 weeks, weeks across with the newest at the right and weekdays down from Sunday (top) to Saturday (every week in the app starts on Sunday), the grid filling the card's width, month labels above, as in the retone Overview screenshot. A day is shaded by that day's training minutes across all connected sources, merged workouts counted once; counts for this week, this month and this year sit at the top right; choosing a day lists its workouts with their source labels.
  - [ ] **Cardio effort** (half width): a trend of the person's weekly cardio effort with a range selector (1 month, 3 months, 6 months). It shows the latest week's value and dates, the person's usual range as a shaded band behind the line, and a plain word for whether the week is above, within or below that range; choosing a week lists its cardio workouts with duration, average heart rate and effort. Effort is Peloton's Strive Score where Peloton gave one, else the same formula on heart rate (line below); every cardio workout and source sums on that one scale, and a workout without heart rate or max heart rate is listed as not scored. The card is absent when no cardio workout has a score or heart rate; without a max heart rate it says to set one.
  - [ ] Every cardio workout with heart rate is scored for the cardio effort chart, whichever source recorded it: Peloton's own score where Peloton gave one, else the same formula on heart rate (points per minute by percent of max heart rate: under 65% 0.3, 65 to 75% 0.6, 75 to 85% 1.2, 85% and up 2.4), with the max heart rate of the workout's date. A workout without heart rate or max heart rate is shown as not scored, never as zero.
  - [ ] **Layout and rule:** below the full-width KPI bar and heatmap, a row holds two half-width cards, the muscle soreness map and the cardio effort chart; a card with nothing to show is absent and the other takes the full row, and on a phone the cards stack in that order. The Overview is built from measures, not sources: connecting a source adds its data to these views, and adds a new tile or card only for a measure no connected source reported before. With nothing connected it offers to connect a source.
  - [ ] A **Measure sources** section in settings appears for any measure that two or more connected sources report (for example sleep or daily activity from Oura and Withings, or cardio effort from Oura and Peloton). The person ranks the sources for it, and only the top-ranked source that has a value is counted. The app ships default rankings: body signals (heart rate, sleep, readiness, daily activity) prefer the wearable (Oura, then Withings), what a training platform measures (duration, calories, distance, output) prefers Tonal or Peloton, cardio effort prefers Oura then Peloton, and any remaining tie uses a fixed order the app ships. The person's choice overrides the default, is remembered, and changing it updates every figure without a new sync. With no overlap, the section is absent.
  - [ ] The look follows `design.md`: dark theme, charcoal rounded cards, one muted blue accent, small uppercase labels and large numerals.
  - [ ] A units setting (pounds or kilograms, default pounds) changes every weight and volume figure in the app and is remembered after a restart.
  - [ ] Tests render the Overview for each combination of connected sources and check what appears and what does not.
  - [ ] At 390 px wide, every screen has no sideways scrolling and every control is reachable.
- **Before Phase 4 is filed:** Phase 3 is merged and the owner's real Oura data appears in the KPI bar and the heatmap.

### Phase 4: Tonal and strength analytics (unofficial)

- **Proves:** a source without a public API can be pulled safely, its failure stays contained, and strength analytics built by workout type work on real data.
- **Outcome:** A person connects Tonal and sees how their strength is progressing and which muscles they have loaded recently.
- **Acceptance:**
  - [ ] The user can connect Tonal; sync takes everything Tonal offers (workouts, sets, movements, strength scores and their history) for the full history it allows, stored as received; the password they typed is not stored anywhere, and connecting shows a notice that the access is unofficial and may break; Tonal shows "synced <n> hours ago" (or its last error) and has its line in `bun run stats`.
  - [ ] Every workout from every connected source is given a type (strength, cardio or other) by one mapping kept in one place, and Workout History shows the type on each row and filters by it.
  - [ ] A **Strength** page is built from the strength workouts of every connected source (sessions, training time, and volume by muscle group where known) and, with Tonal connected, also shows from Tonal's data: (a) four score tiles (overall, upper body, lower body, core), each with the current score and its change over the chosen range; (b) a progress-over-time chart with a toggle between overall and the three regions, and a small chart for each region; (c) a muscle group breakdown listing the three strongest and three weakest muscle groups by score, then bars per muscle grouped by upper body, lower body and core, each with its rank. Progress is judged against the person's own history, with no skill bands.
  - [ ] A **Movements** page has a searchable list of movements, filterable by muscle group and sortable by most recently trained, each row showing the movement, its muscle group and equipment, and its best value with the date it was reached; choosing a movement charts that value per workout with the number of sessions, the range and the change over the chosen range. The value is Tonal's own estimated one-rep max when Tonal reports one, otherwise the heaviest weight lifted, and the page says which.
  - [ ] A **Workout History** page shows a list of recent workouts from every connected training source (Oura's included), newest first (first 20, then more on request), each row with the workout name, a tag if it is a custom workout, its program or category, its type, duration, number of exercises and volume where the source has them, its date with how many days ago, and a small label for its source. The page is built for every training source, so it needs no redesign when Peloton arrives.
  - [ ] Tonal's data flows into the existing Overview: its strength score and volume appear in the KPI bar, and its workouts shade the heatmap. No Tonal-specific widget is added.
  - [ ] The Overview's **muscle soreness map** appears in its half-width card, as described under "Muscle map revision (before Phase 5)"; choosing a muscle lists the workouts that loaded it, and the card is absent when no connected source has workouts with muscle information.
  - [ ] When a Tonal sync fails (tested with a fake that errors), its status line shows the error and Withings and Oura still sync on schedule.
  - [ ] A short note in the repository lists which Tonal fields the real data contains (estimated one-rep max, muscle group, power, range of motion, time under tension, reps in reserve, and any skill level), so later views are built on facts.
  - [ ] The Strength, Movements, Workout History and soreness map views are covered by tests that build them from fixed fixture data and check the displayed numbers; they work at 390 px wide.
- **Before Phase 5 is filed:** Phase 4 is merged and the owner's real Tonal workouts, strength scores and movements appear on the Strength and Movements pages, and the soreness map shows recent training.

### Workout type filter (after Phase 4)

A small item of its own, filed once Phase 4 is merged. Later phases follow its rule.

- [ ] Settings has a Workout types list: every distinct workout type found across connected sources, all ticked by default; a type seen for the first time starts ticked.
- [ ] An unticked type is left out of every chart and total the app computes (heatmap and its counts, workout count, training time, volume, cardio effort, soreness map, strength and weekly views). Scores a vendor calculates itself do not change.
- [ ] Nothing is deleted: ticking the type again brings it back without a new sync, and the choice is remembered.
- [ ] Workout History still lists workouts of an unticked type, marked as excluded.

### Muscle map revision (before Phase 5)

Replaces the Phase 4 soreness map's figure and counting. A small item of its own.

- [ ] A front and a back body figure in a flat, segmented style (as in Tonal's Muscle Readiness screen), drawn from scratch and never copied, in the app's blues: fresh dim, recovering medium, fatigued bright. Below it, Fresh, Recovering and Fatigued, each listing its muscles as tags. The map stays labelled an estimate.
- [ ] One Back muscle replaces traps, lats and lower back everywhere, because Tonal reports only Back.
- [ ] The muscles are Tonal's twelve and no others: Chest, Shoulders, Back, Biceps, Triceps, Forearms, Abs, Obliques, Quads, Glutes, Hamstrings, Calves. Every other name from any source or class title maps into one of them (Peloton's core is abs; its lats, traps, low back and mid back are back; its hips are glutes). No other muscle names are added.
- [ ] Settings lists every muscle name each connected source has reported, with the app muscle it counts toward, starting from the shipped mapping. A name the app does not know is flagged and left uncounted until the owner picks one of the twelve (or ignore) for it. The owner can change any mapping, and the change applies to history without a re-sync.
- [ ] The mapping is shown as the muscle map's body figure: choosing one of the twelve muscles shows the source names counting toward it as pills, each labelled with its source. A pill is moved by tapping it and choosing another muscle (on a computer it can also be dragged). New and ignored names sit in their own area under the figure. Every one of the twelve can be chosen, and it works at 390 px wide.
- [ ] Each muscle counts sets over the last four days: about 5 or fewer fresh, 5 to 10 recovering, more than 10 fatigued (Tonal's published rule). Tonal's recorded sets count as they are. With Tonal connected, the muscle map's levels are Tonal's own muscle readiness reading, used as is; Baseline's set counting applies only without Tonal. The card says "From Tonal" and when it was read. The workouts listed under each muscle stay as they are. The README explains this, including that Tonal's handling of workouts done elsewhere is partial, so such a workout may not change a level.
- [ ] Every other workout from every connected source is converted to estimated sets: from its effort score where it has one, else heart-rate zones, else its duration and intensity (easy, moderate, hard) instead of one flat value for any length. A 30 minute moderate session keeps today's value.
- [ ] Each session counts once: where workouts from two sources overlap in time, Tonal is used first, then Peloton, then any other. Unticked workout types are left out.
- [ ] A strength workout without recorded sets takes its muscles from its title (upper body, lower body or legs, push, pull, core = abs and obliques, arms = biceps, triceps and forearms, full body, or a muscle's name; several in one title combine). Only a title with no clue loads every muscle. The words are kept in one table.

### Phase 5: Peloton, cardio analytics and the weekly view (unofficial)

- **Proves:** the last source fits, and the four sources together answer "how is my performance trending".
- **Outcome:** A person connects Peloton, sees their cardio trends, and sees one weekly view that puts training, sleep, readiness and weight side by side.
- **Acceptance:**
  - [ ] The user can connect Peloton; sync takes everything Peloton offers (workouts, class details, and each workout's performance graph, fetched gently and resumably) for the full history it allows, stored as received; connecting shows a notice that the access is unofficial and may break; Peloton shows "synced <n> hours ago" (or its last error) and has its line in `bun run stats`.
  - [ ] Peloton's workouts flow into the existing views with no Peloton-specific widget on the Overview: the KPI bar's workout tiles and the heatmap now include them, with the per-source split under each total; Workout History lists them (name, discipline, type, duration, total output, date) mixed with the other sources by date, each with its source label and filterable by source; their Strive Score is offered as an effort source in Measure sources; and they load the muscle soreness map through the same conversion as any other workout. Peloton's output stays on the Cardio page.
  - [ ] A **Cardio** page, in the same look as the other pages, is built from the cardio workouts of every connected source (rides, runs, rows, walks) and shows: (a) workouts per week for the last 12 weeks; (b) total output per week where a source reports output; (c) time per discipline over a chosen range of 30, 90 or 365 days; (d) a list of the 20 most recent workouts. (Superseded by the visual revision before Phase 8: the page is now the fitness trend and weekly effort.)
  - [ ] A Peloton strength class appears on the **Strength** page like any strength workout (name, date, duration, and muscle groups where Peloton provides them), without per-set data.
  - [ ] Before Peloton strength classes are mapped to muscles, scan a large sample of Peloton's strength class library (not only the owner's history) for the words used in class titles and for any muscle data Peloton reports per class. Commit a short note of what was found, extend the one title-word table from it, and use Peloton's own muscle data where it exists.
  - [ ] A **Weekly** view lists the last 12 weeks, one row per week, each showing the number of workouts from the connected training sources (counted once each), total training minutes, average sleep score, average readiness and weight change; a week with no data from a connected source shows a dash, not zero.
  - [ ] The Weekly view adapts to the connected sources: it has columns only for connected sources, training minutes add up only the connected training sources, and with just one source connected it still renders; tests cover every combination of the four sources. The Strength and Cardio pages and their menu entries appear only when a connected source has workouts of that type.
  - [ ] When a Peloton sync fails (tested with a fake that errors), its status line shows the error and the other three sources still sync on schedule.
  - [ ] The Cardio charts and the weekly view are covered by tests that build them from fixed fixture data and check the displayed numbers; both work at 390 px wide.
- **Before Phase 6 is filed:** all four sources are connected, each shows a successful sync, and the Strength, Cardio and Weekly views show the owner's real data.

### Phase 6: Merged workouts (no double counting)

- **Proves:** one session recorded by several sources shows and counts once, with the person in control of which source wins.
- **Outcome:** A Peloton treadmill class and the Oura workout recorded during it become one workout, with Peloton's class and output and Oura's heart rate.
- **Acceptance:**
  - [ ] When workouts from different sources overlap in time by at least half of the shorter one and are the same kind of activity, the app merges them into one workout. Tests prove a Peloton treadmill class and an Oura run merge, back-to-back workouts that do not overlap do not, and two workouts from the same source never merge.
  - [ ] A merged workout counts once in every total (KPI bar, heatmap, cardio effort, muscle soreness map, Workout History, weekly view, training minutes). Each measure (heart rate, calories, duration, distance, output, effort) comes from the highest-priority source that has it, falling back to the next source when it does not.
  - [ ] A copy that one source imported from somewhere else never outranks an original, in every total, chart and list: for each measure the order is Tonal, then Peloton's own recordings, then Oura and others, then Peloton's imported copies (Peloton marks them with is_peloton_originated_workout false). An imported copy whose start matches another source's workout to within a few seconds and that overlaps it by at least half of the shorter merges with it even if the activity types differ. An imported workout that nothing else recorded still counts.
  - [ ] A merged workout takes its name from the class the person took: by default Tonal, then Peloton's own recordings, then Oura and others, then imported copies. This order is its own "Workout name" row in Measure sources, so the person can change it without changing which figures are used.
  - [ ] The Measure sources section from Phase 3 now also lists the workout measures (heart rate, calories, duration, distance, output, effort) wherever two connected sources report them, starting from the shipped defaults (heart rate and effort prefer Oura; calories, duration, distance and output prefer the training platform). Changing a rank updates all existing workouts without a new sync.
  - [ ] A merged workout shows which sources recorded it and each source's own figures, with the chosen value for each measure marked with its source; no source's data is deleted. The person can split a merged workout, or merge two workouts from different sources by hand, and these manual choices survive later syncs and detection.
    Decided: splitting a merged workout separates every source's record into a workout of its own, however many sources recorded it; any of them can be merged by hand again.
  - [ ] With fewer than two training sources connected, no merge settings or controls appear and nothing changes; tests cover every combination of sources, and the screens work at 390 px wide.
- **Before the bet window starts and Phase 7 is filed:** all four sources are connected and syncing, and a real Peloton class with an Oura workout from the same session shows as one workout that counts once.

### Junk and duplicate records (before Phase 8)

Fixed rules, applied on read to every source; nothing stored is deleted. This replaces "two workouts from the same source never merge" for copies of one session only.

- [x] A record shorter than the minimum length (default 3 minutes, changeable in Settings, 0 turns it off) is ignored: it appears nowhere, counts nowhere and never joins a merged workout.
- [x] A class record that ran under half its planned length is ignored when the same class was started again within 15 minutes of it ending. This applies to any source that records a class with a planned length.
- [x] Two records from one source whose starts and ends are each within 60 seconds are one workout (including an imported copy of the source's own session): the fuller record is kept and gaps are filled from the other. An imported copy never keeps the source's original record out of a merged workout.
- [x] A class whose title says warm up or cool down has its own workout type, "Warm-up & cool-down", in Settings' Workout types, unticked by default.

### Phase 7: Deeper detail (body composition, Tonal effort, Peloton performance)

- **Proves:** the data already stored supports detail views with no new connection, permission or data-model change, and they degrade cleanly where a source or field is missing.
- **Outcome:** A person can look into one workout or their body composition, not just weekly totals.
- **Acceptance:**
  - [ ] Body composition: body fat percentage, muscle mass and bone mass trends, for whichever of these the person's scale reports, appear on a Body page and as overview tiles; a person whose scale reports only weight sees no body-composition charts and no errors.
  - [ ] Tonal workout detail: choosing a workout in Workout History opens a sheet with its name, date and how many times the person has done it, a comparison with the last time (volume change in the unit and percent, the last date, a link to that workout's history), tiles for duration, volume, work, sets, reps and exercises, and an expandable list of exercises. Each exercise shows its sets, best weight and one-rep max, and expands to a per-set table (warm-up marked, weight, reps done of target, volume, one-rep max, mode, effort percent, reps in reserve, range of motion, power, work, consistency) with totals underneath; a column appears only if Tonal's data has that measure.
  - [ ] Tonal effort: an Effort by movement section lists each movement trained in the last 30 days with its sessions and sets and a segmented bar showing the share of sets in the easy (4 or more reps in reserve), optimal (1 to under 4) and max (under 1) zones, from Tonal's estimate of reps in reserve; warm-up sets and sets without an estimate are left out, with a search box, a "room to push" tag on any movement where at least 60 percent of sets were easy, and "show all" beyond the first 8. It appears only if Tonal's data includes reps in reserve; otherwise the section is absent and nothing errors.
  - [ ] Peloton performance: choosing a Peloton workout opens the same kind of sheet with its output, cadence, resistance and heart rate over the workout as charts, for those Peloton reports; a workout with no detail shows "no detail available".
  - [ ] These views appear only when their source is connected, are covered by fixture-based tests, and work at 390 px wide.
- **Before Phase 8 is filed:** all three views show the owner's real data and the Tonal field note shows whether per-set effort exists.

### Visual revision (before Phase 8)

Owner's review of the running app. Where this differs from an earlier line in this document, this section wins.

- [ ] No page scrolls sideways. On a computer the Overview and the chart pages fit one screen; long lists show a few rows with "show more". On a phone, scrolling down is fine. Where an element does not fit without clutter, say so and ask whether it earns its space; do not shrink it until unreadable.
- [ ] Connecting sources lives in Settings, together with the sign-in settings already there, not on the Overview.
- [ ] The Overview's list of every weight reading is removed; the Body page has a weight chart.
- [ ] The Overview's "Last 30 days" figures move into the activity card with the heatmap, replacing the counts text above the heatmap. The "Latest" figures stay where they are.
- [ ] The Weekly page is removed.
- [ ] Strength page: one progress chart, full width of its card, with a line per score (overall, upper, lower, core) in its own colour, and pills that show or hide each line. The three small charts are removed.
- [ ] Cardio page, section 1, fitness trend (main chart): output per heartbeat over time, a coloured line per workout type (every cardio type that has the data), pills to show or hide each, shown as percent change, with a switch to plain output or pace. A type appears once it has enough workouts; workouts lacking output or heart rate are left out.
- [ ] Cardio page, section 2, weekly effort: the same chart and figures as on the Overview, which keeps it.
- [ ] Cardio page, section 3, body signals: resting heart rate and HRV trends from Oura, smoothed over 4 weeks. VO2 max appears as a small figure with its trend only if a source sends it.
- [x] Cardio page, section 4, personal bests by workout type and length (for example 30-minute rides).
- [ ] The Cardio page's old workouts-per-week and output-per-week charts, time per discipline and 20-recent-workouts list are removed; Workout History lists workouts.
- [ ] Settings' Measure sources: compact rows with a position number and a three-line drag handle instead of up/down buttons; dragging works with touch and the order can also be changed with the keyboard.

### Cardio page layout (before Phase 8)

Owner approved a mock-up on 2026-12-27. It replaces the Cardio lines in Visual revision where they differ, including the separate personal bests section.

- [x] A type filter (All, Run, Walk, Bike; only types with data) changes the whole page.
- [x] Top row: time, workouts, distance, output, average heart rate and resting heart rate for the last 30 days, each against the 30 days before.
- [x] Middle row: the fitness trend (wider) beside weekly cardio effort, which stays a line chart.
- [x] Bottom row: "Your workouts", heart rate zones, and resting heart rate and HRV trends.
- [x] Your workouts: one row per repeated workout (same activity and length) with times done, latest, best, previous best, trend and average heart rate; clicking a row charts every attempt. Workouts without output show time and heart rate. Physically impossible values never become a best.
- [x] Heart rate zones: time in five zones over the last 30 days, at under 65%, 65-75%, 75-85%, 85-95% and 95%+ of the max heart rate in Settings for each workout's date, from heart rate samples. The card says how much workout time has no heart rate. Without a max heart rate it says to set one.
- [x] The page fits 1440x900 without scrolling, is responsive (grows on bigger screens, scrolls rather than becoming unreadable on smaller ones) and stacks on a phone.

### Screen use and chart fixes (before Phase 8)

Owner's review of the running app on a large screen, 2026-12-28. Where this differs from an earlier line, this section wins.

- [x] Overview uses the whole screen: on a large window its width and card heights grow with it instead of leaving the bottom and sides empty; smaller screens still scroll and phones still stack.
- [x] Every chart fills the width of its card, the cardio effort line chart in particular.
- [x] Body page: two charts per row (weight with body fat, muscle mass with bone mass), one per row on a phone.
- [x] Movements page: the Movements list and Effort by movement are one card with one row per movement holding both sets of figures; a movement without effort data keeps its row.
- [x] Every chart on every page shows its values on hover (a tap on touch screens, focus with the keyboard), without needing a click. Clicking keeps doing what it does today.
- [x] The activity heatmap labels every month in view, including January at the start of the range.

### Which source each workout came from (before Phase 8)

- [ ] Workout History rows show the workout's main source first (the one that gives it its name), then each other source with the measures it supplied, for example "Peloton" and "Oura: heart rate". A record that is an imported copy is labelled so ("Peloton copy"), with what it supplied if anything. How measures are chosen does not change.

### Heatmap day opens the workout window (before Phase 8)

- [x] Clicking a day in the activity heatmap opens the same workout window Workout History uses, instead of rows under the heatmap. With several workouts that day, earliest first, left and right arrows (also swipe and arrow keys) move between them, showing the position ("1 of 3") and names. One workout shows no arrows; a day without workouts opens nothing.

### Calibrated cardio effort score (before Phase 8)

Replaces the Peloton-formula heart rate score. It is Baseline's own estimate, calibrated by the owner; Oura's score stays a later source. Constants live in one place.

- [ ] With heart rate: HRR = (bpm - resting) / (max - resting), limited to 0..1; effort = 0.9558 x (sum over samples of minutes x max(HRR - 0.1425, 0) x e^(2.1071 x HRR)) ^ 0.8994. Each sample lasts until the next, at most 60 s, never past the workout's end.
- [ ] Resting heart rate is the median of the last 14 daily Oura values up to the workout's day (60 if none exists). Max heart rate is the number set in Settings, or 208 - 0.7 x age on the workout's date when a birthday is set. Heart rate zones are unchanged.
- [ ] A workout with no heart rate of its own takes Oura's all-day samples between its start and end, for the score and for its heart rate figures.
- [ ] Heart rate always comes first. Only when samples cover under half of a strength workout is it estimated as 0.56 x minutes + 2.7 and labelled "Est.". Other types without heart rate get no score.
- [ ] Weekly effort and its workout list include strength workouts. Unticked workout types stay excluded. All history is recalculated without a new sync.

### Every page fills the screen (before Phase 8)

Owner's review on a large screen, 2026-12-29. Where this differs from an earlier line, this section wins.

- [ ] The Overview's KPI bar has no "Latest" title; the figures use the room, spaced wider.
- [ ] On a computer the Overview does not scroll vertically at all, not even slightly.
- [ ] While the workout window is open the page behind it does not scroll; closing it returns to the same place.
- [ ] Body, Movements, Strength and Workout History use the whole window like the Overview and Cardio: no side margins beyond the frame's padding, content growing with the window, and no page scroll on a computer. A long list fills the height left and scrolls inside its own card.
- [ ] Windows too small to stay readable may still scroll, and phones stack and scroll.

### One Strength tab (before Phase 8)

Owner's request, 2026-12-29. The Movements and Strength pages become one. Where this differs from an earlier line, this section wins.

- [ ] There is one Strength tab and no Movements tab; an old Movements address opens Strength.
- [ ] Top: one card with the strength score figures and, under them, the progress chart with its line pills.
- [ ] Beside it: one "Muscles" card joining muscle ranking and volume by muscle group, one row per muscle with its strength score and its volume for the chosen range, strongest to weakest; sessions, training time and total volume for that range sit at its top.
- [ ] Bottom row: the movements list (with its effort figures, search, filter and sort) beside the selected movement's progress chart. The list has a capped height and scrolls inside its card.
- [ ] The Workouts list on the Strength page is removed; Workout History has the workouts.
- [ ] The page fills the window with no page scroll on a computer, and stacks on a phone. Without Tonal, the parts that need it are absent and the rest still works.

### Cardio effort shows the current week (before Phase 8)

Owner's request, 2026-12-29. Replaces the earlier rule that the week in progress is not charted.

- [x] The cardio effort chart ends with the week in progress, labelled "so far", with its workouts listed.
- [x] The week in progress is not called above, within or below the usual range until it ends; the range itself is still shown.

### Owner review round (before Phase 8)

Owner's review, 2026-12-29. Where this differs from an earlier line, this section wins.

**Muscle load: match Tonal's readiness levels**

- [x] A Tonal readiness score of 30 or less is fatigued, 31 to 60 recovering, above 60 fresh (the cut-offs of the community app phileaton/roni, `MuscleReadinessMap.tsx`; Tonal publishes none). On the owner's account the app showed 13 as fatigued, 39 and 52 as recovering, 95 and 100 as fresh; the old cut-off of 60 showed 39 and 52 as fatigued. The cut-offs stay a draft in one place.

**Tab order, newest workouts first, heart rate zones in the workout window**

- [ ] Tabs read Overview, Strength, Cardio, Body, Workout History.
- [ ] Workouts listed under the cardio effort chart are newest first.
- [ ] The workout window of a cardio workout with heart rate shows its heart rate zones chart.

**One date filter per page, date labels on every trend chart, card titles aligned**

- [x] Each page with charts has one date filter with the buttons 30 days, 90 days, 1 year and all time, on the same row as the tabs, right aligned (on a phone, directly under them). It drives every dated chart on the page; per-card range dropdowns and buttons, including cardio effort's 1, 3 and 6 months, are removed. Today's figures, the muscle map and the year heatmap do not change with it.
- [x] Every trend and line chart on every page labels its dates on the x axis.
- [x] Every card's title sits at the same place in the card's top left, including Muscle load, Cardio effort and the last 30 days figures beside the heatmap. Check every card in the app.

**Body: four full-width charts with a shared hover**

- [x] Each Body chart has its own full-width row, four rows in all, filling the window with no page scroll on a computer.
- [x] Hovering (or tapping) one chart shows the tooltip for the same date on all of them; a chart without a value that day says so.

**Cardio: no workouts list, typical range bands, distance this year against last**

- [x] The Your workouts card is removed from Cardio; Workout History has the workouts.
- [x] The resting heart rate and HRV charts show the person's typical range as a band: the middle half (25th to 75th percentile) of the previous 60 days' values, none until there are enough. A draft, in one place.
- [x] A chart shows cumulative distance this calendar year against the same days of last year, counting each merged workout once.

**Strength muscles: training time share and a previous-period volume marker**

- [x] In the Muscles card the score bar is replaced by the time spent training that muscle in the chosen range, with its percent of the total across muscles, so neglected muscles stand out. Use recorded set durations; if the data has none, say so in the ask and propose the split rule.
- [x] The volume bar has no percent; it carries a marker at that muscle's volume in the previous period of the same length. All time has no marker.
- [x] The "No muscle group" list is removed.

### Muscles card: set time and muscle credit

Owner's decision, 2026-12-30. Where this differs from an earlier line, this section wins.

- [x] Muscle time uses each Tonal set's recorded duration; Rest entries are ignored and a set without a duration adds no time.
- [x] In the Muscles card the first listed muscle gets a set's full time and volume and each other listed muscle half; percentages are of the summed muscle time.

### Source settings, History date filter, figures that follow the date filter (before Phase 8)

Owner's request, 2026-12-30. Where this differs from an earlier line, this section wins.

**Settings: each source has a settings button that opens its connection dialog**

- [x] Every row in Settings' Sources card has a settings icon button that opens a dialog for that source, with connect, reconnect and disconnect as that source allows.
- [x] Peloton's and Tonal's username and password are entered in that dialog; the always-visible connect and reconnect cards are removed. A row still shows when a source needs reconnecting. The password is handled as it is today.
- [x] The dialog works by keyboard and on a phone, and the page behind it does not scroll.

**Workout History: the date filter narrows the list**

- [x] Workout History has the same date filter buttons as the other pages, in the same place, and lists only workouts in the chosen range.

**Overview and Cardio: figures follow the date filter, and the type buttons sit beside it**

- [x] The Overview's and Cardio's headline figures and their changes follow the page's date filter, as Strength's do. A score shows its latest value and its change over the range; a total (and the last 30 days figures) covers the range and compares with the previous period of the same length, with no comparison for all time. Each figure's label says which period it is.
- [x] The year heatmap and the muscle map still do not follow the filter.
- [x] Cardio's All / Run / Walk / Ride buttons sit beside the date filter and narrow every workout figure and chart on the page, including cardio effort and its usual range. Resting heart rate, HRV and body figures are not workouts and do not change.

### Oura heart rate zones, Strength region filter and card fixes (before Phase 8)

Owner's request, 2026-12-31. Where this differs from an earlier line, this section wins.

**Heart rate zones: match Oura's six zones**

- [ ] The Cardio page and the workout window show six zones, 0 to 5, replacing the five Peloton zones.
- [ ] With a birthday set, max heart rate for zones is floor(208 - 0.7 x age in whole years on the workout's date). Zones 1 to 5 start at floor(max x 0.5, 0.6, 0.7, 0.8, 0.9); anything lower is zone 0. A max heart rate typed in Settings uses the same percentages.
- [ ] Each zone shows its bpm range for the current age. Past workouts use the age on their day.
- [ ] The cardio effort score and the muscle map's scale do not change. Checked against Oura's app for four ages: at 35 the zones start at 91, 109, 128, 146, 164; at 20 at 97, 116, 135, 155, 174; at 50 at 86, 103, 121, 138, 155; at 70 at 79, 95, 111, 127, 143.

**Multi-line charts: a dot on every line and a colour key in the tooltip**

- [x] Hovering or tapping a chart with several lines shows a circle on every line with a value that day, not only one.
- [x] Each row of its tooltip carries the colour of its line.

**Strength Muscles card: fill its height, show changes, mark previous time and explain the marks**

- [ ] The muscle rows use the card's full height.
- [ ] Sessions, training time and volume each show their percent change against the previous period of the same length, as other figures do; none for all time.
- [ ] Time bars carry a previous-period mark like the volume bars; none for all time.
- [ ] The written "Mark: ..." text is replaced by a tooltip on each bar (hover, tap or focus) giving the current value, the previous period's value and what the mark means.

**Strength: an All / Upper / Lower / Core filter for the whole page**

- [x] Beside the date filter, All / Upper / Lower / Core buttons, as on Cardio, narrow every figure on the Strength page: sessions, training time, volume, muscle rows and percentages, the movements list and the selected movement.
- [x] Upper is chest, back, shoulders, biceps, triceps and forearms; lower is glutes, quads, hamstrings and calves; core is abs and obliques. A movement belongs to the region of its first listed muscle.
- [x] ~~The strength score card keeps all four lines and figures whatever is chosen;~~ (replaced: see Fixes from the owner's check) its line pills are removed.

**Modals: wider, scroll inside, close on a click outside**

- [x] On a computer a modal (the workout sheet, a source's dialog) is up to 960 px wide, with at least 16 px of backdrop on either side; on a phone it stays full screen.
- [x] An open modal never adds a scrollbar to the page or the backdrop behind it, on any tab that opens one. A modal taller than the window is as tall as the window less the backdrop's margins and scrolls inside itself; it still opens at its top with its title in view.
- [x] A click or tap on the backdrop outside the modal closes it, as Close and Escape do, and focus goes back to what opened it. A press that starts inside the modal and ends outside it (selecting text, a swipe on the pager) does not close it.

**Logo: a pulse on a baseline**

- [ ] Baseline has a logo: a flat blue line with one heartbeat spike on a rounded charcoal square, drawn by hand as this SVG (64 by 64, the card, border and accent colours): `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#16181c" stroke="#25282e"/><path d="M10 38H24L28 30L33 46L38 18L42 38H54" fill="none" stroke="#5b84b1" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`.
- [ ] It is the browser tab's icon, and sits to the left of "Baseline" and its subtitle in the top bar, as tall as the two lines together, at every width.

### Card clean-up, workouts in the window, Movements rework and Settings (before Phase 8)

Owner's request, 2026-12-31. Where this differs from an earlier line, this section wins.

**Overview: Activity and Muscle load**

- [x] The Activity card has no period label ("Last 90 days") beside its totals.
- [x] The Muscle load card has no "From Tonal, read ..." note, nor the line about estimated muscles.
- [x] Its fresh, recovering and fatigued groups share the card's full height.

**Muscle load and cardio effort: workouts open in the workout window**

- [ ] Clicking (or Enter on) a muscle in the body figure or its pill opens the workout window on the workouts that count toward that muscle's load, with the pager the heatmap's day uses, earliest first; no list opens under the card.
- [ ] Clicking (or Enter on) a week in the cardio effort chart opens the workout window on that week's workouts, with the same pager; no list opens under the card. A week or muscle with no workout that has a window opens nothing.

**Movements**

- [ ] A movement's value is its current one: the highest estimate (or heaviest set, for a movement with no estimate) in its latest workout, not its highest ever. The date beside "Est. 1RM" goes.
- [ ] Each value shows its percent change over the date filter, as a score does: against the last workout before the range, or the first in it when there is none; none with no workout in the range.
- [ ] Each movement with effort carries one tag from its sets in the effort window: "Room to push" when 60% or more were easy, "At the limit" when 40% or more were max, otherwise "On target".
- [ ] A filter at the top of the card (All, Room to push, On target, At the limit) replaces the Sort dropdown; the list is ordered by most recently trained.
- [ ] The effort bar leaves the list and moves into the selected movement's card, to the right of its figures, with each zone's name and percent written inside its segment; a zone with no sets has no segment and no label.
- [ ] The card's dropdowns are styled like its search box.

**Movement chart**

- [ ] The selected movement's card is titled "<movement> One Rep Max" (or "<movement> Heaviest" for a movement with no estimate), replacing "Tonal's estimated one-rep max".

**Cardio fitness trend**

- [x] The Running, Walking and Cycling pills go; every line shows, and the tip names each with its colour (as with the other multi-line charts).

**Body**

- [x] No card on Body shows the "n readings · low–high · change" line.

**Settings**

- [ ] Settings fits one screen with no scroll down at 1440x900 and 2000x1650, and is as wide as the window less its padding, as every other page is.
- [ ] Its cards are consolidated where they can share one, and every button is the same height; a form's buttons sit side by side (Save beside Clear), and each value shows once (the birthday is not repeated).

### Forearms are off the muscle load card (before Phase 8)

Owner's decision, 2027-01-02, replacing the one of 2027-01-01 that removed forearms everywhere. Tonal's fatigue chart shows eleven muscles and no forearms, but its movement library tags forearms (13 movements, checked on the owner's data), so only the muscle load card drops them. Where this differs from an earlier line, this section wins.

- [x] Forearms stays a muscle everywhere it is today (Strength's muscle rows and filter, Movements' muscle filter, the muscle names setting, class shares, title words, movements), except on the muscle load card.
- [x] The muscle load card (the body figure with its Fresh, Recovering and Fatigued tags), wherever it appears, shows Tonal's eleven: no forearm score, estimate or tag.
- [x] On that card the body figure still draws the forearms, in the plain body colour, never shaded by a level, and choosing them does nothing.
- [x] Stored data is not changed and no name is read differently.

### Cardio effort with thin heart rate (before Phase 8)

Owner's decision, 2027-01-02. This is Baseline's attempt to reverse engineer Oura's Cardio Effort, fitted on estimates Oura gave for test entries (2027-01-02); it is not Oura's formula and its figures can differ from Oura's. The intent is to read Oura's own values once Oura's API offers them (issue #88), and to keep this only for what Oura does not cover. Where this differs from an earlier line, this section wins.

- [ ] A merged workout is scored from whichever of its records has the most heart rate (the share of the workout its samples cover), not only the primary record's.
- [ ] A cardio workout whose samples cover 25% or more of it is scored from heart rate with today's formula. Under 25%, or with no heart rate, it is estimated and labelled "Est.", and counts in weekly effort like any other score.
- [ ] The estimate is a 30-minute value by type and Oura's intensity, times (minutes / 30) ^ 0.77. Walking and cycling: easy 11, moderate 20, hard 52. Running: easy 45, moderate 46, hard 52. Other cardio uses the walking row. A workout with no Oura intensity counts as moderate. Constants live in one place.
- [ ] Strength and unscored types are unchanged.

### Muscle readiness cut-off (before Phase 8)

Owner's decision, 2027-01-02. The Tonal app showed a muscle as recovering that Baseline showed as fresh. Where this differs from an earlier line, this section wins.

- [ ] A Tonal readiness score of 30 or less is fatigued, 31 to 70 recovering, above 70 fresh. Tonal publishes no cut-offs: these are a draft kept in one place, retuned whenever the owner's Tonal app disagrees.

### Muscle load card shows no figures (before Phase 8)

Owner's decision, 2027-01-02: the tags already say each muscle's level. This card is an exception to the rule that charts show their values on hover. Where this differs from an earlier line, this section wins.

- [ ] On the muscle load card, the body figure shows no hover tooltip, and no readiness score or set count appears anywhere on the card, in its screen-reader labels included. A muscle's label is its name and level. Clicking or tapping a muscle or tag still opens its workouts.

### Two rules for changes (before Phase 8)

Owner's decision, 2027-01-02. Where this differs from an earlier line, this section wins.

- [ ] Totals and averages (workouts, training time, volume, distance, output, average heart rate, muscle rows) change against the period of the same length just before.
- [ ] Measurements (scores, weight and body composition, resting heart rate, HRV, one-rep max and heaviest set) change from where they stood when the range began: the last reading before it, else the first in it.
- [ ] A new figure follows one of these two rules. The fitness trend and distance this year charts keep their own.
- [ ] The selected movement's Change on Strength is measured the same way as its list row (the latest value against the last workout before the range, else the first in it), still shown as a weight. The two never disagree.
- [ ] The Cardio page shows resting heart rate once: the resting heart rate figure in the top strip is removed, and the chart card below, with its change, stays.

### Distance and heart rate in Workout History (before Phase 8)

Owner's decision, 2027-01-02. Where this differs from an earlier line, this section wins.

- [ ] A Workout History row also shows the workout's distance and average heart rate when it has them, and nothing in their place when it does not.

### Keep Oura's mark on merged workouts (before Phase 8)

Owner's decision, 2027-01-02. Where this differs from an earlier line, this section wins.

- [ ] A merged workout keeps Oura's easy, moderate or hard mark when Oura's record has one, whichever record names the workout. The mark is used only where it is today: when there is not enough heart rate, or for muscle load when there is no better measure.

### Fixes from the owner's check (before Phase 8)

Owner's review, 2027-01-02. Where this differs from an earlier line, this section wins.

- [ ] The heart rate samples come from whichever record covers the largest share of the workout, an imported copy included. An original wins only a tie. This replaces "originals first" for samples only.
- [ ] An imported copy is one session with an original when their starts are within 5 seconds and they overlap by at least half of the shorter, whatever their types or ends. The original still names the workout and gives its type.
- [ ] With Upper, Lower or Core chosen, the strength score card shows only that region's figure and line; All shows all four. This replaces the earlier line that kept all four.
- [ ] The muscle load card's muscle pills show a pointer cursor, as the figure does.
- [x] Settings does not scroll down at 1440x900 or 2000x1650 however long its lists are; a long list scrolls inside its card. `bun run fit` checks it with long lists.
- [x] At 844x390 and 932x430 every Strength card is as tall as its content or scrolls inside itself, and none overlaps another, after a rotation too. `bun run fit` checks it.

### Movement change as weight and percent (before Phase 8)

Owner's decision, 2027-01-02. Where this differs from an earlier line, this section wins.

- [x] The selected movement card's Change shows the weight with its percent, e.g. "+5.0 lb (12%)", the percent being the same figure as its list row's.

### Settings on shorter windows (before Phase 8)

Owner's review, 2027-01-02: Settings still scrolled on a laptop. Where this differs from an earlier line, this section wins.

- [x] On a computer Settings does not scroll down at any window from 1280x720 up: both columns shrink with the window and a card that is too tall scrolls inside itself, Sources and Measure sources included. `bun run fit` checks 1280x720, 1440x780 and 1512x860, with every source and measure row showing and long lists.

### Lighter buttons and saving (before Phase 8)

Owner's review, 2027-01-02. Where this differs from an earlier line, this section wins.

- [ ] Each source's Sync is an icon button, the size and style of its settings icon, with an accessible name and a tip; while syncing it shows that it is working and cannot be pressed again.
- [ ] Preferences and Workout types save each change on their own, as Measure sources does: no Save or Clear buttons. A typed value saves when the field is left or on Enter; emptying a field clears it; a value that is not valid is not saved and says why.
- [ ] The buttons in a source's dialog are compact, the size of the app's other small buttons, not full-width blue bars.
- [ ] Every dialog in the app (a source's, the workout window) closes with an X at its top right, which stays in view while the dialog scrolls; there is no Close button at the bottom. Escape and a click outside still close it.

### Phase 8: Insights and next best action (Tonal, rule-based)

- **Proves:** fixed rules over stored data can turn Tonal history into useful suggestions without needing an AI connection.
- **Outcome:** A person sees where their training is lopsided and what to do next.
- **Acceptance:**
  - [ ] An **Insights** page lists opportunities ranked by priority, each with a title, a scope tag (all time, last 30 days or pattern), a plain sentence and a button to the related page. The rules are: volume imbalance (one muscle group has at least 3 times another's volume), push to pull imbalance (either is at least 1.5 times the other), a movement where at least 60 percent of recent sets were easy, and a power day (the weekday with at least 10 percent more average volume than the rest). A rule with no qualifying data shows no card.
  - [ ] The Overview shows a full-width **Next best action** card as its first row, above the KPI bar, for the movement with the highest share of easy sets in the last 30 days, with that share, its recent set count, a button to the movement's chart and a **View all insights** link to the Insights page; it is absent if Tonal's data has no effort measure. With it, the Overview has five blocks: this card, the KPI bar, the activity heatmap, then the muscle soreness map beside the cardio effort chart.
  - [ ] The cards come from fixed rules checked by fixture-based tests with no network calls, appear only with Tonal connected, and work at 390 px wide.
- **Before Phase 9 is filed:** Phase 8 is merged and the owner's real data produces at least one opportunity.

### Phase 9: Trophy Case and Programs (Tonal)

- **Proves:** the stored history can be turned into records and program progress.
- **Outcome:** A person sees their records and milestones, and how far through their programs they are.
- **Acceptance:**
  - [ ] A **Trophy Case** page lists records and milestones with the date each was earned: best value per movement, longest run of consecutive weeks with a workout, most volume in one workout, and total-workout milestones (10, 50, 100, 250, 500, 1,000), each with the next milestone and progress toward it.
  - [ ] A **Programs** page lists the Tonal programs the person has done, with workouts completed out of total; it appears only if Tonal's data identifies programs.
  - [ ] Both pages are covered by fixture-based tests and work at 390 px wide.
- **Before Phase 10 is filed:** both pages show the owner's real data.

### Phase 10: Connect your own agent over MCP

- **Proves:** the analytics already built can be read by an outside agent with no new numbers, and the person stays in control of access.
- **Outcome:** A person adds their dashboard to their own Claude Code (or any MCP client) with one command and asks it about their training, sleep, weight and workouts.
- **Acceptance:**
  - [ ] An **Assistant** section in settings turns the MCP endpoint on and off (off by default), generates an access token shown once, lets the person revoke it and make another, and shows the one command that adds the server to Claude Code. A request with no token, a wrong token or a revoked token is refused, and with MCP off the endpoint does not answer.
  - [ ] The agent can read, and only read: the connected sources and how fresh each is; the Overview figures for a chosen range; workouts, each counted once as merged in Phase 6, with their sources; Strength scores and movement history; the Weekly view; and body measures, each only when its source is connected. A source that is not connected offers no tool and returns no data.
  - [ ] Every figure an agent receives equals the same figure on screen, in the person's units and merge choices; tests ask each tool through a real MCP client against fixture data and compare it with the screens' numbers, for every combination of sources.
  - [ ] A request to the MCP endpoint with a valid token counts as a day of use: after one, `bun run stats` shows that day in `days_opened_28d`, once per day however many requests, and a refused request does not count.
  - [ ] No tool changes anything in the app or in a vendor account; a test lists the tools and fails if one can write.
  - [ ] The README explains how to add the server, that the token gives read access to all the person's data, and that the data goes to whichever agent they connect; the token is never logged.
- **Before Phase 11 is filed:** the owner's own Claude Code, connected with that command, answers a question about their real data correctly.

### Phase 11: Chat with your data in the app

- **Proves:** a person can ask questions of their own data inside the dashboard with whichever model they have: Claude, OpenAI, a local model or a router, so the app is not tied to one AI vendor.
- **Outcome:** A person connects the AI they already pay for (a Claude or ChatGPT subscription) or a model of their own, opens a Chat page, and asks about their performance in plain language.
- **Acceptance:**
  - [ ] The Assistant section lists the ways to connect a model (below), none of which needs a pay-per-use API key; each has a Test button that reports whether it works and whether the model can use tools (a model that cannot is refused with that message), and credentials are stored on the server, never shown again and sent only to their own provider. The Chat tab appears only once a model is connected.
  - [ ] The chat answers using the same read-only tools as Phase 10, streams its answer, and shows which data it looked at ("used: Weekly view, last 12 weeks"); an answer about a source that is not connected says so rather than guessing.
  - [ ] With a model connected, the Insights page gains a separate **AI observations** section, labelled as AI. It is written when the person asks (a button), or weekly if they turn that on; each observation shows the date it was made and the data it used; it works from the same read-only tools, with the rule-based Insights rules and example cards as references in its prompt. The rule-based cards never change or disappear because of it, and nothing else in the app uses an AI observation.
  - [ ] Before the first question a notice says what is sent to the provider; conversations are kept on the server, can be deleted one by one, and are never shared.
  - [ ] **Claude subscription:** the person generates a long-lived token with Claude Code on their own machine and pastes it in; the app saves it on the server and uses it so the chat draws on their plan. Connecting shows a notice that this is unofficial, may break or be restricted by Anthropic, and that the person accepts that risk; a failure shows as a chat error and never affects anything else.
  - [ ] **ChatGPT subscription:** the person clicks Connect and signs in with their ChatGPT account through OpenAI's own sign-in flow, and the chat then draws on their ChatGPT plan; the app keeps only the token that flow returns and never sees a password.
  - [ ] **Local or own-network model:** the person gives the address of an OpenAI-compatible endpoint (for example Ollama or LM Studio) and a model name; when the address is on the person's own network, the notice says no data leaves it.
  - [ ] When the model is unreachable or the key is wrong, the chat shows the error and the rest of the dashboard and all syncs carry on; tests use a fake model (never a real one) and cover a working answer, an error, and no source connected.
  - [ ] The Chat page follows `design.md` and works at 390 px wide.
- **Before the next release:** the owner has asked three real questions in the chat and the answers match the screens.

## Non-goals

- No multi-user: one copy serves one person, with no sign-up, sharing or coach view. Each person runs their own copy.
- No hosted or SaaS version in this release.
- No writing to any vendor account (no creating or pushing workouts, no editing data).
- No hosted AI and no bundled key: the person brings their own agent, key or subscription.
- No AI that acts: agents read data and answer questions, they never change the app or a vendor account. The rule-based Insights cards stay fixed rules; AI observations, when a model is connected, are a separate labelled section and never replace them. No AI text appears unless the person asked for it or turned it on. No fun-fact, training-note or goal-progress cards and no streak pill.
- No in-app login and no support for exposing the app to the internet; it is for a home network or VPN.
- No arm64 image in this release (x86_64 only); people on ARM can build it themselves.
- No native mobile app; the phone is served by the responsive web UI.
- No sources beyond the four (no Garmin, Strava, Apple Health), and no importing or exporting files.

## Open questions

- [x] Account checks, each settled by a test call: does Withings accept the home-server URL as a redirect (before Phase 2 is built); Peloton sign-in was settled on the owner's account on 2026-12-26: a password grant against Peloton's login returns a refresh token that reads the workouts, so it is handled like Tonal (the password is used once and never stored).
- [ ] Oura's Cardio Effort is the owner's preferred cardio effort score, but Oura API 1.44 does not offer it. Re-check the spec on new Oura releases; when it appears, add Oura as a choice for cardio effort in Measure sources and prefer it by default.
- [ ] Field notes settle what data really exists: the Tonal note (Phase 4: one-rep max, muscle group, programs, effort, any skill level), and the Oura and Peloton notes (Phases 3 and 5: whether workouts carry an effort score, whether heart rate comes with the workout or only as samples, whether a birthday or max heart rate is available for heart-rate zones). Views and the effort chain degrade as written until then.
- [ ] Drafts to tune on real data, kept as constants in one place: the shipped default rankings; the soreness map (5 and 10 sets over four days, and the conversion of other workouts to sets); the cardio effort chart's usual range (middle half of the previous 12 weeks) and the longest time one heart-rate sample stands for in its score; the Cardio fitness trend (a point per 7 days, 3 workouts in a range before a type gets a line, ranges of 30 days, 90 days and 1 year); the merge rule (overlap of at least half of the shorter workout, same type of activity); and the Phase 8 insight thresholds (3 times for volume imbalance, 1.5 times for push to pull, 60 percent easy sets, 10 percent for a power day).
- [ ] Confirm the subscription connections: Claude's terms say developers may not collect or store a person's Claude login and I cannot tell whether a personal tool saving its owner's token is covered, so it ships as unofficial with a warning (worst case Anthropic restricts the account or the token stops working). OpenAI has an official Sign in with ChatGPT flow whose terms require requests to come from the user's own runtime or one only they control, which a self-hosted copy is; still to check before Phase 11 is filed: whether an app can register for it on its own, whether it accepts a home-server redirect address, and which OpenAI SDK makes tool calls with that sign-in. With no API key route, anyone without a subscription or a local model has MCP only.
- [ ] Confirm: Phase 2 shows weight as a list, not a chart; updating the home server is manual; Workout History and the workout detail sheet are in because Phase 7's detail needs a way to choose a workout; the streak pill stays out.
- [ ] Trophy Case and Programs were not in the screenshots, so they are styled from `design.md`; send retone's versions if you want them matched.
