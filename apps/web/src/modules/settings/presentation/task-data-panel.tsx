import { useI18n } from "@/i18n/I18nProvider";
import { getDisplayErrorMessage } from "@/lib/display-error";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import type { AppSettings } from "@/types/subscription";
import type { ImportConflictMode, ImportPayload } from "@renewlet/shared/schemas/import-export";
import { importExportService } from "@/services/import-export-service";
import { readTaskData, exportTaskData } from "@/services/task-data-service";
import { CLOUD_BACKUP_MAX_SNAPSHOT_BYTES } from "@/lib/api/schemas/cloud-backup";
import { SETTINGS_QUERY_KEY } from "@/hooks/settings-query-key";
import { SETTINGS_SECTION_FRAME_CLASS } from "./settings-layout";

export function TaskDataPanel({ settings, initialFile, onFileConsumed }: { settings: AppSettings; initialFile?: File | null; onFileConsumed?: () => void }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const errorMessage = useCallback((cause: unknown, fallback: string) => {
    if (cause instanceof Error && cause.message === "TODO_BACKUP_TOO_LARGE") return t("taskData.tooLarge");
    if (cause instanceof Error && cause.message === "TODO_BACKUP_MISSING_DATA") return t("taskData.missingData");
    return getDisplayErrorMessage(cause, fallback);
  }, [t]);
  const consumed = useRef<File | null>(null);
  const [payload, setPayload] = useState<ImportPayload | null>(null);
  const [conflictMode, setConflictMode] = useState<ImportConflictMode>("skip");
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewReady, setPreviewReady] = useState(false);

  const selectFile = useCallback(async (file: File, maxBytes: number) => {
    setBusy(true);
    setPayload(null);
    setPreviewReady(false);
    setError(null);
    try { setPayload(await readTaskData(file, maxBytes)); }
    catch (cause) { setError(errorMessage(cause, t("taskData.readFailed"))); }
    finally { setBusy(false); }
  }, [errorMessage, t]);

  useEffect(() => {
    if (!initialFile || consumed.current === initialFile) return;
    consumed.current = initialFile;
    void selectFile(initialFile, CLOUD_BACKUP_MAX_SNAPSHOT_BYTES);
    onFileConsumed?.();
  }, [initialFile, onFileConsumed, selectFile]);

  async function preview() {
    if (!payload) return;
    setBusy(true);
    setError(null);
    try {
      await importExportService.preview(payload, conflictMode, new AbortController().signal);
      setPreviewReady(true);
    } catch (cause) { setError(errorMessage(cause, t("taskData.previewFailed"))); }
    finally { setBusy(false); }
  }

  async function restore() {
    if (!payload) return;
    setBusy(true);
    setError(null);
    try {
      await importExportService.apply(payload, conflictMode);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["tasks"] }), queryClient.invalidateQueries({ queryKey: SETTINGS_QUERY_KEY })]);
      setPayload(null);
      setPreviewReady(false);
      toast.success(t("taskData.restored"));
    } catch (cause) { setError(errorMessage(cause, t("taskData.restoreFailed"))); }
    finally { setBusy(false); }
  }

  async function exportBackup() {
    setBusy(true);
    setError(null);
    try { await exportTaskData(settings, includeSecrets); }
    catch (cause) { setError(errorMessage(cause, t("taskData.exportFailed"))); }
    finally { setBusy(false); }
  }

  return <section id="settings-data-config" className={SETTINGS_SECTION_FRAME_CLASS}>
    <h2 className="mb-4 text-lg font-semibold">{t("taskData.title")}</h2>
    <div className="grid gap-4">
      <div className="flex items-center gap-2"><Checkbox id="backup-secrets" checked={includeSecrets} onCheckedChange={(value) => setIncludeSecrets(value === true)} /><Label htmlFor="backup-secrets">{t("taskData.includeSecrets")}</Label></div>
      <Button className="w-fit" onClick={() => void exportBackup()} disabled={busy}>{t("taskData.export")}</Button>
      <Label htmlFor="task-backup-file">{t("taskData.file")}</Label>
      <Input id="task-backup-file" type="file" accept=".json,.zip" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) void selectFile(file, 8 * 1024 * 1024); }} />
      <Select value={conflictMode} onValueChange={(value: ImportConflictMode) => { setConflictMode(value); setPreviewReady(false); }}><SelectTrigger className="max-w-xs"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="skip">{t("taskData.skip")}</SelectItem><SelectItem value="replace">{t("taskData.replace")}</SelectItem></SelectContent></Select>
      {payload ? <p className="text-sm text-muted-foreground">{t("taskData.summary", { tasks: payload.taskBackup?.tasks.length ?? 0, completions: payload.taskBackup?.completions.length ?? 0, subtaskCompletions: payload.taskBackup?.subtaskCompletions.length ?? 0 })}{payload.settings ? t("taskData.includesSettings") : ""}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex gap-2"><Button variant="outline" disabled={!payload || busy} onClick={() => void preview()}>{t("taskData.preview")}</Button><Button disabled={!previewReady || busy} onClick={() => void restore()}>{t("taskData.restore")}</Button></div>
    </div>
  </section>;
}
