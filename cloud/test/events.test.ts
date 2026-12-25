import { describe, expect, it } from 'vitest';
import { noticeFor, parseEvent } from '../src/events';

describe('events', () => {
  it('turns known robot errors into Swedish notices', () => {
    const n = noticeFor(parseEvent({ type: 'error', code: 'stuck' })!);
    expect(n.title).toBe('Dammsugaren har fastnat');
    expect(n.priority).toBe('high');
    expect(n.key).toBe('error:stuck');
  });

  it("keeps the robot's own words for unknown errors", () => {
    const n = noticeFor(parseEvent({ type: 'error', code: 'other', text: 'Please clear my path\u0007' })!);
    expect(n.title).toBe('Dammsugaren behöver hjälp');
    expect(n.message).toBe('Roboten säger: Please clear my path');
  });

  it('formats low battery and done', () => {
    expect(noticeFor(parseEvent({ type: 'low_battery', percent: 12.4 })!).message).toContain('12 %');
    expect(noticeFor(parseEvent({ type: 'done', minutes: 42 })!).message).toContain('42 min');
    expect(noticeFor(parseEvent({ type: 'done' })!).title).toBe('Dammsugaren är klar');
  });

  it('rejects garbage', () => {
    expect(parseEvent(null)).toBeNull();
    expect(parseEvent({ type: 'error', code: 'DROP TABLE' })).toBeNull();
    expect(parseEvent({ type: 'low_battery', percent: 500 })).toBeNull();
    expect(parseEvent({ type: 'nope' })).toBeNull();
  });
});
