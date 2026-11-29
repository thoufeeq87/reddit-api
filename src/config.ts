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
// Spending limits (can also be changed in the dashboard; the dashboard value wins once saved).
export const MONTHLY_MAX_REQUESTS = Number(Bun.env.MONTHLY_MAX_REQUESTS || 100);
export const MIN_HOURS_BETWEEN_RUNS = Number(Bun.env.MIN_HOURS_BETWEEN_RUNS || 12);
export const CALL_GAP_MS = Number(Bun.env.CALL_GAP_MS || 1200);

// 0 = only sync when something calls POST /sync (for example a weekly n8n workflow).
export const SYNC_EVERY_HOURS = Number(Bun.env.SYNC_EVERY_HOURS || 0);

export const ALLOW_NSFW = Bun.env.ALLOW_NSFW === "true";
export const SEED_DEFAULTS = Bun.env.SEED_DEFAULTS !== "false";

// Title ideas (the "Generate title ideas" button). Uses the Anthropic API; nothing is called until you click.
export const ANTHROPIC_API_KEY = Bun.env.ANTHROPIC_API_KEY || "";
export const ANTHROPIC_BASE = (Bun.env.ANTHROPIC_BASE || "https://api.anthropic.com").replace(/\/$/, "");
export const TITLE_MODEL = Bun.env.TITLE_MODEL || "claude-sonnet-5-5";
// Hard stop on AI runs per calendar month (can also be changed in the dashboard).
// Used only to show an estimated cost in the dashboard (US dollars per million tokens). Claude Sonnet 5.5 is 2 and 10.
// If you change TITLE_MODEL, set these to that model's prices.
export const TITLE_PRICE_IN = Number(Bun.env.TITLE_PRICE_INPUT_PER_MTOK || 2);
export const TITLE_PRICE_OUT = Number(Bun.env.TITLE_PRICE_OUTPUT_PER_MTOK || 10);
export const TITLE_MONTHLY_MAX = Number(Bun.env.TITLE_MONTHLY_MAX || 100);
// How much of the thread is sent to the AI (keeps each run small and cheap).
export const COMMENTS_FETCH = Number(Bun.env.COMMENTS_FETCH || 40);
export const COMMENTS_MAX_CHARS = Number(Bun.env.COMMENTS_MAX_CHARS || 9000);

// Exact billing from Anthropic (optional). Needs an Admin API key, created in the Claude Console and kept only in Coolify.
export const ANTHROPIC_ADMIN_KEY = Bun.env.ANTHROPIC_ADMIN_KEY || "";
// Normally found automatically from ANTHROPIC_API_KEY. Set one of these only if the dashboard says it cannot find the key.
export const ANTHROPIC_KEY_ID = Bun.env.ANTHROPIC_KEY_ID || "";
export const ANTHROPIC_KEY_NAME = Bun.env.ANTHROPIC_KEY_NAME || "";
