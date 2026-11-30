import { ensureSchema, currentUser, isAdmin, readJson, json, fail, ownSeriesBlocked, myTeamsBySeries, MAX_LEGS, MAX_PER_SERIES } from "../../lib/bets.js";

export async function onRequestPost({ request, env }) {
  let body;
  try { await ensureSchema(env); body = await readJson(request); } catch (e) { return fail(e.message); }
  const user = await currentUser(request, env);
  if (!user) return fail("Log in with Discord to bet.", 401);
  if (user.banned) return fail("Your account can't place bets.", 403);
  if (!user.approved && !isAdmin(env, user.id)) return fail("You can't bet until an admin links your account to your IGN. Ask in the Discord.", 403);
  const ids = [...new Set((body.legs || []).map(Number).filter(Number.isInteger))];
  const stake = Math.floor(Number(body.stake));
  if (!ids.length) return fail("Pick at least one line.");
  if (ids.length > MAX_LEGS) return fail(`Parlays are capped at ${MAX_LEGS} legs.`);
  if (!(stake >= 1)) return fail("Stake must be at least A$$1.");
  if (stake > user.balance) return fail("You don't have enough A$$ for that stake.");
  const { results: rows } = await env.DB.prepare(
    `SELECT s.id, s.side, s.odds, s.label, m.id AS market_id, m.kind, m.series, m.lock_at, m.status, m.data, m.title
     FROM selections s JOIN markets m ON m.id = s.market_id WHERE s.id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
  if (rows.length !== ids.length) return fail("One of those lines no longer exists. Refresh and try again.");
  const now = Date.now();
  const myTeam = await myTeamsBySeries(env, user, [...new Set(rows.map(r => r.series))]);
  for (const r of rows) {
    if (r.status !== "open" || r.lock_at <= now) return fail(`Betting is closed on "${r.title}".`);
    if (ownSeriesBlocked(myTeam[r.series], { kind: r.kind, data: r.data }, r)) { const d = JSON.parse(r.data); return fail(`You're playing in ${d.a.name} vs ${d.b.name}, so in that series you can only back your own team to win.`); }
  }
  if (rows.length > 1) {
    if (new Set(rows.map(r => r.market_id)).size !== rows.length) return fail("A parlay can't have both sides of the same line.");
    const perSeries = {}, perPlayer = {};
    for (const r of rows) {
      perSeries[r.series] = (perSeries[r.series] || 0) + 1;
      if (r.kind === "prop") { const p = JSON.parse(r.data).player.toLowerCase(); perPlayer[p] = (perPlayer[p] || 0) + 1; }
    }
    if (Object.values(perSeries).some(n => n > MAX_PER_SERIES)) return fail(`A parlay can have at most ${MAX_PER_SERIES} legs from the same series.`);
    if (Object.values(perPlayer).some(n => n > 1)) return fail("A parlay can only have one prop per player.");
  }
  const odds = Math.round(rows.reduce((p, r) => p * r.odds, 1) * 1000) / 1000;
  const debit = await env.DB.prepare("UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ? AND banned = 0").bind(stake, user.id, stake).run();
  if (!debit.meta.changes) return fail("You don't have enough A$$ for that stake.");
  try {
    const ins = await env.DB.prepare("INSERT INTO bets (user_id, stake, odds, created_at) VALUES (?, ?, ?, ?)").bind(user.id, stake, odds, now).run();
    const betId = ins.meta.last_row_id;
    await env.DB.batch(rows.map(r => env.DB.prepare("INSERT INTO bet_legs (bet_id, selection_id, odds) VALUES (?, ?, ?)").bind(betId, r.id, r.odds)));
    return json({ ok: true, betId, odds, toWin: Math.round(stake * odds) });
  } catch (e) {
    await env.DB.prepare("UPDATE users SET balance = balance + ? WHERE id = ?").bind(stake, user.id).run();
    return fail("Couldn't save the bet, your stake was returned.", 500);
  }
}
