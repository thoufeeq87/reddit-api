// "Generate title ideas": reads the post and its top comments, asks Claude for 5 titles, saves the answer.
// Nothing here runs until someone clicks the button (POST /posts/:id/titles).
import { ANTHROPIC_API_KEY, ANTHROPIC_BASE, COMMENTS_FETCH, COMMENTS_MAX_CHARS, TITLE_MODEL, TITLE_PRICE_IN, TITLE_PRICE_OUT } from "./config";
import { db, deleteSetting, getLimits, getSetting, putSetting, titleRunsThisMonth, usedThisMonth } from "./db";
import { DEFAULT_PROMPT, FORMAT_RULES } from "./prompt";
import { fetchComments, RaError } from "./redditapis";
import { errText, jv, sleep } from "./util";

export class TitleError extends Error {
  constructor(message: string, public status = 500) { super(message); }
}

// Estimated AI cost in US dollars from token counts (list price; the Anthropic Console has the real bill).
export const costUsd = (inTok: number, outTok: number) => Math.round(((inTok * TITLE_PRICE_IN + outTok * TITLE_PRICE_OUT) / 1e6) * 1e6) / 1e6;

export type Comment = { author: string; score: number; depth: number; body: string };
export type Title = { n: number; title: string; why: string };

/* ---------- the prompt (editable in the dashboard) ---------- */
export async function getPrompt() {
  const saved = await getSetting("title_prompt");
  return { prompt: saved || DEFAULT_PROMPT, is_default: !saved, default_prompt: DEFAULT_PROMPT };
}
export async function setPrompt(text: string) {
  const t = text.trim();
  if (!t || t === DEFAULT_PROMPT.trim()) { await deleteSetting("title_prompt"); return; }
  if (t.length > 6000) throw new TitleError("The prompt is too long (6000 characters at most).", 400);
  await putSetting("title_prompt", t);
}

/* ---------- comments ---------- */
// RedditAPIs returns Reddit's tree: {kind:"t1", data:{body, author, score, replies:"" | {data:{children:[...]}}}}.
// A "normalized" shape (flat fields, replies as an array) is handled too, so a small change on their side does not break this.
export function flattenComments(json: any, maxItems = 60): Comment[] {
  const out: Comment[] = [];
  const walk = (nodes: any[], depth: number) => {
    for (const n of nodes) {
      if (out.length >= maxItems) return;
      if (!n || typeof n !== "object") continue;
      if (n.kind && n.kind !== "t1") continue; // "more" stubs have no text
      const d = n.data && typeof n.data === "object" ? n.data : n;
      const body = String(d.body ?? d.text ?? "").trim();
      if (body && body !== "[deleted]" && body !== "[removed]") {
        const score = Math.trunc(Number(d.score ?? d.ups ?? d.upvotes ?? 0)) || 0;
        out.push({ author: String(d.author ?? "unknown"), score, depth, body });
      }
      const rep = d.replies;
      const kids = Array.isArray(rep) ? rep : rep && typeof rep === "object" ? rep.data?.children ?? rep.children ?? [] : [];
      if (Array.isArray(kids) && kids.length && depth < 2) walk(kids, depth + 1);
    }
  };
  const top = Array.isArray(json?.comments) ? json.comments : Array.isArray(json) ? json : [];
  walk(top, 0);
  return out;
}

function commentsText(list: Comment[]): string {
  let used = 0; const lines: string[] = [];
  for (const c of list) {
    const body = c.body.replace(/\s+/g, " ").slice(0, 600);
    const line = `${"  ".repeat(c.depth)}- [${c.score} votes] ${c.author}: ${body}`;
    if (used + line.length > COMMENTS_MAX_CHARS) break;
    used += line.length + 1; lines.push(line);
  }
  return lines.join("\n");
}

// Fetch the thread once (one paid request) and keep it. Skipped when the post has no comments or the monthly request cap is reached.
async function loadComments(post: any): Promise<{ list: Comment[]; note: string }> {
  const cached = post.comments_json ? jv(post.comments_json) : null;
  if (Array.isArray(cached)) return { list: cached, note: "" };
  if (!post.comments) return { list: [], note: "This post has no comments." };
  const lim = await getLimits();
  const used = await usedThisMonth();
  if (used >= lim.monthlyCap) return { list: [], note: `Comments skipped: the monthly request cap (${lim.monthlyCap}) is reached, so titles were written from the post only.` };
  try {
    const r = await fetchComments(post.id, COMMENTS_FETCH, Math.min(2, lim.monthlyCap - used));
    const list = flattenComments(r.json);
    await db`insert into calls (source_id, ok, http_status, items, note) values (null, true, ${r.httpStatus}, ${list.length}, ${"comments for " + post.id})`;
    await db`update posts set comments_json = ${JSON.stringify(list)}::text::jsonb, comments_fetched = now() where id = ${post.id}`;
    return { list, note: "" };
  } catch (e: any) {
    const attempts = e instanceof RaError ? Math.max(1, e.attempts) : 1;
    for (let i = 0; i < attempts; i++) await db`insert into calls (source_id, ok, http_status, items, note) values (null, false, ${e instanceof RaError ? e.httpStatus : 0}, 0, ${"comments for " + post.id + ": " + errText(e)})`;
    return { list: [], note: "Comments could not be loaded (" + errText(e) + "), so titles were written from the post only." };
  }
}

