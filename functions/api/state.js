import { ensureSchema, currentUser, isAdmin, settle, json, fail, weekKey, betsFor } from "../../lib/bets.js";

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
  let me = null, myBets = [];
  if (user) {
    me = { id: user.id, name: user.name, avatar: user.avatar, balance: user.balance, player: user.player, playerTeam: user.player_team,
      banned: !!user.banned, approved: !!user.approved || isAdmin(env, user.id), allowanceReady: user.allowance_week !== weekKey(), admin: isAdmin(env, user.id) };
    myBets = await betsFor(env, user.id);
  }
  return json({ now: Date.now(), me, markets: markets.map(m => ({ ...m, data: JSON.parse(m.data) })), selections, myBets, loginReady: !!env.DISCORD_CLIENT_ID });
}
