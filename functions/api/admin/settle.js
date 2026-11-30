import { json, fail, readJson, settle } from "../../../lib/bets.js";
import { adminUser } from "../../../lib/admin.js";

export async function onRequestPost({ request, env }) {
  let admin;
  try { admin = await adminUser(request, env); await readJson(request); } catch (e) { return fail(e.message); }
  if (!admin) return fail("Admins only.", 403);
  try { return json({ ok: true, ...(await settle(env, { force: true })) }); } catch (e) { return fail("Settling failed: " + e.message, 500); }
}
