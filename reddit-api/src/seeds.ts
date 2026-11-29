// Starting list of places to read. Change it any time with POST/DELETE /sources.
export type Seed = { kind: "subreddit" | "search"; subreddit?: string; query?: string; sort: string; t?: string; limit: number; note: string };

export const SEEDS: Seed[] = [
  { kind: "subreddit", subreddit: "SideProject", sort: "top", t: "week", limit: 50, note: "tool and product ideas" },
  { kind: "subreddit", subreddit: "Entrepreneur", sort: "top", t: "week", limit: 50, note: "business problems and questions" },
  { kind: "subreddit", subreddit: "solopreneur", sort: "top", t: "week", limit: 50, note: "one-person business" },
  { kind: "subreddit", subreddit: "SaaS", sort: "top", t: "week", limit: 50, note: "tool ideas" },
  { kind: "subreddit", subreddit: "indiehackers", sort: "top", t: "week", limit: 50, note: "building in public" },
  { kind: "subreddit", subreddit: "smallbusiness", sort: "top", t: "week", limit: 50, note: "daily operations problems" },
];
