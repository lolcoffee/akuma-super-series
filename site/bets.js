// Client helpers shared by the betting page and its admin page.
const Bets = {
  async api(path, body) {
    const opt = body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    const res = await fetch(path, opt);
    let data = {}; try { data = await res.json(); } catch (e) {}
    if (!res.ok) throw new Error(data.error || "Something went wrong (" + res.status + ").");
    return data;
  },
  american(dec) {
    if (!(dec > 1)) return "–";
    return dec >= 2 ? "+" + Math.round((dec - 1) * 100) : "−" + Math.round(100 / (dec - 1));
  },
  fromAmerican(s) {
    const n = Number(String(s).replace(/[−–]/g, "-").replace(/[^\d.+-]/g, ""));
    if (!n || Math.abs(n) < 100) return null;
    return n > 0 ? 1 + n / 100 : 1 + 100 / -n;
  },
  // Round odds to the nearest 5 in American terms so lines look like a real book.
  tidy(dec) {
    let a = dec >= 2 ? (dec - 1) * 100 : -100 / (dec - 1);
    a = Math.round(a / 5) * 5;
    if (a > -100 && a < 100) a = a < 0 ? -100 : 100;
    return a > 0 ? 1 + a / 100 : 1 + 100 / -a;
  },
  money: n => Math.round(n).toLocaleString("en-US"),
  when(ms) {
    return new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  },
  until(ms, now = Date.now()) {
    let s = Math.max(0, Math.round((ms - now) / 1000));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  },
  // "DEC 6th 8PM EST", "NOV 29th 830PM EST", "NOV 22nd - 8PM EST" -> {lockAt (ms UTC), iso}
  parseSlot(text) {
    const m = String(text).match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s*-?\s*(\d{1,2})(?::?(\d{2}))?\s*(AM|PM)/i);
    if (!m) return null;
    const mon = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(m[1].toLowerCase());
    if (mon < 0) return null;
    const year = mon >= 6 ? 2026 : 2027; // season runs Nov 2026 – early 2027
    let hr = Number(m[3]) % 12; if (/pm/i.test(m[5])) hr += 12;
    const lockAt = Date.UTC(year, mon, Number(m[2]), hr + 5, Number(m[4] || 0)); // EST = UTC-5
    const iso = `${year}-${String(mon + 1).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`;
    return { lockAt, iso };
  },
};
