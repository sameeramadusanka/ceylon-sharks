import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Build time only. Availability records don't store a season, but their match ID is
// sha256("{season}|{date}|{teamOne}|{teamTwo}") over the season's schedule file
// (backend/src/matchId.ts), so the same hash over every schedule file here tells the
// admin Availability tab which season each match belongs to.

const SCHEDULE_FOLDER = join(process.cwd(), 'public', 'upcoming_schedules');
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

export interface AdminSeason {
  season: string;
  /** First and last fixture dates (YYYY-MM-DD): a fallback for a match whose date or teams changed after it was invited. */
  firstDate: string;
  lastDate: string;
}

export interface AdminMatchSeasons {
  /** Newest season first. */
  seasons: AdminSeason[];
  /** Availability match ID -> season. */
  matchSeasons: Record<string, string>;
}

interface ScheduleFile {
  season?: { name?: string };
  matches?: Array<{ date?: string; teamOne?: string; teamTwo?: string }>;
}

function seasonOrder(season: string): number {
  return Number(season.slice(0, 4)) * 100 + Math.max(0, MONTHS.indexOf(season.split('_')[1] ?? ''));
}

export function loadAdminMatchSeasons(): AdminMatchSeasons {
  const seasons: AdminSeason[] = [];
  const matchSeasons: Record<string, string> = {};

  let files: string[] = [];
  try {
    files = readdirSync(SCHEDULE_FOLDER).filter((name) => name.endsWith('.json'));
  } catch {
    return { seasons, matchSeasons };
  }

  for (const name of files) {
    let file: ScheduleFile;
    try {
      file = JSON.parse(readFileSync(join(SCHEDULE_FOLDER, name), 'utf8')) as ScheduleFile;
    } catch {
      continue;
    }
    const season = file.season?.name;
    const fixtures = (file.matches ?? []).filter((match) => match.date && match.teamOne && match.teamTwo);
    if (!season || fixtures.length === 0) continue;

    const dates = fixtures.map((match) => match.date as string).sort();
    seasons.push({ season, firstDate: dates[0], lastDate: dates[dates.length - 1] });
    for (const match of fixtures) {
      const matchId = createHash('sha256').update(`${season}|${match.date}|${match.teamOne}|${match.teamTwo}`).digest('hex');
      matchSeasons[matchId] = season;
    }
  }

  seasons.sort((a, b) => seasonOrder(b.season) - seasonOrder(a.season));
  return { seasons, matchSeasons };
}
