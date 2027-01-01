# baseline

Self-hosted training analytics: one dashboard for your own Oura, Tonal, Peloton and Withings data, running on your own server.

> **Home network or VPN only.** Baseline has no login, and it will store the tokens for your vendor accounts. Never expose it to the internet.

Today Baseline connects Withings, Oura, Tonal and Peloton (the last two unofficially), stores their full history and shows it on one Overview, with pages for body, strength (with every movement), cardio and workout history.

How every figure is calculated, and where each number comes from, is in [docs/calculations.md](docs/calculations.md).

## Run it

On any x86_64 Linux machine with Docker:

1. Make a settings file. Download the example and edit it:

   ```sh
   curl -fsSL -o .env https://raw.githubusercontent.com/ethanopp/baseline/main/.env.example
   ```

   Set `TZ` to your own time zone (for example `America/New_York`): it decides where one day ends and the next begins. Until you have Withings or Oura credentials (below), delete the `WITHINGS_` or `OURA_` lines; the app runs without them.

2. Start the container:

   ```sh
   docker run -d --name baseline --restart unless-stopped \
     -p 3000:3000 \
     --env-file .env \
     -v baseline-data:/app/data \
     ghcr.io/ethanopp/baseline:latest
   ```

3. Open `http://<server>:3000`. Your data lives in the `baseline-data` volume.

Every setting is listed, with a comment, in `.env.example`. After editing `.env`, recreate the container (see Upgrade) for the change to take effect.

### Connect Withings

Withings gives each person their own API credentials:

