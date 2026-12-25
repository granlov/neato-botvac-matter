import { describe, expect, it } from 'vitest';
import { evaluate, ITEMS, toRemind } from '../src/maintenance';

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 25);
const byId = (id: string) => ITEMS.find((i) => i.id === id)!;

describe('maintenance', () => {
  it('counts calendar items in days', () => {
    expect(evaluate(byId('filter'), now - 48 * DAY, null, 0, now).left).toBe('Om 12 dagar');
    const due = evaluate(byId('filter'), now - 61 * DAY, null, 0, now);
    expect(due.due).toBe(true);
    expect(due.left).toBe('Dags nu');
  });

  it('counts the brush cleaning in cleaning hours', () => {
    expect(evaluate(byId('brush_clean'), now, null, 360, now).left).toBe('Om 4 h städning');
    expect(evaluate(byId('brush_clean'), now, null, 600, now).due).toBe(true);
  });

  it('reminds at most once a week', () => {
    const fresh = evaluate(byId('filter'), now - 70 * DAY, now - 2 * DAY, 0, now);
    const old = evaluate(byId('filter'), now - 70 * DAY, now - 8 * DAY, 0, now);
    expect(toRemind([fresh, old], now)).toEqual([old]);
  });
});
