import type { APIGatewayProxyHandlerV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { z } from 'zod';
import { resolveAdminSession } from '../adminAuth.js';
import { canPublishPlayerOfTheWeek, loadConfig, type AvailabilityConfig } from '../config.js';
import { createSesClient, sendEmail } from '../email/sesClient.js';
import { adminAccessGrantedEmail, logoUrlFor } from '../email/templates.js';
import { logger } from '../logger.js';
import { addAllowlistEntry, listAllowlist, removeAllowlistEntry, type AllowlistEntry } from '../repositories/adminRepository.js';
import { createDocumentClient } from '../repositories/scheduledActionsRepository.js';
import { listActiveMembers, type TeamMember } from '../repositories/teamMembersRepository.js';

// Admin "Access" tab: who may sign in to the admin panel.
//   GET  /admin/access   everyone on the allowlist, plus the active squad players who could be added
//   POST /admin/access   {action:"add"|"remove", email}
// Only the captain, vice-captain and site owner may use it. Anyone added here gets the
// Availability tab only: publishing rights and squad selection come from the backend's
// deploy settings, so those people are shown but can't be removed here (nor can you
// remove yourself), which means nobody can lock the owners out from the panel.
// Only active players in TeamMembers can be added - no outsiders - and their emails
// are already verified in SES, so the welcome email and sign-in codes reach them.
// Removal takes effect on the removed admin's next request (see resolveAdminSession).

const RequestSchema = z.object({
  action: z.enum(['add', 'remove']),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.email('Invalid email')),
});

export type AccessRole = 'CAPTAIN' | 'VICE_CAPTAIN' | 'SITE_OWNER' | 'TEAM_SELECTION';

/** One person who can sign in, as the Access tab shows them. */
export interface AccessAdmin {
  email: string;
  name?: string;
  /** Roles from the deploy settings; any role means they can't be removed in the Access tab. */
  roles: AccessRole[];
  addedBy?: string;
  addedAt?: string;
  /** Last time they used the admin panel (ISO, to within 15 minutes); absent until they next do. */
  lastAccessedAt?: string;
  /** False once they're no longer an active player in the squad list (or never were, e.g. a site owner). */
  activePlayer: boolean;
}

export class AccessError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'AccessError';
  }
}

