# Baseline

A self-hosted dashboard that pulls one person's Oura, Tonal, Peloton and Withings data into one view.

- What we're building and why: `PRD.md`
- What's in and out of scope: `direction.md`
- Stack, how it runs, and the shape: `architecture.md`
- Conventions every change follows: `engineering.md`
- Look and feel: `design.md`
- How every figure is calculated, in plain language: `docs/calculations.md`

Any change to a calculation, threshold, default or rule that decides a displayed figure updates `docs/calculations.md` in the same pull request.

Quick commands:
- `bun install` then `bun run dev`
- `bun run check` must pass before any pull request.
