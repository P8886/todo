/**
 * 设置页 application controller。
 *
 * 架构位置：
 * - presentation 只渲染 `SettingsScreen`，所有副作用都在这里收敛。
 * - domain 只提供纯规则（分类使用计数、货币启用策略），避免框架依赖进入业务规则。
 *
 * 关键依赖：
 * - React Query hooks：读取/保存 settings、subscriptions、自定义配置。
 * - 本地 ThemeProvider + theme-storage：处理“立即预览但稍后保存”的外观状态。
 * - toast/api hooks：把网络错误转成用户可理解的反馈。
 *
 * 状态流转：
 * ```
 * 远端 settings -> 首次初始化本地表单
 *              -> 若本地外观有 pending，则外观字段以 localStorage 为准
 * 用户编辑表单 -> draft state
 *              -> 保存更改 -> API -> React Query 缓存 + saved snapshot
 * ```
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { aiRecognitionSettingsSchema } from "@renewlet/shared/schemas/ai-recognition";
import { clearThemeModeOverride, useTheme } from "@/lib/theme-provider";
import { useSettingsEnvelope, useUpdateSettings } from "@/hooks/use-settings";
import { usePasswordResetAvailability } from "@/hooks/use-password-reset-availability";
import { useSetupStatus } from "@/hooks/use-setup-status";
import { toast } from "@/components/ui/sonner";
import { getDisplayErrorMessage } from "@/lib/display-error";
import { applyThemeVariant } from "@/lib/theme-variant";
import {
  clearSettingsAppearanceDraftFromStorage,
  writeAppearancePendingToStorage,
  writeCustomThemeColorToStorage,
  writeSettingsThemeModeToStorage,
  writeThemeVariantToStorage,
} from "@/lib/theme-storage";
import { DEFAULT_SETTINGS, type AppSettings, type NotificationChannel } from "@/types/subscription";
import type { CustomThemeColor, ThemeMode, ThemeVariant } from "@/types/theme";
import { isCloudflareRuntime } from "@/services/runtime";
import { useAccountIdentity } from "./use-account-email";
import { useNotificationTest } from "./use-notification-test";
import { usePasswordChange } from "./use-password-change";
import { areJsonSnapshotsEqual, createDraftSettingsFromRemote, createSavedSettingsBaseline, EXTERNAL_INTEGRATION_SETTING_KEYS } from "./settings-form-controller-utils";
import { useAuthSecuritySettingsController } from "./use-auth-security-settings-controller";
import { useNotificationHistory } from "./use-notification-history";
import { useI18n } from "@/i18n/I18nProvider";
import { type SettingsSecretKey } from "@/lib/api/schemas/settings";
import { EMPTY_SETTINGS_SECRET_STATUS } from "@/services/settings-service";
import { useSettingsSecretDrafts } from "./use-settings-secret-drafts";
import type { SettingsFormController } from "./settings-form-controller-types";
import { useRouteReady } from "@/components/route-progress";
export type { SettingsFormController } from "./settings-form-controller-types";

/**
 * 集中协调 Settings 页的远端状态、本地编辑态和跨模块用例。
 *
 * 注意： Settings 页只有这一处写入口。新增设置字段时，要同时检查：
 * settings schema、默认值、API merge 策略，以及是否应该纳入统一保存草稿。
 */
