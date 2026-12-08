# Ceylon Sharks Cricket Dashboard

A responsive cricket club website built with Astro, React, and TypeScript. It's two independent parts: a statically generated dashboard presenting Ceylon Sharks' season results, squad, statistics, history, records, Player of the Week and detailed player performances in a broadcast-inspired interface, and a separate admin and match-availability tool backed by a small serverless AWS backend.

New here? The [project wiki](docs/WIKI.md) walks through how the site works, how to add a season or upload results, and common pitfalls.

## Features

### Main dashboard (static, no backend)

- Home, Player of the Week, Statistics, Matches, Squad, History, and Records sections
- Season and division selection for match results, player roster, and statistics; the newest available September season is selected by default when present
- Season performance metrics and charts derived from the selected results
- Match filtering by format and result, with scorecard details where scorecard data is available
- Upcoming fixture selection based on schedule dates and times
- Player profile dialogs with batting, bowling, and fielding statistics
- Captain and vice-captain cards kept first, followed by the remaining players alphabetically by name
- Record Book tabs for the two newest available seasons
- Responsive navigation, match filters, history image carousel, and collapsible history timeline
- Player of the Week: the latest winner's poster for the selected season, with a caption and links to their profile and the match scorecard; earlier winners sit below under "Players of the Season" (a swipeable row on phones). Batting shows runs and balls only, e.g. `45* (32)`
- A shareable page per winner at `/player-of-the-week/{date}/` (and `/player-of-the-week/` for the latest), with its own link preview so the poster shows when shared on WhatsApp or social media
- Sponsors section above the footer, with logos from `src/assets/sponsors/` and names and links from `site.json` (hidden when there are none)
- Facebook link in the footer
- Google Analytics on the dashboard, Player of the Week and player performances pages
- Favicon and Open Graph/Twitter social preview metadata using images in `public/brand/`
- Static output with no backend or database of its own
- A Content Security Policy on every page (set in `astro.config.mjs`) that only lets the site's own scripts and Google Analytics run, so injected scripts are blocked. A new outside service has to be added there

### Player performances (static, unlinked)

