// Match formats (the schedule file's `matchType`) and start times, shared by the
// admin Schedule tab and the availability emails.

/** What the admin Schedule tab offers, in dropdown order. Stored as written here. */
export const MATCH_FORMATS = ['League', 'Qualifier 1', 'Qualifier 2', 'SQF1', 'SQF2', 'Eliminator', 'Quarter Final', 'Semi Final', 'Final'] as const;

/**
 * Older names, from before "QF1"/"QF2" were renamed. Fixtures saved with them
 * still load: they're shown (and emailed) under the new name, and saving such a
 * fixture from the admin panel stores the new name.
 */
const RENAMED_FORMATS: Record<string, (typeof MATCH_FORMATS)[number]> = {
  QF1: 'Qualifier 1',
  QF2: 'Qualifier 2',
};

/** A stored `matchType` as players and admins should see it. */
export function formatName(matchType: string): string {
  return RENAMED_FORMATS[matchType.trim()] ?? matchType;
}

/**
 * "9:45am", "09:45 AM", " 9:45 pm " -> "9:45 AM" / "9:45 PM", the form the
 * schedule files use; anything else is returned unchanged (and then rejected).
 */
export function normalizeTime(value: string): string {
  const parsed = value.trim().match(/^(\d{1,2}):(\d{2})\s*([ap])\.?\s*m\.?$/i);
  if (!parsed) return value.trim();
  return `${Number(parsed[1])}:${parsed[2]} ${parsed[3].toUpperCase()}M`;
}
