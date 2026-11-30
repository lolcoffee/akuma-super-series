import { json, fail, readJson, syncDiscordLinks } from "../../../lib/bets.js";
import { adminUser } from "../../../lib/admin.js";

// Link every not-yet-linked bettor whose Discord account is listed in the Player IDs tab.
export async function onRequestPost({ request, env }) {
  let admin;
  try { admin = await adminUser(request, env); await readJson(request); } catch (e) { return fail(e.message); }
  if (!admin) return fail("Admins only.", 403);
  const { results: users } = await env.DB.prepare("SELECT * FROM users WHERE player IS NULL").all();
  try {
    const linked = await syncDiscordLinks(env, users, { fresh: true });
    await env.DB.prepare("UPDATE users SET approved = 1 WHERE player IS NULL AND approved = 0").run(); // everyone else bets as a third party
    return json({ ok: true, linked });
  }
  catch (e) { return fail("Couldn't read the Player IDs tab: " + e.message, 500); }
}
