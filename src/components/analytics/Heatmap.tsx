/** Incidents by weekday × hour, shaded on the sequential chart ramp. Server- and client-safe. */
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const SEQ = [
  '--chart-seq-0',
  '--chart-seq-1',
  '--chart-seq-2',
  '--chart-seq-3',
  '--chart-seq-4',
  '--chart-seq-5',
];

export default function Heatmap({ counts, max }: { counts: number[][]; max: number }) {
  const step = (value: number) =>
    value === 0
      ? SEQ[0]
      : SEQ[Math.min(SEQ.length - 1, Math.ceil((value / max) * (SEQ.length - 1)))];
  const busiest = counts
    .flatMap((hours, day) => hours.map((count, hour) => ({ day, hour, count })))
    .filter(cell => cell.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 3);
  return (
    <div>
      <div
        role="img"
        aria-label={`Incident heatmap by weekday and hour. Busiest: ${busiest
          .map(cell => `${DAYS[cell.day]} ${String(cell.hour).padStart(2, '0')}:00 (${cell.count})`)
          .join(', ')}`}
        className="grid gap-0.5"
        style={{ gridTemplateColumns: '2rem repeat(24, minmax(0, 1fr))' }}
      >
        {counts.map((hours, day) => (
          <div key={DAYS.at(day)} className="contents">
            <span className="pr-1 text-2xs leading-4 text-muted-foreground" aria-hidden>
              {DAYS.at(day)}
            </span>
            {hours.map((count, hour) => (
              <span
                key={hour}
                title={`${DAYS.at(day)} ${String(hour).padStart(2, '0')}:00 — ${count} incident${count === 1 ? '' : 's'}`}
                className="aspect-square min-h-2 rounded-sm"
                style={{ background: `var(${step(count)})` }}
              />
            ))}
          </div>
        ))}
        <span aria-hidden />
        {Array.from({ length: 24 }, (_, hour) => (
          <span key={hour} aria-hidden className="text-center text-2xs text-muted-foreground">
            {hour % 6 === 0 ? String(hour).padStart(2, '0') : ''}
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>
          Busiest:{' '}
          {busiest.map((cell, index) => (
            <span key={`${cell.day}-${cell.hour}`} className="tabular-nums">
              {index > 0 && ', '}
              <span className="font-medium text-foreground">
                {DAYS[cell.day]} {String(cell.hour).padStart(2, '0')}:00
              </span>{' '}
              ({cell.count})
            </span>
          ))}
        </p>
        <span className="flex items-center gap-1" aria-hidden>
          Fewer
          {SEQ.map(token => (
            <span
              key={token}
              className="h-2.5 w-2.5 rounded-sm"
              style={{ background: `var(${token})` }}
            />
          ))}
          More
        </span>
      </div>
    </div>
  );
}
