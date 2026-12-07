"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { calculateUsage } from "@/lib/calc";
import { parseBackup } from "@/lib/client/backup";
import {
  downloadCsv,
  downloadJson,
  readJsonFile,
  type BackupFile,
} from "@/lib/client/download";
import { useRecords } from "@/lib/client/use-records";
import type { CloudConfig } from "@/lib/client/cloud-config";
import { EMBEDDED_APP } from "@/lib/client/runtime";
import {
  currentPeriod,
  formatDate,
  formatKwh,
  formatM3,
  formatMoney,
  formatMoneyPlain,
  formatNumber,
  monthLabel,
  paidAtFromDate,
  todayISO,
  yearOf,
} from "@/lib/format";
import { useCountUp } from "@/lib/client/use-count-up";
import type { MeterRecord, MeterType, RecordDraft, Settings } from "@/lib/types";
import { History } from "./history";
import { useI18n } from "./i18n-provider";
import {
  ArrowUpIcon,
  BoltIcon,
  CloudIcon,
  DeviceIcon,
  FlameIcon,
  GearIcon,
  MoonIcon,
  ShieldIcon,
  SunIcon,
  TruckIcon,
  WalletIcon,
} from "./icons";
import { LockScreen } from "./lock-screen";
import { MeterNav } from "./meter-nav";
import { ConfirmDialog } from "./modal";
import { PayToggle } from "./pay-toggle";
import { RecordForm } from "./record-form";
import { ReceiptDialog } from "./receipt-dialog";
import { SettingsDialog } from "./settings-dialog";
import { useRecordsStore } from "./records-provider";

type ConfirmState =
  | { kind: "delete"; record: MeterRecord }
  | { kind: "unlock"; record: MeterRecord }
  | { kind: "payAll"; records: MeterRecord[] }
  | {
      kind: "import";
      records: MeterRecord[];
      settings: Settings | null;
      skipped: number;
    };

interface ToastState {
  id: number;
  message: string;
  tone: "success" | "error";
}

