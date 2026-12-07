import { apiErrorMessage, tNow, type MessageKey } from "@/lib/i18n";
import { newId } from "@/lib/records";
import { sanitizeRecord } from "@/lib/sanitize";
import type { CloudStatus, MeterRecord } from "@/lib/types";
import { loadCloudConfig, type CloudConfig } from "./cloud-config";
import {
  CloudError,
  cloudStatus,
  deleteRecord as cloudDelete,
  listRecords as cloudList,
  mergeRecords as cloudMerge,
  restoreSession,
  saveRecord as cloudSave,
  signIn as cloudSignIn,
  signOut as cloudSignOut,
} from "./firebase";
import { EMBEDDED_APP } from "./runtime";

export class ApiError extends Error {
  status: number;
  code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** Облако настроено на этом устройстве → работаем с Firebase напрямую. */
export function hasCloud(): boolean {
  return loadCloudConfig() !== null;
}

export function cloudConfig(): CloudConfig | null {
  return loadCloudConfig();
}

function currentConfig(): CloudConfig {
  const config = loadCloudConfig();
  if (!config) throw new ApiError(400, tNow("api.storage_not_configured"), "storage_not_configured");
  return config;
}

/** Переводит CloudError в ApiError с локализованным текстом. */
async function viaCloud<T>(run: (config: CloudConfig) => Promise<T>): Promise<T> {
  const config = currentConfig();
  try {
    return await run(config);
  } catch (error) {
    if (error instanceof CloudError) {
      const key = error.message as MessageKey;
      throw new ApiError(error.code === "network" ? 0 : 500, tNow(key), error.message);
    }
    throw error;
  }
}

function isOffline(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

export { isOffline };

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, tNow("api.network"), "network");
  }

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    message?: string;
  } & Record<string, unknown>;

  if (!response.ok) {
    const code = payload.error ?? payload.code ?? null;
    if (code && code.startsWith("api.")) {
      throw new ApiError(response.status, apiErrorMessage(code.slice(4)), code);
    }
    throw new ApiError(
      response.status,
      code ? apiErrorMessage(code) : tNow("api.request_failed"),
      code,
    );
  }

  return payload as T;
}

/** Локальный режим: то же состояние, что сервер отдаёт при выключенном облаке. */
const LOCAL_STATUS: CloudStatus = { cloud: false, pinRequired: false, authenticated: true };

export async function getStatus(): Promise<CloudStatus & { error?: string; pinSetup?: boolean }> {
  if (hasCloud()) {
    const config = currentConfig();
    const authenticated = await restoreSession(config);
    return cloudStatus(authenticated);
  }

  // APK-сборка без облака — работаем на устройстве, сервера нет вообще.
  if (EMBEDDED_APP) return LOCAL_STATUS;

  try {
    return await request<CloudStatus & { error?: string }>("/api/status");
  } catch (error) {
    // Статическая копия приложения отвечает на /api/status страницей 404
    // вместо JSON — это «здесь нет сервера», а не сбой хранилища.
    if (error instanceof ApiError && error.status === 404) return LOCAL_STATUS;
    throw error;
  }
}

export async function login(pin: string): Promise<void> {
  const trimmed = pin.trim();
  if (!trimmed) throw new ApiError(400, tNow("api.pin_required"), "pin_required");

  if (hasCloud()) {
    await viaCloud((config) => cloudSignIn(config, trimmed));
    return;
  }

  await request<{ ok: true }>("/api/auth", {
    method: "POST",
    body: JSON.stringify({ pin: trimmed }),
  });
}

export async function logout(): Promise<void> {
  if (hasCloud()) {
    cloudSignOut();
    return;
  }
  await request<{ ok: true }>("/api/auth", { method: "DELETE" });
}

export async function listCloudRecords(): Promise<MeterRecord[]> {
  if (hasCloud()) return viaCloud((config) => cloudList(config));
  const payload = await request<{ records: MeterRecord[] }>("/api/records");
  return payload.records;
}

export async function createCloudRecord(
  draft: Omit<MeterRecord, "id" | "paid" | "paidAt" | "createdAt" | "updatedAt">,
): Promise<MeterRecord> {
  if (hasCloud()) {
    const now = new Date().toISOString();
    const record: MeterRecord = {
      ...draft,
      id: newId(),
      paid: false,
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    };
    return viaCloud(async (config) => {
      await cloudSave(config, record);
      return record;
    });
  }

  const payload = await request<{ record: MeterRecord }>("/api/records", {
    method: "POST",
    body: JSON.stringify({ record: draft }),
  });
  return payload.record;
}

