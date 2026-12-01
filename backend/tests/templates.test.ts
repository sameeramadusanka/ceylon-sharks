import { describe, expect, it } from 'vitest';
import { adminAccessGrantedEmail, adminLoginCodeEmail, captainNotificationEmail, finalSummaryEmail, invitationEmail, logoUrlFor, playerOfTheWeekCongratsEmail, playerOfTheWeekLiveAdminEmail, reminderEmail, teamSelectionEmail } from '../src/email/templates.js';

const LOGO_URL = 'https://ceylonsharks.com/brand/ceylon-sharks-logo.png';

describe('logoUrlFor', () => {
  it('builds the absolute logo URL from the frontend origin', () => {
    expect(logoUrlFor('https://ceylonsharks.com')).toBe(LOGO_URL);
  });

  it('strips a trailing slash from the frontend origin', () => {
    expect(logoUrlFor('https://ceylonsharks.com/')).toBe(LOGO_URL);
  });
});

describe('email shell (shared header/footer across every template)', () => {
  it('shows the team name next to the logo, and a copyright line in the footer', () => {
    const { html } = invitationEmail({
      playerName: 'Sam Rivera',
      opponent: 'Cool Stars',
      matchDate: '2026-11-28',
      competition: 'League',
      deadline: '26 Nov 2026 23:59',
      magicLink: 'https://ceylonsharks.com/availability/respond?token=abc123',
      logoUrl: LOGO_URL,
    });
    expect(html).toContain('Ceylon Sharks');
    expect(html).toMatch(/&copy;\s*\d{4}\s*Ceylon Sharks/);
  });
});

