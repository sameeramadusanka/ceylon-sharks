import { useEffect, useState, type SyntheticEvent } from 'react';
import { CalendarDays, Image as ImageIcon, Settings, Users, type LucideIcon } from 'lucide-react';
import {
  fetchMatchDetail,
  fetchMatches,
  requestLoginCode,
  saveTeamSelection,
  verifyLoginCode,
  type AdminApiError,
  type AvailabilityStatus,
  type MatchDetail,
  type MatchListItem,
} from '../../services/adminApi';
import type { AdminPotwData } from '../../lib/playerOfTheWeekAdminData';
import type { AdminSitePhotosData } from '../../lib/sitePhotosAdminData';
import type { AdminMatchSeasons } from '../../lib/adminMatchSeasons';
import type { PlayerAnalyticsData } from '../../lib/playerAnalytics';
import PlayerOfTheWeekPublisher from './PlayerOfTheWeekPublisher';
import ScheduleManager from './ScheduleManager';
import AccessManager from './AccessManager';
import AnalyticsManager from './AnalyticsManager';
import PlayerStatsManager from './PlayerStatsManager';
import UploadsManager from './UploadsManager';
import SitePhotosManager from './SitePhotosManager';
import Snowfall from './Snowfall';
import QualifierFireworks from './QualifierFireworks';

type Phase = 'email' | 'requesting' | 'code' | 'verifying' | 'loading-matches' | 'matches' | 'potw' | 'photos' | 'schedule' | 'uploads' | 'access' | 'analytics' | 'player-stats' | 'loading-detail' | 'detail' | 'error' | 'signed-out';

const REDIRECT_SECONDS = 5;

/** The phases that are tabs (captain, vice-captain and site owner only). */
type TabPhase = Extract<Phase, 'matches' | 'schedule' | 'player-stats' | 'potw' | 'photos' | 'uploads' | 'access' | 'analytics'>;

// Tabs in four groups: on phones the groups make a bottom bar and each group's tabs sit at the top.
const TAB_GROUPS: { label: string; icon: LucideIcon; tabs: { phase: TabPhase; label: string }[] }[] = [
  {
    label: 'Matches',
    icon: CalendarDays,
    tabs: [
      { phase: 'matches', label: 'Availability' },
      { phase: 'schedule', label: 'Schedule' },
    ],
  },
  {
    label: 'Players',
    icon: Users,
    tabs: [
      { phase: 'player-stats', label: 'Player stats' },
      { phase: 'potw', label: 'Player of the Week' },
    ],
  },
  {
    label: 'Site',
    icon: ImageIcon,
    tabs: [
      { phase: 'photos', label: 'Site photos' },
      { phase: 'uploads', label: 'Uploads' },
    ],
  },
  {
    label: 'Admin',
    icon: Settings,
    tabs: [
      { phase: 'access', label: 'Access' },
      { phase: 'analytics', label: 'Analytics' },
    ],
  },
];

const TAB_PHASES: ReadonlySet<Phase> = new Set(TAB_GROUPS.flatMap((group) => group.tabs.map((tab) => tab.phase)));

interface Session {
  token: string;
  email: string;
}

const SESSION_STORAGE_KEY = 'ceylonsharks-admin-session';

const STATUS_LABELS: Record<AvailabilityStatus, string> = {
  AVAILABLE: 'Available',
  UNAVAILABLE: 'Unavailable',
  MAYBE: 'Maybe',
  NOT_SUBMITTED: 'No response',
};

const STATUS_ORDER: AvailabilityStatus[] = ['AVAILABLE', 'UNAVAILABLE', 'MAYBE', 'NOT_SUBMITTED'];

// Player table only: Available, Maybe, Unavailable, No response - distinct from STATUS_ORDER above,
// which drives the count chips and stays in sync with the backend's count object field order.
const PLAYER_SORT_ORDER: Record<AvailabilityStatus, number> = { AVAILABLE: 0, MAYBE: 1, UNAVAILABLE: 2, NOT_SUBMITTED: 3 };

function sortPlayersByStatus(players: MatchDetail['players']): MatchDetail['players'] {
  return [...players].sort((a, b) => PLAYER_SORT_ORDER[a.availability] - PLAYER_SORT_ORDER[b.availability] || a.playerName.localeCompare(b.playerName));
}

