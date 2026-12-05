import 'server-only';
import prisma from '@/lib/prisma';
import { PAGEABLE_USER_WHERE } from '@/lib/authorization';
import { serviceReadWhere } from '@/lib/authorization-filters';
import {
  AUTHORIZATION_ACTIONS,
  authorize,
  type AuthorizationActor,
} from '@/lib/authorization-policy';

/**
 * Loads service and user options for incident template editors, scoped to services the
 * viewer may read so scoped responders never see unrelated teams' service names.
 */
export async function loadTemplateEditorOptions(actor: AuthorizationActor) {
  const canReadServices = authorize({ actor, action: AUTHORIZATION_ACTIONS.SERVICE_READ }).allowed;
  const [services, users] = await Promise.all([
    canReadServices
      ? prisma.service.findMany({
          where: serviceReadWhere(actor),
          orderBy: { name: 'asc' },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    prisma.user.findMany({
      where: { status: 'ACTIVE', ...PAGEABLE_USER_WHERE },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
  ]);

  return { services, users };
}
