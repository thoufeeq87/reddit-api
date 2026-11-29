// Starts the web server, connects to Postgres, and (optionally) syncs on a timer.
import { PORT, RA_KEY, API_KEY, SYNC_EVERY_HOURS } from "./config";
import { connect, db } from "./db";
import { handle } from "./routes";
import { runSync } from "./sync";

// Bun closes a connection after 10 idle seconds by default. Title ideas (comments + AI) and syncs can take longer, and the
// proxy in front would turn the closed connection into "502 Bad Gateway". 120 seconds is plenty.
Bun.serve({ port: PORT, fetch: handle, idleTimeout: 120 });

if (!API_KEY) console.log("WARNING: API_KEY is not set. Every request except /health will be refused.");
if (!RA_KEY) console.log("WARNING: REDDITAPIS_KEY is not set. Syncs will fail until you add it.");

connect().then(() => {
  console.log("reddit-api ready on port " + PORT);
  if (db && SYNC_EVERY_HOURS > 0) {
    setInterval(() => { runSync().catch(() => {}); }, SYNC_EVERY_HOURS * 3600 * 1000);
  }
});
