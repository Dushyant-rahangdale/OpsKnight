'use client';

import type { TimelineEvent } from './PostmortemTimelineBuilder';
import { useTimezone } from '@/contexts/TimezoneContext';
import { formatDateTime } from '@/lib/timezone';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card';
import { cn } from '@/lib/utils';
import { TIMELINE_EVENT_TYPE_CONFIG } from './shared';
export type { TimelineEvent };

interface PostmortemTimelineProps {
  events: TimelineEvent[];
  incidentStartTime?: Date;
  incidentEndTime?: Date;
}

export default function PostmortemTimeline({
  events,
  incidentStartTime,
  incidentEndTime,
}: PostmortemTimelineProps) {
  const { userTimeZone } = useTimezone();

  if (!events || events.length === 0) {
    return (
      <Card>
        <CardContent className="py-8 text-center">
          <p className="text-muted-foreground">No timeline events recorded</p>
        </CardContent>
      </Card>
    );
  }

  const sortedEvents = [...events].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  const startTime = incidentStartTime || new Date(sortedEvents[0].timestamp);
  const endTime = incidentEndTime || new Date(sortedEvents[sortedEvents.length - 1].timestamp);
  const totalDuration = endTime.getTime() - startTime.getTime();

  const formatDuration = (ms: number) => {
    const minutes = Math.floor(ms / 60000);
    const hours = Math.floor(minutes / 60);
    if (hours > 0) return `${hours}h ${minutes % 60}m`;
    return `${minutes}m`;
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Incident Timeline</CardTitle>
        <p className="text-sm text-muted-foreground">
          Total duration: {formatDuration(totalDuration)}
        </p>
      </CardHeader>
      <CardContent>
        <div className="relative pl-6">
          {/* Timeline line */}
          <div className="absolute left-6 top-2 bottom-2 w-px bg-border" />

          {sortedEvents.map((event, index) => {
            const eventTime = new Date(event.timestamp);
            const config =
              TIMELINE_EVENT_TYPE_CONFIG[event.type as keyof typeof TIMELINE_EVENT_TYPE_CONFIG] ||
              TIMELINE_EVENT_TYPE_CONFIG.DETECTION;
            const EventIcon = config.Icon;

            return (
              <div
                key={event.id}
                className={cn('relative', index < sortedEvents.length - 1 && 'mb-5')}
              >
                {/* Event marker */}
                <div
                  className={cn(
                    'absolute -left-7 top-2.5 w-7 h-7 rounded-full flex items-center justify-center z-10',
                    'ring-2 ring-background',
                    config.solidBg
                  )}
                >
                  <EventIcon className="w-3.5 h-3.5 text-white" />
                </div>

                {/* Event card */}
                <div className="ml-4 p-4 bg-card rounded-lg border border-border">
                  <div className="flex justify-between items-start mb-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md text-xs font-semibold border border-border/60',
                          config.bg,
                          config.color
                        )}
                      >
                        {config.label}
                      </span>
                      {index > 0 && (
                        <span className="text-xs text-muted-foreground">
                          +
                          {formatDuration(
                            eventTime.getTime() -
                              new Date(sortedEvents[index - 1].timestamp).getTime()
                          )}
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground font-medium tabular-nums">
                      {formatDateTime(eventTime, userTimeZone, { format: 'datetime' })}
                    </span>
                  </div>
                  <h4 className="text-sm font-semibold mb-1 text-foreground">{event.title}</h4>
                  {event.description && (
                    <p className="text-sm text-muted-foreground leading-relaxed mb-1">
                      {event.description}
                    </p>
                  )}
                  {event.actor && (
                    <p className="text-xs text-muted-foreground">Actor: {event.actor}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
