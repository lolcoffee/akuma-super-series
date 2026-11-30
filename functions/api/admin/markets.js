import { json, fail, readJson } from "../../../lib/bets.js";
import { adminUser } from "../../../lib/admin.js";

const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

// Publish a batch of lines: [{kind, series, title, lock_at, data, selections:[{side,label,odds}]}]
// Written as a few multi-row inserts: D1 limits a request's statement count and each statement to 100 bound values.
export async function onRequestPost({ request, env }) {
  let admin, body;
  try { admin = await adminUser(request, env); body = await readJson(request); } catch (e) { return fail(e.message); }
  if (!admin) return fail("Admins only.", 403);
  const list = Array.isArray(body.markets) ? body.markets : [];
  if (!list.length || list.length > 600) return fail("Nothing to publish.");
  const now = Date.now();
  const clean = [];
  for (const m of list) {
    if (!["ml", "prop"].includes(m.kind) || !m.series || !m.title || !(m.lock_at > now)) return fail("Bad line: " + (m.title || "?"));
    const sels = (m.selections || []).filter(s => s.label && Number(s.odds) > 1.01);
    if (sels.length < 2) return fail("Each line needs two sides: " + m.title);
    clean.push({ ...m, sels });
  }
  // 1) markets, 16 per insert (6 values each)
  const mParts = chunks(clean, 16);
  const mRes = await env.DB.batch(mParts.map(part => env.DB.prepare(
    `INSERT INTO markets (kind, series, title, lock_at, data, created_at) VALUES ${part.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")} RETURNING id`)
    .bind(...part.flatMap(m => [m.kind, String(m.series), String(m.title), Math.floor(m.lock_at), JSON.stringify(m.data || {}), now]))));
  const ids = mRes.flatMap(r => r.results.map(x => x.id).sort((a, b) => a - b));
  if (ids.length !== clean.length) return fail("Some lines didn't save. Check the Lines list before publishing again.", 500);
  // 2) their sides, 25 per insert (4 values each)
  const sRows = clean.flatMap((m, i) => m.sels.map(s => [ids[i], String(s.side), String(s.label), Math.round(Number(s.odds) * 1000) / 1000]));
  await env.DB.batch(chunks(sRows, 25).map(part => env.DB.prepare(
    `INSERT INTO selections (market_id, side, label, odds) VALUES ${part.map(() => "(?, ?, ?, ?)").join(", ")}`).bind(...part.flat())));
  return json({ ok: true, made: clean.length });
}
