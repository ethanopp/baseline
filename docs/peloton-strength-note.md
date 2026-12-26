# Peloton strength library note

**Status: not yet run.** This file is replaced by the output of `scripts/peloton-scan.ts` once the owner runs it against their connected Baseline.

## How to run it

On the host, in the repo checkout, with Baseline running and Peloton connected:

```sh
docker exec baseline bun scripts/peloton-scan.ts > docs/peloton-strength-note.md
```

Then commit the file. (`bun run peloton-scan` does the same from a checkout with its own `data/`.)

## What it does

- Lists up to 1,000 classes of Peloton's strength library (`/api/v2/ride/archived?browse_category=strength`, a guess from the community notes) and fetches the details (`/api/ride/{rideId}/details`, also a guess) of 200 of them, spread from newest to oldest. It also reads the owner's stored strength workout details from `raw_records`, which costs no call.
- Calls Peloton through the sync's own `PelotonApi` (`src/server/sources/peloton.ts`): a 500 ms pause before every call after the first, about 210 calls or roughly two minutes in all. It never signs in and never retries; the first error of any kind ends fetching, and the report still prints with the reason at the top. If the library endpoints are not served, the report still covers the owner's stored classes.
- Writes nothing to Baseline's data, except a refreshed access token, as every sync does.
- Prints the words class titles use with what `musclesInTitle` reads from them today, how many titles name no muscle, every muscle-like field with how often it is filled, and the muscle names found with what `muscleOf` reads them as.

## What follows

The muscle mapping for Peloton strength classes (the title-word table in `src/server/muscles.ts`, the muscles Peloton reports stored on the common record, and the Strength-page list) is built from this note in a later change (issue #49).