function jsonResponse(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The deploy-setting roles an email holds. */
export function rolesOf(config: AvailabilityConfig, email: string): AccessRole[] {
  const roles: AccessRole[] = [];
  const holds = (setting: string) => Boolean(setting) && same(setting, email);
  if (holds(config.captainEmail)) roles.push('CAPTAIN');
  if (holds(config.viceCaptainEmail)) roles.push('VICE_CAPTAIN');
  if (holds(config.playerOfTheWeekOwnerEmail)) roles.push('SITE_OWNER');
  if (holds(config.teamSelectionCaptainEmail)) roles.push('TEAM_SELECTION');
  return roles;
}

/** Everyone on the allowlist (roles first, then A-Z), and the active players who aren't on it yet (A-Z). */
export function describeAccess(config: AvailabilityConfig, entries: AllowlistEntry[], members: TeamMember[]): { admins: AccessAdmin[]; players: { email: string; name: string }[] } {
  const memberByEmail = new Map(members.map((member) => [member.email.toLowerCase(), member]));
  const admins = entries.map((entry) => {
    const member = memberByEmail.get(entry.email.toLowerCase());
    return {
      email: entry.email,
      name: entry.name ?? member?.name,
      roles: rolesOf(config, entry.email),
      addedBy: entry.addedBy,
      addedAt: entry.addedAt,
      lastAccessedAt: entry.lastAccessedAt,
      activePlayer: Boolean(member),
    };
  });
  const label = (admin: AccessAdmin) => (admin.name ?? admin.email).toLowerCase();
  admins.sort((a, b) => Number(b.roles.length > 0) - Number(a.roles.length > 0) || label(a).localeCompare(label(b)));

  const onList = new Set(entries.map((entry) => entry.email.toLowerCase()));
  const players = members
    .filter((member) => !onList.has(member.email.toLowerCase()))
    .map((member) => ({ email: member.email.toLowerCase(), name: member.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { admins, players };
}

const ROLE_NAMES: Record<AccessRole, string> = { CAPTAIN: 'The captain', VICE_CAPTAIN: 'The vice-captain', SITE_OWNER: 'The site owner', TEAM_SELECTION: 'The captain' };

/** How the welcome email names whoever gave access: their squad name, else their role, else their email. */
function granterName(config: AvailabilityConfig, email: string, members: TeamMember[]): string {
  const member = members.find((candidate) => same(candidate.email, email));
  if (member) return member.name;
  const [role] = rolesOf(config, email);
  return role ? ROLE_NAMES[role] : email;
}

async function addAdmin(config: AvailabilityConfig, docClient: ReturnType<typeof createDocumentClient>, requestedBy: string, email: string): Promise<{ summary: string; emailSent: boolean }> {
  const members = await listActiveMembers(docClient, config.teamMembersTable);
  const player = members.find((member) => same(member.email, email));
  if (!player) throw new AccessError('Only active players in the squad can be given access.', 400);

  const added = await addAllowlistEntry(docClient, config.adminAllowlistTable, { email, name: player.name, addedBy: requestedBy, addedAt: new Date().toISOString() });
  if (!added) throw new AccessError(`${player.name} already has access.`, 409);
  logger.info('admin access granted', { recipient: email, result: `by ${requestedBy}` });

  // The access is what matters; a failed welcome email is reported, not fatal.
  let emailSent = true;
  try {
    const { subject, text, html } = adminAccessGrantedEmail({
      playerName: player.name,
      grantedBy: granterName(config, requestedBy, members),
      adminUrl: `${config.availabilityFrontendUrl.replace(/\/+$/, '')}/admin/`,
      logoUrl: logoUrlFor(config.availabilityFrontendUrl),
    });
    await sendEmail(createSesClient(), { from: config.sesFromEmail, to: [email], subject, html, text });
  } catch (error) {
    emailSent = false;
    logger.error('admin access email failed', { recipient: email, errorCategory: error instanceof Error ? error.message : 'unknown error' });
  }
  return { summary: emailSent ? `${player.name} can now sign in. We've emailed them the link.` : `${player.name} can now sign in, but the welcome email didn't send - let them know the link.`, emailSent };
}

async function removeAdmin(config: AvailabilityConfig, docClient: ReturnType<typeof createDocumentClient>, requestedBy: string, email: string): Promise<{ summary: string }> {
  if (same(email, requestedBy)) throw new AccessError("You can't remove your own access.", 400);
  if (rolesOf(config, email).length > 0) throw new AccessError('The captain, vice-captain, site owner and team selector are set in the backend settings and can only be changed there.', 400);

  const entries = await listAllowlist(docClient, config.adminAllowlistTable);
  const entry = entries.find((candidate) => same(candidate.email, email));
  if (!entry || !(await removeAllowlistEntry(docClient, config.adminAllowlistTable, entry.email))) throw new AccessError("That person doesn't have access.", 404);
  logger.info('admin access removed', { recipient: entry.email, result: `by ${requestedBy}` });
  return { summary: `${entry.name ?? entry.email} no longer has access.` };
}

export const handler: APIGatewayProxyHandlerV2 = async (event) => {
  try {
    const config = loadConfig();
    const docClient = createDocumentClient();
    const session = await resolveAdminSession(docClient, config, event.headers.authorization ?? event.headers.Authorization);
    if (!session) return jsonResponse(401, { success: false, message: 'Sign in required' });
    if (!canPublishPlayerOfTheWeek(config, session.email)) {
      return jsonResponse(403, { success: false, message: 'Only the captain, vice-captain or site owner can manage access' });
    }

    const method = event.requestContext?.http?.method ?? 'GET';
    if (method === 'GET') {
      const [entries, members] = await Promise.all([listAllowlist(docClient, config.adminAllowlistTable), listActiveMembers(docClient, config.teamMembersTable)]);
      return jsonResponse(200, { success: true, ...describeAccess(config, entries, members), you: session.email.toLowerCase() });
    }

    let payload: unknown;
    try {
      payload = event.body ? JSON.parse(event.body) : undefined;
    } catch {
      return jsonResponse(400, { success: false, message: 'Invalid JSON body' });
    }
    const parsed = RequestSchema.safeParse(payload);
    if (!parsed.success) return jsonResponse(400, { success: false, message: 'Invalid request' });

    const requestedBy = session.email.toLowerCase();
    const result = parsed.data.action === 'add' ? await addAdmin(config, docClient, requestedBy, parsed.data.email) : await removeAdmin(config, docClient, requestedBy, parsed.data.email);
    return jsonResponse(200, { success: true, ...result });
  } catch (error) {
    if (error instanceof AccessError) return jsonResponse(error.status, { success: false, message: error.message });
    logger.error('admin access failed', { route: event.rawPath, errorCategory: error instanceof Error ? error.message : 'unknown error' });
    return jsonResponse(500, { success: false, message: 'Unexpected server error' });
  }
};
