import { ensureSchema, json, fail } from "../../lib/bets.js";

// Archive of settled series: every settled line with its result, plus how many bets each side drew.
export async function onRequestGet({ env }) {
  try { await ensureSchema(env); } catch (e) { return fail(e.message, 503); }
  const { results: markets } = await env.DB.prepare(
    "SELECT id, kind, series, title, lock_at, status, data FROM markets WHERE status = 'settled' ORDER BY lock_at DESC, id LIMIT 3000").all();
  const { results: selections } = await env.DB.prepare(
    `SELECT s.id, s.market_id, s.side, s.label, s.odds, s.result, COUNT(b.id) AS bets
     FROM selections s JOIN markets m ON m.id = s.market_id AND m.status = 'settled'
     LEFT JOIN bet_legs l ON l.selection_id = s.id LEFT JOIN bets b ON b.id = l.bet_id AND b.status <> 'cancelled'
     GROUP BY s.id`).all();
  return json({ markets: markets.map(m => ({ ...m, data: JSON.parse(m.data) })), selections });
}
