import { useEffect, useState, type SyntheticEvent } from 'react';
import { changeAccess, fetchAccess, type AccessAdmin, type AccessOverview, type AccessRole, type AdminApiError } from '../../services/adminApi';

// Admin "Access" tab (captain, vice-captain and site owner only): which squad
// players can sign in to see match availability. Added players get the
// Availability tab only; the captain, vice-captain, site owner and team
// selector come from the backend's settings, so they're listed but can't be
// removed here. A removed player is signed out on their next click.

interface AccessManagerProps {
  sessionToken: string;
  onSessionExpired: () => void;
}

/** Badges shown on a row; the team-selection setting has none (it's normally the captain anyway). */
const ROLE_LABELS: Partial<Record<AccessRole, string>> = { CAPTAIN: 'Captain', VICE_CAPTAIN: 'Vice-captain', SITE_OWNER: 'Site owner' };

/** "today, 9:41 AM", "yesterday, 7:02 PM" or "28 Nov, 7:02 PM" in the viewer's time zone (with the year if it isn't this one). */
function displayLastActive(iso: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return '';
  const time = when.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
  const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const daysAgo = Math.round((dayStart(new Date()) - dayStart(when)) / 86_400_000);
  if (daysAgo === 0) return `today, ${time}`;
  if (daysAgo === 1) return `yesterday, ${time}`;
  const sameYear = when.getFullYear() === new Date().getFullYear();
  return `${when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })}, ${time}`;
}

export default function AccessManager({ sessionToken, onSessionExpired }: AccessManagerProps) {
  const [overview, setOverview] = useState<AccessOverview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [chosen, setChosen] = useState('');
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [result, setResult] = useState<{ summary: string; warning: boolean } | null>(null);

  function handleError(error: unknown, show: (message: string) => void) {
    const apiError = error as AdminApiError;
    if (apiError.status === 401) onSessionExpired();
    else show(apiError.message);
  }

  async function load() {
    setLoadError('');
    try {
      setOverview(await fetchAccess(sessionToken));
    } catch (error) {
      handleError(error, setLoadError);
    }
  }

  useEffect(() => {
    load();
    // Load once per sign-in.
  }, [sessionToken]);

  async function change(action: 'add' | 'remove', email: string) {
    setSaving(true);
    setActionError('');
    setResult(null);
    try {
      const response = await changeAccess(sessionToken, { action, email });
      setResult({ summary: response.summary, warning: response.emailSent === false });
      setChosen('');
      await load();
    } catch (error) {
      handleError(error, setActionError);
    } finally {
      setSaving(false);
    }
  }

  function add(event: SyntheticEvent) {
    event.preventDefault();
    if (chosen) change('add', chosen);
  }

  function remove(admin: AccessAdmin) {
    const who = admin.name ?? admin.email;
    if (!window.confirm(`Remove ${who}'s access? They'll be signed out straight away and won't be able to sign in again until someone adds them back.`)) return;
    change('remove', admin.email);
  }

  if (loadError) {
    return (
      <>
        <h1 className="ad-title">Access</h1>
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
        Loading access…
      </p>
    );
  }

  // Someone without a squad name (e.g. a site owner who doesn't play) is shown by their role.
  const renderAdmin = (admin: AccessAdmin) => {
    // People from the deploy settings, and you, can't be removed here (the backend refuses too).
    const removable = admin.roles.length === 0 && admin.email !== overview.you;
    return (
      <li key={admin.email} className="ad-schedule-row">
        <div className="ad-match-row__main">
          <span className="ad-match-row__opponent">
            <span className="ad-access-email">{admin.name ?? admin.email}</span>
            {admin.roles
              .filter((role) => ROLE_LABELS[role])
              .map((role) => (
                <span key={role} className="ad-schedule-format">
                  {ROLE_LABELS[role]}
                </span>
              ))}
          </span>
          {admin.name && <span className="ad-match-row__meta ad-access-email">{admin.email}</span>}
          {admin.lastAccessedAt && displayLastActive(admin.lastAccessedAt) && <span className="ad-match-row__meta">Last active {displayLastActive(admin.lastAccessedAt)}</span>}
        </div>
        {removable && (
          <div className="ad-schedule-row__actions">
            <button type="button" className="ad-link-button ad-link-button--danger" onClick={() => remove(admin)} disabled={saving}>
              Remove
            </button>
          </div>
        )}
      </li>
    );
  };

  return (
    <>
      <h1 className="ad-title">Access</h1>
      <p className="ad-subtitle">Choose which squad players can sign in to see match availability. They get the Availability tab only; publishing, photos, the schedule and squad selection stay with the captain, vice-captain and site owner.</p>

      {result && (
        <div className={result.warning ? 'ad-error ad-potw-message ad-potw-message--top' : 'ad-success ad-potw-message ad-potw-message--top'} role="status">
          {result.summary}
        </div>
      )}
      {actionError && (
        <p className="ad-error" role="alert">
          {actionError}
        </p>
      )}

      <form className="ad-access-add" onSubmit={add}>
        <div className="ad-field">
          <label htmlFor="ad-access-player">Add a player</label>
          {overview.players.length === 0 ? (
            <p className="ad-empty">Every active squad player already has access.</p>
          ) : (
            <select id="ad-access-player" value={chosen} onChange={(event) => setChosen(event.target.value)} disabled={saving}>
              <option value="">Choose a player…</option>
              {overview.players.map((player) => (
                <option key={player.email} value={player.email}>
                  {player.name}
                </option>
              ))}
            </select>
          )}
        </div>
        {overview.players.length > 0 && (
          <button type="submit" className="ad-button" disabled={!chosen || saving}>
            {saving ? 'Saving…' : 'Give access'}
          </button>
        )}
        <p className="ad-access-hint">They'll get an email with the admin panel link and can sign in with a one-time code.</p>
      </form>

      <section className="ad-schedule-section">
        <h2 className="ad-schedule-section__title">
          People with access <span>({overview.admins.length})</span>
        </h2>
        <ul className="ad-schedule-list">{overview.admins.map(renderAdmin)}</ul>
      </section>
    </>
  );
}
