"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { tNow } from "@/lib/i18n";
import type {
  CloudStatus,
  MeterRecord,
  RecordDraft,
  Settings,
  StorageMode,
} from "@/lib/types";
import {
  ApiError,
  cloudConfig,
  createCloudRecord,
  deleteCloudRecord,
  getStatus,
  hasCloud,
  isOffline,
  listCloudRecords,
  login,
  logout,
  mergeCloudRecords,
  updateCloudRecord,
} from "./api";
import { cachedRecords, signOut as cloudSignOut } from "./firebase";
import { saveCloudConfig, type CloudConfig } from "./cloud-config";
import {
  DEFAULT_SETTINGS,
  loadLocalRecords,
  loadLocalSettings,
  mergeRecordLists,
  newId,
  saveLocalRecords,
  saveLocalSettings,
  sortRecords,
} from "./local-store";

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : tNow("error.unexpected");
}

export interface RecordsStore {
  mode: StorageMode;
  records: MeterRecord[];
  settings: Settings;
  cloud: CloudStatus | null;
  error: string | null;
  /** Нет связи с облаком: показаны данные из локального кэша. */
  offline: boolean;
  busy: boolean;
  localCount: number;
  refresh: () => Promise<void>;
  save: (draft: RecordDraft, editingId?: string) => Promise<MeterRecord>;
  setPaid: (id: string, paid: boolean, paidAt?: string) => Promise<MeterRecord>;
  remove: (id: string) => Promise<void>;
  importRecords: (records: MeterRecord[], settings?: Settings | null) => Promise<{
    added: number;
    updated: number;
    skipped: number;
  }>;
  pushLocalToCloud: () => Promise<{ added: number; updated: number; skipped: number }>;
  updateSettings: (settings: Settings) => void;
  signIn: (pin: string) => Promise<void>;
  signOut: () => Promise<void>;
  connectCloud: (config: CloudConfig, pin: string) => Promise<void>;
  disconnectCloud: () => void;
}

