// Postgres: tables, defaults, and a connection that waits until the database is ready.
import { DATABASE_URL, SEED_DEFAULTS } from "./config";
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