function parsePaidAt(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

interface UpdatePatch {
  record?: Omit<MeterRecord, "id" | "paid" | "paidAt" | "createdAt" | "updatedAt">;
  paid?: boolean;
  paidAt?: string;
  unlock?: boolean;
  keepPaid?: boolean;
}

/** Та же логика, что у серверного PATCH /api/records/[id], но без сервера. */
async function patchInCloud(
  config: CloudConfig,
  id: string,
  patch: UpdatePatch,
): Promise<MeterRecord> {
  const all = await cloudList(config);
  const current = all.find((record) => record.id === id);
  if (!current) throw new ApiError(404, tNow("api.record_not_found"), "record_not_found");

  const isPaidEdit =
    current.paid &&
    (patch.keepPaid === true ||
      patch.record !== undefined ||
      typeof patch.paidAt === "string" ||
      patch.paid === true);

  if (current.paid && patch.unlock !== true && !isPaidEdit) {
    throw new ApiError(409, tNow("api.record_locked"), "record_locked");
  }

  let next: MeterRecord = { ...current };
  let changed = false;
  const now = new Date().toISOString();

  if (patch.unlock === true && next.paid) {
    next.paid = false;
    next.paidAt = null;
    changed = true;
  }

  if (typeof patch.paidAt === "string" && patch.paidAt.trim()) {
    const parsed = parsePaidAt(patch.paidAt);
    if (!parsed) throw new ApiError(400, tNow("api.invalid_record"), "invalid_paid_at");
    next.paidAt = parsed;
    if (patch.paid === true || current.paid) next.paid = true;
    changed = true;
  }

  if (patch.record) {
    const candidate = sanitizeRecord(
      {
        ...(patch.record as unknown as Record<string, unknown>),
        id,
        paid: current.paid,
        paidAt: next.paidAt,
        createdAt: current.createdAt,
        updatedAt: now,
      },
      id,
    );
    if (!candidate) throw new ApiError(400, tNow("api.invalid_record"), "invalid_record");

    if (
      all.some(
        (item) =>
          item.period === candidate.period && item.type === candidate.type && item.id !== id,
      )
    ) {
      throw new ApiError(409, tNow("api.duplicate_period"), "duplicate_period");
    }

    next = current.paid
      ? {
          ...next,
          period: candidate.period,
          type: candidate.type,
          dayPrev: candidate.dayPrev,
          nightPrev: candidate.nightPrev,
          dayCurr: candidate.dayCurr,
          nightCurr: candidate.nightCurr,
          dayRate: candidate.dayRate,
          nightRate: candidate.nightRate,
          gasPrev: candidate.gasPrev,
          gasCurr: candidate.gasCurr,
          gasRate: candidate.gasRate,
          gasDeliveryFee: candidate.gasDeliveryFee,
          enteredAt: candidate.enteredAt,
          note: candidate.note,
        }
      : { ...candidate, paid: false, paidAt: null };
    changed = true;
  }

  if (patch.paid === true && !next.paid) {
    let paidAt = now;
    if (typeof patch.paidAt === "string" && patch.paidAt.trim()) {
      const parsed = parsePaidAt(patch.paidAt);
      if (!parsed) throw new ApiError(400, tNow("api.invalid_record"), "invalid_paid_at");
      paidAt = parsed;
    }
    next.paid = true;
    next.paidAt = paidAt;
    changed = true;
  }

  if (!changed) throw new ApiError(400, tNow("api.no_changes"), "no_changes");

  next.updatedAt = now;
  await cloudSave(config, next);
  return next;
}

export async function updateCloudRecord(id: string, patch: UpdatePatch): Promise<MeterRecord> {
  if (hasCloud()) return viaCloud((config) => patchInCloud(config, id, patch));

  const payload = await request<{ record: MeterRecord }>(
    `/api/records/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(patch),
    },
  );
  return payload.record;
}

export async function deleteCloudRecord(id: string): Promise<void> {
  if (hasCloud()) {
    await viaCloud(async (config) => {
      const all = await cloudList(config);
      const current = all.find((record) => record.id === id);
      if (!current) throw new ApiError(404, tNow("api.record_not_found"), "record_not_found");
      if (current.paid) {
        throw new ApiError(409, tNow("api.paid_delete_forbidden"), "paid_delete_forbidden");
      }
      await cloudDelete(config, id);
    });
    return;
  }

  await request<{ ok: true }>(`/api/records/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function mergeCloudRecords(records: MeterRecord[]): Promise<{
  added: number;
  updated: number;
  skipped: number;
}> {
  if (hasCloud()) return viaCloud((config) => cloudMerge(config, records));

  return request<{ added: number; updated: number; skipped: number }>("/api/records", {
    method: "PUT",
    body: JSON.stringify({ records }),
  });
}
