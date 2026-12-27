# Design

The look and feel is inspired by retone.fit (a Tonal analytics dashboard), from four screenshots of its Overview, Movements, Strength and Insights pages, and the cardio effort chart takes its idea from a screenshot of the Oura app. Take the layout and style ideas only. Never copy retone's or Oura's names, logos, wording, fun facts, status words or imagery, and draw every figure and chart ourselves. The screenshots live in `design/` on the owner's machine and are not committed.

## Feel
- Dark, calm and data-first: a near-black page, slightly lighter charcoal cards, lots of room around numbers.
- Dark theme only in this release.

## Colour and type
- One muted steel-blue accent for primary data (chart lines, bars, active tab underline, primary button, selected list row).
- The exception is a chart with several lines: each line has its own colour from one series palette, whose first colour is the accent (so a lone line is still blue), kept clear of the increase green, decrease orange and effort amber. Each line is named by its pill's coloured dot and label.
- Text is off-white; secondary text and axis labels are mid-grey.
- Change indicators: green for an increase, orange for a decrease, both with an arrow. Body weight changes are neutral (no good or bad). Body fat is the exception: a decrease is green and an increase orange, and because it is itself a percentage its change is shown in percentage points with one decimal (for example `▼ 0.5 pts`). Every other change is a whole percent.
- Effort zones: grey for easy, blue for optimal, amber for max. Amber is used nowhere else.
- Clean sans-serif. Section and tile labels are small, uppercase and widely letter-spaced in grey. Headline numbers are large and bold, with the unit small and grey after the number (for example `1.1M lbs`).

## Shell
- Top bar: app name with a small uppercase subtitle on the left, a user or settings menu on the right.
- Below it, a horizontal tab bar with an icon and a label per tab (Overview, Movements, Strength, and so on), the current tab in white with a blue underline. A tab exists only if its page exists for the connected sources.
- Content is a vertical stack of cards.

## Cards
- Rounded corners (about 16 px), a 1 px low-contrast border, no shadows.
- A card has its uppercase label at top left and, where it applies, a range dropdown at top right (30 days, 90 days, 1 year, all time).
- Stat tile: label, large number, and the change versus the previous period underneath (for example `-6% VS PRIOR 30D`). Tiles sit in one row on desktop.

