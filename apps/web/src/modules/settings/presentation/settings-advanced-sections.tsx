import { TaskDataPanel } from "./task-data-panel";
import { useLayoutEffect, useState } from "react";
import { RawErrorResponseDialog } from "@/components/raw-error-response-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useI18n } from "@/i18n/I18nProvider";
import { createTimeZoneSelectOptions } from "@/lib/searchable-options";
import { getSupportedTimeZones } from "@/lib/time/time-zone";
import { type NotificationChannel } from "@/types/subscription";
import { useCloudBackupController } from "../application/use-cloud-backup-controller";
import type { SettingsFormController } from "../application/use-settings-form-controller";
import { CloudBackupSection } from "./cloud-backup-section";
import { NotificationChannelConfigPanel } from "./notification-channel-config-panel";
import { NotificationChannelList } from "./notification-channel-list";
import { NotificationHistoryPanel } from "./notification-history-panel";
import { SETTINGS_SECTION_FRAME_CLASS, SETTINGS_SECTION_SCROLL_CLASS } from "./settings-layout";

export function SettingsAdvancedSections({
  controller,
  onReady,
}: {
  controller: SettingsFormController;
  onReady?: (() => void) | undefined;
}) {
  const { t, locale } = useI18n();
  const {
    settings,
    secretStatus,
    clearSecret,
    updateSetting,
    toggleChannel,
    testingChannel,
    handleTestConnection,
    notificationTestErrorDetails,
    notificationTestErrorDetailsOpen,
    setNotificationTestErrorDetailsOpen,
    notificationHistory,
    externalIntegrationsDisabled,
  } = controller;
  const [selectedNotificationChannel, setSelectedNotificationChannel] = useState<NotificationChannel | null>(null);
  const [cloudBackupRestoreFile, setCloudBackupRestoreFile] = useState<File | null>(null);
  const cloudBackup = useCloudBackupController((file) => {
    setCloudBackupRestoreFile(file);
  });
  const timezoneOptions = createTimeZoneSelectOptions(getSupportedTimeZones());
  const activeNotificationChannel = selectedNotificationChannel ?? settings.enabledChannels[0] ?? "telegram";

  useLayoutEffect(() => {
    // 云备份会从局部 loading boundary 切到完整表单；只有读取与草稿同步完成后的 commit 才能代表高级区块最终几何。
    if (cloudBackup.isInitialLayoutReady) onReady?.();
  }, [cloudBackup.isInitialLayoutReady, onReady]);


  const handleNotificationChannelToggle = (channel: NotificationChannel) => {
    setSelectedNotificationChannel(channel);
    toggleChannel(channel);
  };

  return (
    <>
      <TaskDataPanel settings={settings} initialFile={cloudBackupRestoreFile} onFileConsumed={() => setCloudBackupRestoreFile(null)} />

      <CloudBackupSection
        id="settings-cloud-backup"
        className={SETTINGS_SECTION_SCROLL_CLASS}
        controller={cloudBackup}
        disabled={externalIntegrationsDisabled}
      />

      <section id="settings-timezone" className={SETTINGS_SECTION_FRAME_CLASS}>
        <h2 className="mb-6 text-lg font-semibold text-foreground">{t("settings.timezone")}</h2>
        <div className="grid gap-2">
          <Label htmlFor="timezone">{t("settings.timezoneSelect")}</Label>
          <SearchableSelect
            value={settings.timezone}
            onValueChange={(value) => updateSetting("timezone", value)}
            options={timezoneOptions}
            placeholder={t("settings.timezonePlaceholder")}
            searchPlaceholder={t("settings.timezoneSearch")}
            emptyMessage={t("settings.timezoneEmpty")}
            className="w-full max-w-md border-border bg-secondary"
            contentClassName="max-w-md"
            aria-label={t("settings.timezoneSelect")}
          />
          <p className="text-xs text-muted-foreground">{t("settings.timezoneHelp")}</p>
        </div>
      </section>

      <section id="settings-notifications" className={SETTINGS_SECTION_FRAME_CLASS}>
        <h2 className="mb-6 text-lg font-semibold text-foreground">{t("settings.notifications")}</h2>
        <div className="grid gap-6">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,280px)_1fr]">
            <NotificationChannelList
              settings={settings}
              activeChannel={activeNotificationChannel}
              onSelect={setSelectedNotificationChannel}
              onToggle={handleNotificationChannelToggle}
              disabled={externalIntegrationsDisabled}
            />
            <NotificationChannelConfigPanel
              channel={activeNotificationChannel}
              settings={settings}
              enabled={settings.enabledChannels.includes(activeNotificationChannel)}
              updateSetting={updateSetting}
              testingChannel={testingChannel}
              onTest={handleTestConnection}
              disabled={externalIntegrationsDisabled}
              secretStatus={secretStatus}
              onClearSecret={clearSecret}
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="testPhone">{t("settings.testPhone")}</Label>
            <Input
              id="testPhone"
              name="testPhone"
              type="tel"
              inputMode="tel"
              enterKeyHint="done"
              autoComplete="tel"
              placeholder={t("settings.testPhonePlaceholder")}
              value={settings.testPhone}
              disabled={externalIntegrationsDisabled}
              onChange={(event) => updateSetting("testPhone", event.target.value)}
              className="border-border bg-secondary"
            />
            <p className="text-xs text-muted-foreground">{t("settings.testPhoneHelp")}</p>
          </div>

          <NotificationHistoryPanel controller={notificationHistory} />
        </div>
      </section>

      <RawErrorResponseDialog
        open={notificationTestErrorDetailsOpen}
        details={notificationTestErrorDetails}
        onOpenChange={setNotificationTestErrorDetailsOpen}
        title={t("rawErrorResponse.title")}
        description={t("rawErrorResponse.description")}
        testId="notification-test-raw-error-response-dialog"
      />
    </>
  );
}