/* ---------- the AI call ---------- */
async function askClaude(system: string, user: string): Promise<{ text: string; inTok: number; outTok: number; cut: boolean }> {
  if (!ANTHROPIC_API_KEY) throw new TitleError("ANTHROPIC_API_KEY is not set on the server. Add it in Coolify and redeploy.", 503);
  let last = "";
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(ANTHROPIC_BASE + "/v1/messages", {
        method: "POST",
        headers: { "x-api-key": ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: TITLE_MODEL, max_tokens: 4096, system, messages: [{ role: "user", content: user }] }),
        signal: AbortSignal.timeout(90000),
      });
      if (r.ok) {
        const j: any = await r.json();
        const text = (j.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n").trim();
        if (!text) throw new TitleError("The AI returned an empty answer. Try again.", 502);
        return { text, inTok: j.usage?.input_tokens ?? 0, outTok: j.usage?.output_tokens ?? 0, cut: j.stop_reason === "max_tokens" };
      }
      const body = (await r.text()).slice(0, 200);
      if (r.status === 401) throw new TitleError("The AI key was refused (check ANTHROPIC_API_KEY).", 502);
      if (r.status === 400 && /credit balance/i.test(body)) throw new TitleError("The Anthropic account is out of credits. Add credits in the Anthropic console.", 502);
      if (r.status === 404) throw new TitleError(`The AI model "${TITLE_MODEL}" was not found. Check TITLE_MODEL.`, 502);
      last = `AI service answered ${r.status}`;
      if (r.status === 429 || r.status >= 500) { await sleep(3000); continue; }
      throw new TitleError(last, 502);
    } catch (e: any) {
      if (e instanceof TitleError) throw e;
      last = "AI request failed: " + errText(e); await sleep(2000);
    }
  }
  throw new TitleError(last || "AI request failed", 502);
}

// "1. Title" on one line, explanation underneath. Falls back to the raw text if the AI ignored the format.
export function parseTitles(text: string): Title[] {
  const items: Title[] = [];
  let cur: Title | null = null;
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(?:#+\s*)?(?:\*\*)?(\d{1,2})[.)]\s*(.+?)\s*$/);
    if (m && Number(m[1]) === items.length + 1) {
      const title = m[2].replace(/^\*+|\*+$/g, "").replace(/^["“]|["”]$/g, "").replace(/^(?:title\s*:\s*)/i, "").trim();
      cur = { n: items.length + 1, title, why: "" };
      items.push(cur);
    } else if (cur) {
      cur.why += (cur.why ? "\n" : "") + line.replace(/\s+$/, "");
    }
  }
  for (const t of items) t.why = t.why.replace(/^\s+|\s+$/g, "").replace(/\*\*/g, "");
  return items;
}

/* ---------- public ---------- */
const inFlight = new Set<string>();

export async function latestTitles(postId: string) {
  const r = await db`select id, created_at, model, titles, raw_text, comments_used, note, input_tokens, output_tokens from title_ideas where post_id = ${postId} order by created_at desc, id desc limit 1`;
  if (!r.length) return null;
  return { ...r[0], titles: jv(r[0].titles), cost_usd: costUsd(r[0].input_tokens, r[0].output_tokens) };
}

export async function generateTitles(postId: string, regenerate: boolean) {
  const have = await latestTitles(postId);
  if (have && !regenerate) return { ...have, cached: true };
  if (inFlight.has(postId)) throw new TitleError("Already working on this post. Wait a few seconds.", 409);
  inFlight.add(postId);
  try {
    const rows = await db`select id, subreddit, title, author, text, score, comments, flair, created_utc, comments_json from posts where id = ${postId}`;
    if (!rows.length) throw new TitleError("No such post.", 404);
    const post = rows[0];
    if (!ANTHROPIC_API_KEY) throw new TitleError("ANTHROPIC_API_KEY is not set on the server. Add it in Coolify and redeploy.", 503);
    const lim = await getLimits();
    const done = await titleRunsThisMonth();
    if (done >= lim.titleCap) throw new TitleError(`Title-idea cap reached: ${done} of ${lim.titleCap} this month. Raise it in Spending limits.`, 429);

    const { list, note } = await loadComments(post);
    const user = [
      "Reddit post",
      `Subreddit: r/${post.subreddit}`,
      `Title: ${post.title}`,
      ...(post.flair ? [`Flair: ${post.flair}`] : []),
      `Votes: ${post.score}   Comments: ${post.comments}`,
      "",
      "Post text:",
      (post.text || "(no text, link or image post)").slice(0, 6000),
      "",
      list.length ? `Top comments (${list.length}):\n${commentsText(list)}` : "Top comments: none available.",
    ].join("\n");

    const { prompt } = await getPrompt();
    const ai = await askClaude(prompt + FORMAT_RULES, user);
    const titles = parseTitles(ai.text);
    const fullNote = [note, ai.cut ? "The AI's answer was cut off because it was too long, so the last title may be incomplete. Press Regenerate." : ""].filter(Boolean).join(" ");
    const ins = await db`insert into title_ideas (post_id, model, titles, raw_text, comments_used, note, input_tokens, output_tokens)
      values (${postId}, ${TITLE_MODEL}, ${JSON.stringify(titles)}::text::jsonb, ${ai.text}, ${list.length}, ${fullNote || null}, ${ai.inTok}, ${ai.outTok})
      returning id, created_at`;
    return { id: ins[0].id, created_at: ins[0].created_at, model: TITLE_MODEL, titles, raw_text: ai.text, comments_used: list.length, note: fullNote || null, input_tokens: ai.inTok, output_tokens: ai.outTok, cost_usd: costUsd(ai.inTok, ai.outTok), cached: false };
  } finally {
    inFlight.delete(postId);
  }
}
