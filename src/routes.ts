// The API: what you can ask this service. Everything except /health needs the key.
import { createHash, timingSafeEqual } from "node:crypto";
import { ANTHROPIC_API_KEY, API_KEY, PRICE_PER_CALL, TITLE_MODEL } from "./config";
import { db, getLimits, setLimit, status, titleRunsThisMonth, titleTokens, usedThisMonth } from "./db";
import { getBilled } from "./billing";
import { costUsd, generateTitles, getPrompt, latestTitles, setPrompt, TitleError } from "./titles";
import { runSync, state } from "./sync";
import { ADMIN_HEADERS, ADMIN_HTML } from "./admin";
import { fail, json, sinceToUnix } from "./util";

const sha = (s: string) => createHash("sha256").update(s).digest();

function authorised(req: Request): boolean {
  const given = req.headers.get("x-api-key") || (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  return !!given && timingSafeEqual(sha(given), sha(API_KEY));
}

const SORTS: Record<string, string> = { new: "created_utc desc", score: "score desc, created_utc desc", comments: "comments desc, created_utc desc", seen: "first_seen desc" };
const SRC_SORTS = new Set(["new", "hot", "top", "rising", "controversial", "best", "relevance", "comments"]);
const TIMES = new Set(["hour", "day", "week", "month", "year", "all"]);
const SUB = /^[A-Za-z0-9_]{2,21}$/;
const num = (v: string | null, d: number, min: number, max: number) => Math.min(max, Math.max(min, Math.trunc(Number(v ?? d)) || d));

const POST_COLS = "id, subreddit, title, author, text, url, permalink, score, comments, upvote_ratio, over_18, is_self, flair, created_utc, to_timestamp(created_utc) as created_at, first_seen, last_seen, exists(select 1 from title_ideas t where t.post_id = posts.id) as has_titles";

async function listPosts(u: URL) {
  const where: string[] = []; const args: any[] = [];
  const add = (sql: string, v: any) => { args.push(v); where.push(sql.replace("?", "$" + args.length)); };
  const subs = (u.searchParams.get("subreddit") || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (subs.length) { if (!subs.every((s) => SUB.test(s))) return fail(400, "bad subreddit name"); add("lower(subreddit) = any(?)", subs.map((s) => s.toLowerCase())); }
  const q = u.searchParams.get("q");
  if (q) { args.push("%" + q.replace(/[%_\\]/g, "\\$&") + "%"); where.push(`(title ilike $${args.length} or text ilike $${args.length})`); }
  const minScore = u.searchParams.get("min_score"); if (minScore) add("score >= ?", num(minScore, 0, -1e9, 1e9));
  const minComments = u.searchParams.get("min_comments"); if (minComments) add("comments >= ?", num(minComments, 0, 0, 1e9));
  const since = u.searchParams.get("since");
  if (since) { const t = sinceToUnix(since); if (t === null) return fail(400, "since must look like 7d, 12h or 2026-11-20"); add("created_utc >= ?", t); }
  const seenSince = u.searchParams.get("seen_since");
  if (seenSince) { const t = sinceToUnix(seenSince); if (t === null) return fail(400, "seen_since must look like 7d, 12h or 2026-11-20"); add("first_seen >= to_timestamp(?)", t); }
  const order = SORTS[u.searchParams.get("sort") || "new"]; if (!order) return fail(400, "sort must be new, score, comments or seen");
  const limit = num(u.searchParams.get("limit"), 50, 1, 200), offset = num(u.searchParams.get("offset"), 0, 0, 1e7);
  const w = where.length ? "where " + where.join(" and ") : "";
  const rows = await db.unsafe(`select ${POST_COLS} from posts ${w} order by ${order} limit ${limit} offset ${offset}`, args);
  const tot = await db.unsafe(`select count(*)::int as n from posts ${w}`, args);
  return json({ total: tot[0].n, count: rows.length, offset, posts: rows });
}

async function sources(req: Request, id: number | null) {
  if (req.method === "GET") return json({ sources: await db`select * from sources order by id` });
  if (req.method === "DELETE" && id) { await db`delete from sources where id = ${id}`; return json({ deleted: id }); }
  if (req.method === "PATCH" && id) {
    const b: any = await req.json().catch(() => null); if (!b) return fail(400, "send JSON");
    if (typeof b.enabled === "boolean") await db`update sources set enabled = ${b.enabled} where id = ${id}`;
    if (typeof b.note === "string") await db`update sources set note = ${b.note.slice(0, 200)} where id = ${id}`;
    const r = await db`select * from sources where id = ${id}`; return r.length ? json(r[0]) : fail(404, "no such source");
  }
  if (req.method === "POST") {
    const b: any = await req.json().catch(() => null); if (!b) return fail(400, "send JSON");
    const kind = b.kind === "search" ? "search" : "subreddit";
    const subreddit = b.subreddit ? String(b.subreddit).replace(/^r\//i, "") : null;
    const query = b.query ? String(b.query).slice(0, 200) : null;
    const sort = String(b.sort || (kind === "search" ? "relevance" : "new")), t = b.t ? String(b.t) : null;
    const limit = num(String(b.limit ?? 50), 50, 1, 100);
    if (kind === "subreddit" && !(subreddit && SUB.test(subreddit))) return fail(400, "subreddit is required (name only, no r/)");
    if (kind === "search" && !query) return fail(400, "query is required for a search source");
    if (subreddit && !SUB.test(subreddit)) return fail(400, "bad subreddit name");
    if (!SRC_SORTS.has(sort)) return fail(400, "bad sort");
    if (t && !TIMES.has(t)) return fail(400, "t must be hour, day, week, month, year or all");
    const r = await db`insert into sources (kind, subreddit, query, sort, t, limit_n, note) values (${kind}, ${subreddit}, ${query}, ${sort}, ${t}, ${limit}, ${b.note ? String(b.note).slice(0, 200) : null})
      on conflict do nothing returning *`;
    return r.length ? json(r[0], 201) : fail(409, "that source already exists");
  }
  return fail(405, "method not allowed");
}

async function settings(req: Request) {
  if (req.method === "PUT") {
    const b: any = await req.json().catch(() => null); if (!b) return fail(400, "send JSON");
    if (b.monthly_cap_requests !== undefined) {
      const n = Math.trunc(Number(b.monthly_cap_requests));
      if (!(n >= 0 && n <= 100000)) return fail(400, "monthly_cap_requests must be 0 to 100000");
      await setLimit("monthly_cap_requests", n);
    }
    if (b.min_hours_between_runs !== undefined) {
      const n = Math.trunc(Number(b.min_hours_between_runs));
      if (!(n >= 0 && n <= 720)) return fail(400, "min_hours_between_runs must be 0 to 720");
      await setLimit("min_hours_between_runs", n);
    }
    if (b.title_monthly_cap !== undefined) {
      const n = Math.trunc(Number(b.title_monthly_cap));
      if (!(n >= 0 && n <= 100000)) return fail(400, "title_monthly_cap must be 0 to 100000");
      await setLimit("title_monthly_cap", n);
    }
  } else if (req.method !== "GET") return fail(405, "method not allowed");
  const l = await getLimits(), used = await usedThisMonth(), titleUsed = await titleRunsThisMonth(), tk = await titleTokens();
  return json({ title_monthly_cap: l.titleCap, title_runs_this_month: titleUsed, title_runs_left: Math.max(0, l.titleCap - titleUsed), title_ai_ready: !!ANTHROPIC_API_KEY, title_cost_this_month_usd: costUsd(tk.inMonth, tk.outMonth), title_cost_total_usd: costUsd(tk.inAll, tk.outAll), title_tokens_this_month: tk.inMonth + tk.outMonth, title_model: TITLE_MODEL, monthly_cap_requests: l.monthlyCap, min_hours_between_runs: l.minHours, used_this_month: used, left_this_month: Math.max(0, l.monthlyCap - used), max_cost_per_month_usd: Math.round(l.monthlyCap * PRICE_PER_CALL * 10000) / 10000, price_per_request_usd: PRICE_PER_CALL });
}

async function usage() {
  const a = await db`select count(*)::int as n, count(*) filter (where at > now() - interval '30 days')::int as n30, count(*) filter (where not ok)::int as bad from calls`;
  const d = await db`select to_char(at, 'YYYY-MM-DD') as day, count(*)::int as calls from calls where at > now() - interval '14 days' group by 1 order by 1 desc`;
  const tk = await titleTokens();
  const p = await db`select count(*)::int as posts, count(distinct subreddit)::int as subreddits, max(first_seen) as newest_seen from posts`;
  return json({
    requests_total: a[0].n, requests_last_30_days: a[0].n30, failed_requests: a[0].bad,
    estimated_cost_usd_total: Math.round(a[0].n * PRICE_PER_CALL * 10000) / 10000,
    estimated_cost_usd_last_30_days: Math.round(a[0].n30 * PRICE_PER_CALL * 10000) / 10000,
    title_cost_usd_total: costUsd(tk.inAll, tk.outAll),
    per_day: d, stored: p[0], last_sync: state.last || null, last_sync_result: state.result,
  });
}

export async function handle(req: Request): Promise<Response> {
  const u = new URL(req.url);
  const path = u.pathname.length > 1 ? u.pathname.replace(/\/$/, "") : u.pathname;
  if (path === "/admin" && req.method === "GET") return new Response(ADMIN_HTML, { headers: ADMIN_HEADERS });
  if (path === "/health") return json({ ok: status.ready, database: status.ready, error: status.ready ? "" : status.error }, status.ready ? 200 : 503);
  if (!API_KEY) return fail(503, "API_KEY is not set on the server");
  if (!authorised(req)) return fail(401, "missing or wrong key");
  if (!status.ready) return fail(503, status.error || "database not ready");
  try {
    if (path === "/" ) return json({ name: "reddit-api", endpoints: ["GET /admin (dashboard)", "GET /posts", "GET /posts/:id", "GET /posts/:id/titles", "POST /posts/:id/titles", "GET /prompt", "PUT /prompt", "GET /subreddits", "GET /sources", "POST /sources", "PATCH /sources/:id", "DELETE /sources/:id", "POST /sync", "GET /settings", "PUT /settings", "GET /usage", "GET /billing", "GET /health"] });
    if (path === "/posts" && req.method === "GET") return await listPosts(u);
    let m = path.match(/^\/posts\/([a-z0-9]{3,12})$/i);
    if (m && req.method === "GET") { const r = await db`select ${db.unsafe(POST_COLS)}, raw from posts where id = ${m[1]}`; return r.length ? json(r[0]) : fail(404, "no such post"); }
    m = path.match(/^\/posts\/([a-z0-9]{3,12})\/titles$/i);
    if (m && req.method === "GET") return json((await latestTitles(m[1])) ?? { titles: null });
    if (m && req.method === "POST") return json(await generateTitles(m[1], u.searchParams.get("regenerate") === "1"));
    if (path === "/prompt" && req.method === "GET") return json(await getPrompt());
    if (path === "/prompt" && req.method === "PUT") {
      const b: any = await req.json().catch(() => null); if (!b || typeof b.prompt !== "string") return fail(400, "send {prompt: \"...\"} (empty text resets to the default)");
      await setPrompt(b.prompt); return json(await getPrompt());
    }
    if (path === "/subreddits" && req.method === "GET") return json({ subreddits: await db`select subreddit, count(*)::int as posts, max(to_timestamp(created_utc)) as newest_post, max(first_seen) as last_seen from posts group by subreddit order by posts desc` });
    m = path.match(/^\/sources(?:\/(\d+))?$/);
    if (m) return await sources(req, m[1] ? Number(m[1]) : null);
    if (path === "/sync" && req.method === "POST") return json(await runSync(u.searchParams.get("source") ? Number(u.searchParams.get("source")) : undefined, u.searchParams.get("force") === "1"));
    if (path === "/settings") return await settings(req);
    if (path === "/usage" && req.method === "GET") return await usage();
    if (path === "/billing" && req.method === "GET") return json(await getBilled(u.searchParams.get("refresh") === "1"));
    return fail(404, "not found");
  } catch (e: any) {
    if (e instanceof TitleError) return fail(e.status, e.message);
    return fail(500, "something went wrong");
  }
}
