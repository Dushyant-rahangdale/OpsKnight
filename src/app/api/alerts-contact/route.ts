import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { getAuthOptions } from '@/lib/auth';
import prisma from '@/lib/prisma';
import {
  alertsContactHash,
  alertsContactPhoto,
  buildAlertsVCard,
  getAlertsContactNumbers,
  verifyAlertsContactToken,
} from '@/lib/notifications/alerts-contact';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function text(status: number, body: string) {
  return new NextResponse(body, {
    status,
    headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

/**
 * The "OpsKnight Alerts" contact card. Signed-in users download it directly; a phone that scanned
 * the profile page's QR code presents the short-lived signed token instead (this path is public
 * in middleware for that reason, and refuses anything else).
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('t');
  let userId: string | null = null;
  if (token) {
    userId = token.length <= 256 ? await verifyAlertsContactToken(token) : null;
    if (!userId) return text(401, 'This link has expired. Scan the QR code on your profile again.');
  } else {
    const session = await getServerSession(await getAuthOptions());
    userId = session?.user?.id ?? null;
    if (!userId) return text(401, 'Sign in to download the OpsKnight Alerts contact.');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, status: true },
  });
  if (!user || user.status !== 'ACTIVE') return text(401, 'This account cannot download the card.');

  const numbers = await getAlertsContactNumbers();
  if (numbers.length === 0) {
    return text(404, 'No voice, SMS or WhatsApp sender number is configured.');
  }

  // Remember which number set this person saved, so a later change can tell them to update it.
  await prisma.user.update({
    where: { id: user.id },
    data: { alertsContactHash: alertsContactHash(numbers) },
  });

  const card = buildAlertsVCard({ numbers, photoPngBase64: await alertsContactPhoto() });
  return new NextResponse(card, {
    status: 200,
    headers: {
      ...NO_STORE,
      'Content-Type': 'text/vcard; charset=utf-8',
      'Content-Disposition': 'attachment; filename="OpsKnight-Alerts.vcf"',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
