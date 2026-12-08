import { useEffect, useMemo, useState, type SyntheticEvent } from 'react';
import { changeSchedule, fetchSchedule, type AdminApiError, type ScheduleChange, type ScheduleItem, type ScheduleMatchInput, type ScheduleOverview } from '../../services/adminApi';

// Admin "Schedule" tab: the league fixtures are published when a season starts;
// this adds the knockout matches (QF, semi final, final) later, and fixes a
// date, time or ground. Each save is one commit to the season's schedule file,
// which the site and the availability emails both read.

/** Start times the league uses; "Another time…" takes any other, and an edited match keeps its own time even if it isn't one of these. */
const TIME_SLOTS = ['7:30 AM', '9:45 AM', '12:00 PM', '2:15 PM', '4:30 PM'];
const OTHER_OPPONENT = '__other__';
const OTHER_TIME = '__other__';

/** "14:05" from a time input -> "2:05 PM", the form the schedule files use; '' if it isn't a time. */
function toDisplayTime(value: string): string {
  const parsed = value.match(/^(\d{2}):(\d{2})/);
  if (!parsed) return '';
  const hour = Number(parsed[1]);
  return `${hour % 12 || 12}:${parsed[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

interface ScheduleManagerProps {
  /** `${season}/${date}` of every match with a scorecard on the site (build time), so today's played match counts as completed. */
  scorecardDates: string[];
  sessionToken: string;
  onSessionExpired: () => void;
}

/** otherTime is a time input's "HH:MM" (24-hour), used when `time` is OTHER_TIME. */
type Draft = ScheduleMatchInput & { otherOpponent: string; otherTime: string };

const seasonLabel = (season: string) =>
  season
    .split('_')
    .map((part) => (/^\d+$/.test(part) ? part : part.charAt(0) + part.slice(1).toLowerCase()))
    .join(' ');

function displayDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** Today's date (YYYY-MM-DD) on this device, to compare with schedule dates. */
function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** "Sat 5 Dec, 11:59 pm" on the club's clock (Singapore), whatever the device's timezone. */
function displayClosing(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime())
    ? iso
    : parsed.toLocaleString('en-GB', { timeZone: 'Asia/Singapore', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}

function emptyDraft(overview: ScheduleOverview): Draft {
  return { format: overview.formats.find((format) => format !== 'League') ?? overview.formats[0] ?? '', opponent: '', otherOpponent: '', date: '', time: TIME_SLOTS[1], otherTime: '', ground: overview.grounds[0] ?? '' };
}

export default function ScheduleManager({ scorecardDates, sessionToken, onSessionExpired }: ScheduleManagerProps) {
  const [overview, setOverview] = useState<ScheduleOverview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [season, setSeason] = useState('');
  /** The match being edited, or 'new' for the add form; null when the form is closed. */
  const [editing, setEditing] = useState<ScheduleItem | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [result, setResult] = useState<{ summary: string; commitUrl?: string } | null>(null);

  function handleError(error: unknown, show: (message: string) => void) {
    const apiError = error as AdminApiError;
    if (apiError.status === 401) onSessionExpired();
    else show(apiError.message);
  }

  async function load() {
    setLoadError('');
    try {
      const data = await fetchSchedule(sessionToken);
      setOverview(data);
      setSeason((current) => (current && data.seasons.some((item) => item.season === current) ? current : (data.seasons[0]?.season ?? '')));
    } catch (error) {
      handleError(error, setLoadError);
    }
  }

  useEffect(() => {
    load();
    // Load once per sign-in.
  }, [sessionToken]);

  // Invitations take about a second per player; check back once they've had time to go out.
  const anySending = overview?.seasons.some((item) => item.matches.some((match) => match.invitations?.status === 'sending')) ?? false;
  useEffect(() => {
    if (!anySending) return undefined;
    const timer = window.setTimeout(() => load(), 45_000);
    return () => window.clearTimeout(timer);
  }, [anySending, overview]);

  const matches = useMemo(() => overview?.seasons.find((item) => item.season === season)?.matches ?? [], [overview, season]);
  const opponentChoices = useMemo(() => {
    const names = new Set(overview?.opponents ?? []);
    if (editing && editing !== 'new') names.add(editing.opponent);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [overview, editing]);
  const timeChoices = editing && editing !== 'new' && !TIME_SLOTS.includes(editing.time) && editing.time ? [...TIME_SLOTS, editing.time] : TIME_SLOTS;

  function openForm(match: ScheduleItem | 'new') {
    if (!overview) return;
    setEditing(match);
    setFormError('');
    setResult(null);
    setDraft(match === 'new' ? emptyDraft(overview) : { format: match.format, opponent: match.opponent, otherOpponent: '', date: match.date, time: match.time, otherTime: '', ground: match.ground });
  }

  function closeForm() {
    setEditing(null);
    setDraft(null);
    setFormError('');
  }

  async function submit(change: ScheduleChange) {
    setSaving(true);
    setFormError('');
    try {
      const response = await changeSchedule(sessionToken, change);
      setOverview({ seasons: response.seasons, opponents: response.opponents, formats: response.formats, grounds: response.grounds });
      setResult({ summary: response.summary, commitUrl: response.commitUrl });
      closeForm();
    } catch (error) {
      handleError(error, setFormError);
    } finally {
      setSaving(false);
    }
  }

  function save(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !editing) return;
    const opponent = (draft.opponent === OTHER_OPPONENT ? draft.otherOpponent : draft.opponent).trim();
    if (!opponent) {
      setFormError('Choose the opponent.');
      return;
    }
    const time = draft.time === OTHER_TIME ? toDisplayTime(draft.otherTime) : draft.time;
    if (!time) {
      setFormError('Enter the start time.');
      return;
    }
    const match: ScheduleMatchInput = { format: draft.format, opponent, date: draft.date, time, ground: draft.ground };
    submit(editing === 'new' ? { action: 'add', season, match } : { action: 'update', season, key: editing.key, match });
  }

  function sendInvitations(match: ScheduleItem) {
    const closes = match.invitations?.closesAt ? ` Availability closes ${displayClosing(match.invitations.closesAt)}.` : '';
    const missed = match.invitations?.status === 'failed' ? (match.invitations.delivery?.failed.length ?? 0) : 0;
    // Players invited on an earlier attempt are skipped, so a retry only emails the ones who missed out.
    const recipients = missed > 0 ? `the ${missed === 1 ? 'player' : `${missed} players`} who didn't get them last time` : 'every active player';
    if (!window.confirm(`Email availability invitations for ${match.format} vs ${match.opponent} on ${displayDate(match.date)} to ${recipients} now?${closes}`)) return;
    setResult(null);
    closeForm();
    submit({ action: 'invite', season, key: match.key });
  }

  function remove(match: ScheduleItem) {
    if (!window.confirm(`Remove ${match.format} vs ${match.opponent} on ${displayDate(match.date)} from the schedule?`)) return;
    setResult(null);
    submit({ action: 'delete', season, key: match.key });
  }

  // Completed: before today, or its scorecard is on the site (newest first). Upcoming: the rest (soonest first).
  const today = todayIso();
  const isCompleted = (match: ScheduleItem) => match.date < today || scorecardDates.includes(`${season}/${match.date}`);
  const upcoming = matches.filter((match) => !isCompleted(match));
  const completed = matches.filter(isCompleted).reverse();

  // Availability invitations: the daily job sends them 5 days before; for a match added later
  // than that, a captain can send them here (with a closing time that still works).
  const renderInvitations = (match: ScheduleItem) => {
    const invitations = match.invitations;
    if (!invitations) return null;
    const delivery = invitations.delivery;
    if (invitations.status === 'sent') {
      const reached = delivery ? ` to ${delivery.total} ${delivery.total === 1 ? 'player' : 'players'}` : '';
      return <span className="ad-schedule-invite ad-schedule-invite--sent">Availability invitations sent{reached}{invitations.closesAt ? ` · closes ${displayClosing(invitations.closesAt)}` : ''}</span>;
    }
    if (invitations.status === 'sending') return <span className="ad-schedule-invite">Sending availability invitations…</span>;
    if (invitations.status === 'failed' && delivery && delivery.failed.length > 0) {
      // Most players usually did get theirs; say exactly who didn't, so it's clear what a retry will do.
      const missed = delivery.failed.length;
      return (
        <div className="ad-schedule-invite ad-schedule-invite--partial">
          Availability invitations sent to {delivery.sent} of {delivery.total} players. Not delivered to:
          <ul className="ad-schedule-invite__failed">
            {delivery.failed.map((player) => (
              <li key={player.email}>
                {player.name} <span className="ad-schedule-invite__email">({player.email})</span>
              </li>
            ))}
          </ul>
          {invitations.sendable ? (
            <button type="button" className="ad-link-button" onClick={() => sendInvitations(match)} disabled={saving}>
              Retry the {missed === 1 ? '1 player' : `${missed} players`} who missed out
            </button>
          ) : (
            'Too close to the start to retry.'
          )}
        </div>
      );
    }
    if (invitations.sendable && invitations.status !== 'failed' && invitations.automaticDate) {
      // The daily run will still send them by itself; sending now just gives players longer to answer.
      return (
        <span className="ad-schedule-invite">
          Availability invitations go out automatically on {displayDate(invitations.automaticDate)} at 8:00 AM.{' '}
          <button type="button" className="ad-link-button" onClick={() => sendInvitations(match)} disabled={saving}>
            Send them now instead
          </button>
        </span>
      );
    }
    if (invitations.sendable) {
      return (
        <span className="ad-schedule-invite">
          {invitations.status === 'failed' ? 'Sending failed last time. ' : 'Too late for the automatic invitations. '}
          <button type="button" className="ad-link-button" onClick={() => sendInvitations(match)} disabled={saving}>
            Send availability invitations
          </button>
        </span>
      );
    }
    if (invitations.automaticDate) return <span className="ad-schedule-invite">Availability invitations go out automatically on {displayDate(invitations.automaticDate)} at 8:00 AM</span>;
    if (invitations.tooLate) return <span className="ad-schedule-invite">Too close to the start to send availability invitations</span>;
    return null;
  };

  // Completed matches are read-only: only upcoming ones get Edit and Remove.
  const renderRow = (match: ScheduleItem, editable: boolean) => (
    <li key={match.key} className={editing !== 'new' && editing?.key === match.key ? 'ad-schedule-row ad-schedule-row--editing' : 'ad-schedule-row'}>
      <div className="ad-match-row__main">
        <span className="ad-match-row__opponent">
          vs {match.opponent}
          {match.format !== 'League' && <span className="ad-schedule-format">{match.format}</span>}
        </span>
        <span className="ad-match-row__meta">
          {displayDate(match.date)} · {match.time} · {match.ground}
        </span>
        {editable && renderInvitations(match)}
      </div>
      {editable && (
        <div className="ad-schedule-row__actions">
          <button type="button" className="ad-link-button" onClick={() => openForm(match)} disabled={saving}>
            Edit
          </button>
          <button type="button" className="ad-link-button ad-link-button--danger" onClick={() => remove(match)} disabled={saving}>
            Remove
          </button>
        </div>
      )}
    </li>
  );

  const update = (field: keyof Draft, value: string) => setDraft((current) => (current ? { ...current, [field]: value } : current));

  if (loadError) {
    return (
      <>
        <h1 className="ad-title">Schedule</h1>
        <p className="ad-error" role="alert">
          {loadError}
        </p>
        <button type="button" className="ad-link-button" onClick={load}>
          Try again
        </button>
      </>
    );
  }

  if (!overview) {
    return (
      <p className="ad-status" role="status">
        Loading schedule…
      </p>
    );
  }

  return (
    <>
      <h1 className="ad-title">Schedule</h1>
      <p className="ad-subtitle">Add quarter-final, semi-final and final matches, or fix a date, time or ground. The site updates about 3 minutes after you save, and new matches get availability emails like league matches.</p>

      {result && (
        <div className="ad-success ad-potw-message ad-potw-message--top" role="status">
          {result.commitUrl ? (
            <>
              Saved: {result.summary}. The site will update in about 3 minutes.{' '}
              <a href={result.commitUrl} target="_blank" rel="noreferrer">
                See the commit
              </a>
              .
            </>
          ) : (
            <>{result.summary}. Players get their emails over the next minute or so.</>
          )}
        </div>
      )}

      <div className="ad-field">
        <label htmlFor="ad-schedule-season">Season</label>
        <select
          id="ad-schedule-season"
          value={season}
          onChange={(event) => {
            setSeason(event.target.value);
            closeForm();
            setResult(null);
          }}
          disabled={saving}
        >
          {overview.seasons.map((item) => (
            <option key={item.season} value={item.season}>
              {seasonLabel(item.season)}
            </option>
          ))}
        </select>
      </div>

      {editing === null && (
        <button type="button" className="ad-button ad-schedule-add" onClick={() => openForm('new')} disabled={!season || saving}>
          Add a match
        </button>
      )}

      {editing !== null && draft && (
        <form className="ad-schedule-form" onSubmit={save}>
          <h2 className="ad-schedule-form__title">{editing === 'new' ? 'New match' : `Change ${editing.format} vs ${editing.opponent}`}</h2>
          <div className="ad-field-row">
            <div className="ad-field">
              <label htmlFor="ad-schedule-format">Format</label>
              <select id="ad-schedule-format" value={draft.format} onChange={(event) => update('format', event.target.value)} required>
                {overview.formats.map((format) => (
                  <option key={format} value={format}>
                    {format}
                  </option>
                ))}
              </select>
            </div>
            <div className="ad-field">
              <label htmlFor="ad-schedule-opponent">Opponent</label>
              <select id="ad-schedule-opponent" value={draft.opponent} onChange={(event) => update('opponent', event.target.value)} required>
                <option value="" disabled>
                  Choose a team
                </option>
                {opponentChoices.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
                <option value={OTHER_OPPONENT}>Another team…</option>
              </select>
            </div>
          </div>
          {draft.opponent === OTHER_OPPONENT && (
            <div className="ad-field">
              <label htmlFor="ad-schedule-other">Team name</label>
              <input id="ad-schedule-other" value={draft.otherOpponent} onChange={(event) => update('otherOpponent', event.target.value)} maxLength={60} placeholder="As it appears on the league site" required />
            </div>
          )}
          <div className="ad-field-row ad-field-row--three">
            <div className="ad-field">
              <label htmlFor="ad-schedule-date">Date</label>
              <input id="ad-schedule-date" type="date" value={draft.date} onChange={(event) => update('date', event.target.value)} required />
            </div>
            <div className="ad-field">
              <label htmlFor="ad-schedule-time">Start time</label>
              <select id="ad-schedule-time" value={draft.time} onChange={(event) => update('time', event.target.value)} required>
                {timeChoices.map((time) => (
                  <option key={time} value={time}>
                    {time}
                  </option>
                ))}
                <option value={OTHER_TIME}>Another time…</option>
              </select>
              {/* Right under the dropdown, so it stays next to it when the fields stack on a phone. */}
              {draft.time === OTHER_TIME && (
                <input className="ad-schedule-other-time" type="time" aria-label="Exact start time" value={draft.otherTime} onChange={(event) => update('otherTime', event.target.value)} required />
              )}
            </div>
            <div className="ad-field">
              <label htmlFor="ad-schedule-ground">Ground</label>
              <select id="ad-schedule-ground" value={draft.ground} onChange={(event) => update('ground', event.target.value)} required>
                {overview.grounds.map((ground) => (
                  <option key={ground} value={ground}>
                    {ground}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {editing !== 'new' && <p className="ad-hint">If availability emails already went out for this match, changing its date or opponent sends fresh ones for the new fixture.</p>}
          {formError && (
            <p className="ad-error" role="alert">
              {formError}
            </p>
          )}
          <div className="ad-schedule-form__actions">
            <button type="submit" className="ad-button" disabled={saving}>
              {saving ? 'Saving…' : editing === 'new' ? 'Add match' : 'Save changes'}
            </button>
            <button type="button" className="ad-link-button" onClick={closeForm} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {editing === null && formError && (
        <p className="ad-error" role="alert">
          {formError}
        </p>
      )}

      {matches.length === 0 ? (
        <p className="ad-empty">No matches in this season's schedule yet.</p>
      ) : (
        <>
          <section className="ad-schedule-section">
            <h2 className="ad-schedule-section__title">
              Upcoming <span>({upcoming.length})</span>
            </h2>
            {upcoming.length === 0 ? <p className="ad-empty">No upcoming matches. Add the next one above.</p> : <ul className="ad-schedule-list">{upcoming.map((match) => renderRow(match, true))}</ul>}
          </section>
          <section className="ad-schedule-section">
            <h2 className="ad-schedule-section__title">
              Completed <span>({completed.length})</span>
            </h2>
            {completed.length === 0 ? <p className="ad-empty">No completed matches yet.</p> : <ul className="ad-schedule-list">{completed.map((match) => renderRow(match, false))}</ul>}
          </section>
        </>
      )}
    </>
  );
}
