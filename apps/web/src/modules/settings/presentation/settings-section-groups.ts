import type { SettingsSectionId } from "./settings-section-navigation";

export const ADVANCED_SETTINGS_SECTION_IDS = [
  "settings-data-config",
  "settings-cloud-backup",
  "settings-timezone",
  "settings-notifications",
] as const satisfies readonly SettingsSectionId[];

export function isAdvancedSettingsSection(id: SettingsSectionId): boolean {
  return ADVANCED_SETTINGS_SECTION_IDS.some((candidate) => candidate === id);
}