Detailed stats for every player at `/performances/`. The pages are public but deliberately not linked from the homepage nav, and ask search engines not to index them, so the link is shared with the squad directly. See [Player Performances](#player-performances) below.

- Leaderboard: pick a season (Sep 2026, May 2026 or All seasons) and Batting, Bowling or Fielding with pill buttons. Leader cards show the top scorer, highest score, best average and strike rate, most sixes, most wickets, best figures, best economy, most dot balls, most catches and run-outs
- A table sortable by any column (runs, average, strike rate, wickets, economy, dot balls, catches and more), with a "3+ innings/spells" filter so one big innings doesn't top the averages. The chosen season and tab stay in the link (`?season=…&tab=…`) so a table can be shared
- A profile page for every player at `/performances/{playerId}/`: career totals, recent form (last 10 innings and spells), season-by-season figures, personal bests, how they got out, and every match they played with a link to its scorecard
- Charts on each profile: runs per innings (50+ highlighted, not-outs and ducks marked, season dividers) with strike rate underneath, where their runs come from (sixes, fours, 1s/2s/3s), runs at each batting position, and wickets and economy per spell. Tap or hover any innings or spell for its details

### Match availability & admin (separate AWS backend)

A player-facing page and a captain/vice-captain admin panel, deployed and run completely independently of the dashboard above — see [Match Availability & Admin](#match-availability--admin) below.

- Players confirm availability for upcoming matches via a one-time emailed link, no account required
- Automatic daily invitations, reminders, and a closing summary email, scheduled per match
- Captain/vice-captain admin panel: passwordless sign-in via a one-time emailed code
- Tabs in four groups: Matches (Availability, Schedule), Players (Player stats, Player of the Week), Site (Site photos, Uploads) and Admin (Access, Analytics). On phones the groups sit in a bottom bar, and each group reopens its last-used tab
- Availability tab: one season at a time (season picker), split into Upcoming and Completed matches. A **Refresh** button re-reads just the selected season's upcoming matches and shows when they were last updated, without reloading the page
- Team selection (captain only): pick the playing XI from the responses and email the selected players, then **Copy for WhatsApp** to post the saved squad as a ready-made message
- Site photos (captain, vice-captain and the site owner): Banner, Our Story and Players tabs to add, remove and reorder the homepage banner and Our Story photos, and upload or remove player photos by season. Photos are resized on the phone before upload. Changes publish together as one update, and the publishers get an email when they're live
- Player stats (captain, vice-captain and the site owner): the same scorecard-based analytics as `/performances`, with per-player trends, batting-order and partnership views, by season
- Match schedule (captain, vice-captain and the site owner): add knockout matches (Qualifier 1, Qualifier 2, SQF1, SQF2, Eliminator, quarter final, semi final, final) once the league stage ends, or change or remove a fixture, picking the season, format, opponent, date, start time (a preset slot or "Another time…") and ground. Each change is one commit to the season's schedule file; the site's next match updates on the next deploy and new fixtures get availability emails like league matches. Each upcoming match shows where its availability invitations stand, e.g. "sent to 14 of 16 players" with the names of anyone who didn't get one and a button to retry just them
- Uploads (captain, vice-captain and the site owner): schedule, scorecard and stats JSON files, recognised from their contents and saved under the site's naming convention in one commit
- Player of the Week publishing (captain, vice-captain and the site owner): upload a poster, fill the figures from the match scorecard (pick the season, then the match) or enter them by hand, and publish. The backend commits the files straight to `main`, the site redeploys itself, and once the page is live the winner gets a congratulations email with the link and the publishers get a confirmation
- Access (captain, vice-captain and the site owner): choose which squad players can sign in to see match availability. Only active squad players can be added; they get an email with the admin link, and removing someone signs them out on their next click. Each person shows when they last used the admin panel
- Analytics (captain, vice-captain and the site owner): unique visitors to the website from Google Analytics for the last day, week, month or year, with the change from the period before and a world map by country
- No passwords anywhere; secret links and sign-in codes are hashed, never stored in readable form

## Tech Stack

**Main dashboard**

- Astro with the React integration
- React and TypeScript
- Lucide React icons
- Custom CSS
- Local JSON and image assets

**Availability backend** (see [backend/README.md](backend/README.md) for detail)

- AWS Lambda (Node.js + TypeScript), one function per action
- Amazon DynamoDB, Amazon API Gateway (HTTP API), Amazon SES, Amazon EventBridge Scheduler
- AWS SAM for infrastructure as code (`infrastructure/`)
- Google Analytics 4 Data API (read-only service account, key in AWS SSM) for the admin Analytics tab
- GitHub API (token in AWS SSM Parameter Store) for publishing Player of the Week and site photos to the repo
- Zod for request validation, Vitest for tests

## Project Structure

```text
src/
  assets/
    banner_images/ ground_images/ history_images/ player_images/ sponsors/
    player_of_the_week/{season}/
  components/
    GoogleAnalytics.astro
    PlayerOfTheWeekPage.astro
    PlayerOfTheWeekSection.tsx
    ScorecardModal.tsx
    TeamDashboard.tsx
    admin/
      AccessManager.tsx          # who can sign in
      AdminPanel.tsx             # sign-in, tab groups, Availability tab and match page
      AnalyticsManager.tsx       # visitors from Google Analytics, with worldMap.json
      PlayerOfTheWeekPublisher.tsx
      PlayerStatsManager.tsx     # admin Player stats tab
      ScheduleManager.tsx
      SitePhotosManager.tsx
      UploadsManager.tsx
    availability/
      AvailabilityResponse.tsx
    charts/
      Charts.tsx                 # hand-drawn SVG charts shared by admin Player stats and /performances
    performances/
      PerformancesLayout.astro   # head, header and footer for /performances pages
      PerformanceLeaderboard.tsx # season/stat pickers, leader cards, sortable table
      PlayerCharts.tsx           # charts on each player profile
  data/
    history.json
    matches.json
    players.json
    site.json
    team.json
  lib/
    adminMatchSeasons.ts         # which season each availability match is in, for the admin season picker
    performances.ts              # browser-safe formatting for /performances
    performancesData.ts          # adds squad IDs, roles and photos for /performances (build time)
    playerAnalytics.ts           # stats maths shared by admin Player stats and /performances
    playerAnalyticsData.ts       # flattens every scorecard into per-match records (build time)
    playerOfTheWeek.ts           # loads winners at build time
    playerOfTheWeekAdminData.ts  # scorecard figures for the admin form
    playerOfTheWeekFigures.ts
    siteImages.ts                # build-time image resizing
    sitePhotosAdminData.ts       # current photos and squads for the admin form
  pages/
    index.astro
    build-info.json.ts           # deployed commit, used to tell when a publish is live
    admin/
      index.astro
    availability/
      respond.astro
    performances/
      index.astro                # leaderboard
      [player].astro             # one profile per player
    player-of-the-week/
      index.astro
      [date].astro
  services/
    adminApi.ts
    availabilityApi.ts
  styles/
    global.css
    scorecard.css
    player-of-the-week.css
    performances.css
    admin.css
    availability.css
public/
  brand/
  players/
  score_cards/
  season_results/
  season_statistics/
  upcoming_schedules/
backend/        # availability/admin API - see backend/README.md
infrastructure/ # AWS SAM template for the backend above
scripts/        # one-off tools, e.g. generate-world-map.mjs for the Analytics map
```

`src/components/TeamDashboard.tsx` contains the interactive dashboard. `src/pages/index.astro` loads the local data and defines document and social metadata. Site text and shared settings are in `src/data/site.json`; team details are in `src/data/team.json`. Global styles are in `src/styles/global.css`, with scorecard-specific styles in `src/styles/scorecard.css`. Player of the Week is rendered on the homepage by `PlayerOfTheWeekSection.tsx` and on its share pages by `PlayerOfTheWeekPage.astro`, both fed by `src/lib/playerOfTheWeek.ts`.

`src/pages/performances/` holds the player performances pages. They build their numbers from the scorecards with the same code as the admin Player stats tab (`src/lib/playerAnalyticsData.ts` and `src/lib/playerAnalytics.ts`), so the two always agree. Copy is under `performances` in `site.json`, and styles are in `src/styles/performances.css`. The leaderboard is one React island, and each profile is static HTML plus a charts island.

`src/pages/availability/respond.astro` and `src/pages/admin/index.astro` (with `src/components/admin/`) are a separate page and admin panel for the match-availability and Player of the Week publishing features, with their own stylesheets (`src/styles/availability.css`, `src/styles/admin.css`) and their own API clients (`src/services/availabilityApi.ts`, `src/services/adminApi.ts`). They never import anything from the dashboard above, and the dashboard never imports from them — see [Match Availability & Admin](#match-availability--admin).

## Season Data

Season data is read recursively from `public/`. The active naming convention includes the season and division, for example:

```text
public/players/2026_MAY_SUPREME_DIVISION/
public/season_results/2026_MAY_SUPREME_DIVISION/
public/season_statistics/2026_MAY_SUPREME_DIVISION/
public/score_cards/2026_MAY_SUPREME_DIVISION/

public/players/2026_SEPTEMBER_SUPREME_DIVISION/
public/season_results/2026_SEPTEMBER_SUPREME_DIVISION/
public/season_statistics/2026_SEPTEMBER_SUPREME_DIVISION/
public/score_cards/2026_SEPTEMBER_SUPREME_DIVISION/
```

The Matches season selector updates the results, roster, and season statistics together. It defaults to the newest available September season, falling back to the first available season if no September season exists. The Record Book selects its two newest seasons independently, ordered by year and season month.

When adding a season, provide matching results, player, and statistics files using the conventions and JSON shapes already present. Scorecards and upcoming schedules are optional; add them under their corresponding directories when available.

## Data and Brand Assets

- `public/players/` — season rosters
- `public/season_results/` — season match results
- `public/season_statistics/` — batting, bowling, and fielding statistics
- `public/score_cards/` — detailed match scorecards
- `public/upcoming_schedules/` — scheduled fixtures
- `src/assets/history_images/` — images for the Our Story carousel
- `src/assets/banner_images/` — hero banner images
- `src/assets/ground_images/` — fallback ground image
- `src/assets/player_images/` — player photos, named `{playerId}.png` or `.jpg`
- `src/assets/player_of_the_week/{season}/` — Player of the Week posters and details
- `src/assets/sponsors/` — sponsor logos; each needs a matching entry (`file`, `name`, `url`) in `sponsors` in `site.json`

- `public/brand/favicon.png` — browser favicon
- `public/brand/Open-graph-image.png` — Open Graph and Twitter share image

Images under `src/assets/` are resized and compressed automatically at build time, so add full-size originals there. Only the compressed copies are published. Banner and Our Story photos show in filename order; the admin panel's **Site photos** tab manages all three folders and keeps that order with a number prefix (`010__`, `020__`, …).

## Player of the Week Files

Winners live in per-season folders named like the season data, e.g. `src/assets/player_of_the_week/2026_SEPTEMBER_SUPREME_DIVISION/`:

- `{YYYY-MM-DD}__{playerId}.jpg` (or `.png`) — the 9:16 poster
- `{YYYY-MM-DD}__{playerId}.json` — `playerName` and `opponent` (required); `competition`, `batting`, `bowling`, `fielding`, `wicketKeeping`, `caption` (optional)
- `{YYYY-MM-DD}__{playerId}__share.jpg` — optional 1200x630 link-preview image; the poster is used otherwise

The easiest way to add one is the **Player of the Week** tab in the admin panel (`/admin`), which writes these files for you. A misnamed file, a poster without its `.json`, or two winners on one date fails the build rather than disappearing silently.

History timeline copy is maintained in `src/data/history.json`. Other static fallback data is in `src/data/`.

## Player Performances

`/performances/` and every `/performances/{playerId}/` profile are built from the **match scorecards** in `public/score_cards/`, not from the season statistics files. A new scorecard (uploaded through the admin panel or added by hand) shows up on these pages, and in the admin Player stats tab, on the next deploy.

- Players are matched by name between scorecards and squad files. Each profile URL uses the player's ID from the newest squad file they're in.
- Players who don't bat in an innings ("did not bat") aren't counted as innings.
- Fielding credit only goes to members of that match's XI. A shortened fielder name in a scorecard, like "Hasanka C", is matched when exactly one player in the XI fits.
- If a player's figures here don't match the season statistics files, a scorecard is usually wrong: a spell or catch under the wrong name, for example. Fix the scorecard JSON and both agree again.

## Local Development

Use Node.js 22, version 22.23.4 or newer. That's the minimum for the Astro version in `package-lock.json`, and `npm run check` and `npm run build` refuse to run on older versions.

Install dependencies:

```bash
npm install
```

Start the development server:

```bash
npm run dev -- --host 0.0.0.0
```

Open `http://localhost:4321/` in a browser.

## Validation and Build

Run Astro and TypeScript diagnostics:

```bash
npm run check
```

Build the static site into `dist/`:

```bash
npm run build
```

Preview the production build locally:

```bash
npm run preview -- --host 0.0.0.0
```

## Match Availability & Admin

A second, independently deployed feature lives alongside the dashboard:

- **Players** get a one-time emailed link to confirm availability for an upcoming match (`/availability/respond`) — no account needed. Invitations, reminders, and a closing summary email are sent automatically on a daily schedule.
- **Captain/vice-captain** sign in to an admin panel (`/admin`) with a one-time 6-digit emailed code (no password). The Availability tab shows one season at a time (picked from the schedule files at build time, since availability records don't store a season), split into Upcoming and Completed matches; **Refresh** re-reads only that season's upcoming matches. On a match's page the captain picks the squad, which emails the selected players, and can then **Copy for WhatsApp** the saved squad.
- **Player of the Week** can be published from the same admin panel by the captain, vice-captain or site owner. The backend commits the poster and details to `main` through the GitHub API, which triggers the normal site deploy; a follow-up function waits until the new page is live, then emails the winner and the publishers. All emails use the Ceylon Sharks email template.
- **Site photos** (same three people): the admin panel's Site photos tab adds, removes and reorders the banner and Our Story photos and uploads player photos (saved as `{playerId}.jpg`, picked from a season's squad), each section in its own tab. Everything publishes as one commit; once `/build-info.json` shows the site was rebuilt from it, the publishers get a "Site photos are live" email.
- **Schedule** (same three people): the admin panel's Schedule tab adds, changes and removes fixtures in `public/upcoming_schedules/{SEASON}__SCHEDULE__{YEAR}.json` (creating the file for a season that has none), one commit per change. The availability coordinator reads the same file, so a knockout match added there gets invitations, reminders and a closing summary like any league match. For a match added too late for the automatic invitations (under 3 days out), each upcoming match shows a **Send availability invitations** button; availability then closes the night before (or 2 hours before a same-day start). Once invitations have gone out, the match shows how many players they reached; if some failed (e.g. an address not yet verified in SES), it lists who and offers to retry just those players. Players who already got an invitation are never emailed again.
- **Uploads** (same three people): the admin panel's Uploads tab takes schedule, scorecard and batting/bowling/fielding stats JSON files (e.g. from the CricClubs Results Reader extension) for an existing or new season, with any file names. Each file is recognised from its contents, checked, previewed and saved under the site's naming convention (scorecards also update the season results file); the whole batch is one commit, and the three admins get an email once it's live. See `backend/docs/operations.md`.
- **Access** (same three people): the admin panel's Access tab adds active squad players to the sign-in allowlist (Availability tab only) and emails them the link, or removes them, which signs them out on their next request. Each row shows the person's name, email and when they were last active (recorded at most every 15 minutes). The captain, vice-captain, site owner and team selector come from the backend's deploy settings and can't be removed there.
- **Analytics** (same three people): the admin panel's Analytics tab reads Google Analytics 4 through the GA4 Data API with a read-only service account whose key is in AWS SSM, and shows unique visitors per period and a map by country. See `backend/docs/operations.md` for the Google setup.
- The backend (`backend/`) is AWS Lambda + DynamoDB + API Gateway + SES + EventBridge, defined as code in `infrastructure/` and deployed separately by `.github/workflows/deploy-availability.yml`. It shares no code, no page, and no deployment with the dashboard above (Player of the Week publishing only adds files to the repo, which the dashboard picks up on its next build) — see `CLAUDE.md` for why that boundary is deliberate.
- See [backend/README.md](backend/README.md) for backend setup, local development, and deployment; `backend/docs/operations.md` for the operational runbook.

## Deployment

The dashboard is deployed to GitHub Pages by `.github/workflows/deploy.yml` when changes are pushed to the `main` branch, or when the workflow is manually triggered. The workflow installs dependencies, runs `npm run check` and `npm run build`, then publishes `dist/`.

The availability backend is deployed separately by `.github/workflows/deploy-availability.yml` on pushes to `main` that touch `backend/` or `infrastructure/`; see [backend/README.md](backend/README.md) for details.

To deploy the dashboard manually to another static host, publish the contents of `dist/` after a successful production build.