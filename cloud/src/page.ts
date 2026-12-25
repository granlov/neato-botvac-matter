import type { ItemState } from './maintenance';

// Pages: the history (week chart, latest cleaning, list) and one cleaning in
// full. Swedish, iOS-style, light and dark mode, no external resources. Maps
// are drawn in the browser by /app.js from the robot's own map images.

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
const DAY = 86_400_000;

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

const dayKey = (t: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short' }).format(t);

function dayLabel(ms: number, now = Date.now()): string {
  if (dayKey(ms) === dayKey(now)) return 'I dag';
  if (dayKey(ms) === dayKey(now - DAY)) return 'I går';
  if (now - ms < 6 * DAY) {
    const s = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'long' }).format(ms);
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, day: 'numeric', month: 'long' }).format(ms);
}

const clock = (ms: number) => new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, timeStyle: 'short' }).format(ms);
const duration = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
const pct = (c: number) => `${Math.round(c * 100)} %`;

function subtitle(e: Entry): string {
  const parts: string[] = [];
  if (e.minutes != null) parts.push(duration(e.minutes));
  if (e.coverage != null) parts.push(`${pct(e.coverage)} av golvet`);
  return parts.join(' · ') || 'Städade';
}

function weekChart(entries: Entry[], now = Date.now()): string {
  const days: Array<{ key: string; label: string; minutes: number; today: boolean }> = [];
  for (let i = 6; i >= 0; i--) {
    const t = now - i * DAY;
    const wd = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'narrow' }).format(t);
    days.push({ key: dayKey(t), label: wd.toUpperCase(), minutes: 0, today: i === 0 });
  }
  let count = 0;
  for (const e of entries) {
    const d = days.find((x) => x.key === dayKey(e.when));
    if (!d) continue;
    d.minutes += e.minutes ?? 20;
    count++;
  }
  const total = days.reduce((n, d) => n + d.minutes, 0);
  const max = Math.max(60, ...days.map((d) => d.minutes));
  const bars = days.map((d) => {
    const h = d.minutes ? Math.max(8, Math.round((d.minutes / max) * 100)) : 0;
    return `<div class="day${d.today ? ' today' : ''}"><div class="track"><div class="bar" style="height:${h}%"></div></div><span>${esc(d.label)}</span></div>`;
  }).join('');
  return `<section class="card week">
    <div class="week-head"><div><p class="label">Senaste 7 dagarna</p><p class="big">${count ? esc(duration(total)) : 'Inga städningar'}</p></div>
    <p class="count">${count === 1 ? '1 städning' : count ? `${count} städningar` : ''}</p></div>
    <div class="bars">${bars}</div>
  </section>`;
}

const mapCanvas = (id: string, cls = 'map') =>
  cls === 'mini'
    ? `<canvas class="mini" data-run="${esc(id)}" data-fit="cover" data-fixed-height="1" data-dock="off" aria-hidden="true"></canvas>`
    : `<canvas class="map" data-run="${esc(id)}" aria-label="Karta"></canvas>`;

function stats(e: Entry): string {
  const items: Array<[string, string]> = [];
  items.push([e.minutes != null ? duration(e.minutes) : '–', 'Tid']);
  items.push([e.coverage != null ? pct(e.coverage) : '–', 'Golv']);
  items.push([clock(e.when), dayLabel(e.when)]);
  return `<div class="stats">${items.map(([v, l]) => `<div><p class="value">${esc(v)}</p><p class="label">${esc(l)}</p></div>`).join('')}</div>`;
}

const LEGEND = `<ul class="legend"><li><i class="k-clean"></i>Städat</li><li><i class="k-floor"></i>Inte städat</li><li><i class="k-dock"></i>Laddstation</li></ul>`;