## Charts
- Trend charts: span their card's width at a fixed height, so axis text keeps its size on a phone and a computer. A smooth line with a dot on its newest reading, faint gridlines and grey axis labels at the right. A chart may carry several lines on one shared axis, which fits the lines shown; the soft fading fill appears only under a lone line. A single-measure chart may have a short summary line under it (for example readings, range, change).
- Series toggles are pills above the chart, one per line, each with a dot in its line's colour; each shows or hides its line independently, and several can be on at once. An on pill is highlighted; an off pill is plain with its dot dimmed. Pills are buttons: reachable by Tab, toggled by click, tap, Enter or Space, and they say whether they are pressed. Hiding every line leaves a note in place of the chart.
- Activity heatmap: the trailing 52 weeks filling the card's width with square days, one column per week with the newest at the right and 7 rows for the weekdays from Sunday at the top to Saturday at the bottom, each labelled (S M T W T F S) and centred on its row, month labels above, empty days dark grey and busier days brighter blue; on the Overview the last 30 days' tiles (workouts, training time, volume, as in the KPI bar) sit beside the grid on the right under a small "Last 30 days" label, and above the grid when the card is narrow.
- Muscle soreness map: a front and a back body figure side by side in a flat, segmented style (as in Tonal's Muscle Readiness screen, drawn from scratch and never copied): each muscle is one or more flat segments separated by thin card-coloured gaps, what is not a muscle (head, neck, hands, knees, feet) is flat dark grey, and muscles are shaded in the accent's blues, dim when fresh, medium when recovering and bright when fatigued. Fresh, Recovering and Fatigued each list their muscles as tags in the same blues ("None" when empty), beside the figures on a computer and below them on a phone. None is chosen at first; choosing a muscle on a figure or a tag opens a small list of the workouts that loaded it, and choosing it again closes it; a one-line note says it is an estimate.
- Cardio effort chart: a smooth white line over a soft grey band for the person's usual range, y-axis ticks at the right, a dashed marker and a dot on the selected week, a segmented control (1 month, 3 months, 6 months) on the heading's row, the selected week's value large at top left with its dates under it (the latest week at first), the usual range at top right, and, once a week is chosen, a list under the chart of that week's cardio workouts, each with a small icon, name, date, duration, average heart rate and an effort chip. The status word is plain (above, within or below your usual range).
- Ranked bars: horizontal bars with the value at the bar's end and a small round rank badge on the right.
- Effort by movement: one segmented bar per movement (easy, optimal, max) with the percentages below it, and session and set counts on the right.

## Insight cards
- Opportunities: a ranked list of rows, each with a small icon (warning for an imbalance, a downward arrow for easy sets, a calendar for a pattern), a title, a grey scope tag, a plain sentence, and a text button on the right to the related page.
- Next best action: a wide card with an icon, a small uppercase label, the movement name, a short sentence, two small stat boxes and a primary button on the right, plus a small "View all insights" link to the Insights page.

## Workout list and detail
- Workout list: shared by every training source, each row carrying a small source label; rows separated by thin lines; each has the workout name (a small grey tag if custom), a grey program line, then small icons with duration, exercise count and volume; the date and "n days ago" sit on the right with a chevron.
- Workout detail: a modal sheet (full screen on a phone) with a title, a small "#n of N" pill, the date and a tag; a comparison strip against the last time (red down-arrow or green up-arrow, change and percent, last date, a history link); six small stat tiles; then collapsible exercise cards. An expanded exercise shows a per-set table with thin row dividers, small tag chips for the mode, effort percent in a tinted chip (amber for high effort), and a totals row. A compact-view toggle collapses all exercises, and a Close button sits at the bottom.

## Merged workouts and workout sources
- A merged workout shows small stacked source labels in the list and, in the detail sheet, a line such as "Recorded by Peloton and Oura". Each figure the sheet shows has a small grey "from Oura" tag, and the other source's own figure is available beside it.
- Settings has a Workout types card: one checkbox per workout kind the connected sources have recorded, all ticked by default, with a grey note that unticked types are left out of every chart and total. In Workout History a workout of an unticked type stays in the list, muted, with a small outlined "Excluded" chip beside its type.
- Settings has a Muscle names card: the muscle map's front and back figures, then a wrapping row of the twelve muscles as tags with a count of names each. Choosing a muscle on either highlights it in the accent colour and lists the names that count toward it as pills, each with its sources in small grey text. Tapping a pill opens a row of buttons to move it to another muscle or Ignore; on a computer a pill can also be dragged onto a muscle or the Ignored group. Under the figure, a New and ignored area holds the names not yet counted and the ignored ones as pills.
- Settings has a Measure sources card: one row per measure that two or more connected sources report (heart rate, calories, duration, distance, output, effort, sleep and so on, and Workout name, which source names a merged workout) with the connected sources as a ranked list, starting from the shipped default order, shown as compact rows, each with its position number and a three-line drag handle; dragging the handle reorders the list with a mouse or by touch, and with the handle focused the up and down arrow keys move the row, announced to screen readers. Split and merge controls are plain text buttons in the workout sheet.

## Assistant and chat
- Settings has an Assistant card: a switch for the MCP endpoint, the access token shown once in a copyable monospace box with a Revoke button, the one-line command to add it to Claude Code, and a model section with the key field (masked after saving) and a Test button. Plain grey notices say what is sent where.
- The Chat page is a single column of the same charcoal cards: the person's questions as right-aligned bubbles in the accent colour, answers as left-aligned cards, a small grey "used: Weekly view, last 12 weeks" line under each answer, and a fixed input bar at the bottom (above the tab bar on a phone). Errors appear as an orange card in the thread; no avatars, no sparkle icons.

## Pages worth copying in structure
- Overview: the shared home, built from measures. An optional full-width Next best action card as the first row (added in Phase 8, absent until then), a full-width KPI bar holding the Latest figures in one slim row (the section label on the left; the tiles wrap to more rows only when the screen is narrow), a full-width activity card with the last 30 days' tiles beside the heatmap, then a row of two half-width cards of about 400 px: the muscle soreness map on the left and the cardio effort chart on the right (stacked on a phone, and a lone card takes the full row). The Overview's figures are a size smaller than a page's own tiles. No per-source widgets: no source list and no list of readings. With nothing connected, one card points to Settings.
- Movements: left, a searchable list (muscle filter, sort by recently trained) with each movement's best value; right, the chosen movement's progression chart.
- Strength: four score tiles (overall, upper body, lower body, core) with change, one full-width progress chart with a line per score and pills to show or hide each (all on at first), then a muscle ranking (strongest and needs-work lists, then bars grouped by region), then a list of the recent strength workouts from every source, each with its name, date, duration, source label and, where known, the muscles it worked.
- Body: a header card with one range dropdown (30 days, 90 days, 1 year, All time), then one card per body measure the scale reports (weight first, then body fat, muscle mass, bone mass), each with its latest value large, its change over the range, the same line chart as Strength's (one line, spanning the card) and a grey summary line; mass in the person's units. While the scale reports only weight, the header card carries a one-line note that the other measures appear once it reports them.
- Settings: the Sources card first, one row per source with its state, Connect (or Reconnect) for a source that approves access at the vendor and Sync once connected; a source that signs in with a password says "Sign in below", and its sign-in form follows the card. The other settings cards come after.
- Cardio: a bar chart of workouts per week (12 weeks, this week faded), a bar chart of output per week only when a source reports output, ranked bars of time by discipline with a range dropdown (30 days, 90 days, 1 year), then a list of the recent cardio workouts.

## Layout
- No page scrolls sideways, at any width. Only a row that is itself a strip (the tab bar, the heatmap's grid) may scroll sideways, inside its own card.
- One screen is 1440 by 900 on a computer (`ONE_SCREEN` in `src/web/layout.ts`). The Overview fits it without scrolling down; the chart pages aim to.
- The Overview is three shelves under the header and tabs, with these target heights at one screen: the KPI bar about 110 px, the activity card about 220 px, and the muscle load and cardio effort pair about 400 px. The heights are targets to check against, not fixed sizes. The Overview's frame grows with the screen up to 1600 px (`main.page.wide`), so its shelves grow on bigger screens; every other page keeps the 960 px frame, because its charts grow taller as they widen. On a smaller computer the shelves shrink only to a readable minimum (heatmap days stay at least 11 px), then the page scrolls down. Phase 8's card at the top will need its own fit check.
- A list that opens on a click (a chosen day, muscle or week) may run past one screen.
- A long list shows its first rows (`VISIBLE_ROWS` in `src/web/layout.ts`; Effort by movement shows `EFFORT_VISIBLE_ROWS`) and then a "Show all (n)" text button. Choosing another week, day or muscle collapses the list again.
- On a phone the page scrolls down and side-by-side cards stack.
- Nothing is shrunk until it is hard to read. An element that does not fit one screen without clutter is raised with the owner, who decides whether it earns its space.

## Responsive
- At 390 px wide, tile rows become two columns then one, side-by-side cards stack, the movement list sits above its chart, and the tab bar scrolls sideways inside its own row. The page itself never scrolls sideways.
