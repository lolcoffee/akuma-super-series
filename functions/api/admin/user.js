import { json, fail, readJson } from "../../../lib/bets.js";
import { adminUser } from "../../../lib/admin.js";

// {id, player?, playerTeam?, grant?, banned?}
export async function onRequestPost({ request, env }) {
  let admin, b;
  try { admin = await adminUser(request, env); b = await readJson(request); } catch (e) { return fail(e.message); }
  if (!admin) return fail("Admins only.", 403);
  const u = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(String(b.id)).first();
  if (!u) return fail("No such user.");
  const st = [];
  // player: a Riot ID links them to that player and approves them; "__spectator__" approves a third party (not playing); empty un-approves.
  if ("player" in b) {
    const spec = b.player === "__spectator__", pl = spec ? null : (b.player || null);
    st.push(env.DB.prepare("UPDATE users SET player = ?, player_team = ?, approved = ? WHERE id = ?")
      .bind(pl, pl ? (b.playerTeam || null) : null, spec || pl ? 1 : 0, u.id));
  }
  if (Number.isInteger(b.grant) && b.grant !== 0) st.push(env.DB.prepare("UPDATE users SET balance = MAX(0, balance + ?) WHERE id = ?").bind(b.grant, u.id));
  if ("banned" in b) st.push(env.DB.prepare("UPDATE users SET banned = ? WHERE id = ?").bind(b.banned ? 1 : 0, u.id));
  if (st.length) await env.DB.batch(st);
  return json({ ok: true });
}
