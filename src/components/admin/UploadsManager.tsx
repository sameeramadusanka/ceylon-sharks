import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { fetchUploadSeasons, uploadMatchData, type AdminApiError, type UploadCheck, type UploadItem, type UploadRequest } from '../../services/adminApi';

// Admin "Uploads" tab: schedules, scorecards and team stats as JSON files (e.g.
// from the CricClubs Results Reader extension). Files can have any name - the
// backend recognises each from its contents and saves it under the name the
// site expects. Everything queued is checked as you go and published together
// as one commit, so the site deploys once however many files there are.

const NEW_SEASON = '__new__';
const MAX_FILES = 20;
const MAX_FILE_BYTES = 1_000_000;

interface UploadsManagerProps {
  sessionToken: string;
  onSessionExpired: () => void;
}

/** A file in the queue. `content` is null when it couldn't be read as JSON (never sent). */
interface QueuedFile {
  id: number;
  name: string;
  content: unknown;
  readError: string | null;
}

const seasonLabel = (season: string) =>
  season
    .split('_')
    .map((part) => (/^\d+$/.test(part) ? part : part.charAt(0) + part.slice(1).toLowerCase()))
    .join(' ');

function displayDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "2027 January Supreme Division" or "2027_january_supreme" -> "2027_JANUARY_SUPREME_DIVISION"-style folder name. */
const toSeasonName = (text: string) =>
  text
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const NEW_SEASON_PATTERN = /^\d{4}_(JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)_[A-Z0-9]+(_[A-Z0-9]+)*$/;

/** The season name a schedule file carries, to suggest for a new season. */
function seasonInFile(content: unknown): string | null {
  const name = (content as { season?: { name?: unknown } } | null)?.season?.name;
  return typeof name === 'string' && NEW_SEASON_PATTERN.test(name) ? name : null;
}

