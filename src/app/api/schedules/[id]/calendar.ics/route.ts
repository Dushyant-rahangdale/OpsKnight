import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { buildScheduleBlocks, getFinalScheduleBlocks, type LayerRestrictions } from '@/lib/oncall';
import { layerRostersQuery, toLayerRosters } from '@/lib/schedules/layer-rosters';
import { assertCanViewSchedule } from '@/lib/rbac';
import { isAppError } from '@/lib/errors';

function escapeICalText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

/** RFC 5545 §3.1: lines longer than 75 octets are folded with CRLF + one space. */
function foldICalLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let octets = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char, 'utf8');
    // Continuation lines start with a space, which counts toward their 75 octets.
    if (octets + size > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      octets = 0;
    }
    current += char;
    octets += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const DAY_MS = 24 * 60 * 60 * 1000;

function formatICalDate(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    await assertCanViewSchedule(id);
  } catch (error) {
    // Access and existence failures stay a 404; an outage must not look like a deleted feed.
    if (isAppError(error)) return new NextResponse('Schedule not found', { status: 404 });
    return new NextResponse('Calendar temporarily unavailable', {
      status: 503,
      headers: { 'Retry-After': '60' },
    });
  }

  const now = new Date();
  const rangeStart = new Date(now.getTime() - 7 * DAY_MS); // 7 days past
  const rangeEnd = new Date(now.getTime() + 30 * DAY_MS); // 30 days future
  // Blocks are computed from further back so one crossing rangeStart keeps its real start, and
  // with it a stable UID; otherwise each fetch clamps it to a new instant and re-imports duplicate it.
  const computeStart = new Date(rangeStart.getTime() - 30 * DAY_MS);

  const schedule = await prisma.onCallSchedule.findUnique({
    where: { id },
    include: {
      layers: {
        include: {
          users: {
            where: { user: { status: 'ACTIVE' } },
            include: {
              user: {
                select: {
                  name: true,
                  avatarUrl: true,
                  gender: true,
                },
              },
            },
            orderBy: { position: 'asc' },
          },
          rosters: layerRostersQuery({ name: true, avatarUrl: true, gender: true, status: true }),
        },
      },
      overrides: {
        where: {
          user: { status: 'ACTIVE' },
          start: { lt: rangeEnd },
          end: { gt: computeStart },
        },
        include: {
          user: {
            select: {
              name: true,
              avatarUrl: true,
              gender: true,
            },
          },
        },
      },
    },
  });

  if (!schedule) {
    return new NextResponse('Schedule not found', { status: 404 });
  }

  const typedLayers = schedule.layers.map(layer => ({
    id: layer.id,
    name: layer.name,
    start: new Date(layer.start),
    end: layer.end ? new Date(layer.end) : null,
    rotationLengthHours: layer.rotationLengthHours,
    shiftLengthHours: layer.shiftLengthHours,
    restrictions: layer.restrictions as LayerRestrictions | null,
    users: layer.users.map(u => ({
      userId: u.userId,
      position: u.position,
      user: {
        name: u.user.name,
        avatarUrl: u.user.avatarUrl,
        gender: u.user.gender,
      },
    })),
    rosters: toLayerRosters(
      layer.rosters,
      user => ({ name: user?.name ?? '', avatarUrl: user?.avatarUrl, gender: user?.gender }),
      user => user?.status === 'ACTIVE'
    ),
  }));

  const typedOverrides = schedule.overrides.map(override => ({
    id: override.id,
    userId: override.userId,
    user: {
      name: override.user.name,
      avatarUrl: override.user.avatarUrl,
      gender: override.user.gender,
    },
    start: new Date(override.start),
    end: new Date(override.end),
    replacesUserId: override.replacesUserId,
  }));

  const layerPriorities = new Map(schedule.layers.map(l => [l.id, l.priority ?? 0]));
  const layerNames = new Map(schedule.layers.map(l => [l.id, l.name]));
  const scheduleBlocks = buildScheduleBlocks(
    typedLayers,
    typedOverrides,
    computeStart,
    rangeEnd,
    schedule.timeZone
  );
  const effectiveBlocks = getFinalScheduleBlocks(scheduleBlocks, layerPriorities).filter(
    block => block.end > rangeStart
  );

  // Build RFC 5545 iCalendar content
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//OpsKnight//On-Call Schedule//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:OpsKnight - ${escapeICalText(schedule.name)}`,
    `X-WR-TIMEZONE:${escapeICalText(schedule.timeZone)}`,
  ];

  for (const block of effectiveBlocks) {
    const uid = `${block.id}-${formatICalDate(block.start)}@opsknight`;
    const dtstamp = formatICalDate(now);
    const dtstart = formatICalDate(block.start);
    const dtend = formatICalDate(block.end);
    // Final blocks are all labelled "Final Schedule"; show the real layer and mark replacements.
    const layerName = layerNames.get(block.layerId);
    const layerLabel = !layerName
      ? 'Override'
      : block.source === 'override'
        ? `${layerName}, override`
        : layerName;
    const summary = escapeICalText(`On-Call: ${block.userName} (${layerLabel})`);
    const description = [
      `Schedule: ${schedule.name}`,
      `Layer: ${layerLabel}`,
      `Responder: ${block.userName}`,
      `Timezone: ${schedule.timeZone}`,
    ]
      .map(escapeICalText)
      .join('\\n');

    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${dtstart}`,
      `DTEND:${dtend}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${description}`,
      'STATUS:CONFIRMED',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');
  const icsContent = lines.map(foldICalLine).join('\r\n');

  return new NextResponse(icsContent, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="schedule-${schedule.id}.ics"`,
      'Cache-Control': 'private, max-age=300',
    },
  });
}
