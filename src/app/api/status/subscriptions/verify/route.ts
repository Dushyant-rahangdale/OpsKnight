import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { z } from 'zod/v3';
import { Prisma } from '@prisma/client';
import { getStatusPagePublicUrl } from '@/lib/status-page-url';
import { statusPageSlugMatches } from '@/lib/status-page-resolver';
import { hashSubscriptionToken } from '@/lib/status-pages/subscription-tokens';
import { invalidLinkRedirect } from '@/lib/status-pages/invalid-link';
import {
  resolveSubscriptionSelection,
  syncSubscriptionSelection,
  type SubscriptionPreferencesInput,
} from '@/lib/status-pages/subscriptions';

export const dynamic = 'force-dynamic';

function isVerificationExpired(subscription: {
  verificationTokenExpiresAt?: Date | null;
}): boolean {
  if (!subscription.verificationTokenExpiresAt) return false;
  return new Date(subscription.verificationTokenExpiresAt).getTime() < Date.now();
}

export async function POST(req: NextRequest) {
  let token = '';
  let slug = '';

  const contentType = req.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      const body = await req.json();
      token = String(body.token || '');
      slug = String(body.slug || '');
    } catch {}
  } else {
    try {
      const form = await req.formData();
      token = String(form.get('token') || '');
      slug = String(form.get('slug') || '');
    } catch {}
  }

  const parsed = z
    .object({ token: z.string().min(1).max(256), slug: z.string().max(80).optional() })
    .safeParse({ token, slug });

  if (!parsed.success) {
    return invalidLinkRedirect(req, 'verify', token);
  }

  const subscription = await prisma.statusPageSubscription.findFirst({
    where: { verificationToken: hashSubscriptionToken(parsed.data.token), unsubscribedAt: null },
    include: { statusPage: true },
  });

  if (
    !subscription ||
    !statusPageSlugMatches(subscription.statusPage.slug, parsed.data.slug || undefined)
  ) {
    return invalidLinkRedirect(req, 'verify', token);
  }

  if (
    isVerificationExpired(subscription as unknown as { verificationTokenExpiresAt: Date | null })
  ) {
    await prisma.statusPageSubscription.updateMany({
      where: { id: subscription.id, verificationToken: hashSubscriptionToken(parsed.data.token) },
      data: { verificationToken: null, verificationTokenExpiresAt: null },
    });
    return invalidLinkRedirect(req, 'verify', token);
  }

  // If this was an ACTIVE subscriber's pending preference change, atomically install it.
  const prefs = subscription.preferences as Record<string, unknown> | null;
  const pendingPrefs = prefs?._pendingPreferences as
    SubscriptionPreferencesInput | null | undefined;
  if (subscription.state === 'ACTIVE' && pendingPrefs !== undefined) {
    // Re-check the picks against what the page offers now: a service hidden since the request
    // was made must not be installed. Null means every service.
    const selection = await resolveSubscriptionSelection(
      subscription.statusPage,
      pendingPrefs ?? {}
    );
    if ('error' in selection) {
      // Nothing that was picked is still offered: drop the change, keep the current picks.
      const { _pendingPreferences: _a, _pendingServiceIds: _b, ...current } = prefs ?? {};
      await prisma.statusPageSubscription.update({
        where: { id: subscription.id },
        data: {
          preferences: current as Prisma.InputJsonValue,
          verificationToken: null,
          verificationTokenExpiresAt: null,
        },
      });
      return invalidLinkRedirect(req, 'verify', token);
    }
    await prisma.$transaction(async tx => {
      await tx.statusPageSubscription.update({
        where: { id: subscription.id },
        // The token stays until it expires, so a second click shows "already confirmed".
        // Prisma rejects a plain null for a Json? column; null means "all services".
        data: { preferences: selection.preferences ?? Prisma.DbNull },
      });
      await syncSubscriptionSelection(subscription.id, selection, tx);
    });
  } else {
    await prisma.statusPageSubscription.updateMany({
      where: {
        id: subscription.id,
        verificationToken: hashSubscriptionToken(parsed.data.token),
        unsubscribedAt: null,
        // A complaint, bounce or suppression keeps its token in the old mail; it must not be
        // confirmable back to ACTIVE.
        state: { in: ['PENDING', 'ACTIVE'] },
      },
      // The token stays until it expires, so a second click shows "already confirmed".
      data: { verified: true, state: 'ACTIVE' },
    });
  }

  const destination = getStatusPagePublicUrl(subscription.statusPage);
  return NextResponse.redirect(new URL(destination, req.url), 303);
}
