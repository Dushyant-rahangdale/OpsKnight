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
