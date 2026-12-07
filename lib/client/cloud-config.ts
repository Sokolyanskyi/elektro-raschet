/**
 * Настройки облака на устройстве.
 *
 * Адрес базы, apiKey и адрес общего аккаунта берутся из сборки
 * (NEXT_PUBLIC_FIREBASE_*): они публичны по природе Firebase — доступ решает
 * правило `auth != null` и PIN, который знает только владелец телефона.
 * Те же три поля можно ввести вручную в Настройках, чтобы не пересобирать APK.
 *
 * localStorage хранит только три публичных строки. Пароля здесь нет никогда:
 * PIN уходит прямо в Firebase, а обратно возвращается refresh-token.
 */

const CONFIG_KEY = "elec.firebase.config.v1";

export interface CloudConfig {
  apiKey: string;
  dbUrl: string;
  email: string;
}

function clean(value: string | undefined): string {
  return (value ?? "").trim().replace(/\/+$/, "");
}

/** Значения из сборки. Пустые строки означают «облако не настроено». */
export const BUILTIN_CLOUD: CloudConfig = {
  apiKey: clean(process.env.NEXT_PUBLIC_FIREBASE_API_KEY),
  dbUrl: clean(process.env.NEXT_PUBLIC_FIREBASE_DB_URL),
  email: clean(process.env.NEXT_PUBLIC_FIREBASE_EMAIL),
};

function usable(config: Partial<CloudConfig> | null): CloudConfig | null {
  if (!config) return null;
  const apiKey = clean(config.apiKey);
  const dbUrl = clean(config.dbUrl);
  const email = clean(config.email);
  if (!apiKey || !dbUrl || !email) return null;
  return { apiKey, dbUrl, email };
}

export function loadCloudConfig(): CloudConfig | null {
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<CloudConfig> & { off?: boolean };
        // Явный отказ: пользователь отключил облако, вшитые значения не берём.
        if (parsed.off === true) return null;
        const stored = usable(parsed as CloudConfig);
        if (stored) return stored;
      }
    } catch {
      // повреждённая настройка — падаем на встроенную
    }
  }
  return usable(BUILTIN_CLOUD);
}

export function saveCloudConfig(config: CloudConfig | null): void {
  if (typeof window === "undefined") return;
  const stored = usable(config);
  if (!stored) {
    // Не удаляем ключ, а ставим отметку «выключено»: иначе вшитые при сборке
    // значения снова включили бы облако при следующем запуске.
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify({ off: true }));
    return;
  }
  window.localStorage.setItem(CONFIG_KEY, JSON.stringify(stored));
}
