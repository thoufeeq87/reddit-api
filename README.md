# reddit-api

My own small Reddit API. It reads posts from RedditAPIs (api.redditapis.com), saves them in my own
Postgres database, and lets n8n or my websites ask for them with a secret key.

## Environment variables (set in Coolify)

| Name | Needed | What it is |
|---|---|---|
| `DATABASE_URL` | yes | Internal Postgres URL from Coolify |
| `API_KEY` | yes | A long random secret. Callers send it as `x-api-key` (or `Authorization: Bearer ...`) |
| `REDDITAPIS_KEY` | yes | Key from the RedditAPIs dashboard |
| `MONTHLY_MAX_REQUESTS` | no | Hard cap on paid requests per calendar month. Default 100 (about $0.15). Can be changed in the dashboard |
| `MIN_HOURS_BETWEEN_RUNS` | no | "Sync all" skips a source that ran within this many hours. Default 12. Can be changed in the dashboard |
| `MAX_CALLS_PER_SYNC` | no | Hard cap on paid requests per sync. Default 30 |
| `CALL_GAP_MS` | no | Pause between requests. Default 1200 |
| `SYNC_EVERY_HOURS` | no | 0 (default) = only sync when `POST /sync` is called, for example weekly from n8n |
| `ALLOW_NSFW` | no | `true` to keep adult posts. Default drops them |
| `SEED_DEFAULTS` | no | `false` to start with an empty source list |
| `ANTHROPIC_API_KEY` | for title ideas | Key from console.anthropic.com (needs a little credit). Without it everything else still works, only the title button does not |
| `TITLE_MODEL` | no | AI model for titles. Default `claude-sonnet-5-5` (use `claude-haiku-4-5-20251001` for the cheapest) |
| `TITLE_PRICE_INPUT_PER_MTOK`, `TITLE_PRICE_OUTPUT_PER_MTOK` | no | Dollars per million tokens, only used to show the estimated AI cost. Defaults 2 and 10 (Sonnet 5.5). Change them if you change `TITLE_MODEL` |
| `ANTHROPIC_ADMIN_KEY` | no | Admin API key (starts `sk-ant-admin01-`) from the Claude Console, kept only in Coolify. Lets the dashboard show the exact amount Anthropic billed this key. Without it the dashboard shows an estimate only |
| `ANTHROPIC_KEY_NAME` or `ANTHROPIC_KEY_ID` | no | Only if the dashboard cannot find this service's key by itself |
| `TITLE_MONTHLY_MAX` | no | Hard cap on title-idea runs per month. Default 100. Can be changed in the dashboard |
| `COMMENTS_FETCH` | no | How many top comments to read per post. Default 40 |
| `PORT` | no | Default 3000 |

## Dashboard

Open `https://<your-domain>/admin` and type your `API_KEY`. From there you can add and remove subreddits and
keyword searches, switch them on or off, press Sync, browse the saved posts and see the cost. The key stays in
that browser tab only.

## Title ideas

In the dashboard, Posts tab, press **Generate title ideas** on a post. Nothing runs until you press it.
The service then (1) reads the post's top comments once from RedditAPIs (one paid request, saved so it is never
bought twice), (2) sends the post and comments to Claude with your prompt, and (3) shows 5 titles with a Copy button
and a character count (red when over 70). The result is saved, so the button changes to **View title ideas** and
opening it again costs nothing. **Regenerate** asks the AI again (asks you to confirm).
The prompt can be edited in the dashboard (Posts tab, "Title prompt"); "Reset to original" brings back the first one.
A monthly cap on runs protects your credits (Spending limits card).

## Endpoints (all need the key except /health and the /admin page itself)

- `GET /health`
- `GET /posts?subreddit=SaaS,SideProject&q=invoice&min_score=20&min_comments=5&since=7d&seen_since=7d&sort=score&limit=50&offset=0`
  - `since` = posts created in the last 7d / 12h / since a date. `seen_since` = posts this service first saved recently (best for "what is new this week").
  - `sort` = `new`, `score`, `comments` or `seen`
- `GET /posts/:id` (includes the full raw record)
- `GET /posts/:id/titles` (latest saved title ideas) and `POST /posts/:id/titles` (generate; returns the saved ones if they exist, `?regenerate=1` to run again)
- `GET /prompt`, `PUT /prompt` (`{"prompt":"..."}`, empty text resets)
- `GET /subreddits`
- `GET /sources`, `POST /sources`, `PATCH /sources/:id` (enabled, note), `DELETE /sources/:id`
  - New source: `{"kind":"subreddit","subreddit":"SaaS","sort":"top","t":"week","limit":50}`
  - or a search: `{"kind":"search","query":"ai agents for solo founders","sort":"top","t":"week"}`
- `POST /sync` (all enabled sources) or `POST /sync?source=3`
- `GET /usage` (requests made and estimated cost)
- `GET /billing` (exact amount Anthropic billed this service's key this month; needs `ANTHROPIC_ADMIN_KEY`; `?refresh=1` asks again)
- `GET /settings`, `PUT /settings` (`monthly_cap_requests`, `min_hours_between_runs`)
- `POST /sync?force=1` ignores the minimum gap (still obeys the monthly cap)

Every source costs one paid request per sync (about $0.0015). Limits that protect your credits:
a monthly request cap (hard stop), a per-sync cap, and a minimum gap so a source is not fetched twice in a short time.

## Code layout

```
index.tsx           entry point
src/config.ts       environment variables
src/db.ts           Postgres tables and connection
src/seeds.ts        starting list of subreddits
src/redditapis.ts   calls RedditAPIs (with retry and cost counting)
src/sync.ts         copies posts into Postgres
src/titles.ts       reads comments, asks the AI, saves title ideas
src/billing.ts      asks Anthropic what this key was billed
src/prompt.ts       the original title prompt
src/routes.ts       the API
src/admin.html      the dashboard page
src/admin.ts        serves the dashboard with strict security headers
src/server.ts       starts everything
```
