// Settings, all read from environment variables (set them in Coolify).
export const PORT = Number(Bun.env.PORT || 3000);
export const DATABASE_URL = Bun.env.DATABASE_URL || "";

// The key that protects THIS service. Callers send it as "x-api-key" or "Authorization: Bearer".
export const API_KEY = Bun.env.API_KEY || "";

// The paid data source (RedditAPIs). Key from the RedditAPIs dashboard.
export const RA_BASE = (Bun.env.REDDITAPIS_BASE || "https://api.redditapis.com").replace(/\/$/, "");
export const RA_KEY = Bun.env.REDDITAPIS_KEY || "";

// Cost guards. Each request to RedditAPIs is billed (about $0.0015 per read).
export const PRICE_PER_CALL = Number(Bun.env.PRICE_PER_CALL || 0.0015);
export const MAX_CALLS_PER_SYNC = Number(Bun.env.MAX_CALLS_PER_SYNC || 30);
export const CALL_GAP_MS = Number(Bun.env.CALL_GAP_MS || 1200);

// 0 = only sync when something calls POST /sync (for example a weekly n8n workflow).
export const SYNC_EVERY_HOURS = Number(Bun.env.SYNC_EVERY_HOURS || 0);

export const ALLOW_NSFW = Bun.env.ALLOW_NSFW === "true";
export const SEED_DEFAULTS = Bun.env.SEED_DEFAULTS !== "false";
