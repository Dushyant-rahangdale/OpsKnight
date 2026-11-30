import {
  Badge,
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

export type SquireAutoInvestigationEmailProps = {
  incidentTitle: string;
  /** "summary", "investigation" or "evidence". */
  depth: string;
  /** Channel-safe verdict lines: hypothesis titles with confidence, or "inconclusive". */
  verdict: string[];
  /** Metric changes, e.g. "Request errors (Datadog): 20 (+300% vs last week)". */
  signals: string[];
  incidentUrl: string;
  revision?: number;
};

/** The auto-investigation result for people on the rule's email list: titles and numbers, never log text. */
export function SquireAutoInvestigationEmail({
  incidentTitle,
  depth,
  verdict,
  signals,
  incidentUrl,
  revision = 1,
}: SquireAutoInvestigationEmailProps) {
  const inconclusive = verdict.length === 0 || /inconclusive/i.test(verdict[0] ?? '');
  const tone = inconclusive ? 'neutral' : 'elevated';
  const label = revision > 1 ? `Squire ${depth} (update ${revision - 1})` : `Squire ${depth}`;
  return (
    <EmailLayout
      title={`${label}: ${incidentTitle}`}
      preview={`${label}: ${verdict[0] ?? 'evidence gathered'}`}
      footer={
        <EmailFooter reason="You receive this because an auto-investigation rule lists your address in" />
      }
    >
      <HeaderBand tone={tone} eyebrow="Auto-investigation" title={label} subtitle={incidentTitle} />
      <Content>
        <Badge tone={tone}>{inconclusive ? 'Inconclusive' : 'Likely causes'}</Badge>
        <Heading>{incidentTitle}</Heading>
        {verdict.length > 0 && (
          <Callout tone={tone} surface="muted" title="Verdict" preformatted>
            {verdict.join('\n')}
          </Callout>
        )}
        {signals.length > 0 && (
          <Callout tone="info" surface="muted" title="Key signals" preformatted>
            {signals.join('\n')}
          </Callout>
        )}
        <Paragraph muted small>
          Hypotheses are the model&apos;s estimate from the evidence, not proof. Details and the
          evidence are on the incident, shown according to your access.
        </Paragraph>
        <Button href={incidentUrl} tone={tone}>
          Open the incident
        </Button>
        <LinkFallback href={incidentUrl} />
      </Content>
    </EmailLayout>
  );
}

SquireAutoInvestigationEmail.PreviewProps = {
  incidentTitle: 'Checkout 500s',
  depth: 'investigation',
  verdict: ['1. Release 42 broke payment calls — confidence 75%'],
  signals: ['Request errors (Datadog): 20 (+300% vs last week)'],
  incidentUrl: 'https://opsknight.example/incidents/inc_123',
  revision: 1,
} satisfies SquireAutoInvestigationEmailProps;

export default SquireAutoInvestigationEmail;
