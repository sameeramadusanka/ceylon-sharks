// Build-time data for the public /performances pages. Only import this from .astro
// frontmatter: it reads the repo with node:fs and compresses photos with astro:assets.
//
// The match-by-match records are the admin "Player stats" tab's (playerAnalyticsData.ts),
// so both always agree. This adds each player's squad ID, role, shirt number and photo.

import { getImage } from 'astro:assets';
import type { ImageMetadata } from 'astro';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlayerAnalyticsData } from './playerAnalytics';
import { loadPlayerAnalyticsData, seasonOrder } from './playerAnalyticsData';
import { slugify, type PerformanceProfile } from './performances';

type SquadFile = { season?: { captainId?: number; viceCaptainId?: number; players?: { id: number; name: string; number?: number; role?: string }[] } };

const photoModules = import.meta.glob<{ default: ImageMetadata }>('../assets/player_images/*.{avif,gif,jpg,jpeg,png,webp,JPG,JPEG,PNG}', { eager: true });

const keyOf = (name: string) => name.trim().toLowerCase();

/** ID, role and number for every squad member, the newest season they played in winning. */
function squadDetails(root: string) {
  const playersRoot = join(root, 'public/players');
  const details = new Map<string, { id: number; role: string | null; number: number | null }>();
  if (!existsSync(playersRoot)) return details;
  const seasons = readdirSync(playersRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => seasonOrder(b) - seasonOrder(a));
  for (const season of seasons) {
    const file = readdirSync(join(playersRoot, season)).find((name) => /__PLAYERS__\d{4}\.json$/.test(name));
    if (!file) continue;
    const squad = (JSON.parse(readFileSync(join(playersRoot, season, file), 'utf8')) as SquadFile).season;
    for (const player of squad?.players ?? []) {
      const key = keyOf(player.name);
      if (details.has(key)) continue;
      const role = player.id === squad?.captainId ? 'Captain' : player.id === squad?.viceCaptainId ? 'Vice Captain' : player.role?.trim() || null;
      details.set(key, { id: player.id, role, number: Number.isFinite(player.number) && player.number! > 0 ? player.number! : null });
    }
  }
  return details;
}

async function playerPhotos(): Promise<Map<string, string>> {
  const photos = new Map<string, string>();
  await Promise.all(Object.entries(photoModules).map(async ([path, module]) => {
    const match = /\/(\d+)\.[a-z]+$/i.exec(path);
    if (!match) return;
    const image = await getImage({ src: module.default, width: Math.min(module.default.width, 480), format: 'webp', quality: 80 });
    photos.set(match[1], image.src);
  }));
  return photos;
}

export interface PerformancesData {
  data: PlayerAnalyticsData;
  profiles: PerformanceProfile[];
}

let cached: Promise<PerformancesData> | null = null;

/** Every player who has played a scored match, with the records behind their stats. */
export function loadPerformances(): Promise<PerformancesData> {
  cached ??= build();
  return cached;
}

async function build(): Promise<PerformancesData> {
  const root = process.cwd();
  const data = loadPlayerAnalyticsData(root);
  const details = squadDetails(root);
  const photos = await playerPhotos();
  const used = new Set<string>();

  const profiles = data.players.map((player): PerformanceProfile => {
    const squad = details.get(player.key);
    let slug = squad ? String(squad.id) : slugify(player.name) || 'player';
    // Guests without an ID could share a name slug; keep every URL unique.
    for (let suffix = 2; used.has(slug); suffix++) slug = `${slugify(player.name)}-${suffix}`;
    used.add(slug);
    return {
      key: player.key,
      name: player.name,
      slug,
      id: squad?.id ?? null,
      role: squad?.role ?? null,
      number: squad?.number ?? null,
      photo: squad ? photos.get(String(squad.id)) ?? null : null,
    };
  });

  return { data, profiles };
}
