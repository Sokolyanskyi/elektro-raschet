/**
 * Облако на Firebase: Realtime Database + вход по PIN.
 *
 * Почему без SDK: APK — это статический экспорт, где работает только fetch, а
 * Firebase предоставляет REST-интерфейсы для всего нужного. Ни серверов, ни
 * Cloud Functions, ни биллинга.
 *
 * Схема:
 *   identitytoolkit accounts:signInWithPassword  → idToken + refreshToken
 *   securetoken refresh                          → новый idToken (раз в час)
 *   <dbUrl>/records.json?auth=<idToken>          → вся история одним чтением
 *
 * PIN — это пароль общего аккаунта. Один аккаунт на все устройства, поэтому
 * новый телефон подключается вводом PIN, и никаких секретов в APK не лежит:
 * адрес базы и apiKey публичны по определению, права решает правило
 * `auth != null`.
 */
import { sanitizeRecord } from "@/lib/sanitize";
import type { CloudStatus, MeterRecord } from "@/lib/types";
import type { CloudConfig } from "./cloud-config";

const SESSION_KEY = "elec.firebase.session.v1";
/** Кэш последнего удачного чтения — чтобы список открывался без сети. */
const CACHE_KEY = "elec.firebase.cache.v1";

/** idToken живёт час; обновляем заранее, с запасом. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

export class CloudError extends Error {
  code: "network" | "auth" | "no-pin" | "server";

  constructor(code: CloudError["code"], message: string) {
    super(message);
    this.name = "CloudError";
    this.code = code;
  }
}

interface Session {
  email: string;
  refreshToken: string;
  idToken: string;
  expiresAt: number;
}

let session: Session | null = null;
let restored = false;

function readSession(): Session | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Session>;
    if (!parsed.refreshToken || !parsed.email) return null;
    return {
      email: parsed.email,
      refreshToken: parsed.refreshToken,
      idToken: parsed.idToken ?? "",
      expiresAt: parsed.expiresAt ?? 0,
    };
  } catch {
    return null;
  }
}

function writeSession(next: Session | null): void {
  session = next;
  if (typeof window === "undefined") return;
  try {
    if (next) window.localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // нет места — не критично, сессия переживёт до конца работы
  }
}

async function post<T>(url: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new CloudError("network", "cloud.network");
  }

  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: { message?: string };
  };
  if (!response.ok) {
    const message = payload.error?.message ?? "";
    if (/INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND/.test(message)) {
      throw new CloudError("auth", "cloud.wrongPin");
    }
    if (/INVALID_REFRESH_TOKEN|TOKEN_EXPIRED|USER_DISABLED/.test(message)) {
      throw new CloudError("auth", "cloud.sessionExpired");
    }
    if (/TOO_MANY_ATTEMPTS|QUOTA_EXCEEDED/.test(message)) {
      throw new CloudError("auth", "cloud.tooManyAttempts");
    }
    if (/API key|PERMISSION_DENIED|CONFIGURATION_NOT_FOUND/.test(message)) {
      throw new CloudError("server", "cloud.server");
    }
    throw new CloudError("server", "cloud.server");
  }
  return payload;
}

/* ── вход ───────────────────────────────────────────────────────────────── */

interface PasswordResponse {
  idToken: string;
  refreshToken: string;
  expiresIn: string;
  localId: string;
}

function toSession(config: CloudConfig, payload: PasswordResponse): Session {
  return {
    email: config.email,
    refreshToken: payload.refreshToken,
    idToken: payload.idToken,
    expiresAt: Date.now() + Number(payload.expiresIn ?? 3600) * 1000,
  };
}

async function refresh(config: CloudConfig, current: Session): Promise<Session> {
  const response = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(current.refreshToken)}`,
      cache: "no-store",
    },
  );

  const payload = (await response.json().catch(() => ({}))) as {
    id_token?: string;
    refresh_token?: string;
    expires_in?: string;
    error?: { message?: string } | string;
  };

  if (!response.ok || !payload.id_token) {
    // Просроченный или отозванный refresh-токен — нужен PIN заново.
    writeSession(null);
    throw new CloudError("auth", "cloud.sessionExpired");
  }

  const next: Session = {
    email: current.email,
    refreshToken: payload.refresh_token ?? current.refreshToken,
    idToken: payload.id_token,
    expiresAt: Date.now() + Number(payload.expires_in ?? 3600) * 1000,
  };
  writeSession(next);
  return next;
}

/** Вход по PIN: он же пароль общего аккаунта Firebase. */
export async function signIn(config: CloudConfig, pin: string): Promise<void> {
  const trimmed = pin.trim();
  if (!trimmed) throw new CloudError("auth", "cloud.wrongPin");

  const payload = await post<PasswordResponse>(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(
      config.apiKey,
    )}`,
    { email: config.email, password: trimmed, returnSecureToken: true },
  );
  writeSession(toSession(config, payload));
  restored = true;
}

export function signOut(): void {
  writeSession(null);
  restored = true;
}

/** Есть ли сохранённый вход (без обращения к сети). */
export function hasSession(): boolean {
  return (session ?? readSession()) !== null;
}