/** Today in the browser's time zone, YYYY-MM-DD (same as the Schedule tab). */
function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Still being tracked: match day or later. Past matches' availability doesn't change, so Refresh leaves them alone. */
function isActiveMatch(match: Pick<MatchListItem, 'matchDate'>): boolean {
  return match.matchDate >= todayIso();
}

/** Puts fresh per-match figures into the list, keeping its order and leaving every other match as it was. */
function withFreshCounts(list: MatchListItem[], details: MatchDetail[]): MatchListItem[] {
  const fresh = new Map(details.map((detail) => [detail.matchId, detail]));
  return list.map((match) => {
    const detail = fresh.get(match.matchId);
    return detail ? { ...match, counts: detail.counts, totalInvited: detail.players.length } : match;
  });
}

function sameSelection(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((email) => b.has(email));
}

/** "2026-12-05" -> "Sat 5 Dec 2026" (as written, whatever the viewer's time zone). */
function displayMatchDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(',', '');
}

/** The saved squad as a WhatsApp message: *bold* heading, match details, then a numbered A-Z list. */
function squadMessageText(match: MatchDetail): string {
  const names = match.players
    .filter((player) => player.selected)
    .map((player) => player.playerName)
    .sort((a, b) => a.localeCompare(b));
  const details = [displayMatchDate(match.matchDate), match.time, match.ground].filter(Boolean).join(' · ');
  return [`*Ceylon Sharks squad vs ${match.opponent}*`, `${match.competition} · ${details}`, '', ...names.map((name, index) => `${index + 1}. ${name}`)].join('\n');
}

/** Clipboard API where allowed; otherwise the old select-and-copy, e.g. on older phones. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  }
}

function savedSelection(detail: MatchDetail): Set<string> {
  return new Set(detail.players.filter((player) => player.selected).map((player) => player.playerEmail));
}

function displayTime(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function loadStoredSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    return parsed.token && parsed.email ? parsed : null;
  } catch {
    return null;
  }
}

function storeSession(session: Session): void {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

function clearStoredSession(): void {
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

interface AdminPanelProps {
  /** Build-time scorecard/squad data for the Player of the Week form. */
  potwData: AdminPotwData;
  /** Build-time thumbnails and season squads for the Site photos tab. */
  photosData: AdminSitePhotosData;
  /** Build-time season of each availability match, for the season picker. */
  matchSeasons: AdminMatchSeasons;
  /** Build-time per-match performance records for the Player stats tab. */
  playerStats: PlayerAnalyticsData;
}

/** Picker value for matches that aren't in any schedule file (shown only when there are some). */
const OTHER_SEASON = 'OTHER';

const seasonLabel = (season: string) =>
  season === OTHER_SEASON
    ? 'Other matches'
    : season
        .split('_')
        .map((part) => (/^\d+$/.test(part) ? part : part.charAt(0) + part.slice(1).toLowerCase()))
        .join(' ');

// Knockout stages get the same badge as the Schedule tab; league matches get none.
// Invitations sent before QF1/QF2 were renamed still carry the old names.
const RENAMED_STAGES: Record<string, string> = { QF1: 'Qualifier 1', QF2: 'Qualifier 2' };
const stageLabel = (competition: string | undefined): string => {
  const name = competition?.trim() ?? '';
  return name === '' || name === 'League' ? '' : (RENAMED_STAGES[name] ?? name);
};

