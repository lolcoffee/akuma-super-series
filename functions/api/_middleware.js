import { json } from "../../lib/bets.js";

// Turn any uncaught error into a readable JSON message instead of Cloudflare's error page.
export async function onRequest({ next }) {
  try { return await next(); }
  catch (e) { return json({ error: "Server error: " + (e && e.message ? e.message : String(e)) }, 500); }
}
