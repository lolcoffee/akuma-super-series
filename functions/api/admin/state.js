import { json, fail } from "../../../lib/bets.js";
import { adminUser } from "../../../lib/admin.js";

export async function onRequestGet({ request, env }) {
  let admin; try { admin = await adminUser(request, env); } catch (e) { return fail(e.message, 503); }
  if (!admin) return fail("Admins only.", 403);
  const { results: users } = await env.DB.prepare(
    `SELECT u.*, COALESCE(SUM(CASE WHEN b.status = 'open' THEN b.stake END), 0) AS pending, COUNT(b.id) AS bets
     FROM users u LEFT JOIN bets b ON b.user_id = u.id GROUP BY u.id ORDER BY u.name`).all();
  const { results: markets } = await env.DB.prepare("SELECT * FROM markets WHERE status <> 'deleted' ORDER BY lock_at DESC, id LIMIT 600").all();
  const ids = new Set(markets.map(m => m.id));
  const { results: allSel } = await env.DB.prepare(
    `SELECT s.*, COUNT(b.id) AS bets, COALESCE(SUM(b.stake), 0) AS handle FROM selections s
     JOIN markets m ON m.id = s.market_id AND m.status <> 'deleted'
     LEFT JOIN bet_legs l ON l.selection_id = s.id LEFT JOIN bets b ON b.id = l.bet_id AND b.status <> 'cancelled' GROUP BY s.id`).all();
  const selections = allSel.filter(s => ids.has(s.market_id));
  return json({ users, markets: markets.map(m => ({ ...m, data: JSON.parse(m.data) })), selections });
}