export default function AdminPanel({ potwData, photosData, matchSeasons, playerStats }: AdminPanelProps) {
  const [phase, setPhase] = useState<Phase>('email');
  const [session, setSession] = useState<Session | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [matches, setMatches] = useState<MatchListItem[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<MatchDetail | null>(null);
  const [redirectCountdown, setRedirectCountdown] = useState(REDIRECT_SECONDS);
  const [squadSelection, setSquadSelection] = useState<Set<string>>(new Set());
  const [savingSquad, setSavingSquad] = useState(false);
  const [squadMessage, setSquadMessage] = useState('');
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [canPublishPotw, setCanPublishPotw] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const [selectedSeason, setSelectedSeason] = useState('');
  const [lastTabInGroup, setLastTabInGroup] = useState<Record<string, TabPhase>>({});

  useEffect(() => {
    if (phase !== 'signed-out') return;
    setRedirectCountdown(REDIRECT_SECONDS);
    const interval = setInterval(() => {
      setRedirectCountdown((seconds) => {
        if (seconds <= 1) {
          window.location.href = import.meta.env.BASE_URL || '/';
          return 0;
        }
        return seconds - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [phase]);

  async function loadMatches(activeSession: Session) {
    setPhase('loading-matches');
    try {
      const result = await fetchMatches(activeSession.token);
      setMatches(result.matches);
      setRefreshedAt(new Date());
      setRefreshError('');
      setCanPublishPotw(result.canPublishPlayerOfTheWeek);
      // ?tab=uploads (the CricClubs extension's "Send to Ceylon Sharks") opens the Uploads tab after sign-in.
      const wantsUploads = new URLSearchParams(window.location.search).get('tab') === 'uploads';
      setPhase(wantsUploads && result.canPublishPlayerOfTheWeek ? 'uploads' : 'matches');
    } catch (error) {
      const apiError = error as AdminApiError;
      if (apiError.status === 401) {
        clearStoredSession();
        setSession(null);
        setErrorMessage('Your session has expired - please sign in again.');
        setPhase('email');
        return;
      }
      setErrorMessage(apiError.message);
      setPhase('error');
    }
  }

  useEffect(() => {
    const stored = loadStoredSession();
    if (!stored) return;
    setSession(stored);
    loadMatches(stored);
  }, []);

  async function submitEmail(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = emailInput.trim().toLowerCase();
    if (!email) return;
    setPhase('requesting');
    setErrorMessage('');
    try {
      const message = await requestLoginCode(email);
      setInfoMessage(message);
      setPhase('code');
    } catch (error) {
      setErrorMessage((error as AdminApiError).message);
      setPhase('error');
    }
  }

  async function submitCode(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = codeInput.trim();
    if (!code) return;
    setPhase('verifying');
    setErrorMessage('');
    try {
      const result = await verifyLoginCode(emailInput.trim().toLowerCase(), code);
      const newSession: Session = { token: result.sessionToken, email: result.email };
      storeSession(newSession);
      setSession(newSession);
      setCodeInput('');
      await loadMatches(newSession);
    } catch (error) {
      setErrorMessage((error as AdminApiError).message);
      setPhase('code');
    }
  }

  async function openMatch(matchId: string) {
    if (!session) return;
    setPhase('loading-detail');
    setErrorMessage('');
    try {
      const detail = await fetchMatchDetail(session.token, matchId);
      setSelectedMatch(detail);
      setSquadSelection(savedSelection(detail));
      setSquadMessage('');
      setCopyStatus('idle');
      // The list row gets the same fresh counts, so going back doesn't show older ones.
      setMatches((current) => withFreshCounts(current, [detail]));
      setRefreshedAt(new Date());
      setRefreshError('');
      setPhase('detail');
    } catch (error) {
      const apiError = error as AdminApiError;
      if (apiError.status === 401) {
        clearStoredSession();
        setSession(null);
        setErrorMessage('Your session has expired - please sign in again.');
        setPhase('email');
        return;
      }
      setErrorMessage(apiError.message);
      setPhase('error');
    }
  }

  function refreshFailed(error: unknown) {
    const apiError = error as AdminApiError;
    if (apiError.status === 401) {
      expireSession();
      return;
    }
    setRefreshError(apiError.message);
  }

  /** Matches list: re-reads only the selected season's upcoming matches, one small request each. */
  async function refreshActiveMatches() {
    if (!session || refreshing) return;
    const active = upcomingMatches;
    if (active.length === 0) return;
    setRefreshing(true);
    setRefreshError('');
    try {
      const details = await Promise.all(active.map((match) => fetchMatchDetail(session.token, match.matchId)));
      setMatches((current) => withFreshCounts(current, details));
      setRefreshedAt(new Date());
    } catch (error) {
      refreshFailed(error);
    } finally {
      setRefreshing(false);
    }
  }

  /** Match page: re-reads its players. Unsaved squad ticks are kept; otherwise the squad follows what's saved. */
  async function refreshSelectedMatch() {
    if (!session || !selectedMatch || refreshing) return;
    setRefreshing(true);
    setRefreshError('');
    try {
      const detail = await fetchMatchDetail(session.token, selectedMatch.matchId);
      const untouched = sameSelection(squadSelection, savedSelection(selectedMatch));
      setSelectedMatch(detail);
      if (untouched) setSquadSelection(savedSelection(detail));
      setMatches((current) => withFreshCounts(current, [detail]));
      setRefreshedAt(new Date());
    } catch (error) {
      refreshFailed(error);
    } finally {
      setRefreshing(false);
    }
  }

  const renderRefresh = (onRefresh: () => void) => (
    <div className="ad-refresh">
      <button type="button" className="ad-link-button" onClick={onRefresh} disabled={refreshing}>
        {refreshing ? 'Refreshing…' : 'Refresh'}
      </button>
      <span className="ad-refresh__time" role="status">
        {refreshError ? <span className="ad-refresh__error">{refreshError}</span> : refreshedAt ? `Last Updated ${displayTime(refreshedAt)}` : ''}
      </span>
    </div>
  );

  // The schedule file's match ID first; failing that (a fixture changed after it was invited), the season whose dates cover it.
  const seasonOf = (match: MatchListItem): string =>
    matchSeasons.matchSeasons[match.matchId] ??
    matchSeasons.seasons.find((season) => season.firstDate <= match.matchDate && match.matchDate <= season.lastDate)?.season ??
    OTHER_SEASON;
  const seasonOptions = [...matchSeasons.seasons.map((season) => season.season), ...(matches.some((match) => seasonOf(match) === OTHER_SEASON) ? [OTHER_SEASON] : [])];
  // Until one is picked: the season of the next upcoming match, else the newest season that has matches, else the newest.
  const nextMatch = matches.filter(isActiveMatch).sort((a, b) => a.matchDate.localeCompare(b.matchDate))[0];
  const defaultSeason = (nextMatch && seasonOf(nextMatch)) ?? seasonOptions.find((season) => matches.some((match) => seasonOf(match) === season)) ?? seasonOptions[0] ?? '';
  const season = seasonOptions.includes(selectedSeason) ? selectedSeason : defaultSeason;
  const seasonMatches = matches.filter((match) => seasonOf(match) === season);

  // Like the Schedule tab: upcoming (from match day on) soonest first, completed newest first.
  const upcomingMatches = seasonMatches.filter(isActiveMatch).sort((a, b) => a.matchDate.localeCompare(b.matchDate));
  const completedMatches = seasonMatches.filter((match) => !isActiveMatch(match)).sort((a, b) => b.matchDate.localeCompare(a.matchDate));

  const renderMatchRow = (match: MatchListItem) => (
    <li key={match.matchId}>
      <button type="button" className="ad-match-row" onClick={() => openMatch(match.matchId)}>
        <div className="ad-match-row__main">
          <span className="ad-match-row__opponent">
            vs {match.opponent}
            {stageLabel(match.competition) && <span className="ad-schedule-format">{stageLabel(match.competition)}</span>}
          </span>
          <span className="ad-match-row__meta">
            {match.matchDate}
            {match.ground ? ` · ${match.ground}` : ''}
          </span>
        </div>
        <div className="ad-chip-row">
          {STATUS_ORDER.map((status) => (
            <span key={status} className={`ad-chip ad-chip--${status.toLowerCase()}`}>
              {match.counts[status]}
            </span>
          ))}
        </div>
      </button>
    </li>
  );

  async function copySquad() {
    if (!selectedMatch) return;
    setCopyStatus((await copyText(squadMessageText(selectedMatch))) ? 'copied' : 'failed');
  }

  function backToMatches() {
    setSelectedMatch(null);
    setPhase('matches');
  }

  function toggleSquadPlayer(playerEmail: string) {
    setSquadSelection((current) => {
      const next = new Set(current);
      if (next.has(playerEmail)) next.delete(playerEmail);
      else next.add(playerEmail);
      return next;
    });
  }

  async function saveSquad() {
    if (!session || !selectedMatch) return;
    setSavingSquad(true);
    setSquadMessage('');
    setCopyStatus('idle');
    try {
      const result = await saveTeamSelection(session.token, selectedMatch.matchId, Array.from(squadSelection));
      setSelectedMatch({
        ...selectedMatch,
        players: selectedMatch.players.map((player) => ({ ...player, selected: squadSelection.has(player.playerEmail) })),
      });
      const failedNote = result.failedNotifications.length ? ` (${result.failedNotifications.length} email(s) failed to send)` : '';
      setSquadMessage(`Squad saved. Notified ${result.notifiedCount} newly selected player(s).${failedNote}`);
    } catch (error) {
      const apiError = error as AdminApiError;
      if (apiError.status === 401) {
        clearStoredSession();
        setSession(null);
        setErrorMessage('Your session has expired - please sign in again.');
        setPhase('email');
        return;
      }
      setSquadMessage(apiError.message);
    } finally {
      setSavingSquad(false);
    }
  }

  function expireSession() {
    clearStoredSession();
    setSession(null);
    setErrorMessage('Your session has expired - please sign in again.');
    setPhase('email');
  }

  function signOut() {
    clearStoredSession();
    setSession(null);
    setEmailInput('');
    setCodeInput('');
    setMatches([]);
    setCanPublishPotw(false);
    setSelectedMatch(null);
    setInfoMessage('');
    setErrorMessage('');
    setPhase('signed-out');
  }

  const isSignedIn = session !== null;
  const showTabs = TAB_PHASES.has(phase);
  const activeGroup = TAB_GROUPS.find((group) => group.tabs.some((tab) => tab.phase === phase));

  /** Opens a tab and remembers it, so tapping its group in the bottom bar comes back to it. */
  function openTab(tab: TabPhase) {
    const group = TAB_GROUPS.find((item) => item.tabs.some((entry) => entry.phase === tab));
    if (group) setLastTabInGroup((current) => ({ ...current, [group.label]: tab }));
    // A new section starts at the top, as a new page would (matters on phones, where pages are long).
    if (tab !== phase) window.scrollTo({ top: 0 });
    setPhase(tab);
  }

  return (
    <div className={canPublishPotw && showTabs ? 'ad-page ad-page--bottom-nav' : 'ad-page'}>
      <div className={isSignedIn ? 'ad-shell ad-shell--wide' : 'ad-shell'}>
        <div className="ad-header">
          <div className="ad-brand-row">
            <img src="/brand/ceylon-sharks-logo.png" alt="" className="ad-logo" />
            <span className="ad-brand">Ceylon Sharks Admin</span>
          </div>
          {isSignedIn && (
            <button type="button" className="ad-link-button" onClick={signOut}>
              Sign out
            </button>
          )}
        </div>

        {phase === 'signed-out' && (
          <>
            <h1 className="ad-title">Signed out</h1>
            <p className="ad-subtitle">You've been signed out.</p>
            <p className="ad-status" role="status">
              Redirecting to the homepage in {redirectCountdown}s…
            </p>
            <button type="button" className="ad-link-button" onClick={() => setPhase('email')}>
              Sign in again
            </button>
          </>
        )}

        {phase === 'email' && (
          <>
            <h1 className="ad-title">Sign in</h1>
            <p className="ad-subtitle">Enter your email and we'll send you a one-time sign-in code.</p>
            <form onSubmit={submitEmail}>
              <div className="ad-field">
                <label htmlFor="ad-email">Email</label>
                <input id="ad-email" type="email" required value={emailInput} onChange={(event) => setEmailInput(event.target.value)} placeholder="you@example.com" />
              </div>
              <button type="submit" className="ad-button">
                Send code
              </button>
            </form>
          </>
        )}

        {phase === 'requesting' && (
          <p className="ad-status" role="status">
            Sending code…
          </p>
        )}

        {(phase === 'code' || phase === 'verifying') && (
          <>
            <h1 className="ad-title">Enter your code</h1>
            <p className="ad-subtitle">{infoMessage || 'If that email has admin access, a sign-in code was sent.'}</p>
            <form onSubmit={submitCode}>
              <div className="ad-field">
                <label htmlFor="ad-code">6-digit code</label>
                <input
                  id="ad-code"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  required
                  value={codeInput}
                  onChange={(event) => setCodeInput(event.target.value)}
                  disabled={phase === 'verifying'}
                  placeholder="000000"
                />
              </div>
              <button type="submit" className="ad-button" disabled={phase === 'verifying'}>
                {phase === 'verifying' ? 'Verifying…' : 'Sign in'}
              </button>
            </form>
            <button type="button" className="ad-link-button" onClick={() => setPhase('email')}>
              Use a different email
            </button>
          </>
        )}

        {phase === 'error' && (
          <>
            <h1 className="ad-title">Something went wrong</h1>
            <p className="ad-error" role="alert">
              {errorMessage}
            </p>
            <button type="button" className="ad-link-button" onClick={() => (session ? loadMatches(session) : setPhase('email'))}>
              Try again
            </button>
          </>
        )}

        {phase === 'loading-matches' && (
          <p className="ad-status" role="status">
            Loading matches…
          </p>
        )}

        {canPublishPotw && showTabs && (
          <>
            {/* Desktop: one row of tabs, grouped. Phones: the active group's tabs here, the groups in a bottom bar. */}
            <div className="ad-tabs" role="tablist" aria-label="Admin sections">
              {TAB_GROUPS.map((group) => (
                <div key={group.label} className="ad-tabs__group">
                  {group.tabs.map((tab) => (
                    <button key={tab.phase} type="button" role="tab" aria-selected={phase === tab.phase} className={phase === tab.phase ? 'ad-tab ad-tab--active' : 'ad-tab'} onClick={() => openTab(tab.phase)}>
                      {tab.label}
                    </button>
                  ))}
                </div>
              ))}
            </div>
            {activeGroup && (
              <div className="ad-subtabs" role="tablist" aria-label={activeGroup.label}>
                {activeGroup.tabs.map((tab) => (
                  <button key={tab.phase} type="button" role="tab" aria-selected={phase === tab.phase} className={phase === tab.phase ? 'ad-subtab ad-subtab--active' : 'ad-subtab'} onClick={() => openTab(tab.phase)}>
                    {tab.label}
                  </button>
                ))}
              </div>
            )}
            <nav className="ad-bottom-nav" aria-label="Admin sections">
              {TAB_GROUPS.map((group) => {
                const Icon = group.icon;
                const current = group === activeGroup;
                return (
                  <button key={group.label} type="button" className={current ? 'ad-bottom-nav__item ad-bottom-nav__item--active' : 'ad-bottom-nav__item'} aria-current={current ? 'page' : undefined} onClick={() => openTab(lastTabInGroup[group.label] ?? group.tabs[0].phase)}>
                    <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
                    <span>{group.label}</span>
                  </button>
                );
              })}
            </nav>
          </>
        )}

        {phase === 'potw' && session && canPublishPotw && <PlayerOfTheWeekPublisher data={potwData} sessionToken={session.token} onSessionExpired={expireSession} />}
        {phase === 'photos' && session && canPublishPotw && <SitePhotosManager data={photosData} sessionToken={session.token} onSessionExpired={expireSession} />}
        {phase === 'uploads' && session && canPublishPotw && <UploadsManager sessionToken={session.token} onSessionExpired={expireSession} />}
        {phase === 'access' && session && canPublishPotw && <AccessManager sessionToken={session.token} onSessionExpired={expireSession} />}
        {phase === 'analytics' && session && canPublishPotw && <AnalyticsManager sessionToken={session.token} onSessionExpired={expireSession} />}
        {phase === 'player-stats' && session && canPublishPotw && <PlayerStatsManager data={playerStats} />}
        {phase === 'schedule' && session && canPublishPotw && <ScheduleManager scorecardDates={potwData.matches.map((match) => `${match.season}/${match.date}`)} sessionToken={session.token} onSessionExpired={expireSession} />}

        {phase === 'matches' && (
          <>
            <h1 className="ad-title">Matches</h1>
            <p className="ad-subtitle">Signed in as {session?.email}</p>
            {seasonOptions.length > 1 && (
              <div className="ad-field">
                <label htmlFor="ad-matches-season">Season</label>
                <select id="ad-matches-season" value={season} onChange={(event) => setSelectedSeason(event.target.value)}>
                  {seasonOptions.map((option) => (
                    <option key={option} value={option}>
                      {seasonLabel(option)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {upcomingMatches.length > 0 && renderRefresh(refreshActiveMatches)}
            {seasonMatches.length === 0 ? (
              <p className="ad-empty">{matches.length === 0 ? 'No matches yet.' : 'No availability invitations for this season yet.'}</p>
            ) : (
              <>
                <section className="ad-schedule-section">
                  <h2 className="ad-schedule-section__title">
                    Upcoming <span>({upcomingMatches.length})</span>
                  </h2>
                  {upcomingMatches.length === 0 ? <p className="ad-empty">No upcoming matches.</p> : <ul className="ad-match-list">{upcomingMatches.map(renderMatchRow)}</ul>}
                </section>
                <section className="ad-schedule-section">
                  <h2 className="ad-schedule-section__title">
                    Completed <span>({completedMatches.length})</span>
                  </h2>
                  {completedMatches.length === 0 ? <p className="ad-empty">No completed matches yet.</p> : <ul className="ad-match-list">{completedMatches.map(renderMatchRow)}</ul>}
                </section>
              </>
            )}
          </>
        )}

        {phase === 'loading-detail' && (
          <p className="ad-status" role="status">
            Loading match…
          </p>
        )}

        {phase === 'detail' && selectedMatch && (
          <>
            <button type="button" className="ad-link-button ad-back" onClick={backToMatches}>
              ← All matches
            </button>
            <h1 className="ad-title">vs {selectedMatch.opponent}</h1>
            <p className="ad-subtitle">
              {selectedMatch.competition} · {selectedMatch.matchDate}
              {selectedMatch.time ? ` · ${selectedMatch.time}` : ''}
              {selectedMatch.ground ? ` · ${selectedMatch.ground}` : ''}
            </p>
            {isActiveMatch(selectedMatch) && renderRefresh(refreshSelectedMatch)}

            <div className="ad-chip-row ad-chip-row--summary">
              {STATUS_ORDER.map((status) => (
                <span key={status} className={`ad-chip ad-chip--${status.toLowerCase()}`}>
                  {STATUS_LABELS[status]} ({selectedMatch.counts[status]})
                </span>
              ))}
            </div>

            <table className="ad-player-table">
              <thead>
                <tr>
                  {selectedMatch.canSelectTeam && <th>Select</th>}
                  <th>Player</th>
                  <th>Status</th>
                  <th>Comments</th>
                </tr>
              </thead>
              <tbody>
                {sortPlayersByStatus(selectedMatch.players).map((player) => (
                  <tr key={player.playerEmail}>
                    {selectedMatch.canSelectTeam && (
                      <td>
                        <input
                          type="checkbox"
                          checked={squadSelection.has(player.playerEmail)}
                          onChange={() => toggleSquadPlayer(player.playerEmail)}
                          aria-label={`Select ${player.playerName} for the squad`}
                        />
                      </td>
                    )}
                    <td>
                      {player.playerName}
                      {/* The saved squad (not unsaved ticks), so it matches who was notified; every admin sees it. */}
                      {player.selected && <span className="ad-selected-stamp">Selected</span>}
                    </td>
                    <td>
                      <span className={`ad-chip ad-chip--${player.availability.toLowerCase()}`}>{STATUS_LABELS[player.availability]}</span>
                    </td>
                    <td className="ad-player-table__comments">{player.comments}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            {selectedMatch.canSelectTeam && (
              <div className="ad-squad-actions">
                <button type="button" className="ad-button ad-squad-save" onClick={saveSquad} disabled={savingSquad}>
                  {savingSquad ? 'Saving…' : 'Save squad & notify'}
                </button>
                {squadMessage && (
                  <p className="ad-status" role="status">
                    {squadMessage}
                  </p>
                )}
              </div>
            )}

            {/* Captain only, like squad selection. Copies the saved squad (not unsaved ticks), so what's posted matches who was notified. */}
            {selectedMatch.canSelectTeam && selectedMatch.players.some((player) => player.selected) && (
              <div className="ad-squad-share">
                <div className="ad-squad-share__head">
                  <span className="ad-squad-share__label">WhatsApp message</span>
                  <button type="button" className="ad-button ad-button--secondary" onClick={copySquad} disabled={!sameSelection(squadSelection, savedSelection(selectedMatch))}>
                    {copyStatus === 'copied' ? 'Copied ✓' : 'Copy for WhatsApp'}
                  </button>
                </div>
                <pre className="ad-squad-share__preview">{squadMessageText(selectedMatch)}</pre>
                {!sameSelection(squadSelection, savedSelection(selectedMatch)) && <p className="ad-squad-share__note">Save the squad first to copy the new one.</p>}
                {copyStatus === 'failed' && <p className="ad-squad-share__note ad-squad-share__note--error">Couldn't copy. Select the message above and copy it by hand.</p>}
              </div>
            )}
          </>
        )}
      </div>
      {/* Same wording as the main site's footer; the year follows the calendar. */}
      <footer className="ad-footer">© {new Date().getFullYear()} CEYLON SHARKS</footer>
      {/* Christmas snow: switched off for now (SNOW_ENABLED in Snowfall.tsx); when on, only between 1 December and 6 January. */}
      <Snowfall />
      {/* Qualifier celebration: 5 s of fireworks each time the panel opens, until the end of qualifier day. */}
      <QualifierFireworks />
    </div>
  );
}
