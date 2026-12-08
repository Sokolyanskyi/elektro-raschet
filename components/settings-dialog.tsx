"use client";

import { useEffect, useRef, useState } from "react";
import { parseNumber } from "@/lib/calc";
import { BUILTIN_CLOUD, type CloudConfig } from "@/lib/client/cloud-config";
import { EMBEDDED_APP } from "@/lib/client/runtime";
import { toInputValue } from "@/lib/format";
import { LOCALES, LOCALE_META } from "@/lib/i18n";
import { THEMES, THEME_META } from "@/lib/theme";
import type { CloudStatus, Settings, StorageMode } from "@/lib/types";
import { useI18n } from "./i18n-provider";
import {
  CheckIcon,
  CloudIcon,
  DeviceIcon,
  DownloadIcon,
  GlobeIcon,
  ShieldIcon,
  SunIcon,
  UploadIcon,
  WalletIcon,
} from "./icons";
import { Modal } from "./modal";
import { useTheme } from "./theme-provider";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  onSaveSettings: (settings: Settings) => void;
  mode: StorageMode;
  cloud: CloudStatus | null;
  localCount: number;
  busy: boolean;
  onExportJson: () => void;
  onExportCsv: () => void;
  onImportFile: (file: File) => void;
  onPushLocal: () => void;
  onSignOut: () => void;
  /** Только в APK: подключение к общей базе и ручная синхронизация. */
  onConnect?: (config: CloudConfig, pin: string) => Promise<void>;
  onDisconnect?: () => void;
  onSync?: () => void;
}

/**
 * Форма подключения нового устройства к общей базе. Адрес базы, apiKey и
 * аккаунт приходят из сборки, но их можно ввести вручную — тогда APK не нужно
 * пересобирать, чтобы подключить телефон.
 */
