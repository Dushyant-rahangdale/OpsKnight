import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, it, expect } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pagePath = path.resolve(__dirname, '../../src/app/(app)/settings/system/page.tsx');
const tabsPath = path.resolve(__dirname, '../../src/components/settings/SystemSettingsTabs.tsx');

describe('system settings redesign', () => {
  it('uses the shared settings page header with stat capsules and env badge', () => {
    const page = readFileSync(pagePath, 'utf8');

    // Shared settings page header
    expect(page).toContain('SettingsPageHeader');
    expect(page).toContain('statsPlacement="bottom"');

    // Stat capsules — maps 1-to-1 to the 4 system settings tabs
    expect(page).toContain('App URL');
    expect(page).toContain('SSO / OIDC');
    expect(page).toContain('Data Retention');
    expect(page).toContain('Environment');

    // Encryption badge
    expect(page).toContain('Encryption key set');
    expect(page).toContain('Encryption key missing');
  });

  it('uses SystemSettingsTabs (SectionTabWorkspace) for left-rail section navigation', () => {
    const page = readFileSync(pagePath, 'utf8');
    const tabs = readFileSync(tabsPath, 'utf8');

    // Page delegates to SystemSettingsTabs and links to Health Center
    expect(page).toContain('SystemSettingsTabs');
    expect(page).toContain('/settings/system/health');
    expect(page).toContain('Health Center');

    // Tabs component uses unified SectionTabWorkspace left rail (no horizontal tab overflow)
    expect(tabs).toContain('SectionTabWorkspace');

    // Core sections defined
    expect(tabs).toContain("id: 'app-url'");
    expect(tabs).toContain("id: 'sso'");
    expect(tabs).toContain("id: 'retention'");
    expect(tabs).toContain("id: 'environment'");
  });
});
