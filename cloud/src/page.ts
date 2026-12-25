// The history page: latest cleaning first, then earlier ones. A cleaning has a
// map when the robot uploaded one; otherwise it is a card with time and
// length. Swedish, system fonts, light and dark mode, no external resources.

export interface RunRow {
  id: string;
  received_at: number;
  started_at: number | null;
  ended_at: number | null;
  coverage: number | null;
}

export interface SessionRow {
  ended_at: number;
  minutes: number;
}

export interface Entry {
  when: number;
  minutes: number | null;
  coverage: number | null;
  mapId: string | null;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const TZ = 'Europe/Stockholm';
const MERGE_WINDOW = 20 * 60_000;

/** Join maps and dock-based sessions into one list, newest first. */
export function mergeHistory(runs: RunRow[], sessions: SessionRow[]): Entry[] {
  const entries: Entry[] = runs.map((r) => ({
    when: r.ended_at ?? r.received_at,
    minutes: r.started_at && r.ended_at && r.ended_at > r.started_at ? Math.round((r.ended_at - r.started_at) / 60_000) : null,
    coverage: r.coverage,
    mapId: r.id,
  }));
  for (const s of sessions) {
    // A map and a session for the same cleaning become one entry.
    const match = entries.find((e) => e.mapId && Math.abs(e.when - s.ended_at) <= MERGE_WINDOW);
    if (match) {
      if (match.minutes == null) match.minutes = s.minutes;
    } else {
      entries.push({ when: s.ended_at, minutes: s.minutes, coverage: null, mapId: null });
    }
  }
  return entries.sort((a, b) => b.when - a.when);
}

function dayLabel(ms: number, now = Date.now()): string {
  const d = (t: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short' }).format(t);
  if (d(ms) === d(now)) return 'I dag';
  if (d(ms) === d(now - 86_400_000)) return 'I går';
  const s = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(ms);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const clock = (ms: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, timeStyle: 'short' }).format(ms);
const duration = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);

function details(e: Entry): string {
  const parts: string[] = [];
  if (e.minutes != null) parts.push(duration(e.minutes));
  if (e.coverage != null) parts.push(`${Math.round(e.coverage * 100)} % av golvet`);
  return parts.join(' · ');
}

function weekSummary(entries: Entry[], now = Date.now()): string {
  const week = entries.filter((e) => now - e.when < 7 * 86_400_000);
  if (!week.length) return '';
  const total = week.reduce((n, e) => n + (e.minutes ?? 0), 0);
  const count = week.length === 1 ? '1 städning' : `${week.length} städningar`;
  return `Senaste 7 dagarna: ${count}${total ? ` · ${duration(total)}` : ''}`;
}

const img = (e: Entry, cls = '') => `<img${cls ? ` class="${cls}"` : ''} loading="lazy" src="/runs/${encodeURIComponent(e.mapId!)}.png" alt="Karta">`;

// Without a map: the time and length are already in the text, so just the icon.
function placeholder(big: boolean): string {
  return `<div class="ph${big ? ' big' : ''}"><img src="/icon.svg" alt="">${big ? '<span>Ingen karta för den här städningen</span>' : ''}</div>`;
}

export function renderPage(entries: Entry[]): string {
  const [latest, ...older] = entries;
  const summary = weekSummary(entries);
  const body = latest
    ? `
    ${summary ? `<p class="summary">${esc(summary)}</p>` : ''}
    <section class="hero">
      <p class="eyebrow">Senaste städningen</p>
      <h2>${esc(dayLabel(latest.when))} ${esc(clock(latest.when))}</h2>
      <p class="meta">${esc(details(latest))}</p>
      ${latest.mapId
        ? `<a href="/runs/${encodeURIComponent(latest.mapId)}.png">${img(latest)}</a>
      <ul class="legend"><li><i class="c"></i>Städat</li><li><i class="f"></i>Inte städat</li><li><i class="d"></i>Laddstation</li></ul>`
        : placeholder(true)}
    </section>
    ${older.length ? `<h3>Tidigare</h3><div class="grid">${older
      .map((e) => `<${e.mapId ? `a href="/runs/${encodeURIComponent(e.mapId)}.png"` : 'div'} class="tile">
          ${e.mapId ? img(e) : placeholder(false)}
          <span><b>${esc(dayLabel(e.when))}</b> ${esc(clock(e.when))}</span>
          <small>${esc(details(e))}</small></${e.mapId ? 'a' : 'div'}>`)
      .join('')}</div>` : ''}`
    : `<section class="empty"><h2>Inga städningar än</h2><p>Här syns varje städning, med karta när roboten skickar en.</p></section>`;

  return `<!doctype html>
<html lang="sv"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Dammsugaren">
<link rel="apple-touch-icon" href="/icon.svg">
<link rel="icon" href="/icon.svg">
<title>Dammsugaren</title>
<style>
:root{--bg:#f5f5f7;--card:#fff;--text:#1d1d1f;--sub:#6e6e73;--line:#d2d2d7;--soft:#eef5ff}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#f5f5f7;--sub:#98989d;--line:#38383a;--soft:#0f2236}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:17px/1.4 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:880px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 28px) 20px 48px}
h1{font-size:34px;font-weight:700;letter-spacing:-.02em;margin:0 0 6px}
h2{font-size:28px;font-weight:700;letter-spacing:-.015em;margin:2px 0 4px}
h3{font-size:22px;font-weight:600;margin:36px 0 12px}
.summary{margin:0 0 18px;color:var(--sub)}
.eyebrow{margin:0;color:var(--sub);font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.04em}
.meta{margin:0 0 16px;color:var(--sub)}
.hero,.empty{background:var(--card);border-radius:22px;padding:22px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.hero>a>img{display:block;width:100%;height:auto}
.legend{display:flex;gap:18px;list-style:none;padding:0;margin:14px 0 0;color:var(--sub);font-size:14px}
.legend i{display:inline-block;width:11px;height:11px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.c{background:#c6e0ff}.f{background:#f2f2f7;border:1px solid var(--line)}.d{background:#ff9f0a;border-radius:50%!important}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px}
.tile{display:block;background:var(--card);border-radius:16px;padding:10px;color:inherit;text-decoration:none}
.tile>img{width:100%;aspect-ratio:4/3;object-fit:contain}
.tile span{display:block;margin-top:8px;font-size:15px}.tile small{color:var(--sub);font-size:13px}
.ph{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;aspect-ratio:4/3;background:var(--soft);border-radius:10px;color:#0a84ff;font-weight:600}
.ph img{width:44px;height:44px;border-radius:11px}
.ph.big{aspect-ratio:auto;padding:30px 0;border-radius:14px;font-size:15px;font-weight:500;color:var(--sub)}.ph.big img{width:64px;height:64px;border-radius:15px}
.empty{text-align:center;padding:48px 22px}.empty p{color:var(--sub);margin:6px 0 0}
</style></head>
<body><main><h1>Dammsugaren</h1>${body}</main></body></html>`;
}

export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180"><rect width="180" height="180" rx="40" fill="#0a84ff"/><circle cx="90" cy="92" r="52" fill="#fff"/><circle cx="90" cy="92" r="40" fill="#e8f2ff"/><rect x="74" y="56" width="32" height="10" rx="5" fill="#0a84ff"/><circle cx="90" cy="100" r="9" fill="#0a84ff"/></svg>`;
