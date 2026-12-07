import { scopeKey } from "@/lib/records";
import { sanitizeRecord } from "@/lib/sanitize";
import type { MeterRecord } from "@/lib/types";
import { kvCommand, kvPipeline, type CloudEnv } from "./auth";

const IDS_KEY = "elec:ids";
const recordKey = (id: string) => `elec:rec:${id}`;

function sortRecords(records: MeterRecord[]): MeterRecord[] {
  return records.sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0));
}

// Проверка и нормализация записи живут в lib/sanitize.ts: тот же код использует
// APK, который обращается к базе напрямую, без серверных роутов.
export { sanitizeRecord };

export async function listRecords(env: CloudEnv): Promise<MeterRecord[]> {
  const ids = await kvCommand<string[]>(env, ["SMEMBERS", IDS_KEY]);
  if (!ids || ids.length === 0) return [];

  const values = await kvCommand<Array<string | null>>(env, [
    "MGET",
    ...ids.map((id) => recordKey(id)),
  ]);

  const records: MeterRecord[] = [];
  for (const value of values) {
    if (!value) continue;
    try {
      const parsed = sanitizeRecord(JSON.parse(value));
      if (parsed) records.push(parsed);
    } catch {
      // пропускаем повреждённые записи, чтобы не ронять список
    }
  }
  return sortRecords(records);
}

export async function getRecord(env: CloudEnv, id: string): Promise<MeterRecord | null> {
  const value = await kvCommand<string | null>(env, ["GET", recordKey(id)]);
  if (!value) return null;
  try {
    return sanitizeRecord(JSON.parse(value), id);
  } catch {
    return null;
  }
}

export async function saveRecord(env: CloudEnv, record: MeterRecord): Promise<void> {
  await kvPipeline(env, [
    ["SET", recordKey(record.id), JSON.stringify(record)],
    ["SADD", IDS_KEY, record.id],
  ]);
}

export async function deleteRecord(env: CloudEnv, id: string): Promise<void> {
  await kvPipeline(env, [
    ["DEL", recordKey(id)],
    ["SREM", IDS_KEY, id],
  ]);
}

/** Массовое добавление/обновление (импорт и перенос локальных данных). */
export async function mergeRecords(
  env: CloudEnv,
  incoming: MeterRecord[],
): Promise<{ added: number; updated: number; skipped: number }> {
  const existing = await listRecords(env);
  const byId = new Map(existing.map((record) => [record.id, record]));
  const byScope = new Map(
    existing.map((record) => [scopeKey(record.type, record.period), record.id]),
  );

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const commands: unknown[][] = [];

  for (const record of incoming) {
    const existingRecord = byId.get(record.id);
    const scopeOwner = byScope.get(scopeKey(record.type, record.period));

    if (scopeOwner && scopeOwner !== record.id && !existingRecord) {
      skipped += 1;
      continue;
    }

    if (existingRecord) {
      updated += 1;
    } else {
      added += 1;
    }

    commands.push(["SET", recordKey(record.id), JSON.stringify(record)]);
    commands.push(["SADD", IDS_KEY, record.id]);
    byId.set(record.id, record);
    byScope.set(scopeKey(record.type, record.period), record.id);
  }

  await kvPipeline(env, commands);
  return { added, updated, skipped };
}
