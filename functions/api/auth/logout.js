import { setCookie, json, readJson } from "../../../lib/bets.js";

export async function onRequestPost({ request }) {
  try { await readJson(request); } catch (e) { return json({ error: e.message }, 400); }
  return json({ ok: true }, 200, { "set-cookie": setCookie("assd_s", "", 0) });
}
