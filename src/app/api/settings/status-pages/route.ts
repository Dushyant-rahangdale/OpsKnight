import { NextRequest } from 'next/server';
import { z } from 'zod/v3';
import prisma from '@/lib/prisma';
import { assertAdmin } from '@/lib/rbac';
import { logAudit } from '@/lib/audit';
import { jsonError, jsonOk } from '@/lib/api-response';
import { isStatusPageSlug } from '@/lib/validation';
import {
  createStatusPage,
  deleteStatusPage,
  StatusPageAdminError,
  MAX_STATUS_PAGES,
} from '@/lib/status-pages/admin';
import { mapDatabaseError } from '@/lib/api-v2/database-errors';
import { isAppError } from '@/lib/errors';

// Auth failures keep their 403, database conflicts and outages their 409/503; only an
// unexpected failure is a 500.
const errorResponse = (error: unknown) => jsonError(mapDatabaseError(error));

const CreatePageSchema = z.object({
  name: z.string().trim().min(1).max(200),
  slug: z.string().trim().refine(isStatusPageSlug, 'Invalid status page slug.'),
  isDefault: z.boolean().optional(),
});

export async function GET() {
  try {
    await assertAdmin();
    const pages = await prisma.statusPage.findMany({
      select: { id: true, name: true, slug: true, isDefault: true, enabled: true, updatedAt: true },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    return jsonOk({ pages, canCreate: pages.length < MAX_STATUS_PAGES }, 200);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await assertAdmin();
    const parsed = CreatePageSchema.safeParse(await req.json());
    if (!parsed.success)
      return jsonError('Invalid status page.', 400, { issues: parsed.error.issues });
    const page = await createStatusPage(
      {
        name: parsed.data.name,
        slug: parsed.data.slug,
        makeDefault: parsed.data.isDefault,
      },
      (tx, created) =>
        logAudit(
          {
            action: 'status_page.created',
            entityType: 'STATUS_PAGE',
            entityId: created.id,
            actorId: admin.id,
            details: { name: created.name, slug: created.slug, isDefault: created.isDefault },
          },
          tx
        )
    );
    return jsonOk({ page }, 201);
  } catch (error) {
    if (error instanceof StatusPageAdminError && error.code === 'STATUS_PAGE_LIMIT_REACHED') {
      return jsonError(error.message, 403, { code: error.code });
    }
    const mapped = mapDatabaseError(error);
    if (isAppError(mapped) && mapped.code === 'RESOURCE_CONFLICT') {
      return jsonError('A status page with this slug already exists.', 409);
    }
    return jsonError(mapped);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const admin = await assertAdmin();
    const id = new URL(req.url).searchParams.get('id');
    if (!id) return jsonError('Status page id is required.', 400);
    const replacementDefaultId = new URL(req.url).searchParams.get('replacementDefaultId');
    await deleteStatusPage(id, replacementDefaultId || undefined, admin);
    return jsonOk({ success: true }, 200);
  } catch (error) {
    if (!(error instanceof StatusPageAdminError)) return errorResponse(error);
    return jsonError(error.message, error.code === 'STATUS_PAGE_NOT_FOUND' ? 404 : 409);
  }
}
