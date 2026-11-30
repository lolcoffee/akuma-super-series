import { ensureSchema, currentUser, readJson, json, fail, weekKey, ALLOWANCE } from "../../lib/bets.js";

export async function onRequestPost({ request, env }) {
  try { await ensureSchema(env); await readJson(request); } catch (e) { return fail(e.message); }
  const user = await currentUser(request, env);
  if (!user) return fail("Log in first.", 401);
  const wk = weekKey();
  const r = await env.DB.prepare("UPDATE users SET balance = balance + ?, allowance_week = ? WHERE id = ? AND banned = 0 AND (allowance_week IS NULL OR allowance_week <> ?)")
    .bind(ALLOWANCE, wk, user.id, wk).run();
  if (!r.meta.changes) return fail("You've already collected this week's allowance.");
  return json({ ok: true, amount: ALLOWANCE });
}
