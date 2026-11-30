import { ensureSchema, sessionUid, json, fail } from "../../lib/bets.js";

export async function onRequestGet({ request, env }) {
  try { await ensureSchema(env); } catch (e) { return fail(e.message, 503); }
  const { results: board } = await env.DB.prepare(
    `SELECT u.id, u.name, u.avatar, u.balance,
       COALESCE(SUM(CASE WHEN b.status = 'open' THEN b.stake END), 0) AS pending,
       COUNT(CASE WHEN b.status = 'open' THEN 1 END) AS open,
       COUNT(CASE WHEN b.status = 'won' THEN 1 END) AS won,
       COUNT(CASE WHEN b.status = 'lost' THEN 1 END) AS lost,
       COALESCE(SUM(CASE WHEN b.status IN ('won','lost') THEN b.payout - b.stake END), 0) AS profit,
       COALESCE(MAX(CASE WHEN b.status = 'won' THEN b.payout - b.stake END), 0) AS best,
       COALESCE(SUM(CASE WHEN b.status <> 'cancelled' THEN b.stake END), 0) AS wagered
     FROM users u LEFT JOIN bets b ON b.user_id = u.id WHERE u.banned = 0
     GROUP BY u.id ORDER BY (u.balance + pending) DESC, u.name LIMIT 500`).all();
  return json({ me: await sessionUid(request, env), board });
}
