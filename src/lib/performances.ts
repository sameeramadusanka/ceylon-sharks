// Shared, browser-safe helpers for the public /performances pages. The numbers come from
// the same per-match records and maths as the admin "Player stats" tab (playerAnalytics.ts);
// this file only adds what the public pages need on top: player links, photos and formatting.

import { ALL_SEASONS, type PaBatting, type PaBowling } from './playerAnalytics';

/** One player's public profile: where it lives and what to show next to their name. */
export interface PerformanceProfile {
  /** Lower-case name, as in PlayerAnalyticsData. */
  key: string;
  name: string;
  /** URL segment: the player's ID from the squad files, or a name slug if they have none. */
  slug: string;
  /** Player ID from the newest squad file they appear in. */
  id: number | null;
  role: string | null;
  number: number | null;
  /** Compressed photo URL, if src/assets/player_images has one. */
  photo: string | null;
}

/** Minimum innings / spells before a player counts for rate-based leaders (average, strike rate, economy). */
export const QUALIFYING_INNINGS = 3;

export const seasonLabel = (season: string) =>
  season === ALL_SEASONS
    ? 'All seasons'
    : season
        .split('_')
        .map((part) => (/^\d+$/.test(part) ? part : part.charAt(0) + part.slice(1).toLowerCase()))
        .join(' ');

/** "May 2026" from 2026_MAY_SUPREME_DIVISION, for tight spaces. */
export const shortSeasonLabel = (season: string) => {
  const [year, month] = season.split('_');
  return month ? `${month.charAt(0)}${month.slice(1).toLowerCase()} ${year}` : season;
};

export const one = (value: number | null) => (value === null ? '–' : value.toFixed(1));
export const two = (value: number | null) => (value === null ? '–' : value.toFixed(2));

export const shortDate = (date: string) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

export const inningsText = (entry: PaBatting) => `${entry.runs}${entry.out ? '' : '*'}`;
export const spellText = (entry: PaBowling) => `${entry.wickets}/${entry.runs}`;

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');

export const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
