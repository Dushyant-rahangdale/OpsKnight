import prisma from '@/lib/prisma';
import { PAGEABLE_USER_WHERE } from '@/lib/authorization';
import Link from 'next/link';
import { getUserPermissions } from '@/lib/rbac';
import { redirect } from 'next/navigation';
import TemplateCreateForm from '@/components/incident/TemplateCreateForm';
import { PageHeader } from '@/components/patterns';
import { pageHeaderActionClass } from '@/components/patterns/PageHeader';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/shadcn/alert';
import { Button } from '@/components/ui/shadcn/button';
import { createTemplateAction } from '../../template-actions';
import { AlertCircle, ArrowLeft, LayoutTemplate } from 'lucide-react';
import { requirePageAccess } from '@/lib/access/server';

export const metadata = {
  title: 'Create Incident Template | OpsKnight',
};

export default async function CreateTemplatePage({
  searchParams,
}: {
  searchParams?: Promise<{ error?: string }>;
}) {
  await requirePageAccess('/incidents/templates/create');
  const permissions = await getUserPermissions();

  if (!permissions.isResponderOrAbove) {
    redirect('/incidents/templates');
  }

  const [services, users, resolvedSearchParams] = await Promise.all([
    prisma.service.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.user.findMany({
      where: { status: 'ACTIVE', ...PAGEABLE_USER_WHERE },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
    searchParams,
  ]);
  const errorCode = resolvedSearchParams?.error;

  return (
    <div className="w-full space-y-6">
      <PageHeader
        eyebrow="Incident management"
        title="Create Incident Template"
        description="Configure reusable defaults for incident title, severity, affected service, and initial roles."
        icon={LayoutTemplate}
        breadcrumbs={[
          { label: 'Incidents', href: '/incidents' },
          { label: 'Templates', href: '/incidents/templates' },
          { label: 'Create' },
        ]}
        secondaryActions={
          <Button asChild variant="outline" size="sm" className={pageHeaderActionClass}>
            <Link href="/incidents/templates">
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Templates
            </Link>
          </Button>
        }
      />

      {errorCode === 'duplicate-template' && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" aria-hidden="true" />
          <AlertTitle>Template name already in use</AlertTitle>
          <AlertDescription>
            An incident template with this name already exists. Choose a distinct template name and
            try saving again.
          </AlertDescription>
        </Alert>
      )}

      <TemplateCreateForm services={services} users={users} action={createTemplateAction} />
    </div>
  );
}