export function useRecords(): RecordsStore {
  const [mode, setMode] = useState<StorageMode>("loading");
  const [records, setRecords] = useState<MeterRecord[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [cloud, setCloud] = useState<CloudStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localCount, setLocalCount] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    setSettings(loadLocalSettings());
    setLocalCount(loadLocalRecords().length);
  }, []);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const status = await getStatus();
      if (!mounted.current) return;
      setCloud(status);
      setLocalCount(loadLocalRecords().length);

      if (status.error) {
        setMode("error");
        setError(tNow("error.storageUnavailableCloud"));
        return;
      }

      if (!status.cloud) {
        setRecords(loadLocalRecords());
        setMode("local");
        setOffline(false);
        return;
      }

      if (!status.authenticated) {
        setRecords([]);
        setMode("locked");
        setOffline(false);
        return;
      }

      const list = await listCloudRecords();
      if (!mounted.current) return;
      setRecords(sortRecords(list));
      setMode("cloud");
      setOffline(false);
    } catch (cause) {
      if (!mounted.current) return;
      // Нет сети, но данные уже читались раньше — показываем кэш вместо
      // пустого экрана ошибки, чтобы приложение оставалось рабочим в дороге.
      if (isOffline(cause) && hasCloud()) {
        const cached = cachedRecords();
        setRecords(cached);
        setMode(cached.length > 0 ? "cloud" : "error");
        setOffline(true);
        setError(errorMessage(cause));
        return;
      }
      setMode("error");
      setError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Общая база: подтягиваем изменения, когда к приложению возвращаются.
  useEffect(() => {
    if (mode !== "cloud" && mode !== "local") return;

    const onFocus = () => {
      if (mode === "cloud") void refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && mode === "cloud") void refresh();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [mode, refresh]);

  // Capacitor: возврат из фона (Android не всегда шлёт focus в WebView).
  useEffect(() => {
    if (mode !== "cloud") return;
    let remove: (() => void) | null = null;
    void (async () => {
      try {
        const { App } = await import("@capacitor/app");
        const listener = await App.addListener("appStateChange", ({ isActive }) => {
          if (isActive) void refresh();
        });
        remove = () => void listener.remove();
      } catch {
        // Плагина нет (браузер) — остаётся window.focus.
      }
    })();
    return () => remove?.();
  }, [mode, refresh]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === "elec.records.v1" && mode === "local") {
        setRecords(loadLocalRecords());
        setLocalCount(loadLocalRecords().length);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [mode]);

  const withBusy = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    setBusy(true);
    try {
      return await action();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401 && mounted.current) {
        setRecords([]);
        setMode("locked");
      }
      throw caught;
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  const save = useCallback(
    (draft: RecordDraft, editingId?: string) =>
      withBusy(async (): Promise<MeterRecord> => {
        if (mode === "cloud") {
          if (editingId) {
            const currentRecord = records.find((record) => record.id === editingId);
            const isPaid = currentRecord?.paid === true;
            const updated = await updateCloudRecord(editingId, {
              record: draft,
              ...(isPaid ? { keepPaid: true } : {}),
            });
            setRecords((current) =>
              sortRecords(current.map((record) => (record.id === updated.id ? updated : record))),
            );
            return updated;
          }
          const created = await createCloudRecord(draft);
          setRecords((current) => sortRecords([...current, created]));
          return created;
        }

        if (mode !== "local") {
          throw new Error(tNow("error.storageUnavailable"));
        }

        const now = new Date().toISOString();
        if (editingId) {
          const current = records.find((record) => record.id === editingId);
          if (!current) throw new Error(tNow("error.recordNotFound"));
          const updated: MeterRecord = current.paid
            ? {
                ...current,
                ...draft,
                paid: true,
                paidAt: current.paidAt,
                updatedAt: now,
              }
            : {
                ...current,
                ...draft,
                updatedAt: now,
              };
          const next = records.map((record) => (record.id === editingId ? updated : record));
          saveLocalRecords(next);
          setRecords(sortRecords(next));
          return updated;
        }

        const created: MeterRecord = {
          ...draft,
          id: newId(),
          paid: false,
          paidAt: null,
          createdAt: now,
          updatedAt: now,
        };
        const next = [...records, created];
        saveLocalRecords(next);
        setRecords(sortRecords(next));
        return created;
      }),
    [mode, records, withBusy],
  );

  const setPaid = useCallback(
    (id: string, paid: boolean, paidAt?: string) =>
      withBusy(async () => {
        if (mode === "cloud") {
          const updated = await updateCloudRecord(
            id,
            paid ? { paid: true, paidAt } : { unlock: true },
          );
          setRecords((current) =>
            sortRecords(current.map((record) => (record.id === updated.id ? updated : record))),
          );
          return updated;
        }

        if (mode !== "local") throw new Error(tNow("error.storageUnavailable"));
        const now = new Date().toISOString();
        let updated: MeterRecord | null = null;
        const next = records.map((record) => {
          if (record.id !== id) return record;
          updated = {
            ...record,
            paid,
            paidAt: paid ? (paidAt ?? now) : null,
            updatedAt: now,
          };
          return updated;
        });
        if (!updated) throw new Error(tNow("error.recordNotFound"));
        saveLocalRecords(next);
        setRecords(sortRecords(next));
        return updated;
      }),
    [mode, records, withBusy],
  );

  const remove = useCallback(
    (id: string) =>
      withBusy(async () => {
        if (mode === "cloud") {
          await deleteCloudRecord(id);
          setRecords((current) => current.filter((record) => record.id !== id));
          return;
        }
        if (mode !== "local") throw new Error(tNow("error.storageUnavailable"));
        const next = records.filter((record) => record.id !== id);
        saveLocalRecords(next);
        setRecords(sortRecords(next));
      }),
    [mode, records, withBusy],
  );

  const importRecords = useCallback(
    (incoming: MeterRecord[], incomingSettings?: Settings | null) =>
      withBusy(async () => {
        if (incomingSettings) {
          setSettings(incomingSettings);
          saveLocalSettings(incomingSettings);
        }

        if (mode === "cloud") {
          const result = await mergeCloudRecords(incoming);
          const list = await listCloudRecords();
          setRecords(sortRecords(list));
          return result;
        }
        if (mode !== "local") throw new Error(tNow("error.storageUnavailable"));

        const local = loadLocalRecords();
        const result = mergeRecordLists(local, incoming);
        saveLocalRecords(result.records);
        setRecords(result.records);
        setLocalCount(result.records.length);
        return { added: result.added, updated: result.updated, skipped: result.skipped };
      }),
    [mode, withBusy],
  );

  const pushLocalToCloud = useCallback(
    () =>
      withBusy(async () => {
        const local = loadLocalRecords();
        if (local.length === 0) throw new Error(tNow("error.noLocalRecords"));
        if (mode !== "cloud") throw new Error(tNow("error.cloudNotConnected"));
        const result = await mergeCloudRecords(local);
        const list = await listCloudRecords();
        setRecords(sortRecords(list));
        return result;
      }),
    [mode, withBusy],
  );

  const updateSettings = useCallback((next: Settings) => {
    setSettings(next);
    saveLocalSettings(next);
  }, []);

  const signIn = useCallback(
    (pin: string) =>
      withBusy(async () => {
        await login(pin);
        await refresh();
      }),
    [refresh, withBusy],
  );

  const signOut = useCallback(
    () =>
      withBusy(async () => {
        await logout();
        setRecords([]);
        setMode("locked");
      }),
    [withBusy],
  );

  /** Подключение нового устройства к общей базе: параметры базы и PIN. */
  const connectCloud = useCallback(
    (config: CloudConfig, pin: string) =>
      withBusy(async () => {
        saveCloudConfig(config);
        await login(pin);
        await refresh();
      }),
    [refresh, withBusy],
  );

  const disconnectCloud = useCallback(() => {
    cloudSignOut();
    saveCloudConfig(null);
    void refresh();
  }, [refresh]);

  return {
    mode,
    records,
    settings,
    cloud,
    error,
    offline,
    busy,
    localCount,
    refresh,
    save,
    setPaid,
    remove,
    importRecords,
    pushLocalToCloud,
    updateSettings,
    signIn,
    signOut,
    connectCloud,
    disconnectCloud,
  };
}
