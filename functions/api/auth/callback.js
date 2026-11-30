import { ensureSchema, getCookie, setCookie, makeSession, syncDiscordLinks, START_BALANCE } from "../../../lib/bets.js";

const back = (msg) => new Response(null, { status: 302, headers: { location: "/bets" + (msg ? "?err=" + encodeURIComponent(msg) : "") } });

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  const code = u.searchParams.get("code"), state = u.searchParams.get("state");
  if (!code || !state || state !== getCookie(request, "assd_st")) return back("Login expired, try again.");
  const redirect = new URL("/api/auth/callback", request.url).toString();
  const tok = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, grant_type: "authorization_code", code, redirect_uri: redirect }),
  });
  if (!tok.ok) return back("Discord login failed.");
  const { access_token } = await tok.json();
  const me = await fetch("https://discord.com/api/users/@me", { headers: { authorization: "Bearer " + access_token } });
  if (!me.ok) return back("Discord login failed.");
  const d = await me.json();
  await ensureSchema(env);
  const name = d.global_name || d.username;
  const avatar = d.avatar ? `https://cdn.discordapp.com/avatars/${d.id}/${d.avatar}.png?size=64` : null;
  await env.DB.prepare(`INSERT INTO users (id, name, username, avatar, balance, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, username = excluded.username, avatar = excluded.avatar`).bind(d.id, name, d.username, avatar, START_BALANCE, Date.now()).run();
  // Auto-link to their Riot ID if the Player IDs tab lists this Discord account.
  try { const u = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(d.id).first(); await syncDiscordLinks(env, [u], { fresh: true }); } catch (e) { /* sheet hiccup: admin can link by hand */ }
  const headers = new Headers({ location: "/bets" });
  headers.append("set-cookie", setCookie("assd_s", await makeSession(env, d.id), 30 * 86400));
  headers.append("set-cookie", setCookie("assd_st", "", 0));
  return new Response(null, { status: 302, headers });
}
