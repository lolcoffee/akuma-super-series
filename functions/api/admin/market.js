import { json, fail, readJson, settleBets } from "../../../lib/bets.js";
import { adminUser } from "../../../lib/admin.js";

// {id, action: "lock"|"open"|"void"|"delete"|"odds"|"result", odds:{selId:decimal}, results:{selId:"win"|"loss"|"void"}}
export async function onRequestPost({ request, env }) {
  let admin, b;
  try { admin = await adminUser(request, env); b = await readJson(request); } catch (e) { return fail(e.message); }
  if (!admin) return fail("Admins only.", 403);
  const m = await env.DB.prepare("SELECT * FROM markets WHERE id = ?").bind(Number(b.id)).first();
  if (!m) return fail("No such line.");
  const now = Date.now(), DB = env.DB;
  const { results: sels } = await DB.prepare("SELECT s.*, COUNT(b.id) AS bets FROM selections s LEFT JOIN bet_legs l ON l.selection_id = s.id LEFT JOIN bets b ON b.id = l.bet_id AND b.status <> 'cancelled' WHERE s.market_id = ? GROUP BY s.id").bind(m.id).all();
  switch (b.action) {
    case "lock": await DB.prepare("UPDATE markets SET status = 'locked' WHERE id = ? AND status = 'open'").bind(m.id).run(); break;
    case "open": await DB.prepare("UPDATE markets SET status = 'open' WHERE id = ? AND status = 'locked'").bind(m.id).run(); break;
    case "odds":
      await DB.batch(Object.entries(b.odds || {}).filter(([, o]) => Number(o) > 1.01)
        .map(([sid, o]) => DB.prepare("UPDATE selections SET odds = ? WHERE id = ? AND market_id = ?").bind(Math.round(Number(o) * 1000) / 1000, Number(sid), m.id)));
      break;
    case "delete":
      if (sels.some(s => s.bets > 0)) return fail("People have bet on this line: void it instead (stakes come back).");
      // Only cancelled bets point at it: keep them readable by marking the line deleted instead of removing it.
      await DB.prepare("UPDATE markets SET status = 'deleted' WHERE id = ?").bind(m.id).run();
      break;
    case "void":
    case "result": {
      const res = b.action === "void" ? Object.fromEntries(sels.map(s => [s.id, "void"])) : (b.results || {});
      if (!sels.every(s => ["win", "loss", "void"].includes(res[s.id]))) return fail("Give every side a result.");
      await DB.batch([...sels.map(s => DB.prepare("UPDATE selections SET result = ? WHERE id = ?").bind(res[s.id], s.id)),
        DB.prepare("UPDATE markets SET status = 'settled', settled_at = ? WHERE id = ?").bind(now, m.id)]);
      await settleBets(env);
      break;
    }
    default: return fail("Unknown action.");
  }
  return json({ ok: true });
}