const GLYPH = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9.5 8.2h5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="13.2" r="1.6" fill="currentColor"/></svg>`;

const STYLE = `
:root{color-scheme:light dark;--bg:#f2f2f7;--card:#fff;--text:#000;--sub:#8a8a8e;--sep:rgba(60,60,67,.18);--accent:#0a84ff;--track:#eeeef3;
--map-floor:242,242,247;--map-clean:199,224,255;--map-wall:99,99,102;--map-obst:220,220,226;--map-dock:255,159,10;--map-ring:255,255,255}
@media (prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#fff;--sub:#8d8d93;--sep:rgba(84,84,88,.5);--track:#2c2c2e;
--map-floor:44,44,46;--map-clean:28,78,138;--map-wall:174,174,178;--map-obst:72,72,74;--map-dock:255,159,10;--map-ring:28,28,30}}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--text);font:17px/1.35 -apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:640px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 20px) 16px calc(env(safe-area-inset-bottom) + 40px)}
a{color:inherit;text-decoration:none}
h1{font-size:34px;font-weight:700;letter-spacing:.01em;margin:8px 4px 18px}
h2{font-size:22px;font-weight:700;margin:30px 4px 10px}
.card{background:var(--card);border-radius:20px;padding:18px}
.label{font-size:13px;color:var(--sub)}
.big{font-size:28px;font-weight:700;letter-spacing:.01em;margin-top:2px}
.week-head{display:flex;justify-content:space-between;align-items:flex-end}
.count{font-size:15px;color:var(--sub)}
.bars{display:flex;gap:10px;margin-top:16px}
.day{flex:1;display:flex;flex-direction:column;align-items:center;gap:6px}
.track{width:100%;max-width:16px;height:76px;background:var(--track);border-radius:8px;display:flex;align-items:flex-end;overflow:hidden}
.bar{width:100%;background:var(--accent);border-radius:8px}
.day span{font-size:12px;color:var(--sub);font-weight:500}.day.today span{color:var(--text);font-weight:700}
.latest{margin-top:14px;display:block}
.eyebrow{font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.03em;color:var(--sub)}
.map{display:block;width:100%;margin:14px 0 4px;opacity:0;transition:opacity .25s}
.map.ready{opacity:1}
.nomap{display:flex;align-items:center;gap:10px;margin:14px 0 4px;padding:14px;border-radius:14px;background:var(--track);color:var(--sub);font-size:15px}
.nomap svg{width:22px;height:22px}
.stats{display:grid;grid-template-columns:repeat(3,1fr);margin-top:12px;border-top:.5px solid var(--sep);padding-top:12px}
.stats>div+div{border-left:.5px solid var(--sep);padding-left:12px}
.value{font-size:20px;font-weight:600;font-variant-numeric:tabular-nums}
.stats .label{margin-top:1px}
.legend{display:flex;gap:16px;list-style:none;margin-top:12px;font-size:13px;color:var(--sub)}
.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}
.k-clean{background:rgb(var(--map-clean))}.k-floor{background:rgb(var(--map-floor));box-shadow:inset 0 0 0 .5px var(--sep)}.k-dock{background:rgb(var(--map-dock));border-radius:50%!important}
.list{background:var(--card);border-radius:20px;overflow:hidden}
.row{display:flex;align-items:center;gap:12px;padding:10px 14px;min-height:64px;position:relative}
.row+.row::before{content:"";position:absolute;top:0;left:72px;right:0;border-top:.5px solid var(--sep)}
.thumb{width:46px;height:46px;border-radius:11px;background:var(--track);flex:none;display:flex;align-items:center;justify-content:center;color:var(--sub);overflow:hidden}
.thumb svg{width:22px;height:22px}
.thumb canvas{width:46px;height:46px;display:block}
.row .t{flex:1;min-width:0}
.row .t p:first-child{font-size:17px}
.row .t p+p{font-size:14px;color:var(--sub);margin-top:1px}
.chev{width:8px;height:14px;color:#c4c4c7;flex:none}
.back{display:inline-flex;align-items:center;gap:4px;color:var(--accent);font-size:17px;margin:4px 0 6px}
.back svg{width:10px;height:17px}
.upkeep{min-height:58px}.upkeep+.upkeep::before{left:14px}
.due{color:#ff9f0a!important;font-weight:600}
.upkeep button{font:inherit;font-size:15px;font-weight:600;color:var(--accent);background:var(--track);border:0;border-radius:999px;padding:6px 14px;cursor:pointer}
.upkeep button:disabled{opacity:.4}
.empty{text-align:center;padding:40px 18px;color:var(--sub)}
.empty p:first-child{font-size:20px;font-weight:600;color:var(--text);margin-bottom:4px}
`;

const CHEV = `<svg class="chev" viewBox="0 0 8 14" aria-hidden="true"><path d="M1 1l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="sv"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f2f2f7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#000000" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="apple-mobile-web-app-title" content="Dammsugaren">
<link rel="apple-touch-icon" href="/icon.svg">
<link rel="icon" href="/icon.svg">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body><main>${body}</main><script src="/app.js" defer></script></body></html>`;
}

function upkeepList(states: ItemState[]): string {
  if (!states.length) return '';
  const rows = states.map((st) => `<div class="row upkeep">
      <div class="t"><p>${esc(st.item.title)}</p><p class="${st.due ? 'due' : ''}">${esc(st.left)}</p></div>
      <button type="button" data-done="${esc(st.item.id)}">Klart</button></div>`).join('');
  return `<h2>Underhåll</h2><div class="list">${rows}</div>`;
}

export function renderPage(entries: Entry[], upkeep: ItemState[] = []): string {
  const [latest, ...older] = entries;
  if (!latest) {
    return shell('Dammsugaren', `<h1>Dammsugaren</h1>${weekChart([])}
      <section class="card empty" style="margin-top:14px"><p>Inga städningar än</p><p>Varje städning dyker upp här, med karta när roboten skickar en.</p></section>
      ${upkeepList(upkeep)}`);
  }
  const latestInner = `<p class="eyebrow">Senaste städningen</p>
      ${latest.mapId ? mapCanvas(latest.mapId) : `<div class="nomap">${GLYPH}<span>Ingen karta för den här städningen</span></div>`}
      ${stats(latest)}`;
  const latestCard = latest.mapId
    ? `<a class="card latest" href="/run/${encodeURIComponent(latest.mapId)}">${latestInner}</a>`
    : `<section class="card latest">${latestInner}</section>`;
  const rows = older.map((e) => {
    const inner = `<div class="thumb">${e.mapId ? mapCanvas(e.mapId, 'mini') : GLYPH}</div>
      <div class="t"><p>${esc(dayLabel(e.when))} ${esc(clock(e.when))}</p><p>${esc(subtitle(e))}</p></div>${e.mapId ? CHEV : ''}`;
    return e.mapId ? `<a class="row" href="/run/${encodeURIComponent(e.mapId)}">${inner}</a>` : `<div class="row">${inner}</div>`;
  }).join('');
  return shell('Dammsugaren', `<h1>Dammsugaren</h1>${weekChart(entries)}${latestCard}
    ${upkeepList(upkeep)}
    ${rows ? `<h2>Tidigare</h2><div class="list">${rows}</div>` : ''}`);
}

export function renderRunPage(e: Entry): string {
  return shell(`${dayLabel(e.when)} ${clock(e.when)}`, `
    <a class="back" href="/"><svg viewBox="0 0 10 17" aria-hidden="true"><path d="M8.5 1.5L1.5 8.5l7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>Dammsugaren</a>
    <h1>${esc(dayLabel(e.when))} ${esc(clock(e.when))}</h1>
    <section class="card">${e.mapId ? mapCanvas(e.mapId) : ''}${LEGEND}${stats(e)}</section>`);
}

export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180"><rect width="180" height="180" rx="40" fill="#0a84ff"/><circle cx="90" cy="92" r="52" fill="#fff"/><circle cx="90" cy="92" r="40" fill="#e8f2ff"/><rect x="74" y="56" width="32" height="10" rx="5" fill="#0a84ff"/><circle cx="90" cy="100" r="9" fill="#0a84ff"/></svg>`;
