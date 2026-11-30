# Akuma Super Series website

Source for https://akuma-super-series.pages.dev — the ASSDIC tournament site run by Akuma Esports.

- `site/` holds every file that gets published. Pushing to `main` deploys it to Cloudflare Pages automatically (see `.github/workflows/deploy.yml`).
- Schedule, standings, rosters and stats load live from the tabs of the tournament Google Sheet that are published to the web (Schedule, Swiss Stage, Roster Sheet, Raw Data, Player IDs). The published-sheet ID is set in `site/data.js`.
- New subs or alternate accounts: add a row to the **Player IDs** tab in the sheet; no code change needed.

## Betting (The ASS Book)

`/bets` lets people bet play-money ASSDollars on series moneylines, player props and parlays; `/bets-admin` is where lines are generated, published, edited and settled. The server side is Cloudflare Pages Functions (`functions/api/…`, shared code in `lib/`) with a D1 database. ASSDollars have no cash value: nothing can be bought, sold or cashed out.

One-time setup in the Cloudflare dashboard (Workers & Pages → akuma-super-series):

1. **Database:** Storage & Databases → D1 → Create database (any name, e.g. `assdic-bets`). Then in the Pages project: Settings → Bindings → Add → D1 database, variable name `DB`, pick that database. The tables create themselves on first use.
2. **Discord login:** at discord.com/developers/applications create an application. Under OAuth2 add the redirect `https://akuma-super-series.pages.dev/api/auth/callback` and copy the Client ID and Client Secret.
3. **Variables** (Pages project → Settings → Variables and Secrets, Production):
   - `DISCORD_CLIENT_ID`: the Client ID (plain text)
   - `DISCORD_CLIENT_SECRET`: the Client Secret (secret)
   - `SESSION_SECRET`: any long random string (secret)
   - `ADMIN_DISCORD_IDS`: your Discord user ID (Discord settings → Advanced → Developer Mode, then right-click your name → Copy User ID); comma-separate several
4. Re-run the "Deploy to Cloudflare Pages" GitHub Action (or push any commit) so the new bindings take effect.

Lines settle on their own: moneylines from the Schedule tab's Result column, props from Raw Data (the player's per-game average across the series). Settling runs at most once a minute when someone opens `/bets`, or on demand from the admin page.
