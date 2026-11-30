import { ensureSchema, currentUser, readJson, json, fail } from "../../lib/bets.js";

// Cancel your own open bet and get the stake back, as long as every line in it is still open for betting.
export async function onRequestPost({ request, env }) {
  let body;
  try { await ensureSchema(env); body = await readJson(request); } catch (e) { return fail(e.message); }
  const user = await currentUser(request, env);
  if (!user) return fail("Log in first.", 401);
  const id = Number(body.betId), now = Date.now();
  if (!Number.isInteger(id)) return fail("Which bet?");
  const bet = await env.DB.prepare("SELECT stake FROM bets WHERE id = ? AND user_id = ? AND status = 'open'").bind(id, user.id).first();
  if (!bet) return fail("That bet can't be cancelled (it's settled, already cancelled, or not yours).");
  const r = await env.DB.prepare(
    `UPDATE bets SET status = 'cancelled', payout = stake, settled_at = ?
     WHERE id = ? AND user_id = ? AND status = 'open' AND NOT EXISTS (
       SELECT 1 FROM bet_legs l JOIN selections s ON s.id = l.selection_id JOIN markets m ON m.id = s.market_id
       WHERE l.bet_id = bets.id AND (m.status <> 'open' OR m.lock_at <= ? OR s.result IS NOT NULL))`).bind(now, id, user.id, now).run();
  if (!r.meta.changes) return fail("Too late to cancel: one of the series in this bet has already locked.");
  await env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(bet.stake, user.id).run();
  return json({ ok: true, refunded: bet.stake });
}
