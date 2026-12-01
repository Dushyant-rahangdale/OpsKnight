import { resolveUserActor } from '@/lib/authorization-actors';
import { AUTHORIZATION_ACTIONS, authorize } from '@/lib/authorization-policy';
import { resolveIncidentResourceForActor } from '@/lib/access/incident-relations';

type IncidentAction =
  | typeof AUTHORIZATION_ACTIONS.INCIDENT_READ
  | typeof AUTHORIZATION_ACTIONS.INCIDENT_ACKNOWLEDGE
  | typeof AUTHORIZATION_ACTIONS.INCIDENT_RESOLVE;

/**
 * Session-less per-incident check for a known user (SMS reply, email link, subscription fan-out):
 * the same policy as the web operator path, evaluated for `userId` instead of the signed-in user.
 */
export async function userMayActOnIncident(
  userId: string,
  incidentId: string,
  action: IncidentAction
): Promise<boolean> {
  const actor = await resolveUserActor(userId);
  if (!actor) return false;
  const resource = await resolveIncidentResourceForActor(actor, incidentId);
  if (!resource) return false;
  return authorize({ actor, action, resource }).allowed;
}
