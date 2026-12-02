import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

describe('Microsoft Teams setup wizard', () => {
  const source = readFileSync(
    'src/components/settings/microsoft-teams/MicrosoftTeamsSetupWizard.tsx',
    'utf8'
  );

  it('does not offer a redirect URI for a route that does not exist', () => {
    expect(source).not.toContain('/api/microsoft-teams/auth/callback');
  });

  it('defaults interactive actions and war rooms to off, matching the schema', () => {
    expect(source).toContain('config?.interactiveEnabled ?? false');
    expect(source).toContain('config?.warRoomsEnabled ?? false');
  });
});

describe('Microsoft Teams app package domains', () => {
  it.each([
    'src/app/api/microsoft-teams/package/route.ts',
    'src/app/(app)/settings/integrations/microsoft-teams/page.tsx',
  ])('%s trusts only the instance host and configured domains, not vendor domains', file => {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- fixed repository file list
    const source = readFileSync(file, 'utf8');
    expect(source).not.toMatch(/opssentinal\.com|'\*?\.?opsknight\.com'/);
  });
});

describe('Microsoft Teams audit entities', () => {
  it('records config changes as SYSTEM_CONFIG and never uses a service id as the actor', () => {
    const actions = readFileSync(
      'src/app/(app)/settings/integrations/microsoft-teams/actions.ts',
      'utf8'
    );
    expect(actions).toMatch(/'microsoftTeams\.config\.updated',\s*entityType: 'SYSTEM_CONFIG'/);
    const destinations = readFileSync('src/app/api/microsoft-teams/destinations/route.ts', 'utf8');
    expect(destinations).not.toMatch(/actorId: .*\?\? (serviceId|sid)\b/);
  });
});
