# baseline

Self-hosted training analytics: one dashboard for your own Oura, Tonal, Peloton and Withings data, running on your own server.

> **Home network or VPN only.** Baseline has no login, and it will store the tokens for your vendor accounts. Never expose it to the internet.

## Run it

On any x86_64 Linux machine with Docker:

```sh
docker run -d --name baseline --restart unless-stopped \
  -p 3000:3000 \
  -e TZ=America/New_York \
  -v baseline-data:/app/data \
  ghcr.io/ethanopp/baseline:latest
```

Then open `http://<server>:3000`. Your data lives in the `baseline-data` volume. Set `TZ` to your own time zone: it decides where one day ends and the next begins. The settings are listed in `.env.example`.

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
