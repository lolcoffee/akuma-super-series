import { ensureSchema, currentUser, isAdmin, settle, json, fail, weekKey } from "../../lib/bets.js";

// Everything the betting page needs in one call. Also settles finished markets (at most once a minute).
export async function onRequestGet({ request, env }) {
  try { await ensureSchema(env); } catch (e) { return fail(e.message, 503); }
  try { await settle(env); } catch (e) { /* sheet hiccup: show the page anyway */ }
  const user = await currentUser(request, env);
  const since = Date.now() - 4 * 864e5;
  const { results: markets } = await env.DB.prepare(
    "SELECT id, kind, series, title, lock_at, status, data FROM markets WHERE status IN ('open','locked') OR (status = 'settled' AND settled_at > ?) ORDER BY lock_at, id").bind(since).all();
  // D1 allows at most 100 bound values per query, so join instead of listing market ids.
  const { results: selections } = await env.DB.prepare(
    `SELECT s.* FROM selections s JOIN markets m ON m.id = s.market_id
     WHERE m.status IN ('open','locked') OR (m.status = 'settled' AND m.settled_at > ?)`).bind(since).all();
  const { results: board } = await env.DB.prepare(
    `SELECT u.id, u.name, u.avatar, u.balance, COALESCE(SUM(CASE WHEN b.status = 'open' THEN b.stake END), 0) AS pending,
       COUNT(CASE WHEN b.status = 'won' THEN 1 END) AS won, COUNT(CASE WHEN b.status = 'lost' THEN 1 END) AS lost
     FROM users u LEFT JOIN bets b ON b.user_id = u.id WHERE u.banned = 0 GROUP BY u.id ORDER BY (u.balance + pending) DESC LIMIT 100`).all();
  let me = null, myBets = [];
  if (user) {
    me = { id: user.id, name: user.name, avatar: user.avatar, balance: user.balance, player: user.player, playerTeam: user.player_team,
      banned: !!user.banned, allowanceReady: user.allowance_week !== weekKey(), admin: isAdmin(env, user.id) };
    const { results: rows } = await env.DB.prepare(
      `SELECT b.id, b.stake, b.odds, b.status, b.payout, b.created_at, s.label, s.result, l.odds AS leg_odds, m.title
       FROM bets b JOIN bet_legs l ON l.bet_id = b.id JOIN selections s ON s.id = l.selection_id JOIN markets m ON m.id = s.market_id
       WHERE b.user_id = ? ORDER BY b.id DESC LIMIT 400`).bind(user.id).all();
    const by = {};
    for (const r of rows) {
      const b = by[r.id] || (by[r.id] = { id: r.id, stake: r.stake, odds: r.odds, status: r.status, payout: r.payout, created: r.created_at, legs: [] });
      b.legs.push({ title: r.title, label: r.label, odds: r.leg_odds, result: r.result });
    }
    myBets = Object.values(by).sort((a, b) => b.id - a.id).slice(0, 60);
  }
  return json({ now: Date.now(), me, markets: markets.map(m => ({ ...m, data: JSON.parse(m.data) })), selections, board, myBets, loginReady: !!env.DISCORD_CLIENT_ID });
}
