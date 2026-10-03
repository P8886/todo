import type { SettingsSecretKey, SettingsSecretStatus } from "@/lib/api/schemas/settings";
import type { RawErrorResponseDetails } from "@/lib/raw-error-response";
import type { AppSettings, NotificationChannel } from "@/types/subscription";
import type { CustomThemeColor, ThemeMode, ThemeVariant } from "@/types/theme";
import type { SettingsAuthSecurityController } from "./use-auth-security-settings-controller";
import type { SettingsNotificationHistoryController } from "./use-notification-history";
import type { PasswordChangeController } from "./use-password-change";

type UpdateSetting = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;

export interface SettingsFormController {
  settings: AppSettings;
  secretStatus: SettingsSecretStatus;
  clearSecret: (key: SettingsSecretKey) => void;
  effectiveThemeMode: ThemeMode;
  accountEmail: string | null;
  canManageUsers: boolean;
  canAccessPocketBaseAdmin: boolean;
  updateSetting: UpdateSetting;
  toggleChannel: (channel: NotificationChannel) => void;
  hasUnsavedChanges: boolean;
  handleSaveChanges: () => Promise<void>;
  handleDiscardChanges: () => void;
  isSavingSettings: boolean;
  handleThemeModeChange: (value: ThemeMode) => void;
  handleThemeVariantChange: (value: ThemeVariant) => void;
  handleThemeCustomColorChange: (value: CustomThemeColor) => void;
  testingChannel: NotificationChannel | null;
  handleTestConnection: (channel: NotificationChannel) => void | Promise<void>;
  notificationTestErrorDetails: RawErrorResponseDetails | null;
  notificationTestErrorDetailsOpen: boolean;
  setNotificationTestErrorDetailsOpen: (open: boolean) => void;
  notificationHistory: SettingsNotificationHistoryController;
  authSecurity: SettingsAuthSecurityController;
  password: PasswordChangeController;
  passwordResetEnabled: boolean;
  externalIntegrationsDisabled: boolean;
  sensitiveAccountActionsDisabled: boolean;
  sensitiveAccountActionsDemoDisabled: boolean;
}
