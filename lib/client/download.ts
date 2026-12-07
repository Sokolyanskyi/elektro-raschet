import { isNativeShell } from "./runtime";

export interface BackupFile {
  app: "elektro-raschet";
  version: 1;
  exportedAt: string;
  settings: { dayRate: number; nightRate: number };
  records: unknown[];
}

/** Обычное скачивание в браузере: файл уходит в папку загрузок. */
function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * В APK папки загрузок нет: файл пишется в кэш приложения и отдаётся в системное
 * «Поделиться» — оттуда его можно сохранить в Файлы, отправить в мессенджер или
 * открыть в приложении печати.
 */
async function shareFile(filename: string, content: string): Promise<void> {
  const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
    import("@capacitor/filesystem"),
    import("@capacitor/share"),
  ]);

  const written = await Filesystem.writeFile({
    path: filename,
    data: content,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });

  try {
    await Share.share({ title: filename, url: written.uri, dialogTitle: filename });
  } catch {
    // Пользователь закрыл лист «Поделиться» — копия уже лежит в кэше приложения.
  }
}

export async function downloadFile(
  filename: string,
  content: string,
  mime: string,
): Promise<void> {
  if (isNativeShell()) {
    await shareFile(filename, content);
    return;
  }
  triggerDownload(filename, content, mime);
}

export async function downloadJson(filename: string, data: unknown): Promise<void> {
  await downloadFile(
    filename,
    JSON.stringify(data, null, 2),
    "application/json;charset=utf-8",
  );
}

/** CSV для Excel: BOM, точка с запятой, десятичная запятая только в числах. */
export async function downloadCsv(
  filename: string,
  rows: (string | number)[][],
): Promise<void> {
  const escapeCell = (cell: string | number): string => {
    const text =
      typeof cell === "number" ? String(cell).replace(".", ",") : cell;
    return /[",;\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = rows.map((row) => row.map(escapeCell).join(";")).join("\r\n");
  await downloadFile(filename, `\uFEFF${csv}`, "text/csv;charset=utf-8");
}

export async function readJsonFile(file: File): Promise<unknown> {
  const text = await file.text();
  return JSON.parse(text) as unknown;
}
