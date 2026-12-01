import { INCIDENT_ROLE_KEYS } from '@/lib/incidents/roles';

type Schema = Record<string, unknown>;
const string: Schema = { type: 'string' };
const id: Schema = { type: 'string', minLength: 1 };
const date: Schema = { type: 'string', format: 'date-time' };
const object = (
  properties: Record<string, Schema>,
  required = Object.keys(properties)
): Schema => ({ type: 'object', properties, required, additionalProperties: false });
export const incidentRoleKeySchema: Schema = { type: 'string', enum: [...INCIDENT_ROLE_KEYS] };
const roleKey = incidentRoleKeySchema;
const holderId: Schema = { type: 'string', minLength: 1, maxLength: 100 };

/** `{ COMMANDER: userId, … }` on incident templates. */
export const incidentTemplateDefaultRoles: Schema = {
  type: 'object',
  additionalProperties: false,
  description: 'Role holders applied to incidents created from this template.',
  properties: Object.fromEntries(INCIDENT_ROLE_KEYS.map(key => [key, holderId])),
};

export const INCIDENT_ROLE_SCHEMAS: Record<string, Schema> = {
  IncidentRole: object({
    incidentId: id,
    roleKey,
    label: string,
    rights: { type: 'string', enum: ['operator', 'contributor'] },
    holder: {
      oneOf: [object({ id, name: string, email: string, assignedAt: date }), { type: 'null' }],
    },
  }),
  IncidentRoleChange: object({
    incidentId: id,
    roleKey,
    userId: { type: ['string', 'null'] },
    userName: { type: ['string', 'null'] },
    previousUserId: { type: ['string', 'null'] },
    changed: { type: 'boolean' },
  }),
  IncidentMajorChange: object({
    incidentId: id,
    major: { type: 'boolean' },
    majorDeclaredAt: { type: ['string', 'null'], format: 'date-time' },
    changed: { type: 'boolean' },
    commanderUserId: { type: ['string', 'null'] },
  }),
};

export const INCIDENT_ROLE_OPERATIONS: {
  method: 'get' | 'put' | 'post' | 'delete';
  path: string;
  summary: string;
  description?: string;
  body?: Schema;
}[] = [
  {
    method: 'get',
    path: '/incidents/{id}/roles',
    summary: 'List incident roles and their holders',
    description:
      'Every catalog role (commander, ops lead, comms lead, scribe) in order, with its holder or null.',
  },
  {
    method: 'put',
    path: '/incidents/{id}/roles/{roleKey}',
    summary: 'Assign an incident role',
    description:
      'Requires an Idempotency-Key. Operators may take a role themselves, the commander may hand roles to others, and Responders and Admins may set any role. The holder is added as a follower.',
    body: object({ userId: holderId }),
  },
  {
    method: 'delete',
    path: '/incidents/{id}/roles/{roleKey}',
    summary: 'Clear an incident role',
    description:
      'Requires an Idempotency-Key. Managers, the commander and the current holder may clear a role.',
  },
  {
    method: 'post',
    path: '/incidents/{id}/major',
    summary: 'Declare a major incident',
    description:
      'Requires an Idempotency-Key. Same incident.manage rule as reopen and reassign. Raises urgency to HIGH and priority to P1, opens a war room where the workspace allows it, notifies every watcher (executives and stakeholders included, never the caller) and stops auto-resolve. Optional commanderUserId sets the commander under the incident role rules. Refused on a resolved incident; declaring again is a no-op (changed false).',
    body: object({ commanderUserId: holderId }, []),
  },
  {
    method: 'delete',
    path: '/incidents/{id}/major',
    summary: 'Stand down a major incident',
    description:
      'Requires an Idempotency-Key. Priority and urgency stay as they are; the incident can auto-resolve again. Standing down an incident that is not major is a no-op (changed false).',
  },
];