export function AppShell({ meter }: { meter: MeterType }) {
  const { locale, t } = useI18n();
  // Store общий для обеих вкладок (живёт в layout): переход «Электричество ↔
  // Газ» не перезапрашивает данные и не показывает boot-заставку заново.
  const store = useRecordsStore();
  const isGas = meter === "gas";
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | "all">(new Date().getFullYear());
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [receiptRecord, setReceiptRecord] = useState<MeterRecord | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [showTop, setShowTop] = useState(false);
  const initialYearApplied = useRef(false);

  const notify = useCallback((message: string, tone: "success" | "error" = "success") => {
    setToast({ id: Date.now(), message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (store.mode === "error" && store.error) {
      notify(store.error, "error");
    }
  }, [store.mode, store.error, notify]);

  // Заголовок вкладки браузера подстраивается под активный счётчик и язык.
  // Прямая запись в document.title (а не page-level metadata): она не трогает
  // head-менеджер Next, поэтому динамический theme-color PWA не сбрасывается.
  // Next применяет head layout уже после эффектов — поэтому следим за <title>
  // через MutationObserver и возвращаем нужное значение, если его перезаписали.
  useEffect(() => {
    const desired = isGas ? t("form.tabGas") : t("app.name");
    const apply = () => {
      if (document.title !== desired) document.title = desired;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [isGas, t]);

  // Кнопка «Наверх» появляется, когда история прокручена достаточно далеко.
  useEffect(() => {
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const next = window.scrollY > 600;
        setShowTop((previous) => (previous === next ? previous : next));
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const scrollToTop = useCallback(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
  }, []);

  // Записи этого счётчика: электро и газ живут в одном хранилище,
  // каждая страница работает только со своим типом.
  const records = useMemo(
    () => store.records.filter((record) => record.type === meter),
    [store.records, meter],
  );

  const editing = editingId
    ? records.find((record) => record.id === editingId) ?? null
    : null;

  const currentYear = new Date().getFullYear();

  const stats = useMemo(() => {
    let debt = 0;
    let unpaidCount = 0;

    for (const record of records) {
      if (!record.paid) {
        const usage = calculateUsage(record);
        debt += usage.total;
        unpaidCount += 1;
      }
    }

    return {
      debt: Math.round(debt * 100) / 100,
      unpaidCount,
    };
  }, [records]);

  // Неоплаченные расчёты этого счётчика: чекбокс в блоке «До сплати»
  // закрывает либо один счёт, либо все сразу (с подтверждением).
  const unpaidRecords = useMemo(
    () => records.filter((record) => !record.paid),
    [records],
  );

  const lastPaidAt = useMemo(() => {
    let latest: string | null = null;
    for (const record of records) {
      if (record.paidAt && (!latest || record.paidAt > latest)) latest = record.paidAt;
    }
    return latest;
  }, [records]);

  // Сумма долга плавно уходит в ноль после отметки оплаты.
  const debtShown = useCountUp(stats.debt);

  const activeMonthRecord = useMemo(() => {
    const chosen = selectedMonth
      ? records.find((record) => record.period === selectedMonth)
      : null;
    if (chosen && (selectedYear === "all" || yearOf(chosen.period) === selectedYear)) {
      return chosen;
    }
    return (
      records.find(
        (record) => selectedYear === "all" || yearOf(record.period) === selectedYear,
      ) ?? null
    );
  }, [selectedMonth, selectedYear, records]);

  const activeMonthUsage = activeMonthRecord
    ? calculateUsage(activeMonthRecord)
    : null;

  const latest = records[0] ?? null;
  const latestUsage = latest ? calculateUsage(latest) : null;

  useEffect(() => {
    if (initialYearApplied.current) return;
    if (store.mode !== "local" && store.mode !== "cloud") return;
    initialYearApplied.current = true;
    if (
      records.length > 0 &&
      selectedYear !== "all" &&
      !records.some((record) => yearOf(record.period) === selectedYear)
    ) {
      setSelectedYear(yearOf(records[0].period));
    }
  }, [store.mode, records, selectedYear]);

  const handleSave = useCallback(
    async (draft: RecordDraft, recordId?: string) => {
      const saved = await store.save(draft, recordId);
      setSelectedYear(yearOf(saved.period));
      setSelectedMonth(saved.period);
      if (recordId) setEditingId(null);
      return saved;
    },
    [store],
  );

  const beginEdit = (record: MeterRecord) => {
    setEditingId(record.id);
    window.setTimeout(() => {
      document.getElementById("calculator")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 30);
  };

  const markPaid = async (record: MeterRecord, paidOn: string) => {
    try {
      const updated = await store.setPaid(record.id, true, paidAtFromDate(paidOn));
      // Квитанция не скачивается и не открывается сама: она доступна кнопкой
      // в карточке записи и в истории, чтобы оплата не прерывалась диалогом.
      notify(t("toast.paid", { month: monthLabel(updated.period, locale) }));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : t("toast.paidError"), "error");
    }
  };

  const updatePaidDate = async (record: MeterRecord, paidOn: string) => {
    try {
      const updated = await store.setPaid(record.id, true, paidAtFromDate(paidOn));
      notify(t("toast.paidDateUpdated", { month: monthLabel(updated.period, locale) }));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : t("toast.paidError"), "error");
    }
  };

  /** Чекбокс «Оплата»: один долг закрывается сразу, несколько — после подтверждения. */
  const payOutstanding = () => {
    if (unpaidRecords.length === 0) return;
    if (unpaidRecords.length === 1) {
      void markPaid(unpaidRecords[0], todayISO());
      return;
    }
    setConfirm({ kind: "payAll", records: unpaidRecords });
  };

  const handleConfirm = async () => {
    if (!confirm) return;
    try {
      if (confirm.kind === "delete") {
        await store.remove(confirm.record.id);
        if (editingId === confirm.record.id) setEditingId(null);
        notify(t("toast.deleted", { month: monthLabel(confirm.record.period, locale) }));
      } else if (confirm.kind === "unlock") {
        await store.setPaid(confirm.record.id, false);
        notify(t("toast.unlocked", { month: monthLabel(confirm.record.period, locale) }));
      } else if (confirm.kind === "payAll") {
        const paidAt = paidAtFromDate(todayISO());
        for (const record of confirm.records) {
          await store.setPaid(record.id, true, paidAt);
        }
        notify(t("toast.paidBulk", { count: confirm.records.length }));
      } else {
        const result = await store.importRecords(confirm.records, confirm.settings);
        notify(
          result.skipped
            ? t("toast.importDone", {
                added: result.added,
                updated: result.updated,
                skipped: result.skipped,
              })
            : t("toast.importDoneClean", {
                added: result.added,
                updated: result.updated,
              }),
        );
      }
      setConfirm(null);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : t("toast.actionFailed"), "error");
    }
  };

  const handleExportJson = async () => {
    const payload: BackupFile = {
      app: "elektro-raschet",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: store.settings,
      records: store.records,
    };
    try {
      await downloadJson(`elektro-raschet-${todayISO()}.json`, payload);
      notify(t("toast.backupDownloaded"));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : t("toast.actionFailed"), "error");
    }
  };

  const handleExportCsv = async () => {
    const rows: (string | number)[][] = [
      [
        t("csv.type"),
        t("csv.month"),
        t("csv.period"),
        t("csv.dayPrev"),
        t("csv.dayCurr"),
        t("csv.dayKwh"),
        t("csv.dayRate"),
        t("csv.daySum"),
        t("csv.nightPrev"),
        t("csv.nightCurr"),
        t("csv.nightKwh"),
        t("csv.nightRate"),
        t("csv.nightSum"),
        t("csv.gasPrev"),
        t("csv.gasCurr"),
        t("csv.gasKwh"),
        t("csv.gasRate"),
        t("csv.gasSum"),
        t("csv.total"),
        t("csv.enteredAt"),
        t("csv.paid"),
        t("csv.paidAt"),
        t("csv.note"),
      ],
    ];

    for (const record of store.records) {
      const usage = calculateUsage(record);
      rows.push([
        record.type === "gas" ? t("form.tabGas") : t("form.tabElectricity"),
        monthLabel(record.period, locale),
        record.period,
        formatNumber(record.dayPrev, locale),
        formatNumber(record.dayCurr, locale),
        formatNumber(usage.dayUsage, locale),
        formatNumber(record.dayRate, locale),
        formatMoneyPlain(usage.dayCost, locale),
        formatNumber(record.nightPrev, locale),
        formatNumber(record.nightCurr, locale),
        formatNumber(usage.nightUsage, locale),
        formatNumber(record.nightRate, locale),
        formatMoneyPlain(usage.nightCost, locale),
        formatNumber(record.gasPrev, locale),
        formatNumber(record.gasCurr, locale),
        formatNumber(usage.gasUsage, locale),
        formatNumber(record.gasRate, locale),
        formatMoneyPlain(usage.gasCost, locale),
        formatMoneyPlain(usage.total, locale),
        record.enteredAt,
        record.paid ? t("common.yes") : t("common.no"),
        record.paidAt ?? "",
        record.note ?? "",
      ]);
    }

    try {
      await downloadCsv(`elektro-raschet-${todayISO()}.csv`, rows);
      notify(t("toast.csvDownloaded"));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : t("toast.actionFailed"), "error");
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const raw = await readJsonFile(file);
      const parsed = parseBackup(raw);
      if (parsed.records.length === 0) {
        notify(t("toast.noValidRecords"), "error");
        return;
      }
      setConfirm({
        kind: "import",
        records: parsed.records,
        settings: parsed.settings,
        skipped: parsed.skipped,
      });
    } catch {
      notify(t("toast.readFileFailed"), "error");
    }
  };

  const pushLocal = async () => {
    try {
      const result = await store.pushLocalToCloud();
      notify(t("toast.moved", { added: result.added, updated: result.updated }));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : t("toast.moveFailed"), "error");
    }
  };

  const signOut = async () => {
    try {
      await store.signOut();
      setEditingId(null);
      notify(t("toast.signedOut"));
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : t("toast.signOutFailed"), "error");
    }
  };

  /** Ручная синхронизация общей базы (кнопка в настройках и в баннере). */
  const syncNow = async () => {
    await store.refresh();
    if (!store.offline) notify(t("cloud.synced"));
  };

  const connectCloud = async (config: CloudConfig, pin: string) => {
    await store.connectCloud(config, pin);
    notify(t("cloud.connectedOk"));
  };

  const disconnectCloud = () => {
    store.disconnectCloud();
    notify(t("cloud.disconnectedOk"));
  };

  const openHistoryFor = (record: MeterRecord) => {
    setSelectedYear(yearOf(record.period));
    window.setTimeout(() => {
      document.getElementById("history")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 20);
  };

  if (store.mode === "loading") {
    return (
      <div className="boot" role="status" aria-live="polite">
        {/* Тёмный фон совпадает с background_color манифеста и системным сплешем
            Android, поэтому переход системный сплеш → boot-экран бесшовный.
            Показывается только на холодном старте: между вкладками store общий. */}
        <div className="boot-scene">
          <span className="boot-glow" aria-hidden="true" />
          <div className="boot-lockup">
            <span className="boot-orbit" aria-hidden="true" />
            <span className="brand-mark brand-mark-lg boot-mark">
              <BoltIcon width={28} height={28} />
            </span>
          </div>
          <b className="boot-name">{t("app.name")}</b>
          <p className="boot-status">
            {t("boot.loading")}
            <span className="boot-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </p>
        </div>
      </div>
    );
  }

  if (store.mode === "locked") {
    return <LockScreen onSignIn={store.signIn} setup={store.cloud?.pinSetup === true} />;
  }

  if (store.mode === "error") {
    return (
      <div className="boot">
        <div className="boot-card">
          <span className="brand-mark brand-mark-lg">
            <BoltIcon width={26} height={26} />
          </span>
          <h1>{t("error.loadTitle")}</h1>
          <p>{store.error}</p>
          <div className="boot-actions">
            <button type="button" className="btn btn-primary" onClick={() => void store.refresh()}>
              {t("error.retry")}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setSettingsOpen(true)}>
              {t("error.settings")}
            </button>
          </div>
        </div>
        <SettingsDialog
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={store.settings}
          onSaveSettings={store.updateSettings}
          mode={store.mode}
          cloud={store.cloud}
          localCount={store.localCount}
          busy={store.busy}
          onExportJson={handleExportJson}
          onExportCsv={handleExportCsv}
          onImportFile={handleImportFile}
          onPushLocal={pushLocal}
          onSignOut={signOut}
          onConnect={connectCloud}
          onDisconnect={disconnectCloud}
          onSync={syncNow}
        />
      </div>
    );
  }

  const confirmTitle =
    confirm?.kind === "delete"
      ? t("confirm.deleteTitle")
      : confirm?.kind === "unlock"
        ? t("confirm.unlockTitle")
        : confirm?.kind === "payAll"
          ? t("confirm.payAllTitle")
          : t("confirm.importTitle");

  const confirmMessage =
    confirm?.kind === "delete" ? (
      t("confirm.deleteText", { month: monthLabel(confirm.record.period, locale) })
    ) : confirm?.kind === "unlock" ? (
      t("confirm.unlockText", { month: monthLabel(confirm.record.period, locale) })
    ) : confirm?.kind === "payAll" ? (
      t("confirm.payAllText", {
        count: confirm.records.length,
        sum: formatMoney(
          Math.round(
            confirm.records.reduce((sum, record) => sum + calculateUsage(record).total, 0) * 100,
          ) / 100,
          locale,
        ),
      })
    ) : confirm?.kind === "import" ? (
      <>
        {t("confirm.importText", { count: confirm.records.length })}
        {confirm.skipped > 0
          ? ` ${t("confirm.importSkipped", { count: confirm.skipped })}`
          : ""}
      </>
    ) : null;

  const monthUsage = activeMonthUsage
    ? isGas
      ? formatM3(activeMonthUsage.totalUsage, locale)
      : formatKwh(activeMonthUsage.totalUsage, locale)
    : "—";

  const payHint =
    stats.unpaidCount > 0
      ? stats.unpaidCount === 1
        ? monthLabel(unpaidRecords[0].period, locale)
        : t("stats.payToggleBulk", { count: stats.unpaidCount })
      : lastPaidAt
        ? formatDate(lastPaidAt, locale)
        : t("side.statusPaid");

  return (
    <>
      {/* Тонкая «подложка»-полоса сверху: показывает фоновую активность
          с облаком (сохранение, оплата, импорт) на медленной сети. */}
      {store.busy ? <div className="busy-bar" aria-hidden="true" /> : null}
      <div className="page" id="top">
        <header className="topbar">
          <a className="brand" href="#top" aria-label={t("app.home")}>
            <span className="brand-mark">
              {isGas ? <FlameIcon width={20} height={20} /> : <BoltIcon width={20} height={20} />}
            </span>
            <span className="brand-text">
              <b>{isGas ? t("form.tabGas") : t("app.name")}</b>
              <small>
                {isGas
                  ? t("footer.summaryGas", {
                      gas: formatNumber(store.settings.gasRate, locale),
                    })
                  : t("app.tagline")}
              </small>
            </span>
          </a>

          <div className="topbar-actions">
            <button
              type="button"
              className={`storage-badge ${store.mode === "cloud" ? "is-cloud" : "is-local"} ${
                store.mode === "cloud" ? "is-button" : ""
              }`}
              onClick={store.mode === "cloud" ? () => void syncNow() : undefined}
              aria-label={store.mode === "cloud" ? t("cloud.sync") : undefined}
              disabled={store.mode !== "cloud" || store.busy}
            >
              {store.mode === "cloud" ? (
                <CloudIcon width={15} height={15} />
              ) : (
                <DeviceIcon width={15} height={15} />
              )}
              {store.mode === "cloud" ? t("header.cloud") : t("header.local")}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label={t("common.settings")}
              onClick={() => setSettingsOpen(true)}
            >
              <GearIcon />
            </button>
          </div>
        </header>

        <main>
          <MeterNav />

          <section className="hero">
            <div className="hero-copy">
              <p className="eyebrow">
                {t("hero.eyebrow", { month: monthLabel(currentPeriod(), locale) })}
              </p>
              <h1>
                {isGas ? t("heroGas.title1") : t("hero.title1")}
                <br />
                <span>{isGas ? t("heroGas.title2") : t("hero.title2")}</span>
              </h1>
              <p className="hero-sub">{isGas ? t("heroGas.subtitle") : t("hero.subtitle")}</p>
              <div className="rate-chips">
                {isGas ? (
                  <>
                    <span className="rate-chip rate-chip-gas">
                      <FlameIcon width={16} height={16} />
                      {t("common.gas")} <b>{formatNumber(store.settings.gasRate, locale)} ₴</b>
                    </span>
                    <span className="rate-chip rate-chip-truck">
                      <TruckIcon width={16} height={16} />
                      {t("settings.gasDeliveryLabel").replace(/,.*$/, "")}{" "}
                      <b>{formatNumber(store.settings.gasDeliveryFee, locale)} ₴</b>
                    </span>
                  </>
                ) : (
                  <>
                    <span className="rate-chip rate-chip-day">
                      <SunIcon width={16} height={16} />
                      {t("common.day")} <b>{formatNumber(store.settings.dayRate, locale)} ₴</b>
                    </span>
                    <span className="rate-chip rate-chip-night">
                      <MoonIcon width={16} height={16} />
                      {t("common.night")} <b>{formatNumber(store.settings.nightRate, locale)} ₴</b>
                    </span>
                  </>
                )}
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setSettingsOpen(true)}
                >
                  {t("hero.changeRate")}
                </button>
              </div>
            </div>

            <div className="stats">
              <div className={`stat stat-pay ${stats.debt > 0 ? "stat-debt" : "stat-clear"}`}>
                <span className="stat-label">{t("stats.toPay")}</span>
                <b className="stat-value">{formatMoney(debtShown, locale)}</b>
                <span className="stat-sub">
                  {stats.unpaidCount > 0
                    ? t("stats.unpaid", { count: stats.unpaidCount })
                    : t("stats.allPaid")}
                </span>
                {records.length > 0 ? (
                  <PayToggle
                    checked={stats.unpaidCount === 0}
                    busy={store.busy}
                    label={
                      stats.unpaidCount === 0
                        ? t("stats.payTogglePaid")
                        : t("stats.payToggle")
                    }
                    hint={payHint}
                    onPay={payOutstanding}
                  />
                ) : null}
              </div>
              <div className="stat">
                <span className="stat-label">{t("stats.monthUsage")}</span>
                <b className="stat-value">{monthUsage}</b>
                <span className="stat-sub">
                  {activeMonthRecord
                    ? monthLabel(activeMonthRecord.period, locale)
                    : t("stats.noData")}
                </span>
              </div>
              <div className="stat">
                <span className="stat-label">{t("stats.monthPaid")}</span>
                <b className="stat-value">
                  {activeMonthUsage && activeMonthRecord
                    ? formatMoney(activeMonthRecord.paid ? activeMonthUsage.total : 0, locale)
                    : "—"}
                </b>
                <span className="stat-sub">
                  {activeMonthRecord
                    ? activeMonthRecord.paid
                      ? t("side.statusPaid")
                      : t("side.statusUnpaid")
                    : t("stats.noData")}
                </span>
              </div>
            </div>
          </section>

          {store.mode === "local" && !EMBEDDED_APP ? (
            <div className="storage-banner">
              <span className="storage-banner-icon">
                <DeviceIcon width={20} height={20} />
              </span>
              <div>
                <b>{t("banner.localTitle")}</b>
                <p>{t("banner.localText")}</p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setSettingsOpen(true)}
              >
                {t("banner.configure")}
              </button>
            </div>
          ) : null}

          {store.offline ? (
            <div className="storage-banner is-warning">
              <span className="storage-banner-icon">
                <CloudIcon width={20} height={20} />
              </span>
              <div>
                <b>{t("cloud.offline")}</b>
                <p>{store.error ?? t("cloud.network")}</p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void syncNow()}
                disabled={store.busy}
              >
                {t("cloud.sync")}
              </button>
            </div>
          ) : null}

          <div className="workspace">
            <RecordForm
              key={`${meter}-${editing?.id ?? "new"}`}
              meter={meter}
              records={records}
              editing={editing}
              defaultRates={store.settings}
              busy={store.busy}
              onSave={handleSave}
              onCancelEdit={() => setEditingId(null)}
              onOpenExisting={beginEdit}
              onNotify={notify}
            />

            <aside className="side-column">
              {isGas ? (
                <div className="card side-card">
                  <div className="side-head">
                    <span>{t("side.ratesTitle")}</span>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setSettingsOpen(true)}
                    >
                      {t("common.change")}
                    </button>
                  </div>
                  <div className="side-rate side-rate-gas">
                    <span className="tariff-icon tariff-gas">
                      <FlameIcon width={18} height={18} />
                    </span>
                    <div>
                      <span>{t("common.gas")}</span>
                      <small>{t("side.perM3")}</small>
                    </div>
                    <b>{formatMoney(store.settings.gasRate, locale)}</b>
                  </div>
                  <div className="side-rate side-rate-gas">
                    <span className="tariff-icon tariff-gas">
                      <TruckIcon width={18} height={18} />
                    </span>
                    <div>
                      <span>{t("receipt.deliveryFee")}</span>
                      <small>{t("side.deliveryMonthly")}</small>
                    </div>
                    <b>{formatMoney(store.settings.gasDeliveryFee, locale)}</b>
                  </div>
                  <p className="side-note">{t("side.gasRateNote")}</p>
                </div>
              ) : (
                <div className="card side-card">
                  <div className="side-head">
                    <span>{t("side.ratesTitle")}</span>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => setSettingsOpen(true)}
                    >
                      {t("common.change")}
                    </button>
                  </div>
                  <div className="side-rate side-rate-day">
                    <span className="tariff-icon tariff-day">
                      <SunIcon width={18} height={18} />
                    </span>
                    <div>
                      <span>{t("common.day")}</span>
                      <small>{t("side.dayHours")}</small>
                    </div>
                    <b>{formatMoney(store.settings.dayRate, locale)}</b>
                  </div>
                  <div className="side-rate side-rate-night">
                    <span className="tariff-icon tariff-night">
                      <MoonIcon width={18} height={18} />
                    </span>
                    <div>
                      <span>{t("common.night")}</span>
                      <small>{t("side.nightHours")}</small>
                    </div>
                    <b>{formatMoney(store.settings.nightRate, locale)}</b>
                  </div>
                  <p className="side-note">{t("side.rateNote")}</p>
                </div>
              )}

              {latest && latestUsage ? (
                <div className="card side-card">
                  <div className="side-head">
                    <span>{t("side.lastTitle")}</span>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => openHistoryFor(latest)}
                    >
                      {t("side.toHistory")}
                    </button>
                  </div>
                  <div className="latest-month">
                    <b>{monthLabel(latest.period, locale)}</b>
                    <span className={`status ${latest.paid ? "status-paid" : "status-unpaid"}`}>
                      {latest.paid ? t("side.statusPaid") : t("side.statusUnpaid")}
                    </span>
                  </div>
                  <div className="latest-sum">
                    <strong>{formatMoney(latestUsage.total, locale)}</strong>
                    <span>
                      {isGas
                        ? formatM3(latestUsage.totalUsage, locale)
                        : formatKwh(latestUsage.totalUsage, locale)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm btn-block"
                    onClick={() => beginEdit(latest)}
                    disabled={latest.paid}
                  >
                    {latest.paid ? t("side.recordPaid") : t("side.editReadings")}
                  </button>
                </div>
              ) : (
                <div className="card side-card side-empty">
                  <span className="side-empty-icon">
                    {isGas ? <FlameIcon width={20} height={20} /> : <BoltIcon width={20} height={20} />}
                  </span>
                  <b>{t("side.emptyTitle")}</b>
                  <p>{t("side.emptyText")}</p>
                </div>
              )}

              <div className="card side-card side-tip">
                <span className="side-tip-icon">
                  <ShieldIcon width={19} height={19} />
                </span>
                <div>
                  <b>{store.mode === "cloud" ? t("side.syncTitle") : t("side.privacyTitle")}</b>
                  <p>
                    {store.mode === "cloud"
                      ? t("side.syncText")
                      : t("side.privacyText")}
                  </p>
                </div>
              </div>
            </aside>
          </div>

          <History
            meter={meter}
            records={records}
            selectedYear={selectedYear}
            selectedMonth={activeMonthRecord?.period ?? null}
            currentYear={currentYear}
            busy={store.busy}
            onSelectYear={(year) => {
              setSelectedYear(year);
              setSelectedMonth(null);
            }}
            onSelectMonth={setSelectedMonth}
            onEdit={beginEdit}
            onDelete={(record) => setConfirm({ kind: "delete", record })}
            onMarkPaid={(record, paidOn) => void markPaid(record, paidOn)}
            onUnlock={(record) => setConfirm({ kind: "unlock", record })}
            onReceipt={setReceiptRecord}
            onUpdatePaidDate={(record, paidOn) => void updatePaidDate(record, paidOn)}
          />
        </main>

        <footer className="footer">
          <div>
            {isGas ? <FlameIcon width={15} height={15} /> : <BoltIcon width={15} height={15} />}
            <span>
              {isGas
                ? t("footer.summaryGas", {
                    gas: formatNumber(store.settings.gasRate, locale),
                  })
                : t("footer.summary", {
                    day: formatNumber(store.settings.dayRate, locale),
                    night: formatNumber(store.settings.nightRate, locale),
                  })}
            </span>
          </div>
          <button type="button" className="link-btn" onClick={() => setSettingsOpen(true)}>
            <WalletIcon width={14} height={14} />
            {t("footer.settings")}
          </button>
        </footer>
      </div>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={store.settings}
        onSaveSettings={(next) => {
          store.updateSettings(next);
          notify(t("toast.ratesUpdated"));
        }}
        mode={store.mode}
        cloud={store.cloud}
        localCount={store.localCount}
        busy={store.busy}
        onExportJson={handleExportJson}
        onExportCsv={handleExportCsv}
        onImportFile={handleImportFile}
        onPushLocal={pushLocal}
        onSignOut={signOut}
        onConnect={connectCloud}
        onDisconnect={disconnectCloud}
        onSync={syncNow}
      />

      <ConfirmDialog
        open={confirm !== null}
        title={confirmTitle}
        message={confirmMessage}
        confirmLabel={
          confirm?.kind === "delete"
            ? t("confirm.deleteAction")
            : confirm?.kind === "unlock"
              ? t("confirm.unlockAction")
              : confirm?.kind === "payAll"
                ? t("confirm.payAllAction")
                : t("confirm.importAction")
        }
        danger={confirm?.kind === "delete"}
        busy={store.busy}
        onConfirm={() => void handleConfirm()}
        onClose={() => setConfirm(null)}
      />

      <ReceiptDialog record={receiptRecord} onClose={() => setReceiptRecord(null)} />

      {toast ? (
        <div
          key={toast.id}
          className={`toast ${toast.tone === "error" ? "toast-error" : "toast-success"}`}
          role="status"
          aria-live="polite"
        >
          <span className="toast-dot" />
          {toast.message}
        </div>
      ) : null}

      <button
        type="button"
        className={`to-top ${showTop ? "is-visible" : ""}`}
        aria-label={t("nav.toTop")}
        tabIndex={showTop ? 0 : -1}
        onClick={scrollToTop}
      >
        <ArrowUpIcon width={18} height={18} />
      </button>
    </>
  );
}
