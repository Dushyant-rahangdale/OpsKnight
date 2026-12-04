import type { ComponentType } from 'react';
import {
  Activity,
  Bell,
  Bot,
  Brain,
  FileLock2,
  Globe,
  HeartPulse,
  History,
  KeyRound,
  Layers,
  MessageSquare,
  Puzzle,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Target,
  Terminal,
  Users,
  User,
  type LucideIcon,
} from 'lucide-react';
import { JiraLogo, MicrosoftTeamsLogo, SlackLogo } from '@/components/common/BrandLogos';

export type SettingsIconComponent = LucideIcon | ComponentType<{ className?: string }>;

/** Canonical icon lookup for every Settings nav item across /settings and the global rail. */
export const SETTINGS_ITEM_ICONS = new Map<string, SettingsIconComponent>([
  ['profile', User],
  ['security', Shield],
  ['my-access', KeyRound],
  ['access-requests', Users],
  ['access-admin', ShieldCheck],
  ['custom-fields', SlidersHorizontal],
  ['incident-sla', Activity],
  ['service-objectives', Target],
  ['status-page', Globe],
  ['api-keys', KeyRound],
  ['audit-logs', History],
  ['security-compliance', ShieldCheck],
  ['privacy-requests', FileLock2],
  ['slack', SlackLogo],
  ['microsoft-teams', MicrosoftTeamsLogo],
  ['chatops', MessageSquare],
  ['mcp', Bot],
  ['jira', JiraLogo],
  ['health-center', HeartPulse],
  ['system', Settings],
  ['system-logs', Terminal],
  ['notifications-admin', Bell],
  ['notification-operations', Activity],
  ['notification-history', Bell],
  ['intelligence', Brain],
  ['intelligence-setup', Sparkles],
  ['intelligence-noise-controls', Bell],
  ['intelligence-services', Layers],
  ['intelligence-assistant', Bot],
  ['ai-features', Sparkles],
  ['intelligence-results-spend', Activity],
  ['squire-action-history', History],
  ['squire-feedback', MessageSquare],
  ['squire', Brain],
]);

export const SETTINGS_SECTION_ICONS = new Map<string, SettingsIconComponent>([
  ['account', User],
  ['response', Activity],
  ['intelligence', Brain],
  ['governance', ShieldCheck],
  ['integrations', Puzzle],
  ['system', Settings],
]);

export function getSettingsItemIcon(id: string): SettingsIconComponent {
  return SETTINGS_ITEM_ICONS.get(id) ?? Settings;
}
