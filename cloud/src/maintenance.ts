// Underhållspåminnelser. Intervallen följer Neatos etikett på roboten (filter
// 1–2 månader, borste 6–8 månader), plus att rensa borsten från hår ofta.

export interface Item {
  id: string;
  title: string;
  notice: string;
  /** Due after this many days since it was done … */
  days?: number;
  /** … or after this many minutes of cleaning. */
  cleaningMinutes?: number;
}

export const ITEMS: Item[] = [
  { id: 'brush_clean', title: 'Rensa borsten', notice: 'Dags att rensa borsten.', cleaningMinutes: 600 },
  { id: 'filter', title: 'Byt filtret', notice: 'Dags att byta filtret.', days: 60 },
  { id: 'brush', title: 'Byt borsten', notice: 'Dags att byta borsten.', days: 180 },
];

const DAY = 86_400_000;
const REMIND_EVERY = 7 * DAY;

export interface ItemState {
  item: Item;
  doneAt: number;
  remindedAt: number | null;
  /** 0 = just done, 1 = due. */
  progress: number;
  due: boolean;
  /** Human text: "Om 12 dagar", "Om 4 h städning", "Dags nu". */
  left: string;
}

export function evaluate(item: Item, doneAt: number, remindedAt: number | null, minutesSince: number, now: number): ItemState {
  let progress = 0;
  let left = '';
  if (item.days) {
    progress = (now - doneAt) / (item.days * DAY);
    const d = Math.ceil(item.days - (now - doneAt) / DAY);
    left = d <= 0 ? 'Dags nu' : d === 1 ? 'Om 1 dag' : `Om ${d} dagar`;
  } else if (item.cleaningMinutes) {
    progress = minutesSince / item.cleaningMinutes;
    const h = Math.ceil((item.cleaningMinutes - minutesSince) / 60);
    left = h <= 0 ? 'Dags nu' : `Om ${h} h städning`;
  }
  return { item, doneAt, remindedAt, progress: Math.max(0, Math.min(1, progress)), due: progress >= 1, left };
}

export async function loadStates(db: D1Database, now: number): Promise<ItemState[]> {
  const { results } = await db.prepare('SELECT item, done_at, reminded_at FROM maintenance').all<{ item: string; done_at: number; reminded_at: number | null }>();
  const rows = new Map(results.map((r) => [r.item, r]));
  const states: ItemState[] = [];
  for (const item of ITEMS) {
    let row = rows.get(item.id);
    if (!row) {
      // First time: count from now. "Klart" on the page resets it later.
      await db.prepare('INSERT OR IGNORE INTO maintenance (item, done_at) VALUES (?, ?)').bind(item.id, now).run();
      row = { item: item.id, done_at: now, reminded_at: null };
    }
    let minutes = 0;
    if (item.cleaningMinutes) {
      const r = await db.prepare('SELECT COALESCE(SUM(minutes), 0) AS m FROM sessions WHERE ended_at > ?').bind(row.done_at).first<{ m: number }>();
      minutes = r?.m ?? 0;
    }
    states.push(evaluate(item, row.done_at, row.reminded_at, minutes, now));
  }
  return states;
}

/** Items that are due and have not been reminded about in the last week. */
export function toRemind(states: ItemState[], now: number): ItemState[] {
  return states.filter((s) => s.due && (!s.remindedAt || now - s.remindedAt >= REMIND_EVERY));
}

export async function markDone(db: D1Database, id: string, now: number): Promise<boolean> {
  if (!ITEMS.some((i) => i.id === id)) return false;
  await db.prepare('INSERT INTO maintenance (item, done_at, reminded_at) VALUES (?, ?, NULL) ON CONFLICT(item) DO UPDATE SET done_at = excluded.done_at, reminded_at = NULL')
    .bind(id, now).run();
  return true;
}
