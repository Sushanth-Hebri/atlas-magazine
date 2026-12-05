# ATLAS — destination magazine generator

Express backend + static frontend.

- `server.js` — web server, 7-per-day rate limit, `/api/magazine` endpoint
- `lib/magazine.js` — all research (Wikipedia, Wikidata, Commons, Open-Meteo, Unsplash). The Unsplash key is used only here.
- `public/index.html` — the frontend (colour matching, typography, page layout, PDF print)

## Run locally
```bash
npm install
cp .env.example .env      # then paste your Unsplash Access Key into .env
npm run dev               # http://localhost:3000
```

## Environment variables
| Name | Purpose | Default |
|---|---|---|
| `UNSPLASH_ACCESS_KEY` | Unsplash Access Key (not the Secret Key) | empty = Wikimedia photos only |
| `DAILY_LIMIT` | magazines per visitor per 24 h | 7 |
| `TRUST_PROXY` | proxies in front of the app (Render = 1, local = 0) | 1 |
| `WIKI_USER_AGENT` | identifies your app to Wikimedia | AtlasMagazine/1.0 (repo URL) |
| `DEBUG_IP` | set to `1` temporarily to enable `/api/ip` | off |

## How the limit works
`/api/magazine` is limited per IP address: 7 successful magazines per 24 hours. Failed builds are not counted.
A second limit of 20 attempts per hour protects Wikipedia/Unsplash from abuse.
The counters live in memory, so they reset whenever the server restarts or sleeps.