export default function UploadsManager({ sessionToken, onSessionExpired }: UploadsManagerProps) {
  const [seasons, setSeasons] = useState<string[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [choice, setChoice] = useState('');
  const [newSeasonText, setNewSeasonText] = useState('');
  const [files, setFiles] = useState<QueuedFile[]>([]);
  /** Queued file id -> fixture key (or "none") for scorecards the captain matched by hand. */
  const [fixtureChoices, setFixtureChoices] = useState<Record<number, string>>({});
  const [check, setCheck] = useState<UploadCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<{ commitUrl: string; summary: string[]; emailed: boolean } | null>(null);
  const nextId = useRef(1);
  const checkSequence = useRef(0);

  function handleError(error: unknown, show: (message: string) => void) {
    const apiError = error as AdminApiError;
    if (apiError.status === 401) onSessionExpired();
    else show(apiError.message);
  }

  async function loadSeasons() {
    setLoadError('');
    try {
      const list = await fetchUploadSeasons(sessionToken);
      setSeasons(list);
      setChoice((current) => current || list[0] || NEW_SEASON);
    } catch (error) {
      handleError(error, setLoadError);
    }
  }

  useEffect(() => {
    loadSeasons();
    // Load once per sign-in.
  }, [sessionToken]);

  const isNew = choice === NEW_SEASON;
  const season = isNew ? toSeasonName(newSeasonText) : choice;
  const seasonProblem = isNew && !NEW_SEASON_PATTERN.test(season) ? 'Use year, month, then division, e.g. 2027 January Supreme Division.' : isNew && seasons?.includes(season) ? 'That season already exists. Choose it from the list.' : '';

  // Only files that read as JSON go to the server; remember which queued file each sent index is.
  const sendable = files.filter((file) => file.readError === null);
  function buildRequest(action: UploadRequest['action']): UploadRequest {
    const fixtures: Record<string, string> = {};
    sendable.forEach((file, index) => {
      if (fixtureChoices[file.id]) fixtures[String(index)] = fixtureChoices[file.id];
    });
    return { action, season, newSeason: isNew, files: sendable.map((file) => ({ name: file.name, content: file.content })), fixtures };
  }

  // Re-check whenever the batch, season or a match choice changes.
  useEffect(() => {
    setPublished((current) => (files.length ? null : current));
    if (!sendable.length || !season || seasonProblem) {
      setCheck(null);
      setCheckError('');
      return undefined;
    }
    const sequence = ++checkSequence.current;
    setChecking(true);
    const timer = window.setTimeout(async () => {
      try {
        const result = await uploadMatchData(sessionToken, buildRequest('check'));
        if (sequence !== checkSequence.current) return;
        setCheck(result);
        setCheckError('');
      } catch (error) {
        if (sequence !== checkSequence.current) return;
        setCheck(null);
        handleError(error, setCheckError);
      } finally {
        if (sequence === checkSequence.current) setChecking(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [files, fixtureChoices, season, seasonProblem]);

  async function addFiles(event: ChangeEvent<HTMLInputElement>) {
    const chosen = [...(event.target.files ?? [])];
    event.target.value = '';
    const room = MAX_FILES - files.length;
    const read = await Promise.all(
      chosen.slice(0, Math.max(0, room)).map(async (file): Promise<QueuedFile> => {
        const id = nextId.current++;
        if (file.size > MAX_FILE_BYTES) return { id, name: file.name, content: null, readError: 'The file is too large (max 1 MB).' };
        try {
          return { id, name: file.name, content: JSON.parse(await file.text()), readError: null };
        } catch {
          return { id, name: file.name, content: null, readError: "This isn't a JSON file." };
        }
      }),
    );
    if (chosen.length > room) setCheckError(`Up to ${MAX_FILES} files per upload. Publish these, then add the rest.`);
    setFiles((current) => [...current, ...read]);
    // A new season's name usually comes with its schedule file.
    if (isNew && !newSeasonText) {
      const suggested = read.map((file) => seasonInFile(file.content)).find(Boolean);
      if (suggested) setNewSeasonText(suggested);
    }
  }

  function removeFile(id: number) {
    setFiles((current) => current.filter((file) => file.id !== id));
    setFixtureChoices(({ [id]: _removed, ...rest }) => rest);
  }

  async function publish() {
    setPublishing(true);
    setCheckError('');
    try {
      const result = await uploadMatchData(sessionToken, buildRequest('publish'));
      if (!result.commitUrl) {
        setCheck(result);
        setCheckError(result.message ?? 'Some files have problems. Fix the ones marked, then publish again.');
        return;
      }
      setPublished({ commitUrl: result.commitUrl, summary: result.summary, emailed: result.notifications === 'scheduled' });
      setFiles([]);
      setFixtureChoices({});
      setCheck(null);
      if (isNew) {
        setSeasons((current) => [season, ...(current ?? [])]);
        setChoice(season);
        setNewSeasonText('');
      }
    } catch (error) {
      handleError(error, setCheckError);
    } finally {
      setPublishing(false);
    }
  }

  if (loadError) {
    return (
      <>
        <h1 className="ad-title">Uploads</h1>
        <p className="ad-error" role="alert">
          {loadError}
        </p>
        <button type="button" className="ad-link-button" onClick={loadSeasons}>
          Try again
        </button>
      </>
    );
  }

  if (!seasons) {
    return (
      <p className="ad-status" role="status">
        Loading seasons…
      </p>
    );
  }

  const itemFor = (file: QueuedFile): UploadItem | undefined => {
    const index = sendable.indexOf(file);
    return index === -1 ? undefined : check?.items.find((item) => item.index === index);
  };
  const problems = files.filter((file) => file.readError || itemFor(file)?.error).length;
  const canPublish = Boolean(check?.ready) && !checking && !publishing && problems === 0 && !seasonProblem;

  return (
    <>
      <h1 className="ad-title">Uploads</h1>
      <p className="ad-subtitle">Upload the season's schedule, match scorecards and batting, bowling and fielding stats as JSON files, e.g. from the CricClubs extension. Any file names work: each file is saved under the name the site needs. Everything you add goes live together in one update.</p>

      {published && (
        <div className="ad-success ad-potw-message ad-potw-message--top" role="status">
          <strong>Published.</strong> The website updates in about 3–5 minutes{published.emailed ? ", and the captain, vice-captain and site owner get an email when it's live" : ''}.{' '}
          <a href={published.commitUrl} target="_blank" rel="noreferrer">
            See the commit
          </a>
          .
          <ul className="ad-upload-summary">
            {published.summary.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="ad-field">
        <label htmlFor="ad-uploads-season">Season</label>
        <select id="ad-uploads-season" value={choice} onChange={(event) => setChoice(event.target.value)} disabled={publishing}>
          {seasons.map((item) => (
            <option key={item} value={item}>
              {seasonLabel(item)}
            </option>
          ))}
          <option value={NEW_SEASON}>New season…</option>
        </select>
      </div>

      {isNew && (
        <div className="ad-field">
          <label htmlFor="ad-uploads-new-season">New season name</label>
          <input id="ad-uploads-new-season" value={newSeasonText} onChange={(event) => setNewSeasonText(event.target.value)} placeholder="2027 January Supreme Division" maxLength={80} disabled={publishing} />
          {newSeasonText && (
            <p className={seasonProblem ? 'ad-error ad-upload-season-hint' : 'ad-hint ad-upload-season-hint'}>
              {seasonProblem || (
                <>
                  Saved as <code>{season}</code>
                </>
              )}
            </p>
          )}
        </div>
      )}

      <label className="ad-photo-add ad-upload-add">
        <input type="file" accept=".json,application/json" multiple onChange={addFiles} disabled={publishing || files.length >= MAX_FILES} />
        <span>+ Add JSON files</span>
      </label>

      {files.length > 0 && (
        <ul className="ad-upload-list">
          {files.map((file) => {
            const item = itemFor(file);
            const error = file.readError ?? item?.error ?? null;
            const fixtureValue = fixtureChoices[file.id] ?? item?.fixtureKey ?? '';
            return (
              <li key={file.id} className={error ? 'ad-upload-item ad-upload-item--error' : 'ad-upload-item'}>
                <div className="ad-upload-item__head">
                  <span className="ad-upload-item__kind">{file.readError ? 'Unreadable' : (item?.label ?? (checking ? 'Checking…' : 'Waiting'))}</span>
                  <span className="ad-upload-item__name">{file.name}</span>
                  <button type="button" className="ad-link-button ad-link-button--danger" onClick={() => removeFile(file.id)} disabled={publishing}>
                    Remove
                  </button>
                </div>
                {item?.description && <p className="ad-upload-item__description">{item.description}</p>}
                {item?.savedAs && (
                  <p className="ad-upload-item__saved">
                    Saved as <code>{item.savedAs.split('/').at(-1)}</code>
                  </p>
                )}
                {item?.kind === 'scorecard' && !item.error && check && check.fixtures.length > 0 && (
                  <div className="ad-field ad-upload-item__fixture">
                    <label htmlFor={`ad-upload-fixture-${file.id}`}>Match</label>
                    <select id={`ad-upload-fixture-${file.id}`} value={fixtureValue} onChange={(event) => setFixtureChoices((current) => ({ ...current, [file.id]: event.target.value }))} disabled={publishing}>
                      {fixtureValue === '' && <option value="">Choose the match</option>}
                      {check.fixtures.map((fixture) => (
                        <option key={fixture.key} value={fixture.key}>
                          {displayDate(fixture.date)} · {fixture.format} vs {fixture.opponent}
                        </option>
                      ))}
                      <option value="none">Not in the schedule</option>
                    </select>
                  </div>
                )}
                {error && (
                  <p className="ad-error" role="alert">
                    {error}
                  </p>
                )}
                {item?.warnings.map((warning) => (
                  <p key={warning} className="ad-upload-item__warning">
                    {warning}
                  </p>
                ))}
                {item && item.details.length > 0 && (
                  <details className="ad-upload-item__details">
                    <summary>
                      Show {item.details.length} change{item.details.length === 1 ? '' : 's'}
                    </summary>
                    <ul>
                      {item.details.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {checkError && (
        <p className="ad-error" role="alert">
          {checkError}
        </p>
      )}

      {files.length > 0 && (
        <div className="ad-upload-actions">
          <button type="button" className="ad-button" onClick={publish} disabled={!canPublish}>
            {publishing ? 'Publishing…' : `Publish ${files.length} file${files.length === 1 ? '' : 's'}`}
          </button>
          <span className="ad-hint">{checking ? 'Checking the files…' : problems ? `Fix or remove ${problems} file${problems === 1 ? '' : 's'} marked in red first.` : check?.ready ? 'Ready. Everything goes live in one update.' : ''}</span>
        </div>
      )}
    </>
  );
}
