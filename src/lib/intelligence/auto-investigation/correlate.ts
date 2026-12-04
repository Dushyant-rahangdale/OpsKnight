import type { EvidencePack, EvidenceSection } from './evidence';

/** A deterministic join explains its basis; time alone never verifies a deployment. */
export function correlationLines(pack: Pick<EvidencePack, 'sections' | 'openedAt'>): string[] {
  const sections = pack.sections.filter(section => section.status === 'ok');
  const lines: string[] = [];
  const source = (section: EvidenceSection) =>
    section.link && /^https?:\/\//.test(section.link)
      ? `[${section.label}](${section.link})`
      : section.label;
  for (const [i, left] of sections.entries()) {
    for (const right of sections.slice(i + 1)) {
      if (left.connection?.id === right.connection?.id) continue;
      const a = left.identity;
      const b = right.identity;
      if (!a || !b) continue;
      if (a.environment && b.environment && a.environment !== b.environment) {
        if (a.service && a.service === b.service)
          lines.push(
            `Open question: ${source(left)} and ${source(right)} are in different environments; they cannot establish the same cause.`
          );
        continue;
      }
      if (!a.environment || !b.environment) continue;
      if (a.traceId && a.traceId === b.traceId)
        lines.push(
          `Observation: ${source(left)} and ${source(right)} share exact trace ID ${a.traceId}.`
        );
      // Revisions belong to a service; unrelated services can deploy different commits normally.
      if (!a.service || a.service !== b.service) continue;
      const deployed = a.deployed ? a : b.deployed ? b : null;
      const built = a.commit ? a : b.commit ? b : null;
      if (deployed?.revision && built?.commit) {
        if (deployed.revision.toLowerCase() === built.commit.toLowerCase())
          lines.push(
            `Observation: deployed revision ${deployed.revision} matches the commit in ${source(left)} / ${source(right)}. Likely explanation requires a failing operation in that deployed workload; the revision match alone is not a cause.`
          );
        else
          lines.push(
            `Contradiction: ${source(left)} / ${source(right)} report built commit ${built.commit} and deployed revision ${deployed.revision}; the build is not proof that this revision reached the workload.`
          );
      } else if (
        a.service &&
        a.service === b.service &&
        left.binding !== 'INFERRED' &&
        right.binding !== 'INFERRED'
      ) {
        lines.push(
          `Lead: ${source(left)} and ${source(right)} use explicit bindings for ${a.service} in ${a.environment}; an exact ID or revision match is still missing.`
        );
      }
      if (lines.length >= 12) return lines;
    }
  }
  const timeline = sections
    .filter(section => section.identity?.at)
    .sort((a, b) => Date.parse(a.identity!.at!) - Date.parse(b.identity!.at!))
    .slice(0, 8)
    .map(
      section =>
        `${section.identity!.at}: ${source(section)} (${pack.openedAt && Date.parse(section.identity!.at!) < Date.parse(pack.openedAt) ? 'before' : 'after'} onset)`
    );
  if (timeline.length)
    lines.push(
      `Observed timeline: ${timeline.join(' → ')}. Last known good and recovery remain unverified unless observed explicitly.`
    );
  return lines;
}

/** Change timing is insufficient: require the deployed commit and a failing operation in that revision. */
export function deploymentCauseVerified(sections: readonly EvidenceSection[]): boolean {
  const observations = sections.filter(
    section =>
      section.status === 'ok' &&
      section.scopeVerified !== false &&
      section.supportsDiagnosis !== false
  );
  return observations.some(deploy => {
    const identity = deploy.identity;
    if (!identity?.deployed || !identity.revision || !identity.service || !identity.environment)
      return false;
    return (
      observations.some(
        code =>
          code.identity &&
          code.identity.commit === identity.revision &&
          code.identity.service === identity.service &&
          code.identity.environment === identity.environment
      ) &&
      observations.some(
        trace =>
          trace.identity?.failedOperation &&
          trace.identity.revision === identity.revision &&
          trace.identity.service === identity.service &&
          trace.identity.environment === identity.environment &&
          (!identity.workload ||
            !trace.identity.workload ||
            identity.workload === trace.identity.workload)
      )
    );
  });
}
