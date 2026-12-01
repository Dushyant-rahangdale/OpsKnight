import 'server-only';

import type { AuthorizationActor } from '@/lib/authorization-policy';
import { businessServiceReadWhere } from '@/lib/business-services/commands';
import prisma from '@/lib/prisma';

const LIMIT = 500;

/** Business services the actor may read, for the filter bar. Empty (filter hidden) without access. */
export async function readableBusinessServices(actor: AuthorizationActor) {
  try {
    return await prisma.businessService.findMany({
      where: businessServiceReadWhere(actor),
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: LIMIT,
    });
  } catch {
    // No service read access (the read rule throws) or a failed lookup: hide the filter.
    return [];
  }
}
