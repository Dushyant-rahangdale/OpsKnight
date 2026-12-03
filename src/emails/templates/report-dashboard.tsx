import {
  Button,
  Callout,
  Content,
  EmailFooter,
  EmailLayout,
  HeaderBand,
  Heading,
  LinkFallback,
  Paragraph,
} from '../components';
import { DataTable, KpiGrid, type WeeklyKpi } from './analytics-weekly';

export type ReportDashboardSection = {
  title: string;
  columns: Array<{ label: string; align?: 'left' | 'right' }>;
  rows: string[][];
};

export type ReportDashboardEmailProps = {
  userName: string;
  dashboardName: string;
  dashboardUrl: string;
  csvUrl: string;
  /** e.g. "Last 7 days · Asia/Kolkata". */
  periodLabel: string;
  cadenceLabel: string;
  kpis: WeeklyKpi[];
  sections: ReportDashboardSection[];
  /** Widgets that could not be shown (access or a failure), by title. */
  skipped: string[];
  manageUrl: string;
  /** Opt-in AI paragraph written from these same numbers; omitted when AI is off or out of budget. */
  aiSummary?: string | null;
};

/** A scheduled dashboard delivery: headline numbers, the top rows of each table, links back. */
export function ReportDashboardEmail({
  userName,
  dashboardName,
  dashboardUrl,
  csvUrl,
  periodLabel,
  cadenceLabel,
  kpis,
  sections,
  skipped,
  manageUrl,
  aiSummary,
}: ReportDashboardEmailProps) {
  return (
    <EmailLayout
      title={`${dashboardName} · ${cadenceLabel} report`}
      preview={`${dashboardName}: ${kpis
        .slice(0, 3)
        .map(kpi => `${kpi.label} ${kpi.value}`)
        .join(' · ')}`}
      footer={<EmailFooter reason="You receive this scheduled dashboard report from" />}
    >
      <HeaderBand
        tone="neutral"
        eyebrow={`${cadenceLabel} dashboard report`}
        title={dashboardName}
        subtitle={periodLabel}
      />
      <Content>
        <Paragraph>
          Hi {userName}, here is {dashboardName} for {periodLabel.split(' · ')[0].toLowerCase()}.
          The numbers follow your own access, so they match what you see when you open the
          dashboard.
        </Paragraph>

        {aiSummary ? (
          <Callout tone="info" title="AI summary">
            {aiSummary} Written by AI from the numbers below; check them before acting.
          </Callout>
        ) : null}

        {kpis.length ? (
          <>
            <Heading>Key numbers</Heading>
            <KpiGrid kpis={kpis} />
          </>
        ) : null}

        {sections.map(section => (
          <div key={section.title}>
            <Heading>{section.title}</Heading>
            <DataTable
              columns={section.columns.map((column, index) => ({
                label: column.label,
                align: column.align ?? (index === 0 ? 'left' : 'right'),
              }))}
              rows={section.rows}
            />
          </div>
        ))}

        {skipped.length ? (
          <Paragraph muted>
            Not included: {skipped.join(', ')}. Open the dashboard to see them.
          </Paragraph>
        ) : null}

        <Button href={dashboardUrl}>Open dashboard</Button>
        <LinkFallback href={dashboardUrl} />
        <Paragraph muted>
          Need the raw numbers? <a href={csvUrl}>Download them as CSV</a> (sign-in required).
        </Paragraph>
        <Callout tone="neutral" surface="muted" title="About this email">
          The dashboard owner scheduled this report. Change or stop it from the dashboard’s Schedule
          menu: <a href={manageUrl}>{manageUrl}</a>
        </Callout>
      </Content>
    </EmailLayout>
  );
}

ReportDashboardEmail.PreviewProps = {
  userName: 'Sarah Chen',
  dashboardName: 'Payments weekly reliability',
  dashboardUrl: 'https://app.opsknight.example/reports/dashboards/demo?range=7d',
  csvUrl: 'https://app.opsknight.example/api/reports/dashboards/demo/csv?range=7d',
  periodLabel: 'Last 7 days · America/New_York',
  cadenceLabel: 'Weekly',
  kpis: [
    { label: 'Incidents', value: '42', delta: { text: '12%', direction: 'down', tone: 'good' } },
    { label: 'MTTA (median)', value: '4m', delta: { text: '8%', direction: 'up', tone: 'bad' } },
    { label: 'Ack SLA met', value: '96%' },
    { label: 'Error budget left', value: '61%', hint: 'Lowest of 6 with an objective' },
  ],
  sections: [
    {
      title: 'Services scorecard',
      columns: [{ label: 'Service' }, { label: 'Incidents' }, { label: 'MTTR' }],
      rows: [
        ['checkout-api', '14', '38m'],
        ['payments-worker', '9', '1h 5m'],
      ],
    },
  ],
  skipped: [],
  manageUrl: 'https://app.opsknight.example/reports/schedules',
} satisfies ReportDashboardEmailProps;

export default ReportDashboardEmail;
