// Exact spend from Anthropic: asks the Usage and Cost API how much THIS service's API key was billed this month.
// Needs ANTHROPIC_ADMIN_KEY. Results are kept for 10 minutes so the dashboard never hammers the API.
import { ANTHROPIC_ADMIN_KEY, ANTHROPIC_API_KEY, ANTHROPIC_BASE, ANTHROPIC_KEY_ID, ANTHROPIC_KEY_NAME } from "./config";
import { errText } from "./util";

const VERSION = "2026-10-21";
const BETA = "analytics-usage-cost-2026-08-24";
const CACHE_MS = 10 * 60 * 1000;
const MIN_REFRESH_MS = 30 * 1000;

export type Billed = {
  available: boolean;
  error?: string;
  month_usd?: number;        // billed this month (after discounts, before credits)
  list_usd?: number;         // same usage at list price
  requests?: number;
  key_id?: string;
  key_name?: string | null;
  month_start?: string;
  data_refreshed_at?: string | null; // how fresh Anthropic says its data is
  fetched_at?: string;
};

class BillingError extends Error {}
let keyCache: { id: string; name: string | null } | null = null;
let cache: { at: number; value: Billed } | null = null;

async function call(path: string, params: [string, string][]): Promise<any> {
  const q = new URLSearchParams(params);
  const r = await fetch(`${ANTHROPIC_BASE}${path}?${q}`, {
    headers: { "x-api-key": ANTHROPIC_ADMIN_KEY, "anthropic-version": VERSION, "anthropic-beta": BETA, accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  });
  if (r.ok) return r.json();
  const body = (await r.text()).slice(0, 160);
  if (r.status === 401 || r.status === 403) throw new BillingError("Anthropic refused the Admin key. Check ANTHROPIC_ADMIN_KEY in Coolify, and that the Console account has an organization (admin keys need one). " + body);
  if (r.status === 404) throw new BillingError("Anthropic does not know this billing endpoint (404). " + body);
  if (r.status === 429) throw new BillingError("Anthropic says too many requests. Try again in a minute.");
  throw new BillingError(`Anthropic answered ${r.status}. ${body}`);
}

// The list shows each key as "sk-ant-...abcd". The start and end of the key this service uses are enough to pick the right one.
async function findKey(): Promise<{ id: string; name: string | null }> {
  if (ANTHROPIC_KEY_ID) return { id: ANTHROPIC_KEY_ID, name: null };
  if (keyCache) return keyCache;
  const seen: string[] = [];
  let after = "";
  for (let page = 0; page < 5; page++) {
    const params: [string, string][] = [["limit", "1000"]];
    if (after) params.push(["after_id", after]);
    const d = await call("/v1/organizations/api_keys", params);
    for (const k of d.data || []) {
      seen.push(String(k.name));
      const m = String(k.partial_key_hint || "").match(/^(.+?)\.\.\.(.+)$/);
      const byHint = !!(m && ANTHROPIC_API_KEY && ANTHROPIC_API_KEY.startsWith(m[1]) && ANTHROPIC_API_KEY.endsWith(m[2]));
      const byName = !!(ANTHROPIC_KEY_NAME && k.name === ANTHROPIC_KEY_NAME);
      if (byHint || byName) return (keyCache = { id: String(k.id), name: k.name ?? null });
    }
    if (!d.has_more || !d.last_id) break;
    after = d.last_id;
  }
  throw new BillingError(`Could not find this service's API key in your Anthropic organization (keys seen: ${seen.slice(0, 8).join(", ") || "none"}). Set ANTHROPIC_KEY_NAME in Coolify to the key's name, or ANTHROPIC_KEY_ID to its id.`);
}

async function load(): Promise<Billed> {
  const key = await findKey();
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().replace(".000Z", "Z");
  let cents = 0, listCents = 0, requests = 0, refreshed: string | null = null, page = "";
  for (let i = 0; i < 20; i++) {
    const params: [string, string][] = [["starting_at", start], ["api_key_ids[]", key.id], ["limit", "1000"]];
    if (page) params.push(["page", page]);
    const d = await call("/v1/organizations/analytics/cost", params);
    for (const row of d.data || []) {
      cents += Number(row.cost?.amount) || 0;
      listCents += Number(row.cost?.list_amount) || 0;
      requests += Number(row.cost?.requests) || 0;
    }
    if (d.data_refreshed_at) refreshed = d.data_refreshed_at;
    if (!d.has_more || !d.next_page) break;
    page = d.next_page;
  }
  // amounts come as strings in cents (minor units)
  const usd = (c: number) => Math.round(c * 10000) / 1e6;
  return { available: true, month_usd: usd(cents), list_usd: usd(listCents), requests, key_id: key.id, key_name: key.name, month_start: start, data_refreshed_at: refreshed, fetched_at: new Date().toISOString() };
}

export async function getBilled(refresh = false): Promise<Billed> {
  if (!ANTHROPIC_ADMIN_KEY) return { available: false, error: "ANTHROPIC_ADMIN_KEY is not set, so only the estimate is shown." };
  const age = cache ? Date.now() - cache.at : Infinity;
  if (cache && (refresh ? age < MIN_REFRESH_MS : age < CACHE_MS)) return cache.value;
  try {
    const value = await load();
    cache = { at: Date.now(), value };
    return value;
  } catch (e: any) {
    // do not keep a failure for long; a good earlier answer is better than an error
    if (cache?.value.available) return { ...cache.value, error: "Could not refresh: " + (e instanceof BillingError ? e.message : errText(e)) };
    return { available: false, error: e instanceof BillingError ? e.message : "Could not reach Anthropic: " + errText(e) };
  }
}