/** Поднимает сессию из localStorage и обновляет токен, если он старый. */
export async function restoreSession(config: CloudConfig): Promise<boolean> {
  const current = session ?? readSession();
  if (!current) {
    restored = true;
    return false;
  }
  if (current.email !== config.email) {
    // Аккаунт в настройках сменили — старая сессия не подходит.
    writeSession(null);
    restored = true;
    return false;
  }
  if (current.idToken && current.expiresAt - REFRESH_MARGIN_MS > Date.now()) {
    session = current;
    restored = true;
    return true;
  }
  try {
    await refresh(config, current);
    restored = true;
    return true;
  } catch (error) {
    if (error instanceof CloudError && error.code === "network") {
      // Нет сети, но токен ещё жив — работаем на нём.
      if (current.idToken && current.expiresAt > Date.now()) {
        session = current;
        restored = true;
        return true;
      }
      throw error;
    }
    restored = true;
    return false;
  }
}

export function isRestored(): boolean {
  return restored;
}

async function token(config: CloudConfig): Promise<string> {
  const current = session ?? readSession();
  if (!current) throw new CloudError("auth", "cloud.sessionExpired");
  if (current.idToken && current.expiresAt - REFRESH_MARGIN_MS > Date.now()) {
    session = current;
    return current.idToken;
  }
  const next = await refresh(config, current);
  return next.idToken;
}

/* ── база ───────────────────────────────────────────────────────────────── */

const recordPath = (id: string) => `records/${encodeURIComponent(id)}`;

function databaseUrl(config: CloudConfig, suffix: string, auth: string): string {
  return `${config.dbUrl}/${suffix}.json?auth=${encodeURIComponent(auth)}`;
}

async function request<T>(
  config: CloudConfig,
  suffix: string,
  init: { method?: string; body?: unknown } = {},
  retry = true,
): Promise<T> {
  const auth = await token(config);
  let response: Response;
  try {
    response = await fetch(databaseUrl(config, suffix, auth), {
      method: init.method ?? "GET",
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    throw new CloudError("network", "cloud.network");
  }

  if (response.status === 401 || response.status === 403) {
    // Токен мог протухнуть между проверкой и запросом — один раз обновляемся.
    if (retry) {
      const current = session ?? readSession();
      if (current) {
        await refresh(config, current);
        return request<T>(config, suffix, init, false);
      }
    }
    throw new CloudError("auth", "cloud.sessionExpired");
  }
  if (!response.ok) throw new CloudError("server", "cloud.server");

  return (await response.json().catch(() => null)) as T;
}

function sortRecords(records: MeterRecord[]): MeterRecord[] {
  return records.sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0));
}

function readCache(): MeterRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => sanitizeRecord(item))
      .filter((item): item is MeterRecord => item !== null);
  } catch {
    return [];
  }
}

export function cachedRecords(): MeterRecord[] {
  return sortRecords(readCache());
}

function writeCache(records: MeterRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(records));
  } catch {
    // Нет места — кэш не критичен.
  }
}

export async function listRecords(config: CloudConfig): Promise<MeterRecord[]> {
  const snapshot = await request<Record<string, unknown> | null>(config, "records");
  const records: MeterRecord[] = [];
  for (const [id, value] of Object.entries(snapshot ?? {})) {
    const parsed = sanitizeRecord(value, id);
    if (parsed) records.push(parsed);
  }
  const sorted = sortRecords(records);
  writeCache(sorted);
  return sorted;
}

export async function saveRecord(config: CloudConfig, record: MeterRecord): Promise<void> {
  await request(config, recordPath(record.id), { method: "PUT", body: record });
  writeCache(sortRecords([...cachedRecords().filter((item) => item.id !== record.id), record]));
}

export async function deleteRecord(config: CloudConfig, id: string): Promise<void> {
  await request(config, recordPath(id), { method: "DELETE" });
  writeCache(cachedRecords().filter((record) => record.id !== id));
}

/** Массовое добавление/обновление одним запросом (импорт и перенос). */
export async function mergeRecords(
  config: CloudConfig,
  incoming: MeterRecord[],
): Promise<{ added: number; updated: number; skipped: number }> {
  const existing = await listRecords(config);
  const byId = new Map(existing.map((record) => [record.id, record]));
  const byScope = new Map(
    existing.map((record) => [`${record.type}:${record.period}`, record.id]),
  );

  const patch: Record<string, MeterRecord> = {};
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const record of incoming) {
    const scope = `${record.type}:${record.period}`;
    const owner = byScope.get(scope);
    if (owner && owner !== record.id && !byId.has(record.id)) {
      skipped += 1;
      continue;
    }
    if (byId.has(record.id)) updated += 1;
    else added += 1;

    patch[record.id] = record;
    byId.set(record.id, record);
    byScope.set(scope, record.id);
  }

  if (Object.keys(patch).length > 0) {
    await request(config, "records", { method: "PATCH", body: patch });
  }
  const fresh = await listRecords(config);
  writeCache(fresh);
  return { added, updated, skipped };
}

export function cloudStatus(authenticated: boolean): CloudStatus {
  return { cloud: true, pinRequired: !authenticated, authenticated };
}
