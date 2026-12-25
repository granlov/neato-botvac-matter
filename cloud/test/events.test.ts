import { describe, expect, it } from 'vitest';
import { noticeFor, parseEvent } from '../src/events';

describe('events', () => {
  it('turns known robot errors into Swedish notices', () => {
    const n = noticeFor(parseEvent({ type: 'error', code: 'stuck' })!)!;
    expect(n.title).toBe('Dammsugaren');
    expect(n.message).toBe('Har fastnat. Hjälp den loss.');
    expect(n.priority).toBe('high');
    expect(n.key).toBe('error:stuck');
  });

  it("keeps the robot's own words for unknown errors", () => {
    const n = noticeFor(parseEvent({ type: 'error', code: 'other', text: 'Please clear my path\u0007' })!)!;
    expect(n.message).toBe('Behöver hjälp (Please clear my path).');
  });

  it('has texts for battery and laser errors', () => {
    expect(noticeFor(parseEvent({ type: 'error', code: 'battery_critical' })!)!.message).toBe('Batteriet är slut.');
    expect(noticeFor(parseEvent({ type: 'error', code: 'laser' })!)!.message).toBe('Lasertornet behöver kollas.');
    expect(noticeFor(parseEvent({ type: 'error', code: 'other', text: 'felkod 286' })!)!.message).toBe('Behöver hjälp (felkod 286).');
  });

  it('formats low battery and done', () => {
    expect(noticeFor(parseEvent({ type: 'low_battery', percent: 12.4 })!)!.message).toBe('12 % batteri kvar.');
    expect(noticeFor(parseEvent({ type: 'done', minutes: 42 })!)!.message).toBe('Klar efter 42 min.');
    expect(noticeFor(parseEvent({ type: 'done' })!)!.message).toBe('Klar.');
  });

  it('records sessions without a notice', () => {
    expect(parseEvent({ type: 'session', minutes: 37 })).toEqual({ type: 'session', minutes: 37 });
    expect(noticeFor({ type: 'session', minutes: 37 })).toBeNull();
    expect(parseEvent({ type: 'session' })).toBeNull();
  });

  it('rejects garbage', () => {
    expect(parseEvent(null)).toBeNull();
    expect(parseEvent({ type: 'error', code: 'DROP TABLE' })).toBeNull();
    expect(parseEvent({ type: 'low_battery', percent: 500 })).toBeNull();
    expect(parseEvent({ type: 'nope' })).toBeNull();
  });
});
