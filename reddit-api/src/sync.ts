// Copies posts from RedditAPIs into Postgres, one request per source, with a hard cap on requests per run.
import { ALLOW_NSFW, CALL_GAP_MS, MAX_CALLS_PER_SYNC } from "./config";
import { db, getLimits, usedThisMonth } from "./db";
import { fetchSource, RaError, type Source } from "./redditapis";
import { errText, sleep } from "./util";

export const state: { running: boolean; last: string; result: any } = { running: false, last: "", result: null };

const abs = (p: string | null | undefined) => (!p ? null : p.startsWith("/") ? "https://www.reddit.com" + p : p);

function mapPost(p: any) {
  return {
    id: String(p.id ?? String(p.name || "").replace(/^t3_/, "")),
    subreddit: String(p.subreddit || ""),
    title: String(p.title || ""),
    author: p.author ?? null,
    text: String(p.text || ""),
    url: p.link_url || p.url || null,
    permalink: abs(p.permalink),
    score: Math.trunc(Number(p.upvotes ?? 0)) || 0,
    comments: Math.trunc(Number(p.comments ?? 0)) || 0,
    ratio: typeof p.upvote_ratio === "number" ? p.upvote_ratio : null,
    over18: !!p.over_18,
    isSelf: typeof p.is_self === "boolean" ? p.is_self : null,
    flair: p.link_flair_text ?? null,
    created: Math.floor(Number(p.created_utc ?? 0)) || 0,
  };
}

async function save(posts: any[]) {
  let added = 0, updated = 0, skipped = 0;
  for (const raw of posts) {
    const p = mapPost(raw);
    if (!p.id || !p.title || !p.subreddit) { skipped++; continue; }
    if (p.over18 && !ALLOW_NSFW) { skipped++; continue; }
    const rows = await db`insert into posts (id, subreddit, title, author, text, url, permalink, score, comments, upvote_ratio, over_18, is_self, flair, created_utc, raw)
      values (${p.id}, ${p.subreddit}, ${p.title}, ${p.author}, ${p.text}, ${p.url}, ${p.permalink}, ${p.score}, ${p.comments}, ${p.ratio}, ${p.over18}, ${p.isSelf}, ${p.flair}, ${p.created}, ${JSON.stringify(raw)}::text::jsonb)
      on conflict (id) do update set
        title = excluded.title, score = excluded.score, comments = excluded.comments, upvote_ratio = excluded.upvote_ratio,
        text = case when excluded.text <> '' then excluded.text else posts.text end,
        last_seen = now(), raw = excluded.raw
      returning (xmax = 0) as inserted`;
    if (rows[0]?.inserted) added++; else updated++;
  }
  return { added, updated, skipped };
}

export async function runSync(onlyId?: number, force = false) {
  if (state.running) return { error: "a sync is already running" };
  state.running = true;
  const started = Date.now();
  const out: any = { calls: 0, added: 0, updated: 0, skipped: 0, sources: [] as any[], stopped: "", rested: [] as string[] };
  try {
    const limits = await getLimits();
    const used = await usedThisMonth();
    const left = limits.monthlyCap - used;
    if (left <= 0) {
      out.error = `Monthly cap reached: ${used} of ${limits.monthlyCap} requests used this month. Raise the cap in the dashboard or wait for next month.`;
      return out;
    }
    const budget = Math.min(MAX_CALLS_PER_SYNC, left);
    const sources: Source[] = onlyId
      ? await db`select * from sources where id = ${onlyId}`
      : await db`select * from sources where enabled order by id`;
    for (const s of sources) {
      const label = s.kind === "subreddit" ? `r/${s.subreddit}` : `search "${s.query}"`;
      if (out.calls >= budget) { out.stopped = left < MAX_CALLS_PER_SYNC ? `monthly cap reached (${limits.monthlyCap} requests)` : `reached MAX_CALLS_PER_SYNC (${MAX_CALLS_PER_SYNC})`; break; }
      // Syncing everything skips sources that ran recently, so a double click never costs twice.
      if (!onlyId && !force && s.last_run && limits.minHours > 0 && Date.now() - new Date(s.last_run).getTime() < limits.minHours * 3600 * 1000) {
        out.rested.push(label); continue;
      }
      try {
        const f = await fetchSource(s, budget - out.calls);
        out.calls += f.attempts;
        const r = await save(f.posts);
        out.added += r.added; out.updated += r.updated; out.skipped += r.skipped;
        out.sources.push({ id: s.id, source: label, ok: true, items: f.posts.length, ...r });
        await db`insert into calls (source_id, ok, http_status, items) values (${s.id}, true, ${f.httpStatus}, ${f.posts.length})`;
        await db`update sources set last_run = now(), last_status = ${"ok, " + f.posts.length + " posts"} where id = ${s.id}`;
      } catch (e: any) {
        const attempts = e instanceof RaError ? Math.max(1, e.attempts) : 1;
        out.calls += attempts;
        const msg = errText(e);
        out.sources.push({ id: s.id, source: label, ok: false, error: msg });
        await db`insert into calls (source_id, ok, http_status, items, note) values (${s.id}, false, ${e instanceof RaError ? e.httpStatus : 0}, 0, ${msg})`;
        await db`update sources set last_run = now(), last_status = ${"error: " + msg} where id = ${s.id}`;
        if (e instanceof RaError && (e.httpStatus === 401 || e.httpStatus === 402 || e.httpStatus === 0)) { out.stopped = "stopped: " + msg; break; }
      }
      await sleep(CALL_GAP_MS);
    }
  } catch (e) {
    out.error = errText(e);
  } finally {
    out.seconds = Math.round((Date.now() - started) / 100) / 10;
    state.running = false;
    state.last = new Date().toISOString();
    state.result = out;
  }
  return out;
}
