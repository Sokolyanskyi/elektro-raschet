import {
  DEFAULT_DAY_RATE,
  DEFAULT_NIGHT_RATE,
  MAX_RATE,
  MAX_READING,
  isValidDate,
  isValidPeriod,
} from "@/lib/calc";
import type { MeterRecord, MeterType } from "@/lib/types";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Проверяет и нормализует запись, пришедшую из сети (серверный API или облако).
 * Возвращает null, если данные некорректны.
 *
 * Живёт отдельно от серверного слоя: тот же модуль использует и APK, который
 * ходит в базу напрямую, без Next.js.
 *
 * У электрических записей газовые поля приводятся к нулю (если не заданы),
 * у газовых — дневные и ночные показания нули, а тарифы электричества
 * подставляются дефолтные, чтобы запись оставалась совместимой со старыми
 * клиентами.
 */
export function sanitizeRecord(raw: unknown, fallbackId?: string): MeterRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;

  const period = typeof value.period === "string" ? value.period : "";
  if (!isValidPeriod(period)) return null;

  const type: MeterType = value.type === "gas" ? "gas" : "electricity";

  const dayPrev = isFiniteNumber(value.dayPrev) ? value.dayPrev : 0;
  const dayCurr = isFiniteNumber(value.dayCurr) ? value.dayCurr : 0;
  const nightPrev = isFiniteNumber(value.nightPrev) ? value.nightPrev : 0;
  const nightCurr = isFiniteNumber(value.nightCurr) ? value.nightCurr : 0;
  const dayRate = isFiniteNumber(value.dayRate) ? value.dayRate : DEFAULT_DAY_RATE;
  const nightRate = isFiniteNumber(value.nightRate) ? value.nightRate : DEFAULT_NIGHT_RATE;
  const gasPrev = isFiniteNumber(value.gasPrev) ? value.gasPrev : 0;
  const gasCurr = isFiniteNumber(value.gasCurr) ? value.gasCurr : 0;
  const gasRate = isFiniteNumber(value.gasRate) ? value.gasRate : 0;
  const gasDeliveryFee = isFiniteNumber(value.gasDeliveryFee) ? value.gasDeliveryFee : 0;

  if (type === "electricity") {
    if (
      [dayPrev, dayCurr, nightPrev, nightCurr].some(
        (reading) => reading < 0 || reading > MAX_READING,
      )
    ) {
      return null;
    }
    if (dayCurr < dayPrev || nightCurr < nightPrev) return null;
    if ([dayRate, nightRate].some((rate) => rate <= 0 || rate > MAX_RATE)) {
      return null;
    }
    if (gasCurr < gasPrev || gasDeliveryFee < 0 || gasRate < 0 || gasRate > MAX_RATE) {
      return null;
    }
  } else {
    if ([gasPrev, gasCurr].some((reading) => reading < 0 || reading > MAX_READING)) {
      return null;
    }
    if (gasCurr < gasPrev) return null;
    if (gasRate <= 0 || gasRate > MAX_RATE) return null;
    if (gasDeliveryFee < 0 || gasDeliveryFee > MAX_RATE) return null;
  }

  const enteredAt = typeof value.enteredAt === "string" ? value.enteredAt : "";
  if (!isValidDate(enteredAt)) return null;

  const note = typeof value.note === "string" ? value.note.slice(0, 500) : "";
  const paid = value.paid === true;
  const paidAt =
    paid && typeof value.paidAt === "string" && !Number.isNaN(Date.parse(value.paidAt))
      ? value.paidAt
      : null;

  const rawId = typeof value.id === "string" ? value.id : "";
  const id = (fallbackId ?? rawId).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  if (!id) return null;

  const now = new Date().toISOString();
  const createdAt =
    typeof value.createdAt === "string" && !Number.isNaN(Date.parse(value.createdAt))
      ? value.createdAt
      : now;
  const updatedAt =
    typeof value.updatedAt === "string" && !Number.isNaN(Date.parse(value.updatedAt))
      ? value.updatedAt
      : now;

  return {
    id,
    type,
    period,
    dayPrev,
    nightCurr,
    dayCurr,
    nightPrev,
    dayRate,
    nightRate,
    enteredAt,
    note: note || undefined,
    paid,
    paidAt: paid ? (paidAt ?? now) : null,
    createdAt,
    updatedAt,
    gasPrev,
    gasCurr,
    gasRate,
    gasDeliveryFee,
  };
}
