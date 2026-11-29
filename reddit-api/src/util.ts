// Small shared helpers.
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const errText = (e: any) =>
  String(e?.message || e).replace(/\w+:\/\/\S+/g, "[url]").slice(0, 160);

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export const fail = (status: number, message: string) => json({ error: message }, status);

export const jv = (v: any) => (typeof v === "string" ? JSON.parse(v) : v);

// "7d", "12h" or an ISO date -> unix seconds (or null if it does not parse)
export function sinceToUnix(v: string): number | null {
  const m = v.match(/^(\d{1,4})([hd])$/i);
  if (m) return Math.floor(Date.now() / 1000) - Number(m[1]) * (m[2].toLowerCase() === "h" ? 3600 : 86400);
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.floor(t / 1000);
}
