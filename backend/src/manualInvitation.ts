import { DateTime } from 'luxon';
import type { AvailabilityConfig } from './config.js';
import { DAILY_RUN_HOUR } from './dailyRun.js';
import { calendarDaysUntil, closureDeadline } from './time.js';

// "Send invitations now" from the admin Schedule tab: for a match added too
// late for the daily job (invitations go out 5 days before and are never sent
// once the 2-day closing deadline has passed). These rules decide whether a
// captain may send them by hand and when availability then closes.

/** A night-before closing time needs at least this long to be worth sending. */
const MIN_NIGHT_BEFORE_MS = 60 * 60 * 1000;
/** Same-day matches close this long before the start... */
const SAME_DAY_CLOSING_LEAD_MS = 2 * 60 * 60 * 1000;
/** ...and only if that still leaves players this long to answer. */
const MIN_SAME_DAY_MS = 30 * 60 * 1000;

export type ManualInvitationPlan =
  /**
   * May send. customClosing is set when the normal deadline has gone and the match gets its own.
   * automaticDate is set when the daily run will still send them by itself on that date (at DAILY_RUN_HOUR).
   */
  | { sendable: true; closesAt: DateTime; customClosing: boolean; automaticDate?: string }
  | { sendable: false; reason: 'past' | 'automatic' | 'too-late'; automaticDate?: string };

type TimingConfig = Pick<AvailabilityConfig, 'timeZone' | 'invitationDaysBefore' | 'closureDaysBefore' | 'closureLocalTime'>;

/** "9:45 AM" on the match date, in the club's timezone; null when the time can't be read. */
export function matchStart(matchDate: string, time: string, timeZone: string): DateTime | null {
  const parsed = time.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!parsed) return null;
  const hour = (Number(parsed[1]) % 12) + (parsed[3].toUpperCase() === 'PM' ? 12 : 0);
  return DateTime.fromISO(matchDate, { zone: timeZone }).set({ hour, minute: Number(parsed[2]), second: 0, millisecond: 0 });
}

/**
 * The date of the next daily run that will send this match's invitations by itself, or undefined if none will.
 * The daily run sends them when the match is invitationDaysBefore days away, and catches up a match added later
 * while it is still more than closureDaysBefore days away (see dueActions.ts). Before DAILY_RUN_HOUR the next
 * run is today's; from then on it is tomorrow's.
 */
export function nextAutomaticInvitationDate(matchDate: string, config: TimingConfig, now: DateTime = DateTime.now()): string | undefined {
  const local = now.setZone(config.timeZone);
  const runDay = local.hour < DAILY_RUN_HOUR ? local.startOf('day') : local.startOf('day').plus({ days: 1 });
  const daysAtRun = calendarDaysUntil(matchDate, config.timeZone, runDay);
  if (daysAtRun > config.closureDaysBefore && daysAtRun <= config.invitationDaysBefore) return runDay.toISODate() ?? undefined;
  return undefined;
}

export function planManualInvitation(match: { matchDate: string; time: string }, config: TimingConfig, now: DateTime = DateTime.now()): ManualInvitationPlan {
  const days = calendarDaysUntil(match.matchDate, config.timeZone, now);
  if (days < 0) return { sendable: false, reason: 'past' };
  if (days > config.invitationDaysBefore) {
    const automaticDate = DateTime.fromISO(match.matchDate, { zone: config.timeZone }).minus({ days: config.invitationDaysBefore }).toISODate() ?? undefined;
    return { sendable: false, reason: 'automatic', automaticDate };
  }

  // Still ahead of the normal deadline: the usual closing time, reminder and summary all apply.
  if (days > config.closureDaysBefore) {
    const closesAt = closureDeadline(match.matchDate, config.timeZone, config.closureDaysBefore, config.closureLocalTime);
    const automaticDate = nextAutomaticInvitationDate(match.matchDate, config, now);
    return automaticDate ? { sendable: true, closesAt, customClosing: false, automaticDate } : { sendable: true, closesAt, customClosing: false };
  }

  // Too late for the normal deadline: close the night before the match...
  const nightBefore = closureDeadline(match.matchDate, config.timeZone, 1, config.closureLocalTime);
  if (nightBefore.toMillis() - now.toMillis() >= MIN_NIGHT_BEFORE_MS) return { sendable: true, closesAt: nightBefore, customClosing: true };

  // ...or, on the day itself, two hours before the start.
  const start = matchStart(match.matchDate, match.time, config.timeZone);
  if (start) {
    const beforeStart = start.minus({ milliseconds: SAME_DAY_CLOSING_LEAD_MS });
    if (beforeStart.toMillis() - now.toMillis() >= MIN_SAME_DAY_MS) return { sendable: true, closesAt: beforeStart, customClosing: true };
  }
  return { sendable: false, reason: 'too-late' };
}