export function useSettingsFormController(): SettingsFormController {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [savedSettings, setSavedSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const accountIdentity = useAccountIdentity();
  const accountEmail = accountIdentity.email;
  const canManageUsers = accountIdentity.role === "admin" && !accountIdentity.banned;
  const { data: remoteEnvelope, isPending: settingsPending } = useSettingsEnvelope();
  const remoteSettings = remoteEnvelope?.settings;
  // settings 请求结束后还要等首份草稿提交，不能把默认设置的过渡帧当作页面就绪。
  useRouteReady(settingsPending || Boolean(remoteSettings && savedSettings === DEFAULT_SETTINGS));
  const remoteSecretStatus = remoteEnvelope?.secretStatus ?? EMPTY_SETTINGS_SECRET_STATUS;
  const updateSettings = useUpdateSettings();
  const { theme, setTheme } = useTheme();
  const { t, commitLocalePreference, syncRemoteLocalePreference } = useI18n();
  const appStatus = useSetupStatus();
  const externalIntegrationsDisabled = appStatus.isLoading || appStatus.demoMode;
  // demo 模式同时禁用外部集成和账号安全写操作；这里拆成两个语义，避免后续把密码/MFA/Passkey 误归到外部集成策略里。
  const sensitiveAccountActionsDisabled = appStatus.isLoading || appStatus.demoMode;
  const sensitiveAccountActionsDemoDisabled = appStatus.demoMode;
  const password = usePasswordChange();
  const passwordResetEnabled = usePasswordResetAvailability();
  const {
    drafts: secretDrafts,
    cleared: clearedSecrets,
    settingsWithDrafts,
    dirty: secretsDirty,
    stageSetting: stageSecretSetting,
    clear: clearSecretDraft,
    updates: buildSecretUpdates,
    reset: resetSecretDrafts,
  } = useSettingsSecretDrafts(settings, externalIntegrationsDisabled);
  const secretStatus = useMemo(() => {
    const status = { ...remoteSecretStatus };
    // 展示状态跟随删除草稿；放弃更改清空草稿后恢复远端状态。
    for (const key of clearedSecrets) status[key] = { configured: false };
    return status;
  }, [clearedSecrets, remoteSecretStatus]);
  const notificationTest = useNotificationTest(
    settings,
    secretDrafts,
    clearedSecrets,
  );
  const notificationHistory = useNotificationHistory();
  const authSecurity = useAuthSecuritySettingsController(canManageUsers, sensitiveAccountActionsDisabled);
  const refetchNotificationHistory = useCallback(async () => {
    await Promise.all([
      notificationHistory.history.retry(),
    ]);
  }, [notificationHistory.history]);
  const hasInitializedFromRemoteRef = useRef(false);
  const hasResolvedDefaultRecipientEmailRef = useRef(false);
  const settingsDirtyRef = useRef(false);

  const settingsDirty = useMemo(
    () => !areJsonSnapshotsEqual(settings, savedSettings)
      || secretsDirty,
    [secretsDirty, settings, savedSettings],
  );
  const hasUnsavedChanges = settingsDirty;
  const effectiveThemeMode: ThemeMode = theme;

  useEffect(() => {
    // effect 读取 ref 而不是把 draft 放入依赖，是为了在远端刷新时判断“当前是否仍可安全覆盖本地草稿”。
    settingsDirtyRef.current = settingsDirty;
  }, [settingsDirty]);

  useEffect(() => {
    if (!remoteSettings) return;
    // 收件人邮箱默认值必须和远端 settings 同步在同一条 effect 里生成，避免 Cloudflare session 先恢复时被下一轮远端草稿覆盖。
    const shouldDefaultRecipientEmail = !externalIntegrationsDisabled && !hasResolvedDefaultRecipientEmailRef.current;
    const nextDraft = createDraftSettingsFromRemote(
      remoteSettings,
      shouldDefaultRecipientEmail ? accountEmail : null,
      shouldDefaultRecipientEmail,
    );
    const nextSavedSettings = createSavedSettingsBaseline(remoteSettings, nextDraft);
    const hasResolvedRecipientEmail = Boolean(nextDraft.recipientEmail.trim());
    if (!hasInitializedFromRemoteRef.current) {
      setSavedSettings(nextSavedSettings);
      setSettings(nextDraft);
      if (hasResolvedRecipientEmail) hasResolvedDefaultRecipientEmailRef.current = true;
      hasInitializedFromRemoteRef.current = true;
      return;
    }

    // 只有本地草稿未脏时才用远端刷新覆盖，避免 React Query 背景刷新吞掉用户未保存编辑。
    if (!settingsDirtyRef.current) {
      setSavedSettings(nextSavedSettings);
      setSettings(nextDraft);
      if (hasResolvedRecipientEmail) hasResolvedDefaultRecipientEmailRef.current = true;
    } else if (remoteSettings.recipientEmail.trim()) {
      hasResolvedDefaultRecipientEmailRef.current = true;
    }
  }, [accountEmail, externalIntegrationsDisabled, remoteSettings]);

  const updateSetting = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    // Demo 置灰只是体验层；controller 也阻止本地草稿改动外部集成字段，真正安全边界仍在后端 route/hook。
    if (externalIntegrationsDisabled && EXTERNAL_INTEGRATION_SETTING_KEYS.has(key)) return;
    const secretResult = stageSecretSetting(key, value);
    if (secretResult === "blocked") return;
    if (secretResult === "staged" && key === "aiRecognition") {
      const aiRecognition = aiRecognitionSettingsSchema.parse(value);
      setSettings((prev) => ({
        ...prev,
        aiRecognition: { ...aiRecognition, apiKey: "" },
      }));
      return;
    }
    if (secretResult === "staged") return;
    setSettings((prev) => ({ ...prev, [key]: value }));
  }, [externalIntegrationsDisabled, stageSecretSetting]);

  const clearSecret = useCallback((key: SettingsSecretKey) => {
    clearSecretDraft(key);
  }, [clearSecretDraft]);

  const toggleChannel = useCallback((channel: NotificationChannel) => {
    if (externalIntegrationsDisabled) return;
    setSettings((prev) => ({
      ...prev,
      enabledChannels: prev.enabledChannels.includes(channel)
        ? prev.enabledChannels.filter((c) => c !== channel)
        : [...prev.enabledChannels, channel],
    }));
  }, [externalIntegrationsDisabled]);

  const syncSavedPreviewState = useCallback(
    (nextSettings: AppSettings, options: { syncAppearance: boolean; rememberLocalePreference?: boolean }) => {
      if (options.syncAppearance) {
        clearThemeModeOverride();
        setTheme(nextSettings.themeMode, { localOverride: false });
        applyThemeVariant(nextSettings.themeVariant, nextSettings.themeCustomColor);
        writeThemeVariantToStorage(nextSettings.themeVariant);
        writeCustomThemeColorToStorage(nextSettings.themeCustomColor);
        clearSettingsAppearanceDraftFromStorage();
      }
      if (options.rememberLocalePreference) {
        commitLocalePreference(nextSettings.localePreference);
      } else {
        syncRemoteLocalePreference(nextSettings.localePreference);
      }
    },
    [commitLocalePreference, setTheme, syncRemoteLocalePreference],
  );

  const handleSaveChanges = useCallback(async () => {
    if (isSavingSettings || !hasUnsavedChanges) return;
    const localeChanged = settings.localePreference !== savedSettings.localePreference;
    const appearanceChanged = settings.themeMode !== savedSettings.themeMode
      || settings.themeVariant !== savedSettings.themeVariant
      || !areJsonSnapshotsEqual(settings.themeCustomColor, savedSettings.themeCustomColor);
    setIsSavingSettings(true);
    try {
      const result = await updateSettings.mutateAsync({ patch: settings, secretUpdates: buildSecretUpdates() });
      const saved = result.settings;
      setSavedSettings(saved);
      setSettings(saved);
      resetSecretDrafts();
      syncSavedPreviewState(saved, { syncAppearance: appearanceChanged, rememberLocalePreference: localeChanged });
      void refetchNotificationHistory();
      toast.success(t("settings.saved"));
    } catch (error) {
      if (localeChanged) setSettings((current) => ({ ...current, localePreference: savedSettings.localePreference }));
      syncSavedPreviewState(savedSettings, { syncAppearance: appearanceChanged });
      toast.error(t("settings.saveFailed"), { description: getDisplayErrorMessage(error, t("settings.saveFailedDescription")) });
    } finally { setIsSavingSettings(false); }
  }, [isSavingSettings, hasUnsavedChanges, settings, savedSettings, updateSettings, buildSecretUpdates, resetSecretDrafts, syncSavedPreviewState, refetchNotificationHistory, t]);

  const handleDiscardChanges = useCallback(() => {
    setSettings(savedSettings);
    resetSecretDrafts();
    syncSavedPreviewState(savedSettings, { syncAppearance: true });
  }, [savedSettings, resetSecretDrafts, syncSavedPreviewState]);

  const handleThemeModeChange = useCallback(
    (value: ThemeMode) => {
      updateSetting("themeMode", value);
      setTheme(value);
      writeSettingsThemeModeToStorage(value);
      writeAppearancePendingToStorage(true);
    },
    [setTheme, updateSetting],
  );

  const handleThemeVariantChange = useCallback(
    (value: ThemeVariant) => {
      // 主题风格先写 DOM 再等待统一保存；这是为了让 Settings 页像控制面板一样即时反馈。
      setSettings((prev) => ({
        ...prev,
        themeMode: effectiveThemeMode,
        themeVariant: value,
      }));
      writeSettingsThemeModeToStorage(effectiveThemeMode);
      applyThemeVariant(value, settings.themeCustomColor);
      writeThemeVariantToStorage(value);
      writeAppearancePendingToStorage(true);
    },
    [effectiveThemeMode, settings.themeCustomColor],
  );

  const handleThemeCustomColorChange = useCallback(
    (value: CustomThemeColor) => {
      // 自定义色只有在 custom 主题下才需要立即覆写 CSS 变量，其他主题仅保存候选值。
      setSettings((prev) => ({
        ...prev,
        themeMode: effectiveThemeMode,
        themeCustomColor: value,
      }));
      writeSettingsThemeModeToStorage(effectiveThemeMode);
      writeCustomThemeColorToStorage(value);
      writeAppearancePendingToStorage(true);

      if (settings.themeVariant === "custom") {
        applyThemeVariant("custom", value);
      }
    },
    [effectiveThemeMode, settings.themeVariant],
  );

  const handleTestConnection = useCallback(
    (channel: NotificationChannel) => {
      if (externalIntegrationsDisabled) return;
      return notificationTest.testConnection(channel);
    },
    [externalIntegrationsDisabled, notificationTest],
  );

  return {
    settings: settingsWithDrafts,
    secretStatus,
    clearSecret,
    effectiveThemeMode,
    accountEmail,
    canManageUsers,
    canAccessPocketBaseAdmin: canManageUsers && !isCloudflareRuntime,
    updateSetting,
    toggleChannel,
    hasUnsavedChanges,
    handleSaveChanges,
    handleDiscardChanges,
    isSavingSettings,
    handleThemeModeChange,
    handleThemeVariantChange,
    handleThemeCustomColorChange,
    testingChannel: notificationTest.testingChannel,
    handleTestConnection,
    notificationTestErrorDetails: notificationTest.errorDetails,
    notificationTestErrorDetailsOpen: notificationTest.errorDetailsOpen,
    setNotificationTestErrorDetailsOpen: notificationTest.setErrorDetailsOpen,
    notificationHistory,
    authSecurity,
    password,
    passwordResetEnabled,
    externalIntegrationsDisabled,
    sensitiveAccountActionsDisabled,
    sensitiveAccountActionsDemoDisabled,
  };
}
