'use client';

import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  addDaysToDateKey,
  formatDateKeyInTimeZone,
  formatDateTime,
  getDatePartsInTimeZone,
  startOfDayInTimeZone,
  startOfDayFromDateKey,
  startOfNextDayFromDateKey,
} from '@/lib/timezone';
import {
  groupCalendarShiftsForDay,
  type CalendarDayShift,
  type CalendarShiftIdentity,
} from '@/lib/schedules/calendar';
import UserAvatar from '@/components/UserAvatar';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import { ChevronLeft, ChevronRight, ChevronDown, ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';

type CalendarShift = CalendarShiftIdentity & {
  user?: {
    name: string;
    avatarUrl?: string | null;
    gender?: string | null;
  };
};

type CalendarCell = {
  date: Date;
  inMonth: boolean;
  shifts: CalendarDayShift<CalendarShift>[];
};

type ScheduleCalendarProps = {
  shifts: CalendarShift[];
  timeZone: string;
  /** Shifts are only computed for this window; months wholly outside it would look uncovered. */
  rangeStart?: Date;
  rangeEnd?: Date;
};

const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function subscribeToHydration() {
  return () => undefined;
}

function getClientSnapshot() {
  return true;
}

function getServerSnapshot() {
  return false;
}

function getWeekdayIndex(dateKey: string, timeZone: string): number {
  const day = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
  }).format(startOfDayFromDateKey(dateKey, timeZone));
  const index = weekdayLabels.indexOf(day);
  return index === -1 ? 0 : index;
}

function getDayNumber(dateKey: string): number {
  const parts = dateKey.split('-');
  return Number(parts[2]);
}

function buildCalendar(baseDate: Date, shifts: CalendarShift[], timeZone: string) {
  const { year, month } = getDatePartsInTimeZone(baseDate, timeZone);
  const firstDayKey = `${year}-${String(month).padStart(2, '0')}-01`;
  const firstDayIndex = getWeekdayIndex(firstDayKey, timeZone);
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const totalCells = Math.ceil((firstDayIndex + totalDays) / 7) * 7;
  const firstCellKey = addDaysToDateKey(firstDayKey, -firstDayIndex);
  const cells: CalendarCell[] = [];

  for (let i = 0; i < totalCells; i++) {
    const dateKey = addDaysToDateKey(firstCellKey, i);
    const date = startOfDayFromDateKey(dateKey, timeZone);
    const dayEnd = startOfNextDayFromDateKey(dateKey, timeZone);
    const inMonth = dateKey.startsWith(`${year}-${String(month).padStart(2, '0')}-`);

    cells.push({
      date,
      inMonth,
      shifts: groupCalendarShiftsForDay(shifts, date, dayEnd),
    });
  }

  return cells;
}

function CalendarSkeleton() {
  return (
    <div className="p-6 space-y-4" aria-busy="true" aria-label="Loading on-call calendar">
      <div className="flex justify-between items-center">
        <div className="h-6 w-36 bg-muted animate-pulse rounded" />
        <div className="h-6 w-20 bg-muted animate-pulse rounded" />
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: 35 }).map((_, i) => (
          <div key={i} className="h-24 bg-muted/40 animate-pulse rounded-lg" />
        ))}
      </div>
    </div>
  );
}

/** Midnight on the first of the month `delta` months from `date`, in `timeZone`. */
function monthStart(date: Date, delta: number, timeZone: string): Date {
  const { year, month } = getDatePartsInTimeZone(date, timeZone);
  const index = month - 1 + delta;
  const newYear = year + Math.floor(index / 12);
  const newMonth = (((index % 12) + 12) % 12) + 1;
  return startOfDayFromDateKey(`${newYear}-${String(newMonth).padStart(2, '0')}-01`, timeZone);
}

