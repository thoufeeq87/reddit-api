// Client for the RedditAPIs service (api.redditapis.com). Every request is billed, so each attempt is counted.
import { RA_BASE, RA_KEY } from "./config";
import { sleep } from "./util";

export type Source = { id: number; kind: "subreddit" | "search"; subreddit: string | null; query: string | null; sort: string; t: string | null; limit_n: number };
export type Fetched = { posts: any[]; after: string | null; attempts: number; httpStatus: number };

export class RaError extends Error {
  constructor(message: string, public httpStatus: number, public attempts: number) { super(message); }
}

function urlFor(s: Source): string {
  const q = new URLSearchParams();
  let path: string;
  if (s.kind === "subreddit") {
    path = "/api/reddit/posts";
    q.set("subreddit", s.subreddit || "");
  } else {
    path = "/api/reddit/search";
    q.set("q", s.query || "");
    if (s.subreddit) q.set("subreddit", s.subreddit);
  }
  q.set("sort", s.sort);
  if (s.t && (s.sort === "top" || s.sort === "controversial" || s.kind === "search")) q.set("t", s.t);
  q.set("limit", String(Math.min(100, Math.max(1, s.limit_n))));
  return `${RA_BASE}${path}?${q}`;
}

export async function fetchSource(s: Source): Promise<Fetched> {
  if (!RA_KEY) throw new RaError("REDDITAPIS_KEY is not set", 0, 0);
  const url = urlFor(s);
  let attempts = 0;
  let lastStatus = 0, lastBody = "";
  for (let i = 0; i < 3; i++) {
    attempts++;
    try {
      const r = await fetch(url, { headers: { authorization: "Bearer " + RA_KEY, accept: "application/json" }, signal: AbortSignal.timeout(40000) });
      lastStatus = r.status;
      if (r.ok) {
        const j: any = await r.json();
        return { posts: Array.isArray(j?.posts) ? j.posts : [], after: j?.after ?? null, attempts, httpStatus: r.status };
      }
      lastBody = (await r.text()).slice(0, 160);
      if (r.status === 429 || r.status >= 500) {
        const wait = Math.min(20, Number(r.headers.get("retry-after")) || 3 * (i + 1));
        await sleep(wait * 1000);
        continue;
      }
      break; // 400, 401, 402, 404: retrying will not help
    } catch (e: any) {
      lastStatus = 0; lastBody = String(e?.message || e).slice(0, 160);
      await sleep(2000 * (i + 1));
    }
  }
  const hint = lastStatus === 401 ? " (check REDDITAPIS_KEY)" : lastStatus === 402 ? " (out of credits)" : lastStatus === 404 ? " (subreddit not found)" : "";
  throw new RaError(`RedditAPIs answered ${lastStatus}${hint} ${lastBody}`.trim(), lastStatus, attempts);
}
