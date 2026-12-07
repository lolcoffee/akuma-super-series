// Shared server code for the A$$ betting pages (Cloudflare Pages Functions + D1).
// Bindings / variables set in the Cloudflare Pages project settings:
//   DB                    D1 database binding
//   DISCORD_CLIENT_ID     Discord application client id (plain variable)
//   DISCORD_CLIENT_SECRET Discord application client secret (secret)
//   SESSION_SECRET        any long random string (secret), signs login cookies
//   ADMIN_DISCORD_IDS     comma-separated Discord user ids allowed on /bets-admin

export const SHEET_PUB_ID = "2PACX-1vQYp0osBu0bMsBKIpbUVLVlbbTSKy5GRiHFlED6KvbENpPpRaPjgj5kat4A21z-mXM2Mp0QgoUCh1ES";
export const GID = { schedule: "404955022", raw: "1566885465", players: "1916511139" };
export const START_BALANCE = 1000;
export const ALLOWANCE = 200;
export const MAX_LEGS = 8;
export const MAX_PER_SERIES = 3; // parlay legs allowed from one series (props: one per player)

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}
export const fail = (msg, status = 400) => json({ error: msg }, status);

// ---------- sheet ----------
export function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
export async function sheetTab(name) {
  const url = `https://docs.google.com/spreadsheets/d/e/${SHEET_PUB_ID}/pub?gid=${GID[name]}&single=true&output=csv&t=${Date.now()}`;
  const res = await fetch(url, { cf: { cacheTtl: 0 } });
  if (!res.ok) throw new Error("sheet " + name + " HTTP " + res.status);
  return parseCSV(await res.text());
}
const cellAt = (rows, r, c) => ((rows[r] || [])[c] || "").trim();
const norm = s => String(s || "").trim().toLowerCase();

// ---------- sessions ----------
const enc = new TextEncoder();
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(msg)));
}
export function getCookie(request, name) {
  const m = (request.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}
export const setCookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export async function makeSession(env, uid) {
  const body = `${uid}.${Date.now() + 30 * 864e5}`;
  return body + "." + await hmac(env.SESSION_SECRET, body);
}
export async function sessionUid(request, env) {
  const v = getCookie(request, "assd_s");
  if (!v || !env.SESSION_SECRET) return null;
  const i = v.lastIndexOf("."); if (i < 0) return null;
  const body = v.slice(0, i), sig = v.slice(i + 1);
  if (await hmac(env.SESSION_SECRET, body) !== sig) return null;
  const [uid, exp] = body.split(".");
  return Number(exp) > Date.now() ? uid : null;
}
export async function currentUser(request, env) {
  const uid = await sessionUid(request, env);
  if (!uid) return null;
  const get = () => env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(uid).first();
  let user = await get();
  // Not linked yet: check the Player IDs tab's Discord column. Listed players get linked to their Riot ID;
  // anyone not listed is a third party and is approved to bet. (If the sheet can't be read, nothing changes.)
  if (user && !user.player) {
    try {
      if (await syncDiscordLinks(env, [user])) user = await get();
      else if (!user.approved) { await env.DB.prepare("UPDATE users SET approved = 1 WHERE id = ? AND player IS NULL").bind(uid).run(); user = await get(); }
    } catch (e) { /* sheet hiccup: try again next time */ }
  }
  return user;
}
export const isAdmin = (env, uid) => !!uid && String(env.ADMIN_DISCORD_IDS || "").split(/[\s,]+/).filter(Boolean).includes(uid);

// POSTs must be JSON from this site (stops other sites submitting forms as a logged-in user).
export async function readJson(request) {
  if (request.method !== "POST") throw new Error("POST only");
  if (!(request.headers.get("content-type") || "").includes("application/json")) throw new Error("JSON only");
  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) throw new Error("Bad origin");
  return await request.json();
}

