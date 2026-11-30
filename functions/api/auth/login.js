import { setCookie, fail } from "../../../lib/bets.js";

export async function onRequestGet({ request, env }) {
  if (!env.DISCORD_CLIENT_ID) return fail("Discord login isn't set up yet.", 503);
  const state = crypto.randomUUID();
  const redirect = new URL("/api/auth/callback", request.url).toString();
  const url = new URL("https://discord.com/oauth2/authorize");
  url.search = new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, response_type: "code", scope: "identify", redirect_uri: redirect, state });
  return new Response(null, { status: 302, headers: { location: url.toString(), "set-cookie": setCookie("assd_st", state, 600) } });
}
