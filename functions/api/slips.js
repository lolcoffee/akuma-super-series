import { ensureSchema, json, fail, betsFor } from "../../lib/bets.js";

// Anyone's slips, for the leaderboard drop-downs: /api/slips?user=<id>
export async function onRequestGet({ request, env }) {
  try { await ensureSchema(env); } catch (e) { return fail(e.message, 503); }
  const uid = new URL(request.url).searchParams.get("user") || "";
  const u = await env.DB.prepare("SELECT id FROM users WHERE id = ? AND banned = 0").bind(uid).first();
  if (!u) return fail("No such bettor.", 404);
  return json({ bets: await betsFor(env, u.id, 40) });
}