// ---------- schema ----------
export async function ensureSchema(env) {
  if (!env.DB) throw new Error("The betting database isn't connected yet (D1 binding named DB).");
  if (globalThis.__assdSchema) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT, balance INTEGER NOT NULL,
      player TEXT, player_team TEXT, banned INTEGER NOT NULL DEFAULT 0, allowance_week TEXT, created_at INTEGER NOT NULL)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS markets (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, series TEXT NOT NULL,
      title TEXT NOT NULL, lock_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open', data TEXT NOT NULL, created_at INTEGER NOT NULL, settled_at INTEGER)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS selections (id INTEGER PRIMARY KEY AUTOINCREMENT, market_id INTEGER NOT NULL, side TEXT NOT NULL,
      label TEXT NOT NULL, odds REAL NOT NULL, result TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS bets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, stake INTEGER NOT NULL,
      odds REAL NOT NULL, status TEXT NOT NULL DEFAULT 'open', payout INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, settled_at INTEGER)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS bet_legs (bet_id INTEGER NOT NULL, selection_id INTEGER NOT NULL, odds REAL NOT NULL, PRIMARY KEY (bet_id, selection_id))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS sel_market ON selections(market_id)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS bets_user ON bets(user_id, status)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS legs_sel ON bet_legs(selection_id)`),
  ]);
  // Added later: bettors need an admin to approve them (by linking their IGN, or as a spectator) before they can bet.
  try { await env.DB.prepare("ALTER TABLE users ADD COLUMN approved INTEGER NOT NULL DEFAULT 0").run(); } catch (e) { /* already there */ }
  try { await env.DB.prepare("ALTER TABLE users ADD COLUMN username TEXT").run(); } catch (e) { /* already there */ }
  await env.DB.prepare("UPDATE users SET approved = 1 WHERE player IS NOT NULL AND approved = 0").run();
  globalThis.__assdSchema = true;
}

// Week key for the allowance: weeks start Monday 00:00 Eastern (UTC-5).
export function weekKey(ms = Date.now()) {
  const d = new Date(ms - 5 * 3600e3);
  const day = (d.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

// ---------- settlement ----------
// Moneylines settle from the Schedule tab's Result column ("2-1  Team name").
// Player props settle from Raw Data: the player's per-game average across the series' games.
function scheduleResults(sched) {
  const out = [];
  for (let r = 0; r < sched.length; r++) {
    const a = cellAt(sched, r, 3), b = cellAt(sched, r, 4), res = cellAt(sched, r, 5);
    if (!a || !b || !res || a === "Team") continue;
    const m = res.match(/^(\d+)\s*-\s*(\d+)\s+(.+)$/);
    if (!m) continue;
    out.push({ date: cellAt(sched, r, 2), a: norm(a), b: norm(b), winner: norm(m[3]), games: Number(m[1]) + Number(m[2]) });
  }
  return out;
}
function findResult(results, d) {
  const A = norm(d.a.name), B = norm(d.b.name);
  const pair = results.filter(x => (x.a === A && x.b === B) || (x.a === B && x.b === A));
  // Same date text as when the line went up; if the time was edited since, fall back to the only result for that pair.
  return pair.find(x => norm(x.date) === norm(d.date)) || (pair.length === 1 ? pair[0] : null);
}
const STAT_COL = { k: 8, d: 9, a: 10, cs: 21, vs: 16 };
function propValue(raw, d) {
  const names = new Set((d.aliases || [d.player]).map(norm));
  const team = norm(d.team), opp = norm(d.opp);
  const byMatch = {};
  for (let r = 1; r < raw.length; r++) {
    const row = raw[r];
    if ((row[0] || "").trim() !== d.iso) continue;
    const mid = (row[45] || "").trim();
    (byMatch[mid] || (byMatch[mid] = [])).push(row);
  }
  let total = 0, n = 0, games = 0;
  for (const rows of Object.values(byMatch)) {
    if (!rows.some(x => norm(x[1]) === opp)) continue;
    if (rows.some(x => norm(x[1]) === team)) games++;
    const mine = rows.find(x => names.has(norm(x[2])) && norm(x[1]) === team) || rows.find(x => names.has(norm(x[2])));
    if (!mine) continue;
    total += Number(String(mine[STAT_COL[d.stat]]).replace(/,/g, "")) || 0; n++;
  }
  return { n, games, avg: n ? total / n : null };
}

// D1 caps bound values at 100 per statement and statements per request, so settling writes in bulk.
// Only integer ids and fixed words are written inline; everything else is bound.
const chunks = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
const RESULT_WORDS = new Set(["win", "loss", "void"]);

// Takes a named lock in the meta table; returns false if someone else holds it.
async function takeLock(env, key, now, staleMs) {
  await env.DB.prepare("INSERT OR IGNORE INTO meta (k, v) VALUES (?, '0')").bind(key).run();
  const r = await env.DB.prepare("UPDATE meta SET v = ? WHERE k = ? AND CAST(v AS INTEGER) < ?").bind(String(now), key, now - staleMs).run();
  return r.meta.changes > 0;
}
const releaseLock = (env, key) => env.DB.prepare("UPDATE meta SET v = '0' WHERE k = ?").bind(key).run();

export async function settle(env, { force = false } = {}) {
  const now = Date.now();
  // last_settle doubles as the lock: at most one run a minute (every 5 s when forced from the admin page).
  if (!await takeLock(env, "last_settle", now, force ? 5e3 : 60e3)) return { skipped: true };
  const { results: due } = await env.DB.prepare("SELECT * FROM markets WHERE status IN ('open','locked') AND lock_at < ?").bind(now).all();
  let settledMarkets = 0;
  if (due.length) {
    const { results: dueSels } = await env.DB.prepare(
      "SELECT s.* FROM selections s JOIN markets m ON m.id = s.market_id WHERE m.status IN ('open','locked') AND m.lock_at < ?").bind(now).all();
    const selsBy = {};
    for (const x of dueSels) (selsBy[x.market_id] || (selsBy[x.market_id] = [])).push(x);
    const [sched, raw] = await Promise.all([sheetTab("schedule"), due.some(m => m.kind === "prop") ? sheetTab("raw") : Promise.resolve([])]);
    const results = scheduleResults(sched);
    const selResult = {}, doneIds = [], newData = [];
    for (const m of due) {
      const d = JSON.parse(m.data), sels = selsBy[m.id] || [];
      const res = findResult(results, d);
      if (!res) continue;
      const outcome = {};
      if (m.kind === "ml") {
        const winA = res.winner === norm(d.a.name);
        for (const x of sels) outcome[x.id] = (x.side === "a") === winA ? "win" : "loss";
      } else if (m.kind === "prop") {
        const v = propValue(raw, d);
        if (v.n !== res.games) {
          // Every game of the series is in Raw Data but the player sat out some or all of it: void (stakes back).
          // Otherwise the stats aren't in yet; after a week the line is voided anyway.
          if (v.games === res.games || now - m.lock_at > 7 * 864e5) { for (const x of sels) outcome[x.id] = "void"; }
          else continue;
        } else {
          const over = v.avg > d.line, under = v.avg < d.line;
          for (const x of sels) outcome[x.id] = x.side === "over" ? (over ? "win" : under ? "loss" : "void") : (under ? "win" : over ? "loss" : "void");
          d.actual = Math.round(v.avg * 100) / 100;
          newData.push([m.id, JSON.stringify(d)]);
        }
      } else continue;
      Object.assign(selResult, outcome);
      doneIds.push(m.id);
    }
    const stmts = [];
    for (const part of chunks(Object.entries(selResult), 300)) {
      const cases = part.map(([id, r]) => `WHEN ${Number(id)} THEN '${RESULT_WORDS.has(r) ? r : "void"}'`).join(" ");
      stmts.push(env.DB.prepare(`UPDATE selections SET result = CASE id ${cases} END WHERE id IN (${part.map(([id]) => Number(id)).join(",")})`));
    }
    for (const part of chunks(doneIds, 300))
      stmts.push(env.DB.prepare(`UPDATE markets SET status = 'settled', settled_at = ? WHERE id IN (${part.map(Number).join(",")})`).bind(now));
    for (const part of chunks(newData, 90))
      stmts.push(env.DB.prepare(`UPDATE markets SET data = CASE id ${part.map(([id]) => `WHEN ${Number(id)} THEN ?`).join(" ")} END WHERE id IN (${part.map(([id]) => Number(id)).join(",")})`)
        .bind(...part.map(([, j]) => j)));
    if (stmts.length) await env.DB.batch(stmts);
    settledMarkets = doneIds.length;
  }
  const settledBets = await settleBets(env);
  return { settledMarkets, settledBets };
}

// Pays out every open bet whose legs are all decided (or any leg lost).
export async function settleBets(env) {
  const now = Date.now();
  if (!await takeLock(env, "bet_lock", now, 30e3)) return 0;
  try {
    const { results: rows } = await env.DB.prepare(
      `SELECT b.id, b.user_id, b.stake, l.odds AS leg_odds, s.result FROM bets b
       JOIN bet_legs l ON l.bet_id = b.id JOIN selections s ON s.id = l.selection_id WHERE b.status = 'open'`).all();
    const bets = {};
    for (const r of rows) (bets[r.id] || (bets[r.id] = { id: r.id, user: r.user_id, stake: r.stake, legs: [] })).legs.push(r);
    const done = [], credit = {};
    for (const b of Object.values(bets)) {
      let status = null, payout = 0;
      if (b.legs.some(l => l.result === "loss")) status = "lost";
      else if (b.legs.every(l => l.result)) {
        const live = b.legs.filter(l => l.result === "win");
        if (!live.length) { status = "void"; payout = b.stake; }
        else { status = "won"; payout = Math.round(b.stake * live.reduce((p, l) => p * l.leg_odds, 1)); }
      }
      if (!status) continue;
      done.push([Number(b.id), status, Math.max(0, Math.round(payout))]);
      if (payout) credit[b.user] = (credit[b.user] || 0) + payout;
    }
    const stmts = [];
    for (const part of chunks(done, 200)) {
      const ids = part.map(([id]) => id).join(",");
      stmts.push(env.DB.prepare(`UPDATE bets SET status = CASE id ${part.map(([id, st]) => `WHEN ${id} THEN '${st}'`).join(" ")} END,
        payout = CASE id ${part.map(([id, , p]) => `WHEN ${id} THEN ${p}`).join(" ")} END, settled_at = ? WHERE id IN (${ids}) AND status = 'open'`).bind(now));
    }
    const users = Object.entries(credit);
    for (const part of chunks(users, 45))
      stmts.push(env.DB.prepare(`UPDATE users SET balance = balance + CASE id ${part.map(([, amt]) => `WHEN ? THEN ${Math.round(amt)}`).join(" ")} END WHERE id IN (${part.map(() => "?").join(",")})`)
        .bind(...part.map(([u]) => u), ...part.map(([u]) => u)));
    if (stmts.length) await env.DB.batch(stmts);
    return done.length;
  } finally { await releaseLock(env, "bet_lock"); }
}

// Rules for a player betting on their own games: only their own team to win, nothing else in that series.
// myTeam: the team code the bettor plays for in this series (null if they aren't in it).
export function ownSeriesBlocked(myTeam, market, selection) {
  if (!myTeam) return false;
  if (market.kind !== "ml") return true;
  const d = JSON.parse(market.data);
  const side = selection.side === "a" ? d.a : d.b;
  return norm(side.code) !== norm(myTeam);
}

// Which series (by key) a linked player is playing in, and for which team. Uses the props generated for
// their lineup (always the up-to-date team code), falling back to the team saved on their account.
export async function myTeamsBySeries(env, user, seriesKeys) {
  const out = {};
  if (!user.player || !seriesKeys.length) return out;
  const me = norm(user.player);
  const { results } = await env.DB.prepare(`SELECT series, kind, data FROM markets WHERE series IN (${seriesKeys.map(() => "?").join(",")})`).bind(...seriesKeys).all();
  for (const m of results) {
    const d = JSON.parse(m.data);
    if (m.kind === "prop" && (norm(d.player) === me || (d.aliases || []).map(norm).includes(me))) out[m.series] = d.team;
  }
  if (user.player_team) for (const m of results) {
    if (out[m.series]) continue;
    const d = JSON.parse(m.data);
    if ([d.a?.code, d.b?.code].map(norm).includes(norm(user.player_team))) out[m.series] = user.player_team;
  }
  return out;
}

// ---------- Discord -> player links from the sheet ----------
// The Player IDs tab can have a "Discord" column holding each player's Discord username (or user ID).
// A bettor whose Discord account appears there is linked to that Riot ID and approved automatically.
export async function sheetDiscordLinks() {
  const rows = await sheetTab("players");
  const head = (rows[0] || []).map(norm);
  const dc = head.findIndex(h => h === "discord" || h.startsWith("discord"));
  const team = head.indexOf("team");
  if (dc < 0) return [];
  const out = [];
  for (let r = 1; r < rows.length; r++) {
    const riot = cellAt(rows, r, 0), disc = norm(cellAt(rows, r, dc)).replace(/^@/, "");
    if (riot && disc) out.push({ riot, discord: disc, team: team >= 0 ? cellAt(rows, r, team) : "" });
  }
  return out;
}
export function linkFor(links, user) {
  const keys = [norm(user.username), norm(user.id)].filter(Boolean);
  return links.find(l => keys.includes(l.discord)) || null;
}
// The sheet is re-read at most every 2 minutes per server instance.
async function cachedLinks(fresh) {
  const c = globalThis.__assdLinks;
  if (!fresh && c && Date.now() - c.at < 120e3) return c.links;
  const links = await sheetDiscordLinks();
  globalThis.__assdLinks = { at: Date.now(), links };
  return links;
}
// Links any not-yet-linked bettors who appear in the sheet. Returns how many were linked.
export async function syncDiscordLinks(env, users, { fresh = false } = {}) {
  const links = await cachedLinks(fresh);
  if (!links.length) return 0;
  const st = [];
  for (const u of users) {
    if (u.player) continue;
    const l = linkFor(links, u);
    if (l) st.push(env.DB.prepare("UPDATE users SET player = ?, player_team = ?, approved = 1 WHERE id = ? AND player IS NULL").bind(l.riot, l.team || null, u.id));
  }
  if (st.length) await env.DB.batch(st);
  return st.length;
}

// A bettor's slips, newest first, cancelled ones left out. Used for "My bets" and the leaderboard drop-downs.
export async function betsFor(env, uid, limit = 60) {
  const { results: rows } = await env.DB.prepare(
    `SELECT b.id, b.stake, b.odds, b.status, b.payout, b.created_at, s.label, s.result, l.odds AS leg_odds, m.title, m.status AS m_status, m.lock_at
     FROM bets b JOIN bet_legs l ON l.bet_id = b.id JOIN selections s ON s.id = l.selection_id JOIN markets m ON m.id = s.market_id
     WHERE b.user_id = ? AND b.status <> 'cancelled' ORDER BY b.id DESC LIMIT 400`).bind(uid).all();
  const by = {}, now = Date.now();
  for (const r of rows) {
    const b = by[r.id] || (by[r.id] = { id: r.id, stake: r.stake, odds: r.odds, status: r.status, payout: r.payout, created: r.created_at, legs: [] });
    b.legs.push({ title: r.title, label: r.label, odds: r.leg_odds, result: r.result, open: r.m_status === "open" && r.lock_at > now && !r.result });
  }
  return Object.values(by).sort((a, b) => b.id - a.id).slice(0, limit);
}