export default function ScheduleCalendar({
  shifts,
  timeZone,
  rangeStart,
  rangeEnd,
}: ScheduleCalendarProps) {
  const isHydrated = useSyncExternalStore(
    subscribeToHydration,
    getClientSnapshot,
    getServerSnapshot
  );
  const [cursor, setCursor] = useState(() => startOfDayInTimeZone(new Date(), timeZone));
  const [expandedDates, setExpandedDates] = useState<Set<string>>(new Set());

  const monthLabel = useMemo(
    () =>
      new Intl.DateTimeFormat('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone,
      }).format(cursor),
    [cursor, timeZone]
  );

  const calendarCells = useMemo(
    () => buildCalendar(cursor, shifts, timeZone),
    [cursor, shifts, timeZone]
  );
  const todayKey = useMemo(() => formatDateKeyInTimeZone(new Date(), timeZone), [timeZone]);

  const toggleExpand = (dateKey: string) => {
    setExpandedDates(prev => {
      const next = new Set(prev);
      if (next.has(dateKey)) next.delete(dateKey);
      else next.add(dateKey);
      return next;
    });
  };

  const prevDisabled = !!rangeStart && monthStart(cursor, 0, timeZone) <= rangeStart;
  const nextDisabled = !!rangeEnd && monthStart(cursor, 1, timeZone) >= rangeEnd;
  const handlePrev = () => setCursor(prev => monthStart(prev, -1, timeZone));
  const handleNext = () => setCursor(prev => monthStart(prev, 1, timeZone));
  const handleToday = () => {
    setCursor(startOfDayInTimeZone(new Date(), timeZone));
  };

  if (!isHydrated) return <CalendarSkeleton />;

  return (
    <div className="flex flex-col">
      {/* Sub-toolbar: Navigation & Month Info */}
      <div className="flex flex-col gap-3 border-b bg-muted/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        {/* Left: Navigation & Month */}
        <div className="flex items-center gap-3">
          <div className="flex items-center rounded-lg border bg-background p-0.5 shadow-2xs">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 rounded-md"
              onClick={handlePrev}
              disabled={prevDisabled}
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2.5 text-xs font-medium rounded-md"
              onClick={handleToday}
            >
              Today
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 rounded-md"
              onClick={handleNext}
              disabled={nextDisabled}
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          <span className="text-sm font-semibold text-foreground">{monthLabel}</span>
        </div>

        {/* Right: Timezone Badge */}
        <div className="flex items-center gap-2">
          <Badge variant="outline" size="xs" className="text-muted-foreground">
            {timeZone}
          </Badge>
        </div>
      </div>

      {/* Calendar Grid Container */}
      <div className="p-4 sm:p-6">
        {/* Mobile Agenda View */}
        <div className="space-y-2 sm:hidden" aria-label="On-call shifts agenda">
          {calendarCells.filter(cell => cell.inMonth && cell.shifts.length > 0).length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-8 text-center text-xs text-muted-foreground">
              No scheduled shifts for {monthLabel}.
            </div>
          ) : (
            calendarCells
              .filter(cell => cell.inMonth && cell.shifts.length > 0)
              .map(cell => {
                const dateKey = formatDateKeyInTimeZone(cell.date, timeZone);
                const isToday = dateKey === todayKey;
                const dayTitle = new Intl.DateTimeFormat('en-US', {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                  timeZone,
                }).format(cell.date);

                return (
                  <div
                    key={dateKey}
                    className={cn(
                      'rounded-lg border bg-card p-3 space-y-2',
                      isToday ? 'border-primary/60 ring-1 ring-primary/30' : 'border-border'
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'text-xs font-semibold',
                          isToday ? 'text-primary' : 'text-foreground'
                        )}
                      >
                        {dayTitle}
                      </span>
                      {isToday && (
                        <Badge
                          variant="outline"
                          size="xs"
                          className="border-primary/40 text-primary"
                        >
                          Today
                        </Badge>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {cell.shifts.map(shift => {
                        const coverageLabel = shift.segments
                          .map(segment => {
                            const startTime = formatDateTime(new Date(segment.start), timeZone, {
                              format: 'time',
                            });
                            const endTime = formatDateTime(new Date(segment.end), timeZone, {
                              format: 'time',
                            });
                            return `${startTime} – ${endTime}`;
                          })
                          .join(', ');

                        return (
                          <div
                            key={shift.groupKey}
                            className="flex items-start gap-2.5 rounded-md border border-border/70 bg-muted/30 px-2.5 py-2 text-xs"
                          >
                            {shift.user && shift.userId && (
                              <UserAvatar
                                userId={shift.userId}
                                name={shift.user.name}
                                avatarUrl={shift.user.avatarUrl}
                                gender={shift.user.gender}
                                size="xs"
                                className="mt-0.5 shrink-0"
                                aria-hidden
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="truncate font-medium text-foreground">
                                {shift.user ? shift.user.name : shift.label}
                              </div>
                              <div className="font-mono text-2xs leading-snug text-muted-foreground tabular-nums wrap-break-word">
                                {coverageLabel}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
          )}
        </div>

        <div className="hidden sm:block overflow-x-auto pb-1">
          <div className="space-y-2 min-w-[700px]">
            <div className="grid grid-cols-7 gap-1 mb-1">
              {weekdayLabels.map(day => (
                <div
                  key={day}
                  className="text-center text-xs font-semibold uppercase tracking-wider text-muted-foreground py-1.5"
                >
                  {day}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map(cell => {
                const dateKey = formatDateKeyInTimeZone(cell.date, timeZone);
                const isToday = dateKey === todayKey;
                const isExpanded = expandedDates.has(dateKey);
                const preview = cell.shifts.slice(0, 2);
                const remaining = cell.shifts.length - preview.length;
                const showAll = isExpanded || cell.shifts.length <= 2;

                return (
                  <div
                    key={dateKey}
                    className={cn(
                      'min-h-24 p-2 rounded-lg border transition-colors',
                      cell.inMonth
                        ? 'bg-card border-border hover:border-primary/30'
                        : 'bg-muted/30 border-transparent opacity-60',
                      isToday && 'ring-2 ring-primary bg-primary/5 opacity-100'
                    )}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span
                        className={cn(
                          'text-xs font-medium',
                          !cell.inMonth && 'text-muted-foreground',
                          isToday && 'text-primary font-bold'
                        )}
                      >
                        {getDayNumber(dateKey)}
                      </span>
                      {isToday && (
                        <div className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="Today" />
                      )}
                    </div>

                    {cell.shifts.length > 0 && (
                      <div className="space-y-1">
                        {(showAll ? cell.shifts : preview).map(shift => {
                          const windows = shift.segments.map(segment => {
                            const startTime = formatDateTime(new Date(segment.start), timeZone, {
                              format: 'time',
                            });
                            const endTime = formatDateTime(new Date(segment.end), timeZone, {
                              format: 'time',
                            });
                            return `${startTime} - ${endTime}`;
                          });
                          const coverageLabel = windows.join(', ');

                          return (
                            <div
                              key={shift.groupKey}
                              className="group relative rounded-md bg-primary/10 border border-primary/20 p-1.5 text-xs hover:bg-primary/15 transition-colors cursor-default"
                              title={coverageLabel}
                              aria-label={`${shift.label}, ${coverageLabel}`}
                            >
                              {shift.user ? (
                                <div className="flex items-center gap-1.5">
                                  {shift.userId && (
                                    <UserAvatar
                                      userId={shift.userId}
                                      name={shift.user.name}
                                      avatarUrl={shift.user.avatarUrl}
                                      gender={shift.user.gender}
                                      size="xs"
                                      className="h-4 w-4 ring-1 ring-border"
                                      aria-hidden
                                    />
                                  )}
                                  <span className="font-medium text-foreground truncate flex-1 min-w-0">
                                    {shift.user.name}
                                  </span>
                                </div>
                              ) : (
                                <span className="font-medium text-foreground truncate block">
                                  {shift.label}
                                </span>
                              )}
                              {shift.segments.length > 1 ? (
                                <Badge
                                  variant="outline"
                                  size="xs"
                                  className="mt-1 px-1.5 text-2xs border-primary/30"
                                >
                                  {shift.segments.length} windows
                                </Badge>
                              ) : shift.spansDayBoundary ? (
                                <Badge
                                  variant="outline"
                                  size="xs"
                                  className="mt-1 px-1.5 text-2xs border-primary/30"
                                >
                                  overnight
                                </Badge>
                              ) : null}
                            </div>
                          );
                        })}

                        {remaining > 0 && !isExpanded && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={event => {
                              event.stopPropagation();
                              toggleExpand(dateKey);
                            }}
                            className="w-full h-6 text-xs font-medium text-primary hover:text-primary hover:bg-primary/10 gap-0.5 p-0"
                            aria-label={`Show ${remaining} more on-call entries for ${dateKey}`}
                          >
                            <ChevronDown className="h-3 w-3" />+{remaining} more
                          </Button>
                        )}
                        {isExpanded && cell.shifts.length > 2 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={event => {
                              event.stopPropagation();
                              toggleExpand(dateKey);
                            }}
                            className="w-full h-6 text-xs font-medium text-primary hover:text-primary hover:bg-primary/10 gap-0.5 p-0"
                            aria-label={`Show fewer on-call entries for ${dateKey}`}
                          >
                            <ChevronUp className="h-3 w-3" />
                            Show less
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