1. Sign in at [developer.withings.com](https://developer.withings.com) and create an application (the public API integration).
2. Set its callback URL to the address you use to open Baseline on your network, followed by `/api/sources/withings/callback`, for example `https://baseline.home.example/api/sources/withings/callback`.
3. Put the same callback URL, character for character, in `.env` as `WITHINGS_REDIRECT_URI`, and copy the app's client id and secret into `WITHINGS_CLIENT_ID` and `WITHINGS_CLIENT_SECRET`.
4. Recreate the container, open Baseline's **Settings**, open Withings' settings (the icon button on its row), click **Connect** and approve access. Baseline asks for every permission Withings offers at once, so you never have to approve again when a later version shows more of your data.

Withings is reported to check the callback URL from the public internet, with an HTTP `HEAD` request, when you save the application. Baseline answers `HEAD` on that address, but it is not yet known whether Withings accepts an address that is reachable only on your home network. Do not open Baseline to the internet to get past this check.

If Withings later stops accepting Baseline's access (for example after you remove it in your Withings account), the Withings row in Settings shows the error; open Withings' settings from its row, click **Reconnect** and approve again.

Until the Withings variables are set, its row in Settings says which ones to add, and the rest of the app works as usual.

### Connect Oura

Oura also gives each person their own API credentials. Baseline connects with OAuth2 (Oura no longer offers personal access tokens):

1. Sign in at [cloud.ouraring.com/oauth/applications](https://cloud.ouraring.com/oauth/applications) and create an application.
2. Add a redirect URI: the address you use to open Baseline on your network, followed by `/api/sources/oura/callback`, for example `https://baseline.home.example/api/sources/oura/callback`.
3. Put the same address, character for character, in `.env` as `OURA_REDIRECT_URI`, and copy the application's client id and secret into `OURA_CLIENT_ID` and `OURA_CLIENT_SECRET`.
4. Recreate the container, open Baseline's **Settings**, open Oura's settings (the icon button on its row), click **Connect** and approve access. Baseline asks for every data type Oura offers; leave them all ticked. A type you untick is skipped on every sync, and the rest still sync, until you connect again and approve it. The sync log names what was skipped (see the field note).

Until the Oura variables are set, its row in Settings says which ones to add. If Oura stops accepting Baseline's access, the Oura row in Settings shows the error; open Oura's settings from its row, click **Reconnect** and approve again. An Oura connection made before Baseline asked for a data type keeps syncing what it was granted; click **Reconnect** and approve to grant the new types (ring configuration, ring battery and resilience were added later), and the next sync fetches their full history.

### Syncing

After connecting, Baseline syncs each connected source by itself: shortly after it starts, then every `SYNC_INTERVAL_MINUTES` (default `360`, every 6 hours). **Sync** next to a source syncs it now. The screen updates by itself every minute.

Oura's first sync takes its full history: daily sleep, readiness and activity scores, sleep periods, workouts, sessions, tags, heart rate and the rest, stored as received. If Oura's rate limit stops a long first sync, the Oura row shows that, and the next sync carries on where it stopped; other sources sync as usual. What each kind of Oura data is, and what Oura does not provide, is in [docs/oura-field-note.md](docs/oura-field-note.md).

Withings' first sync takes your full history: weight and every body measure, activity, workouts, sleep and heart data, stored as received. The day-by-day detail (intraday activity and sleep series) may take several syncs to fill in for a long history; [docs/withings-field-note.md](docs/withings-field-note.md) says how to see how far it has got.

What each kind of Withings data is and where it is kept is in [docs/withings-field-note.md](docs/withings-field-note.md).

### Disconnect a source

Open the source's settings from its row in **Settings** and click **Disconnect**. Baseline forgets its access, stops syncing it and hides its data. What is already stored is kept, and shows again when you reconnect. To also withdraw the access at Withings or Oura, remove Baseline in your account there.

### Connect Tonal and Peloton (unofficial)

Tonal and Peloton have no public API. Baseline connects to them with unofficial access that may break at any time and may conflict with those services' terms. Use it at your own risk.

Tonal needs no variables. Open **Settings**, open Tonal's settings (the icon button on its row) and sign in with your Tonal email and password. Baseline uses the password once to sign in, the way Tonal's app does, and never saves it; it keeps only the sign-in token Tonal returns. The first sync takes your full workout history with every set, movements and strength scores, and carries on where it stopped if it is cut short. If Tonal stops accepting the saved sign-in, the Tonal row in Settings says so; sign in again in Tonal's settings. What the Tonal data contains, and what is still unconfirmed, is in [docs/tonal-field-note.md](docs/tonal-field-note.md).

The Overview's Muscle load card: with Tonal connected, each muscle's level is Tonal's own muscle readiness reading from the last sync, used as is. Hover or choose a muscle to see Tonal's score, to compare with the Tonal app. Tonal only partly accounts for workouts done elsewhere (a Peloton ride, say), so such a workout may not change a level. Without Tonal, for a muscle Tonal gave no score for, or when Tonal's reading is missing or more than a day old, the level is Baseline's estimate from the last four days of sets; with Tonal connected, hovering or choosing such a muscle says so, and when only some muscles have Tonal's reading, the others' tags are marked "estimate". The workouts listed under each muscle are the same either way.

Peloton needs no variables either. Open **Settings**, open Peloton's settings the same way and sign in with your Peloton email and password; the password is used once and never saved. Peloton limits sign-ins, so a failed sign-in is not retried: wait a few minutes before trying again. Accounts with multi-factor sign-in are not supported. The first sync takes every workout with its class details and performance graph, slowly on purpose (about 17 minutes for 1,000 workouts), and carries on where it stopped if it is cut short; later syncs fetch only new workouts. If Peloton stops accepting the saved sign-in, the Peloton row says so and syncing stops until you sign in again in Peloton's settings. What the Peloton data contains, and what is still unconfirmed, is in [docs/peloton-field-note.md](docs/peloton-field-note.md).

### Upgrade

```sh
docker pull ghcr.io/ethanopp/baseline:latest
docker rm -f baseline
# then the same `docker run` command as above; the volume keeps your data
```

### How often you use it

```sh
docker exec baseline bun run stats
```

This prints the days you opened the dashboard in the last 28 days, and for each source how long ago it last synced.

```sh
docker exec baseline bun scripts/peloton-scan.ts > docs/peloton-strength-note.md
```

With Peloton connected, this scans Peloton's strength class library (about two minutes, throttled, no retries) and prints the note on its class titles and muscle data; see `docs/peloton-strength-note.md`.

```sh
docker exec baseline bun run readiness
```

With Tonal connected, this prints the muscle readiness Tonal gave on its last sync (0 to 100 per muscle, 100 recovered), each with its level and when it was read, so you can compare it with the Tonal app. It changes nothing; see `docs/tonal-field-note.md`.

## Develop

```sh
bun install
bun run dev     # the UI on Vite's dev server, with the API beside it
bun run check   # type checks and every test; CI runs this
bun run fit     # builds the UI and measures every page in Chromium; CI runs this too
```

Every pull request runs `bun run check` and `bun run fit`, builds the image and starts it. Each merge to `main` publishes the image to `ghcr.io/ethanopp/baseline`, tagged with the commit and `latest`.

Tests use a fake Withings and a fake Oura (`src/server/sources/withings.fake.ts`, `src/server/sources/oura.fake.ts`) and never call the real ones.

## Licence

MIT, see [LICENSE](LICENSE).