describe('invitationEmail', () => {
  const params = {
    playerName: 'Sam Rivera',
    opponent: 'Cool Stars',
    matchDate: '2026-11-28',
    competition: 'League',
    deadline: '26 Nov 2026 23:59',
    magicLink: 'https://ceylonsharks.com/availability/respond?token=abc123',
    logoUrl: LOGO_URL,
  };

  it('includes the magic link and key match details', () => {
    const { text, html } = invitationEmail(params);
    expect(text).toContain(params.magicLink);
    expect(html).toContain(params.magicLink);
    expect(text).toContain('Cool Stars');
    expect(html).toContain('Cool Stars');
  });

  it('includes the logo image in the HTML body only', () => {
    const { text, html } = invitationEmail(params);
    expect(html).toContain(`src="${LOGO_URL}"`);
    expect(text).not.toContain(LOGO_URL);
  });

  it('escapes HTML-unsafe characters in player-controlled text', () => {
    const { html } = invitationEmail({ ...params, playerName: '<script>alert(1)</script>' });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('captainNotificationEmail', () => {
  it('notes the previous availability when it changed', () => {
    const { text } = captainNotificationEmail({
      playerName: 'Sam Rivera',
      opponent: 'Cool Stars',
      matchDate: '2026-11-28',
      newAvailability: 'AVAILABLE',
      previousAvailability: 'MAYBE',
      submittedAt: '2026-11-20T00:00:00.000Z',
      logoUrl: LOGO_URL,
    });
    expect(text).toContain('changed from MAYBE');
  });

  it('omits the change note for a first-time submission', () => {
    const { text } = captainNotificationEmail({
      playerName: 'Sam Rivera',
      opponent: 'Cool Stars',
      matchDate: '2026-11-28',
      newAvailability: 'AVAILABLE',
      previousAvailability: 'NOT_SUBMITTED',
      submittedAt: '2026-11-20T00:00:00.000Z',
      logoUrl: LOGO_URL,
    });
    expect(text).not.toContain('changed from');
  });

  it('escapes player-supplied comments', () => {
    const { html } = captainNotificationEmail({
      playerName: 'Sam Rivera',
      opponent: 'Cool Stars',
      matchDate: '2026-11-28',
      newAvailability: 'MAYBE',
      comments: '<img src=x onerror=alert(1)>',
      submittedAt: '2026-11-20T00:00:00.000Z',
      logoUrl: LOGO_URL,
    });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img');
  });

  it('includes the logo image', () => {
    const { html } = captainNotificationEmail({
      playerName: 'Sam Rivera',
      opponent: 'Cool Stars',
      matchDate: '2026-11-28',
      newAvailability: 'AVAILABLE',
      submittedAt: '2026-11-20T00:00:00.000Z',
      logoUrl: LOGO_URL,
    });
    expect(html).toContain(`src="${LOGO_URL}"`);
  });
});

describe('reminderEmail', () => {
  const params = {
    playerName: 'Sam Rivera',
    opponent: 'Cool Stars',
    matchDate: '2026-11-28',
    competition: 'League',
    deadline: '26 Nov 2026 23:59',
    magicLink: 'https://ceylonsharks.com/availability/respond?token=fresh-token',
    logoUrl: LOGO_URL,
  };

  it('includes the magic link and reads as a reminder, not a first invitation', () => {
    const { subject, text } = reminderEmail(params);
    expect(subject.toLowerCase()).toContain('reminder');
    expect(text).toContain(params.magicLink);
  });

  it('escapes HTML-unsafe player names', () => {
    const { html } = reminderEmail({ ...params, playerName: '<b>x</b>' });
    expect(html).not.toContain('<b>x</b>');
  });
});

describe('adminLoginCodeEmail', () => {
  it('includes the code in both text and HTML bodies', () => {
    const { text, html } = adminLoginCodeEmail({ code: '482913', logoUrl: LOGO_URL });
    expect(text).toContain('482913');
    expect(html).toContain('482913');
  });

  it('mentions the 10-minute expiry', () => {
    const { text } = adminLoginCodeEmail({ code: '482913', logoUrl: LOGO_URL });
    expect(text).toContain('10 minutes');
  });

  it('includes the logo image', () => {
    const { html } = adminLoginCodeEmail({ code: '482913', logoUrl: LOGO_URL });
    expect(html).toContain(`src="${LOGO_URL}"`);
  });
});

describe('finalSummaryEmail', () => {
  it('lists counts and names per availability group', () => {
    const { text } = finalSummaryEmail({
      opponent: 'Cool Stars',
      matchDate: '2026-11-28',
      totalInvited: 4,
      available: ['Sam Rivera', 'Alex Morgan'],
      unavailable: ['Jordan Lee'],
      maybe: [],
      noResponse: ['Taylor Kim'],
      logoUrl: LOGO_URL,
    });
    expect(text).toContain('Available (2): Sam Rivera, Alex Morgan');
    expect(text).toContain('Unavailable (1): Jordan Lee');
    expect(text).toContain('Maybe (0): none');
    expect(text).toContain('No response (1): Taylor Kim');
  });

  it('escapes player names in the HTML body', () => {
    const { html } = finalSummaryEmail({
      opponent: 'Cool Stars',
      matchDate: '2026-11-28',
      totalInvited: 1,
      available: ['<script>x</script>'],
      unavailable: [],
      maybe: [],
      noResponse: [],
      logoUrl: LOGO_URL,
    });
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('teamSelectionEmail', () => {
  const params = { playerName: 'Sam Rivera', opponent: 'Cool Stars', matchDate: '2026-11-28', time: '14:00', ground: 'Padang A', logoUrl: LOGO_URL };

  it('includes a congratulations message and labeled date, time, and ground rows', () => {
    const { text, html } = teamSelectionEmail(params);
    expect(text).toContain('Congratulations');
    expect(text).toContain('Cool Stars');
    expect(text).toContain('Date: 2026-11-28');
    expect(text).toContain('Time: 14:00');
    expect(text).toContain('Ground: Padang A');
    expect(html).toContain('Congratulations');
    expect(html).toContain('>Date<');
    expect(html).toContain('>Time<');
    expect(html).toContain('>Ground<');
    expect(html).toContain('Padang A');
  });

  it('omits time and ground rows entirely when absent', () => {
    const { text, html } = teamSelectionEmail({ ...params, time: undefined, ground: undefined });
    expect(text).toContain('Date: 2026-11-28');
    expect(text).not.toContain('Time:');
    expect(text).not.toContain('Ground:');
    expect(html).not.toContain('>Time<');
    expect(html).not.toContain('>Ground<');
  });

  it('escapes HTML-unsafe characters in the player name', () => {
    const { html } = teamSelectionEmail({ ...params, playerName: '<script>alert(1)</script>' });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('Player of the Week emails', () => {
  const params = {
    playerName: 'Hasanka <b>Chandrasena</b>',
    opponent: 'Singa & Smashers',
    displayDate: '14 Nov 2026',
    competition: 'SCL - Supreme Division',
    figures: [{ label: 'Batting', value: '73* (36)' }],
    caption: 'Great knock',
    pageUrl: 'https://ceylonsharks.com/player-of-the-week/2026-11-14/',
    logoUrl: LOGO_URL,
  };

  it('uses the branded shell, escapes free text and links to the page', () => {
    const email = playerOfTheWeekCongratsEmail(params);
    expect(email.html).toContain(LOGO_URL);
    expect(email.html).toContain('Ceylon Sharks');
    expect(email.html).toContain('href="https://ceylonsharks.com/player-of-the-week/2026-11-14/"');
    expect(email.html).not.toContain('<b>Chandrasena</b>');
    expect(email.html).toContain('Singa &amp; Smashers');
    expect(email.text).toContain('73* (36)');
  });

  it('reports the winner email outcome to the publishers', () => {
    const email = playerOfTheWeekLiveAdminEmail({ ...params, playerName: 'Hasanka', publishedBy: 'owner@example.com', replaced: false, commitUrl: 'https://github.com/x', playerEmail: 'no-email' });
    expect(email.subject).toBe('Player of the Week is live: Hasanka');
    expect(email.html).toContain('has no email on file');
    expect(email.html).toContain(LOGO_URL);
  });
});

describe('adminAccessGrantedEmail', () => {
  it('names who gave access, links to the admin panel and escapes names', () => {
    const email = adminAccessGrantedEmail({ playerName: 'Asela <G>', grantedBy: 'Kasun Perera', adminUrl: 'https://ceylonsharks.com/admin/', logoUrl: 'https://ceylonsharks.com/brand/ceylon-sharks-logo.png' });
    expect(email.subject).toContain('access to match availability');
    expect(email.text).toContain('Kasun Perera has given you access');
    expect(email.text).toContain('https://ceylonsharks.com/admin/');
    expect(email.html).toContain('href="https://ceylonsharks.com/admin/"');
    expect(email.html).toContain('Asela &lt;G&gt;');
  });
});