function CloudConnectForm({
  busy,
  onConnect,
  onDisconnect,
}: {
  busy: boolean;
  onConnect: (config: CloudConfig, pin: string) => Promise<void>;
  onDisconnect?: () => void;
}) {
  const { t } = useI18n();
  const builtin = BUILTIN_CLOUD;
  const [dbUrl, setDbUrl] = useState(builtin.dbUrl);
  const [apiKey, setApiKey] = useState(builtin.apiKey);
  const [email, setEmail] = useState(builtin.email);
  const [pin, setPin] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setDbUrl(builtin.dbUrl);
    setApiKey(builtin.apiKey);
    setEmail(builtin.email);
  }, [builtin.dbUrl, builtin.apiKey, builtin.email]);

  const submit = async () => {
    if (!dbUrl.trim() || !apiKey.trim() || !email.trim()) {
      setError(t("cloud.error"));
      return;
    }
    if (!pin.trim()) {
      setError(t("lock.enterPin"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onConnect(
        { dbUrl: dbUrl.trim(), apiKey: apiKey.trim(), email: email.trim() },
        pin.trim(),
      );
      setPin("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("cloud.error"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="storage-card is-local">
      <div className="storage-card-head">
        <span className="storage-dot" />
        <b>{t("cloud.notConnected")}</b>
      </div>
      <p>{t("cloud.text")}</p>

      <div className="rates-grid">
        <div className="field">
          <label htmlFor="cloudPin">{t("cloud.pinLabel")}</label>
          <input
            id="cloudPin"
            className="input"
            type="password"
            inputMode="numeric"
            autoComplete="current-password"
            value={pin}
            onChange={(event) => setPin(event.target.value)}
            placeholder={t("cloud.pinHint")}
          />
        </div>
      </div>

      <button
        type="button"
        className="cloud-advanced-toggle"
        aria-expanded={showAdvanced}
        onClick={() => setShowAdvanced((value) => !value)}
      >
        {t("cloud.advanced")}
      </button>

      {showAdvanced ? (
        <div className="rates-grid">
          <div className="field cloud-field-wide">
            <label htmlFor="cloudUrl">{t("cloud.urlLabel")}</label>
            <input
              id="cloudUrl"
              className="input"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={dbUrl}
              onChange={(event) => setDbUrl(event.target.value)}
              placeholder="https://…firebasedatabase.app"
            />
          </div>
          <div className="field cloud-field-wide">
            <label htmlFor="cloudToken">{t("cloud.apiKeyLabel")}</label>
            <input
              id="cloudToken"
              className="input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
            />
          </div>
          <div className="field cloud-field-wide">
            <label htmlFor="cloudEmail">{t("cloud.emailLabel")}</label>
            <input
              id="cloudEmail"
              className="input"
              type="email"
              autoComplete="off"
              spellCheck={false}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>
        </div>
      ) : null}

      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="storage-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => void submit()}
          disabled={busy || submitting}
        >
          <CloudIcon width={16} height={16} />
          {t("cloud.connect")}
        </button>
        {onDisconnect ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onDisconnect}
            disabled={busy || submitting}
          >
            {t("cloud.disconnect")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function SettingsDialog({
  open,
  onClose,
  settings,
  onSaveSettings,
  mode,
  cloud,
  localCount,
  busy,
  onExportJson,
  onExportCsv,
  onImportFile,
  onPushLocal,
  onSignOut,
  onConnect,
  onDisconnect,
  onSync,
}: SettingsDialogProps) {
  const { locale, setLocale, t } = useI18n();
  const isEmbeddedApp = EMBEDDED_APP;
  const { theme, setTheme } = useTheme();
  const [dayRate, setDayRate] = useState(toInputValue(settings.dayRate, locale));
  const [nightRate, setNightRate] = useState(toInputValue(settings.nightRate, locale));
  const [gasRate, setGasRate] = useState(toInputValue(settings.gasRate, locale));
  const [gasDeliveryFee, setGasDeliveryFee] = useState(
    toInputValue(settings.gasDeliveryFee, locale),
  );
  const [rateError, setRateError] = useState<string | null>(null);
  const [rateSaved, setRateSaved] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDayRate(toInputValue(settings.dayRate, locale));
    setNightRate(toInputValue(settings.nightRate, locale));
    setGasRate(toInputValue(settings.gasRate, locale));
    setGasDeliveryFee(toInputValue(settings.gasDeliveryFee, locale));
    setRateError(null);
  }, [open, settings, locale]);

  // Подтверждение сохранения живёт до следующего открытия диалога:
  // обновление settings не должно гасить его сразу после сохранения.
  useEffect(() => {
    if (open) setRateSaved(false);
  }, [open]);

  const saveRates = () => {
    const day = parseNumber(dayRate);
    const night = parseNumber(nightRate);
    const gas = parseNumber(gasRate);
    const delivery = parseNumber(gasDeliveryFee);
    if (
      day === null ||
      night === null ||
      day <= 0 ||
      night <= 0 ||
      gas === null ||
      gas <= 0 ||
      delivery === null ||
      delivery < 0
    ) {
      setRateError(t("settings.rateError"));
      return;
    }
    onSaveSettings({
      dayRate: day,
      nightRate: night,
      gasRate: gas,
      gasDeliveryFee: delivery,
    });
    setRateError(null);
    setRateSaved(true);
  };

  return (
    <Modal open={open} title={t("settings.title")} onClose={onClose} size="wide">
      <div className="settings-section">
        <div className="settings-title">
          <SunIcon width={18} height={18} />
          <div>
            <h3>{t("settings.themeTitle")}</h3>
            <p>{t("settings.themeText")}</p>
          </div>
        </div>
        <div
          className="theme-options"
          role="radiogroup"
          aria-label={t("settings.themeTitle")}
        >
          {THEMES.map((id) => {
            const meta = THEME_META[id];
            const active = theme === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`theme-option ${active ? "is-active" : ""}`}
                onClick={() => setTheme(id)}
              >
                <span
                  className="theme-swatch"
                  style={{ background: meta.preview.bg }}
                  aria-hidden="true"
                >
                  <span
                    className="theme-swatch-card"
                    style={{
                      background: meta.preview.card,
                      borderColor: meta.preview.line,
                    }}
                  >
                    <span
                      className="theme-swatch-line"
                      style={{ background: meta.preview.line }}
                    />
                    <span
                      className="theme-swatch-line is-short"
                      style={{ background: meta.preview.accent }}
                    />
                  </span>
                  <span
                    className="theme-swatch-dot"
                    style={{ background: meta.preview.accent }}
                  />
                </span>
                <span className="theme-name">{t(`theme.${id}`)}</span>
                {active ? (
                  <span className="theme-check">
                    <CheckIcon width={10} height={10} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-title">
          <GlobeIcon width={18} height={18} />
          <div>
            <h3>{t("settings.languageTitle")}</h3>
            <p>{t("settings.languageText")}</p>
          </div>
        </div>
        <div
          className="language-options"
          role="radiogroup"
          aria-label={t("settings.languageTitle")}
        >
          {LOCALES.map((code) => {
            const meta = LOCALE_META[code];
            const active = locale === code;
            return (
              <button
                key={code}
                type="button"
                role="radio"
                aria-checked={active}
                className={`language-option ${active ? "is-active" : ""}`}
                onClick={() => setLocale(code)}
                lang={meta.htmlLang}
              >
                <span className="language-native">{meta.nativeName}</span>
                <small>{meta.englishName}</small>
                {active ? <CheckIcon width={14} height={14} /> : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-title">
          <WalletIcon width={18} height={18} />
          <div>
            <h3>{t("settings.ratesTitle")}</h3>
            <p>{t("settings.ratesText")}</p>
          </div>
        </div>
        <div className="rates-grid">
          <div className="field">
            <label htmlFor="settingsDayRate">{t("settings.dayRateLabel")}</label>
            <div className="input-with-unit">
              <input
                id="settingsDayRate"
                className="input"
                type="text"
                inputMode="decimal"
                value={dayRate}
                onChange={(event) => {
                  setDayRate(event.target.value);
                  setRateSaved(false);
                }}
              />
              <span className="unit">₴</span>
            </div>
          </div>
          <div className="field">
            <label htmlFor="settingsNightRate">{t("settings.nightRateLabel")}</label>
            <div className="input-with-unit">
              <input
                id="settingsNightRate"
                className="input"
                type="text"
                inputMode="decimal"
                value={nightRate}
                onChange={(event) => {
                  setNightRate(event.target.value);
                  setRateSaved(false);
                }}
              />
              <span className="unit">₴</span>
            </div>
          </div>
          <div className="field">
            <label htmlFor="settingsGasRate">{t("settings.gasRateLabel")}</label>
            <div className="input-with-unit">
              <input
                id="settingsGasRate"
                className="input"
                type="text"
                inputMode="decimal"
                value={gasRate}
                onChange={(event) => {
                  setGasRate(event.target.value);
                  setRateSaved(false);
                }}
              />
              <span className="unit">₴</span>
            </div>
          </div>
          <div className="field">
            <label htmlFor="settingsGasDelivery">{t("settings.gasDeliveryLabel")}</label>
            <div className="input-with-unit">
              <input
                id="settingsGasDelivery"
                className="input"
                type="text"
                inputMode="decimal"
                value={gasDeliveryFee}
                onChange={(event) => {
                  setGasDeliveryFee(event.target.value);
                  setRateSaved(false);
                }}
              />
              <span className="unit">₴</span>
            </div>
          </div>
        </div>
        {rateError ? (
          <p className="field-error" role="alert">
            {rateError}
          </p>
        ) : null}
        {rateSaved ? (
          <p className="field-success" role="status">
            {t("settings.ratesSaved")}
          </p>
        ) : null}
        <div className="settings-actions">
          <button type="button" className="btn btn-primary btn-sm" onClick={saveRates}>
            {t("settings.saveRates")}
          </button>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-title">
          {mode === "cloud" ? (
            <CloudIcon width={18} height={18} />
          ) : (
            <DeviceIcon width={18} height={18} />
          )}
          <div>
            <h3>{t("settings.storageTitle")}</h3>
            <p>
              {mode === "cloud"
                ? t("settings.storageCloudText")
                : t("settings.storageLocalText")}
            </p>
          </div>
        </div>

        {mode === "cloud" ? (
          <div className="storage-card is-cloud">
            <div className="storage-card-head">
              <span className="storage-dot" />
              <b>{t("settings.cloudConnected")}</b>
              {cloud?.pinRequired ? (
                <span className="tag">{t("settings.pinProtection")}</span>
              ) : null}
            </div>
            <p>{t("settings.cloudText")}</p>
            <div className="storage-actions">
              {onSync ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onSync}
                  disabled={busy}
                >
                  {t("cloud.sync")}
                </button>
              ) : null}
              {localCount > 0 ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={onPushLocal}
                  disabled={busy}
                >
                  <UploadIcon width={16} height={16} />
                  {t("settings.pushLocal", { count: localCount })}
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onSignOut}
                disabled={busy}
              >
                {t("settings.signOut")}
              </button>
              {onDisconnect ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={onDisconnect}
                  disabled={busy}
                >
                  {t("cloud.disconnect")}
                </button>
              ) : null}            </div>
          </div>
        ) : isEmbeddedApp && onConnect ? (
          <CloudConnectForm busy={busy} onConnect={onConnect} onDisconnect={onDisconnect} />
        ) : (
          <div className="storage-card is-local">
            <div className="storage-card-head">
              <span className="storage-dot" />
              <b>{t("settings.localTitle")}</b>
            </div>
            <p>{t("settings.localText")}</p>
            {/* В APK облака нет — инструкция по его настройке осталась бы тупиком. */}
            {EMBEDDED_APP ? null : (
              <div className="setup-box">
                <b>{t("settings.setupTitle")}</b>
                <ol>
                  <li>{t("settings.setupStep1")}</li>
                  <li>{t("settings.setupStep2")}</li>
                  <li>{t("settings.setupStep3")}</li>
                  <li>{t("settings.setupStep4")}</li>
                </ol>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="settings-section">
        <div className="settings-title">
          <ShieldIcon width={18} height={18} />
          <div>
            <h3>{t("settings.backupTitle")}</h3>
            <p>{t("settings.backupText")}</p>
          </div>
        </div>
        <div className="backup-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onExportJson}>
            <DownloadIcon width={16} height={16} />
            {t("settings.exportJson")}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onExportCsv}>
            <DownloadIcon width={16} height={16} />
            {t("settings.exportCsv")}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => fileInput.current?.click()}
            disabled={busy}
          >
            <UploadIcon width={16} height={16} />
            {t("settings.importJson")}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onImportFile(file);
              event.target.value = "";
            }}
          />
        </div>
        <p className="settings-note">{t("settings.importNote")}</p>
      </div>

      <div className="settings-about">
        <p>{t("settings.aboutVersion")}</p>
        <p>{t("settings.aboutDisclaimer")}</p>
      </div>
    </Modal>
  );
}
