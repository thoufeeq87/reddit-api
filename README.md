# reddit-api

My own small Reddit API. It reads posts from RedditAPIs (api.redditapis.com), saves them in my own
Postgres database, and lets n8n or my websites ask for them with a secret key.

## Environment variables (set in Coolify)

| Name | Needed | What it is |
|---|---|---|
| `DATABASE_URL` | yes | Internal Postgres URL from Coolify |
| `API_KEY` | yes | A long random secret. Callers send it as `x-api-key` (or `Authorization: Bearer ...`) |
| `REDDITAPIS_KEY` | yes | Key from the RedditAPIs dashboard |
| `MAX_CALLS_PER_SYNC` | no | Hard cap on paid requests per sync. Default 30 |
| `CALL_GAP_MS` | no | Pause between requests. Default 1200 |
| `SYNC_EVERY_HOURS` | no | 0 (default) = only sync when `POST /sync` is called, for example weekly from n8n |
| `ALLOW_NSFW` | no | `true` to keep adult posts. Default drops them |
| `SEED_DEFAULTS` | no | `false` to start with an empty source list |
| `PORT` | no | Default 3000 |

## Dashboard

Open `https://<your-domain>/admin` and type your `API_KEY`. From there you can add and remove subreddits and
keyword searches, switch them on or off, press Sync, browse the saved posts and see the cost. The key stays in
that browser tab only.

## Endpoints (all need the key except /health and the /admin page itself)

- `GET /health`
- `GET /posts?subreddit=SaaS,SideProject&q=invoice&min_score=20&min_comments=5&since=7d&seen_since=7d&sort=score&limit=50&offset=0`
  - `since` = posts created in the last 7d / 12h / since a date. `seen_since` = posts this service first saved recently (best for "what is new this week").
  - `sort` = `new`, `score`, `comments` or `seen`
- `GET /posts/:id` (includes the full raw record)
- `GET /subreddits`
- `GET /sources`, `POST /sources`, `PATCH /sources/:id` (enabled, note), `DELETE /sources/:id`
  - New source: `{"kind":"subreddit","subreddit":"SaaS","sort":"top","t":"week","limit":50}`
  - or a search: `{"kind":"search","query":"ai agents for solo founders","sort":"top","t":"week"}`
- `POST /sync` (all enabled sources) or `POST /sync?source=3`
- `GET /usage` (requests made and estimated cost)

Every source costs one paid request per sync (about $0.0015).

## Code layout

```
index.tsx           entry point
src/config.ts       environment variables
src/db.ts           Postgres tables and connection
src/seeds.ts        starting list of subreddits
src/redditapis.ts   calls RedditAPIs (with retry and cost counting)
src/sync.ts         copies posts into Postgres
src/routes.ts       the API
src/admin.html      the dashboard page
src/admin.ts        serves the dashboard with strict security headers
src/server.ts       starts everything
```
