# Direction

Baseline is a personal performance tool: a self-hosted dashboard, run by any individual on their own server, that pulls that person's Oura, Tonal, Peloton and Withings data (whichever of them they have) into a single, always-current view.

## It is
- One Overview built from measures, not sources: a KPI bar, a year of activity, a muscle soreness map and a cardio effort trend, drawn from whichever sources are connected.
- Analytics by workout type (strength, cardio) from every source, plus source-only detail where only one source has it (for example Tonal's strength score). Weekly figures across all sources are kept for the assistant's tools; the app has no weekly page.
- Automatic, read-only syncing: connect once, then it keeps itself fresh.
- Honest about freshness and failures: every source shows when it last synced or why it did not.
- A responsive, dark, card-based web UI in the spirit of retone.fit (see `design.md`): stat tiles above trend charts, usable on a phone.
- A single container on the user's own server, with all data kept there.
- Rule-based insights over the user's own data (imbalances, effort zones, next action, records) that need no AI.
- Optional, read-only AI access to the user's own data: their own agent over MCP (for example Claude Code) and an in-app chat with a model they connect (their own subscription or a local model). Off until turned on.
- Source-optional: it works with any subset of the four sources and shows only what is connected.

## It is not
- Multi-user within one copy, shared, or a service for coaches (other people run their own copy).
- Hosted or SaaS.
- A way to change anything in a vendor account (no pushing or editing workouts).
- A hosted or bundled AI, or an AI that changes anything. Agents only read and insights stay fixed rules. The Claude subscription connection is unofficial and clearly labelled, like Tonal and Peloton.
- A native mobile app, an arm64 image in this release, or fun-fact, training-note or goal-progress cards and a streak pill.
- Exposed to the internet or given an in-app login: it is for a home network or VPN only.
- A hub for other sources (Garmin, Strava, Apple Health) or a file import/export tool.

## Principles
- Every source is optional: if a source is missing, its pages and charts do not appear, and no chart breaks.
- A failing source never takes the others down; show the failure, keep going.
- Never store a vendor password; store tokens.
- Measures, not sources: a person ranks which source wins for each measure, starting from defaults the app ships; every view reads the winning value.
- AI is opt-in, read-only and bring-your-own: no key shipped, nothing sent to a model until the person turns it on.
- Official APIs first. Unofficial access (Tonal, Peloton) is isolated behind its own adapter and labeled as such.
- Freshness beats features: a correct, current number is worth more than another chart.

## Current release
See `PRD.md`.
