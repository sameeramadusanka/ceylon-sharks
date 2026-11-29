import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { matchStart, nextAutomaticInvitationDate, planManualInvitation } from '../src/manualInvitation.js';

const CONFIG = { timeZone: 'Asia/Singapore', invitationDaysBefore: 5, closureDaysBefore: 2, closureLocalTime: '23:59' };
const at = (iso: string) => DateTime.fromISO(iso, { zone: 'Asia/Singapore' });
const plan = (matchDate: string, time: string, now: string) => planManualInvitation({ matchDate, time }, CONFIG, at(now));
const closes = (result: ReturnType<typeof plan>) => (result.sendable ? result.closesAt.toISO() : null);

describe('planManualInvitation', () => {
  it('is not offered for a played match or one the daily job will still send', () => {
    expect(plan('2026-11-27', '9:45 AM', '2026-11-28T10:00')).toEqual({ sendable: false, reason: 'past' });
    expect(plan('2026-12-05', '9:45 AM', '2026-11-28T10:00')).toEqual({ sendable: false, reason: 'automatic', automaticDate: '2026-11-30' });
  });

  it('keeps the normal deadline while it is still ahead (3-5 days out)', () => {
    const result = plan('2026-12-01', '9:45 AM', '2026-11-28T10:00');
    expect(result).toMatchObject({ sendable: true, customClosing: false });
    expect(closes(result)).toBe('2026-11-29T23:59:00.000+08:00');
  });

  it('says the daily run will still send them, while keeping send-now as an option', () => {
    // 5 days out, before the 8 AM run: today's run sends them.
    expect(plan('2026-12-05', '9:45 AM', '2026-11-30T00:37')).toMatchObject({ sendable: true, customClosing: false, automaticDate: '2026-11-30' });
    // Added after today's 8 AM run, 4 days out: tomorrow's run catches it up.
    expect(plan('2026-12-04', '9:45 AM', '2026-11-30T09:00')).toMatchObject({ sendable: true, automaticDate: '2026-12-01' });
    // 3 days out after 8 AM: tomorrow is already the closing day, so no run will send them.
    expect(plan('2026-12-01', '9:45 AM', '2026-11-28T10:00')).not.toHaveProperty('automaticDate');
  });

  it('closes the night before when the normal deadline has gone', () => {
    for (const now of ['2026-11-28T10:00', '2026-11-29T22:00']) {
      const result = plan('2026-11-30', '9:45 AM', now);
      expect(result).toMatchObject({ sendable: true, customClosing: true });
      expect(closes(result)).toBe('2026-11-29T23:59:00.000+08:00');
    }
  });

  it('on match day (or late the night before) closes two hours before the start', () => {
    expect(closes(plan('2026-11-30', '2:15 PM', '2026-11-30T08:00'))).toBe('2026-11-30T12:15:00.000+08:00');
    expect(closes(plan('2026-11-30', '4:30 PM', '2026-11-29T23:30'))).toBe('2026-11-30T14:30:00.000+08:00');
  });

  it('refuses when players would have under 30 minutes', () => {
    expect(plan('2026-11-30', '9:45 AM', '2026-11-30T07:30')).toEqual({ sendable: false, reason: 'too-late' });
    expect(plan('2026-11-30', 'TBC', '2026-11-30T07:30')).toEqual({ sendable: false, reason: 'too-late' });
  });
});

describe('matchStart', () => {
  it('reads 12-hour times', () => {
    expect(matchStart('2026-11-30', '12:00 PM', 'Asia/Singapore')?.toISO()).toBe('2026-11-30T12:00:00.000+08:00');
    expect(matchStart('2026-11-30', '12:30 AM', 'Asia/Singapore')?.toISO()).toBe('2026-11-30T00:30:00.000+08:00');
    expect(matchStart('2026-11-30', '7:30 am', 'Asia/Singapore')?.hour).toBe(7);
  });
});

describe('nextAutomaticInvitationDate', () => {
  const next = (matchDate: string, now: string) => nextAutomaticInvitationDate(matchDate, CONFIG, at(now));

  it("is today's run before 8 AM and tomorrow's from 8 AM", () => {
    expect(next('2026-12-05', '2026-11-30T07:59')).toBe('2026-11-30');
    expect(next('2026-12-05', '2026-11-30T08:00')).toBe('2026-12-01');
  });

  it('is undefined once no run will send them', () => {
    expect(next('2026-12-02', '2026-11-30T08:00')).toBeUndefined();
    expect(next('2026-12-02', '2026-11-30T07:00')).toBeUndefined();
  });

  it('works from another timezone', () => {
    // 2026-11-29T16:37Z is 00:37 on 30 Nov in Singapore.
    expect(nextAutomaticInvitationDate('2026-12-05', CONFIG, DateTime.fromISO('2026-11-29T16:37:00Z'))).toBe('2026-11-30');
  });
});
