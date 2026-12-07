/**
 * Где запущено приложение.
 *
 * EMBEDDED_APP — сборка под APK (BUILD_TARGET=apk + Capacitor). В ней нет
 * серверного API: расчёты живут в localStorage устройства, поэтому клиент сразу
 * выбирает локальный режим и не ждёт /api/status.
 *
 * isNativeShell() — проверка в рантайме: внутри WebView нативные плагины есть,
 * в браузере вызовы просто не делаются.
 */

export const EMBEDDED_APP = process.env.NEXT_PUBLIC_APP_TARGET === "apk";

interface CapacitorBridge {
  isNativePlatform?: () => boolean;
}

export function isNativeShell(): boolean {
  if (typeof window === "undefined") return false;
  const bridge = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
  return bridge?.isNativePlatform?.() === true;
}
