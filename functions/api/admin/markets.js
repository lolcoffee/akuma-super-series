import { json, fail, readJson } from "../../../lib/bets.js";
import { adminUser } from "../../../lib/admin.js";

// Publish a batch of lines: [{kind, series, title, lock_at, data, selections:[{side,label,odds}]}]
export async function onRequestPost({ request, env }) {
  let admin, body;
  try { admin = await adminUser(request, env); body = await readJson(request); } catch (e) { return fail(e.message); }
  if (!admin) return fail("Admins only.", 403);
  const list = Array.isArray(body.markets) ? body.markets : [];
  if (!list.length || list.length > 400) return fail("Nothing to publish.");
  const now = Date.now(); let made = 0;
  for (const m of list) {
    if (!["ml", "prop"].includes(m.kind) || !m.series || !m.title || !(m.lock_at > now)) return fail("Bad line: " + (m.title || "?"));
    const sels = (m.selections || []).filter(s => s.label && Number(s.odds) > 1.01);
    if (sels.length < 2) return fail("Each line needs two sides: " + m.title);
    const ins = await env.DB.prepare("INSERT INTO markets (kind, series, title, lock_at, data, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(m.kind, String(m.series), String(m.title), Math.floor(m.lock_at), JSON.stringify(m.data || {}), now).run();
    const id = ins.meta.last_row_id;
    await env.DB.batch(sels.map(s => env.DB.prepare("INSERT INTO selections (market_id, side, label, odds) VALUES (?, ?, ?, ?)")
      .bind(id, String(s.side), String(s.label), Math.round(Number(s.odds) * 1000) / 1000)));
    made++;
  }
  return json({ ok: true, made });
}
