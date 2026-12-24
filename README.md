# baseline

Self-hosted training analytics: one dashboard for your own Oura, Tonal, Peloton and Withings data, running on your own server.

> **Home network or VPN only.** Baseline has no login, and it will store the tokens for your vendor accounts. Never expose it to the internet.

Today Baseline connects Withings and shows your latest weight readings; Oura, Tonal and Peloton come in later versions.

## Run it

On any x86_64 Linux machine with Docker:

1. Make a settings file. Download the example and edit it:

   ```sh
   curl -fsSL -o .env https://raw.githubusercontent.com/ethanopp/baseline/main/.env.example
   ```

   Set `TZ` to your own time zone (for example `America/New_York`): it decides where one day ends and the next begins. Until you have Withings credentials (below), delete the `WITHINGS_` lines; the app runs without them.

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
4. Recreate the container, open Baseline, click **Connect** next to Withings and approve access. Baseline asks for every permission Withings offers at once, so you never have to approve again when a later version shows more of your data.

Withings is reported to check the callback URL from the public internet, with an HTTP `HEAD` request, when you save the application. Baseline answers `HEAD` on that address, but it is not yet known whether Withings accepts an address that is reachable only on your home network. Do not open Baseline to the internet to get past this check.

If Withings later stops accepting Baseline's access (for example after you remove it in your Withings account), the Withings row shows the error; click **Reconnect** and approve again.

Until the Withings variables are set, the Connect button says which ones to add, and the rest of the app works as usual.

### Syncing

After connecting, Baseline syncs Withings by itself: shortly after it starts, then every `SYNC_INTERVAL_MINUTES` (default `360`, every 6 hours). **Sync** next to Withings syncs now. The first sync takes your full history: weight and every body measure, activity, workouts, sleep and heart data, stored as received. The day-by-day detail (intraday activity and sleep series) may take several syncs to fill in for a long history; [docs/withings-field-note.md](docs/withings-field-note.md) says how to see how far it has got. The screen updates by itself every minute.

What each kind of Withings data is and where it is kept is in [docs/withings-field-note.md](docs/withings-field-note.md).

### Tonal and Peloton

Tonal and Peloton have no public API. When Baseline connects to them (in later versions), it will use unofficial access that may break at any time and may conflict with those services' terms. Use it at your own risk.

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

## Develop

```sh
bun install
bun run dev     # the UI on Vite's dev server, with the API beside it
bun run check   # type checks and every test; CI runs exactly this
```

Every pull request runs `bun run check`, builds the image and starts it. Each merge to `main` publishes the image to `ghcr.io/ethanopp/baseline`, tagged with the commit and `latest`.

Tests use a fake Withings (`src/server/sources/withings.fake.ts`) and never call the real one.

## Licence

MIT, see [LICENSE](LICENSE).
