import JSZip from "jszip";
import { fromRenewletExportSettingsV1, importPayloadSchema, renewletExportV1Schema, type ImportPayload } from "@renewlet/shared/schemas/import-export";
import type { AppSettings } from "@/types/subscription";
import { taskService } from "./task-service";
import { downloadFile } from "@/shared/browser/download-file";
import { sanitizeSettingsForExport } from "@/modules/import-export/domain/import-export-model";

/** Retain the existing v1 backup contract so tasks can be recovered from Renewlet ZIP/JSON exports. */
export async function readTaskData(file: File, maxBytes: number): Promise<ImportPayload> {
  if (file.size > maxBytes) throw new Error("TODO_BACKUP_TOO_LARGE");
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let content: string;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const zip = await JSZip.loadAsync(bytes);
    const entry = zip.file("data.json");
    if (!entry) throw new Error("TODO_BACKUP_MISSING_DATA");
    content = await entry.async("string");
  } else {
    content = new TextDecoder().decode(bytes);
  }
  if (new TextEncoder().encode(content).byteLength > maxBytes) throw new Error("TODO_BACKUP_TOO_LARGE");
  const backup = renewletExportV1Schema.parse(JSON.parse(content));
  return importPayloadSchema.parse({
    source: "renewlet",
    subscriptions: [],
    taskBackup: backup.data.taskBackup,
    ...(backup.data.settings ? { settings: fromRenewletExportSettingsV1(backup.data.settings) } : {}),
  });
}

export async function exportTaskData(settings: AppSettings, includeSecrets: boolean): Promise<void> {
  const [tasks, completions, subtaskCompletions] = await Promise.all([
    taskService.list(), taskService.completions(), taskService.subtaskCompletions(),
  ]);
  const exportedAt = new Date().toISOString();
  const backup = renewletExportV1Schema.parse({
    kind: "renewlet-export", schemaVersion: 1, exportedAt,
    data: { subscriptions: [], taskBackup: { tasks, completions, subtaskCompletions }, settings: sanitizeSettingsForExport(settings, includeSecrets) },
  });
  const zip = new JSZip();
  zip.file("data.json", JSON.stringify(backup, null, 2));
  zip.file("manifest.json", JSON.stringify({ kind: backup.kind, schemaVersion: backup.schemaVersion, exportedAt, subscriptions: 0, assets: 0, missingAssets: [] }, null, 2));
  downloadFile(await zip.generateAsync({ type: "blob" }), `todo-backup-${exportedAt.slice(0, 10)}.zip`);
}
