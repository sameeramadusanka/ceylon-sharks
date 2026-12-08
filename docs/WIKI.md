# Ceylon Sharks Cricket Dashboard — Project Wiki

A guide for new contributors and club admins: what the site is, how it is put together, and how to keep it up to date.

> For the shortest version, see [README.md](../README.md). For AI-assistant guidance, see [CLAUDE.md](../CLAUDE.md). For the backend, see [backend/README.md](../backend/README.md) and [backend/docs/operations.md](../backend/docs/operations.md).

## Contents

1. [What the site is](#1-what-the-site-is)
2. [Tech stack](#2-tech-stack)
3. [Repository layout](#3-repository-layout)
4. [How the homepage gets its data](#4-how-the-homepage-gets-its-data)
5. [Filename conventions](#5-filename-conventions)
6. [Images](#6-images)
7. [Player of the Week](#7-player-of-the-week)
8. [Player performances](#8-player-performances)
9. [Match availability and the admin panel](#9-match-availability-and-the-admin-panel)
10. [Common tasks](#10-common-tasks)
11. [Commands](#11-commands)
12. [CI and deployment](#12-ci-and-deployment)
13. [Pitfalls and gotchas](#13-pitfalls-and-gotchas)
14. [Contributing workflow](#14-contributing-workflow)

---

## 1. What the site is

The Ceylon Sharks Cricket Dashboard is the public website of the Ceylon Sharks cricket club, served at `https://ceylonsharks.com`. It has two independent parts:

- **The dashboard** — a fully static, single-page site showing the selected season's results, a performance chart, match list with scorecards, squad and player profiles, club history, record book, Player of the Week and sponsors. Everything comes from JSON and image files in this repository, baked in at build time. It has no backend, database or API of its own.
- **Player performances** — detailed stats for every player at `/performances/`: a sortable leaderboard plus a profile page with charts for each player. Static like the dashboard, built from the match scorecards, and public but deliberately not linked from the homepage (see [§8](#8-player-performances)).
- **Match availability and admin** — a player-facing availability page (`/availability/respond`) and an admin panel (`/admin`) for the captain, vice-captain and site owner. These call a small serverless AWS backend (`backend/` + `infrastructure/`) that is built, tested and deployed separately.

The split is deliberate: the dashboard must always build and deploy even if the backend is down or broken.

## 2. Tech stack

**Dashboard**

| Piece | What is used |
| --- | --- |
| Framework | [Astro](https://astro.build) with the React integration (`@astrojs/react`) |
| UI | React + TypeScript; icons from `lucide-react` |
| Styling | Plain CSS — no Tailwind or other framework. BEM-ish class names (`match-card--interactive`, `player-card--captain`) |
| Charts | Hand-drawn, no charting library: the homepage bar chart lives in `TeamDashboard.tsx`; the SVG charts on `/performances` and the admin Player stats tab are shared from `src/components/charts/Charts.tsx` |
| Images | Astro's `astro:assets` pipeline, resizing/compressing to WebP at build time |
| Hosting | GitHub Pages (static `dist/`), custom domain |
| Analytics | Google Analytics 4 via `src/components/GoogleAnalytics.astro` |

**Availability/admin backend** (details in [backend/README.md](../backend/README.md))

AWS Lambda (Node.js + TypeScript, one function per action), DynamoDB, API Gateway (HTTP API), SES for email, EventBridge Scheduler, defined with AWS SAM in `infrastructure/template.yaml`. Uses the GitHub API to commit files (Player of the Week, site photos, schedules, uploads) and the GA4 Data API for the Analytics tab. Zod for validation, Vitest for tests.

> `project_plan.md` and `ceylon-sharks-availability-mvp.md`, which older notes refer to, are early planning docs and are no longer tracked in the repository. `project_plan.md` in particular is out of date (it mentions "Titan CC", Tailwind and ECharts — none of which match the real code). Treat the code, this wiki, the README and CLAUDE.md as the source of truth.

## 3. Repository layout

```text
.github/workflows/
  deploy.yml                 # builds + deploys the dashboard to GitHub Pages
  deploy-availability.yml    # tests + deploys the AWS backend
backend/                     # availability/admin API (separate npm project)
infrastructure/              # AWS SAM template for the backend
scripts/                     # one-off tools (e.g. generate-world-map.mjs)
public/
  brand/                     # logo, favicon, Open Graph image (served as-is)
  players/{season}/          # squad lists
  season_results/{season}/   # match results per season
  season_statistics/{season}/# batting / bowling / fielding totals
  score_cards/{season}/      # one JSON per match
  upcoming_schedules/        # fixtures (one file per season)
src/
  assets/
    banner_images/ history_images/ ground_images/ player_images/ sponsors/
    player_of_the_week/{season}/
  components/
    TeamDashboard.tsx        # the whole dashboard UI (one React island)
    ScorecardModal.tsx
    PlayerOfTheWeekSection.tsx
    PlayerOfTheWeekPage.astro
    GoogleAnalytics.astro
    admin/                   # admin panel tabs
    availability/            # availability response page UI
    charts/Charts.tsx        # SVG charts shared by /performances and admin Player stats
    performances/            # /performances layout, leaderboard and profile charts
  data/
    site.json                # nearly all UI copy, labels and config
    team.json                # club identity (name, short name, etc.)
    history.json             # history timeline copy
  lib/
    playerOfTheWeek.ts       # loads Player of the Week winners at build time
    siteImages.ts            # build-time image resizing
    playerAnalyticsData.ts   # flattens scorecards into per-match records (build time)
    playerAnalytics.ts       # stats maths for /performances and admin Player stats
    performancesData.ts      # squad IDs, roles, photos for /performances (build time)
    performances.ts          # formatting helpers for /performances
    ...                      # admin form data helpers
  pages/
    index.astro              # the homepage; discovers season data
    player-of-the-week/      # share pages (index.astro, [date].astro)
    performances/            # leaderboard (index.astro) and profiles ([player].astro)
    availability/respond.astro
    admin/index.astro
    build-info.json.ts       # reports the deployed commit
  services/
    availabilityApi.ts       # used only by the availability page
    adminApi.ts              # used only by the admin panel
  styles/                    # global.css, scorecard.css, player-of-the-week.css,
                             # performances.css, availability.css, admin.css
astro.config.mjs             # site URL + Content Security Policy
```

## 4. How the homepage gets its data

There is **no manifest** listing seasons or files. Instead:

1. `src/pages/index.astro` runs at build time. Its frontmatter walks `public/` recursively with Node's `readdirSync`/`readFileSync` and picks out files by **filename pattern** (regexes, see below).
2. Images under `src/assets/` are loaded by `src/lib/siteImages.ts` (via `import.meta.glob`) and compressed to WebP.
3. Player of the Week entries are loaded by `src/lib/playerOfTheWeek.ts`.
4. Everything is passed as props into **one** React component, `TeamDashboard`, rendered with `client:load`. The whole page is a single hydrated island.

Inside `TeamDashboard.tsx` the raw JSON is parsed in the browser:

- **`parsePlayers`** joins the season's players file with the batting/bowling/fielding statistics files **by player name**, and orders the squad captain → vice-captain → everyone else alphabetically.
- **`parseMatches`** reads the free-text `result` and `scoreSummary` strings with regexes (e.g. `"Ceylon Sharks won by 3 Wickets"`, `"Ceylon Sharks: 84/9(15)Gully Boyz: 86/6(13)"`) to work out win/loss/margin. There is no structured result field. A result containing the word **"abandoned"** becomes `NO RESULT`.
- **Season picker**: the newest season whose name contains `SEPTEMBER` is selected by default; otherwise the first available season. Results, squad, statistics and Player of the Week all follow the picker.
- **Record Book**: always uses the two most recent seasons (sorted by year, then by the month parsed from the season name), independent of the picker.
- **Next match**: picked from `public/upcoming_schedules/` by date and time.
- **Deep links**: `?scorecard={YYYY-MM-DD}`, `?player={playerId}` and `#section` are handled on load (used by the Player of the Week share pages).

## 5. Filename conventions

Season folders are named like `2026_SEPTEMBER_SUPREME_DIVISION` and the same name is used in every data folder.

| Data | Path and name | Notes |
| --- | --- | --- |
| Squad | `public/players/{season}/{SEASON}__PLAYERS__{YEAR}.json` | Players list with `id`, `name`, `role`; `captainId`, `viceCaptainId` |
| Results | `public/season_results/{season}/{SEASON}__RESULTS__{YEAR}.json` | `season.matches[]` with `id`, `format`, `date`, `teamOne`, `teamTwo`, `result`, `scoreSummary` |
| Statistics | `public/season_statistics/{season}/{SEASON}__{BATTING\|BOWLING\|FIELDING}__{YEAR}.json` | One file per type |
| Scorecards | `public/score_cards/{season}/{SEASON}__MATCH-{N}__{YYYY-MM-DD}.json` | `N` must equal the match's `id` in the results file — that is how a match finds its scorecard |
| Schedule | `public/upcoming_schedules/*.json` | Any `.json` with `{ "matches": [...] }`; by convention `{SEASON}__SCHEDULE__{YEAR}.json` |

Example, for the September 2026 season:

```text
public/players/2026_SEPTEMBER_SUPREME_DIVISION/2026_SEPTEMBER_SUPREME_DIVISION__PLAYERS__2026.json
public/season_results/2026_SEPTEMBER_SUPREME_DIVISION/2026_SEPTEMBER_SUPREME_DIVISION__RESULTS__2026.json
public/season_statistics/2026_SEPTEMBER_SUPREME_DIVISION/2026_SEPTEMBER_SUPREME_DIVISION__BATTING__2026.json
public/score_cards/2026_SEPTEMBER_SUPREME_DIVISION/2026_SEPTEMBER_SUPREME_DIVISION__MATCH-1__2026-09-26.json
public/upcoming_schedules/2026_SEPTEMBER_SUPREME_DIVISION__SCHEDULE__2026.json
```

Each matcher also accepts an older double-segment form, `{SEASON}__{DIVISION}__...` (the READMEs inside `public/score_cards/` and `public/season_statistics/` still describe that form). New files should use the single-segment form shown above.

**A file that does not match its pattern is silently ignored** — no error, it just does not appear on the site.

## 6. Images

| Folder | Used for | Order / naming |
| --- | --- | --- |
| `src/assets/banner_images/` | Hero banner | Sorted by file name |
| `src/assets/history_images/` | "Our Story" carousel | Sorted by file name; the admin panel adds a `NNN__` prefix (`010__`, `020__`, …) to keep order |
| `src/assets/ground_images/` | Fallback ground image | — |
| `src/assets/player_images/` | Player photos | `{playerId}.jpg` / `.png` (the CricClubs player id) |
| `src/assets/sponsors/` | Sponsors section | Name and link come from `site.json` → `sponsors[]`, keyed by `file`. The section is hidden when the folder is empty |
| `src/assets/player_of_the_week/{season}/` | Player of the Week posters | See below |
| `public/brand/` | Logo, favicon, Open Graph image | Served as-is with stable URLs (not compressed) |

Images under `src/assets/` are resized and converted to WebP at build time, so commit full-size originals. Only `public/brand/` is served untouched, because social previews and the favicon need fixed URLs.

## 7. Player of the Week

**Files** — in `src/assets/player_of_the_week/{season}/` (same season folder name as the data):

- `{YYYY-MM-DD}__{playerId}.jpg` (or `.png`) — the 9:16 poster
- `{YYYY-MM-DD}__{playerId}.json` — `playerName` and `opponent` (required); `competition`, `batting`, `bowling`, `fielding`, `wicketKeeping`, `caption` (optional)
- `{YYYY-MM-DD}__{playerId}__share.jpg` — optional 1200×630 link-preview image; the poster is used if absent

**Loading** — `src/lib/playerOfTheWeek.ts` loads them at build time, newest first. Unlike season data, it **fails the build** for a misnamed image, a file not directly inside a season folder, a poster with no `.json`, a `.json` missing `playerName`/`opponent`, or two winners on the same date.

**Display** — `TeamDashboard` shows the newest winner for the selected season via `PlayerOfTheWeekSection.tsx`, with earlier winners under "Players of the Season". If the season has no winners, the section and its nav link are hidden.

**Share pages** — every winner gets `/player-of-the-week/{date}/`, and `/player-of-the-week/` shows the latest. These are rendered by `PlayerOfTheWeekPage.astro` with their own Open Graph/Twitter tags so the poster previews on WhatsApp and social media, and they link back to the homepage scorecard/profile.

**Publishing** — the easiest way is the admin panel's **Player of the Week** tab: upload the poster, fill figures from the match scorecard (or type them), publish. The backend commits the files to `main`, the site redeploys, and once the page is live the winner and publishers get an email.

## 8. Player performances

Detailed stats for the squad, separate from the homepage:

- **`/performances/`** is the leaderboard. Pick a season (or All seasons) and Batting, Bowling or Fielding with the pill buttons. Leader cards show the top performers, and a table sorts by any column, with an optional "3+ innings/spells" filter. The season and tab are kept in the URL (`?season=…&tab=…`), so a link opens the same table.
- **`/performances/{playerId}/`** is one page per player:
  - career totals and recent form (last 10 innings and spells)
  - season-by-season figures, personal bests and how they got out
  - every match they played, linking to the homepage scorecard (`/?scorecard={date}`)
  - charts: runs per innings with strike rate, where the runs come from, runs at each batting position, and wickets and economy per spell

**Unlinked on purpose.** No homepage link points here, and the pages carry `<meta name="robots" content="noindex">`, so share the link with players directly. They're still public: anyone with the link can open them.

**Where the numbers come from.** Everything is worked out at build time from the **scorecards** in `public/score_cards/`, *not* from the season statistics files. It uses the same code as the admin **Player stats** tab, so the two always agree:

- `src/lib/playerAnalyticsData.ts` reads every scorecard into per-match batting, bowling, fielding and partnership records.
- `src/lib/playerAnalytics.ts` does the maths (averages, strike rates, economy and so on).
- `src/lib/performancesData.ts` adds each player's squad ID, role, shirt number and photo.

How players are matched:

- Players are matched **by name** between scorecards and squad files. A profile URL uses the player's ID from the newest squad file they appear in.
- A batter listed under "did not bat" isn't counted as an innings.
- Fielding credit only goes to that match's XI. A shortened name like "Hasanka C" is matched when exactly one player in the XI fits.
- Abandoned matches (empty innings) are skipped.

**Code.**

- Pages: `src/pages/performances/index.astro` and `[player].astro`, wrapped by `src/components/performances/PerformancesLayout.astro`.
- React islands: the leaderboard is `PerformanceLeaderboard.tsx`, and each profile's charts are `PlayerCharts.tsx`. The rest of a profile is static HTML.
- Charts come from `src/components/charts/Charts.tsx`. Each component takes a `classBase`, so admin (`ad-ps-chart` in `admin.css`) and `/performances` (`perf-chart` in `performances.css`) style the same markup differently.
- Copy is under `performances` in `site.json`.

## 9. Match availability and the admin panel

A separate, independently deployed feature:

- **Players** get a one-time emailed link to `/availability/respond` (no account) to say whether they are available. Invitations, reminders and a closing summary are sent automatically.
- **Admin panel** (`/admin`): sign-in with a one-time emailed code, no passwords. Availability is open to anyone on the allowlist; the captain, vice-captain and site owner also get the other tabs. They come in four groups:

  | Group | Tabs |
  | --- | --- |
  | Matches | Availability, Schedule |
  | Players | Player stats, Player of the Week |
  | Site | Site photos, Uploads |
  | Admin | Access, Analytics |

  On phones the groups sit in a bottom bar, and each group reopens its last-used tab. Team selection is captain-only.
- **Player stats** shows the same scorecard-based numbers as `/performances`, plus batting-order and partnership views.
- **Schedule** adds knockout fixtures: Qualifier 1/2, SQF1/2, Eliminator, quarter final, semi final and final. A start time can be a preset slot, or typed with "Another time…".

**Boundary rules** (keep these when changing code):

- `src/pages/availability/respond.astro` and `src/pages/admin/index.astro` have their own `<head>`, stylesheets and API clients (`src/services/availabilityApi.ts`, `src/services/adminApi.ts`).
- No dashboard page or component may import from `src/services/*Api.ts`, and the admin/availability pages don't import the dashboard.
- The backend only ever *adds files to the repo* (via the GitHub API); the dashboard picks them up on its next normal build.
- `PUBLIC_AVAILABILITY_API_BASE_URL` (typed in `src/env.d.ts`, not a secret) points the pages at the API; it falls back to the deployed stack's URL.
- A new feature that needs a backend should follow the same pattern: its own deployment unit and workflow, called only from its own page.

Backend setup, local development, deploy parameters and the runbook are in [backend/README.md](../backend/README.md) and [backend/docs/operations.md](../backend/docs/operations.md). Real email addresses are passed as deploy-time secrets and must never be committed.

## 10. Common tasks

### Upload match results / a new scorecard

**Easiest (admins):** the admin panel's **Uploads** tab accepts schedule, scorecard and batting/bowling/fielding stats JSON files (e.g. exported with the CricClubs Results Reader extension) with any file names. It recognises each file from its contents, saves it under the correct name, updates the season results file for scorecards, and commits the batch to `main` in one go. Admins get an email when it is live.

**By hand:**

1. Add `public/score_cards/{season}/{SEASON}__MATCH-{N}__{YYYY-MM-DD}.json`.
2. Add/update the match in `public/season_results/{season}/{SEASON}__RESULTS__{YEAR}.json` (`id` = `N`, plus `result` and `scoreSummary` text in the same style as existing entries).
3. Replace the three statistics files for the season with the updated totals.
4. Run `npm run check && npm run build`, then open a PR.

A new scorecard also updates `/performances` and the admin Player stats tab on the next deploy; nothing else needs changing.

### Fix a player's figures on /performances

If a player's numbers on `/performances` don't match the season statistics files, a scorecard is almost always wrong, e.g. a spell or catch recorded under another player's name. Find the match in the player's "Match by match" log, open `public/score_cards/{season}/…MATCH-{N}…json`, and correct it:

- **Bowling:** fix the name on the `bowling` entry. If the right player already has a line in that innings, merge the two into one line (add up the overs, runs, wickets, wides, no-balls and dot balls, then recalculate economy).
- **Dismissals:** update the bowler (and the fielder, for catches) in the opposing innings' `dismissal`. Check the season fielding stats to see who actually took a catch.

Afterwards, the player's totals from the scorecards should match the season statistics files.

### Add a new season

1. Pick a season name in the existing style, e.g. `2027_MAY_SUPREME_DIVISION` (include the month — the default-season and Record Book ordering parse it).
2. Create that folder under `public/players/`, `public/season_results/`, `public/season_statistics/` and (when available) `public/score_cards/`, with files named exactly as in [§5](#5-filename-conventions).
3. Add the fixture list as `public/upcoming_schedules/{SEASON}__SCHEDULE__{YEAR}.json` (or use the admin **Schedule** tab, which also drives availability invitations).
4. Add player photos for any new players to `src/assets/player_images/{playerId}.jpg` (or via the admin **Site photos** tab).
5. Build locally and check the season appears in the season picker. If it doesn't, a filename is wrong.

Note: only a season with `SEPTEMBER` in its name is picked by default; any other season is reachable through the picker.

### Change wording, labels or links

Edit `src/data/site.json` (nearly all UI copy, nav items, headings, templated strings with `{team}`/`{nickname}`, stat definitions, filter options, sponsors) or `src/data/team.json` (club identity). History timeline text is in `src/data/history.json`. Avoid hard-coding text in JSX.

### Add or reorder photos

Use the admin **Site photos** tab (banner, Our Story, player photos), or add files to the folders in [§6](#6-images) by hand.

### Add a sponsor

Add the logo to `src/assets/sponsors/` and an entry `{ "file": "<logo file name>", "name": "...", "url": "..." }` to `sponsors` in `site.json`.

## 11. Commands

Use **Node.js 22.23.4 or newer**: that's the minimum for the Astro version in `package-lock.json`, and older Node versions refuse to run `check`/`build`. CI uses the latest Node 22.

Run from the repository root (dashboard):

```bash
npm install                        # install dependencies
npm run dev -- --host 0.0.0.0      # dev server at http://localhost:4321/
npm run check                      # Astro + TypeScript diagnostics
npm run build                      # production build into dist/
npm run preview -- --host 0.0.0.0  # serve the production build locally
```

There is no test suite or linter for the dashboard; `npm run check` plus a successful `npm run build` are the gates. The backend has its own scripts (`npm run lint`, `typecheck`, `test`, `build`) inside `backend/`.

## 12. CI and deployment

| Workflow | Triggers | What it does |
| --- | --- | --- |
| `.github/workflows/deploy.yml` | Push to `main` (ignoring `backend/**` and `infrastructure/**`), or manual | `npm ci` → `npm run check` → `npm run build` → publish `dist/` to GitHub Pages |
| `.github/workflows/deploy-availability.yml` | Push to `main` touching `backend/**`, `infrastructure/**` or the workflow, or manual | Lint, typecheck, test and build the backend, then `sam deploy` to AWS (OIDC role, no stored AWS keys) and run a health check |

- There is **no staging environment**: merging to `main` deploys straight to the live site.
- Commits the backend makes (Player of the Week, photos, schedules, uploads) go to `main` and trigger the normal Pages deploy.
- `/build-info.json` reports the commit the live site was built from; the backend polls it to know when a change is live before sending "it's live" emails.

## 13. Pitfalls and gotchas

- **Misnamed season data files are silently skipped.** If a season, match or stat doesn't show up, check the filename against [§5](#5-filename-conventions) first. (Player of the Week is the exception: mistakes there fail the build.)
- **Scorecard ↔ match link is by match number.** `MATCH-{N}` in the scorecard filename must equal the match `id` in the results file, or the match card won't open its scorecard.
- **Abandoned matches show no scorecard link.** A result containing "abandoned" is shown as `NO RESULT` (badge "NR") with no "View scorecard" link and no click-through, even if a scorecard file exists. NO RESULT matches don't count towards the win rate.
- **Stats join by player name.** A player whose name is spelled differently in the players file and the statistics files will show no stats.
- **`/performances` uses scorecards, the homepage uses statistics files.** If they disagree, fix the scorecard (see [§10](#10-common-tasks)). A name misspelt in a scorecard creates a separate "player" on `/performances` with no profile photo.
- **Pages are cached for 10 minutes.** GitHub Pages lets browsers keep a page for up to 10 minutes, so a just-deployed change can look missing. Hard-refresh or use a private tab before assuming the deploy failed.
- **Results are parsed from text.** Keep `result` / `scoreSummary` in the same format as existing entries (`"<Team> won by N runs|Wickets"`, `"<Team>: R/W(overs)<Team>: R/W(overs)"`).
- **Copy lives in JSON.** Change text in `site.json` / `team.json`, not in `TeamDashboard.tsx`.
- **Use `assetPath()` for image paths** in `TeamDashboard.tsx`. It prefixes `import.meta.env.BASE_URL` so images keep working if the site's base path ever changes.
- **Content Security Policy.** `astro.config.mjs` adds a strict CSP to every page. Any new outside service (script, API, image or font host) must be added to its directives, or the browser blocks it silently — look for "Content Security Policy" errors in the console. Keep `build.inlineStylesheets: 'never'`.
- **Images belong in `src/assets/`**, not `public/` (except brand files), so they get compressed.
- **Keep the backend boundary.** Never import `src/services/*Api.ts` from dashboard code; the dashboard must build without the backend.
- **No secrets or personal emails in the repo.** Backend email addresses and tokens are GitHub secrets / AWS SSM parameters.
- **`project_plan.md` is outdated** — don't use it as a description of the current site.

## 14. Contributing workflow

1. Branch from the latest `origin/main` (e.g. `dev_<topic>`), ideally in its own git worktree.
2. Make the change; run `npm run check` and `npm run build`.
3. Commit, push the branch and open a pull request against `main`.
4. A maintainer reviews and merges; the merge deploys the site automatically.
