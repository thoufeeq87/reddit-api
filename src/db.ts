// Postgres: tables, defaults, and a connection that waits until the database is ready.
import { DATABASE_URL, MIN_HOURS_BETWEEN_RUNS, MONTHLY_MAX_REQUESTS, SEED_DEFAULTS, TITLE_MONTHLY_MAX } from "./config";
import { sleep, errText } from "./util";
import { SEEDS } from "./seeds";

export const db: any = DATABASE_URL ? new (Bun as any).SQL(DATABASE_URL) : null;
export const status = { ready: false, error: "" };

async function init() {
  await db`create table if not exists sources (
    id serial primary key,
    kind text not null check (kind in ('subreddit','search')),
    subreddit text,
    query text,
    sort text not null default 'new',
    t text,
    limit_n int not null default 50,
    enabled boolean not null default true,
    note text,
    last_run timestamptz,
    last_status text,
    created_at timestamptz not null default now()
  )`;
  await db`create unique index if not exists sources_uniq on sources (kind, coalesce(subreddit,''), coalesce(query,''), sort, coalesce(t,''))`;
  await db`create table if not exists posts (
    id text primary key,
    subreddit text not null,
    title text not null,
    author text,
    text text not null default '',
    url text,
    permalink text,
    score int not null default 0,
    comments int not null default 0,
    upvote_ratio real,
    over_18 boolean not null default false,
    is_self boolean,
    flair text,
    created_utc bigint not null default 0,
    first_seen timestamptz not null default now(),
    last_seen timestamptz not null default now(),
    raw jsonb
  )`;
  await db`create index if not exists posts_sub_created on posts (subreddit, created_utc desc)`;
  await db`create index if not exists posts_score on posts (score desc)`;
  await db`create table if not exists calls (
    id serial primary key,
    at timestamptz not null default now(),
    source_id int,
    ok boolean not null,
    http_status int,
    items int not null default 0,
    note text
  )`;
  await db`create table if not exists settings (key text primary key, value text not null)`;
  await db`alter table posts add column if not exists comments_json jsonb`;
  await db`alter table posts add column if not exists comments_fetched timestamptz`;
  await db`create table if not exists title_ideas (
    id serial primary key,
    post_id text not null,
    created_at timestamptz not null default now(),
    model text not null,
    titles jsonb not null default '[]'::jsonb,
    raw_text text not null default '',
    comments_used int not null default 0,
    note text,
    input_tokens int not null default 0,
    output_tokens int not null default 0
  )`;
  await db`create index if not exists title_ideas_post on title_ideas (post_id, created_at desc)`;
  // Older rows stored JSON as one long string inside jsonb. Turn them into real JSON (does nothing when already fixed).
  await db`update posts set raw = (raw #>> '{}')::jsonb where jsonb_typeof(raw) = 'string'`;
  await db`update posts set comments_json = (comments_json #>> '{}')::jsonb where jsonb_typeof(comments_json) = 'string'`;
  await db`update title_ideas set titles = (titles #>> '{}')::jsonb where jsonb_typeof(titles) = 'string'`;
  if (SEED_DEFAULTS) {
    const n = await db`select count(*)::int as n from sources`;
    if (n[0].n === 0) {
      for (const s of SEEDS) {
        await db`insert into sources (kind, subreddit, query, sort, t, limit_n, note)
          values (${s.kind}, ${s.subreddit ?? null}, ${s.query ?? null}, ${s.sort}, ${s.t ?? null}, ${s.limit}, ${s.note})
          on conflict do nothing`;
      }
    }
  }
}

export async function connect() {
  if (!db) { status.error = "DATABASE_URL is not set"; return; }
  for (;;) {
    try { await init(); status.ready = true; status.error = ""; return; }
    catch (e) { status.error = "database not ready: " + errText(e); await sleep(10000); }
  }
}

// Limits that protect your credits. A value saved in the dashboard overrides the environment default.
export async function getLimits() {
  const rows = await db`select key, value from settings`;
  const m = new Map<string, string>(rows.map((r: any) => [r.key, r.value]));
  return {
    monthlyCap: Number(m.get("monthly_cap_requests") ?? MONTHLY_MAX_REQUESTS),
    minHours: Number(m.get("min_hours_between_runs") ?? MIN_HOURS_BETWEEN_RUNS),
    titleCap: Number(m.get("title_monthly_cap") ?? TITLE_MONTHLY_MAX),
  };
}

export async function setLimit(key: "monthly_cap_requests" | "min_hours_between_runs" | "title_monthly_cap", value: number) {
  await db`insert into settings (key, value) values (${key}, ${String(value)}) on conflict (key) do update set value = excluded.value`;
}

// Paid requests made so far this calendar month (UTC).
export async function usedThisMonth(): Promise<number> {
  const r = await db`select count(*)::int as n from calls where at >= date_trunc('month', now())`;
  return r[0].n;
}

// AI title runs made so far this calendar month (UTC). Regenerating counts again.
export async function titleRunsThisMonth(): Promise<number> {
  const r = await db`select count(*)::int as n from title_ideas where created_at >= date_trunc('month', now())`;
  return r[0].n;
}

// Tokens used by title runs, this month and in total, so the dashboard can show an estimated cost.
export async function titleTokens() {
  const r = await db`select
    coalesce(sum(input_tokens) filter (where created_at >= date_trunc('month', now())), 0)::bigint as in_m,
    coalesce(sum(output_tokens) filter (where created_at >= date_trunc('month', now())), 0)::bigint as out_m,
    coalesce(sum(input_tokens), 0)::bigint as in_all, coalesce(sum(output_tokens), 0)::bigint as out_all
    from title_ideas`;
  return { inMonth: Number(r[0].in_m), outMonth: Number(r[0].out_m), inAll: Number(r[0].in_all), outAll: Number(r[0].out_all) };
}

export async function getSetting(key: string): Promise<string | null> {
  const r = await db`select value from settings where key = ${key}`;
  return r.length ? r[0].value : null;
}
export async function putSetting(key: string, value: string) {
  await db`insert into settings (key, value) values (${key}, ${value}) on conflict (key) do update set value = excluded.value`;
}
export async function deleteSetting(key: string) { await db`delete from settings where key = ${key}`; }
