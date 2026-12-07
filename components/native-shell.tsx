"use client";

import { useEffect } from "react";
import { isNativeShell } from "@/lib/client/runtime";

/**
 * Мост к Android-оболочке (Capacitor). В браузере компонент ничего не делает.
 *
 * 1. Строка состояния окрашивается в цвет текущей темы и переключает иконки
 *    на тёмные/светлые — интерфейс не выглядит «приложением с чужой полосой».
 * 2. Аппаратная кнопка «назад» ведёт по истории внутри приложения, а на корне
 *    закрывает его, вместо мгновенного выхода при первом нажатии.
 */
export function NativeShell() {
  useEffect(() => {
    if (!isNativeShell()) return;

    let disposed = false;
    let disconnect: (() => void) | null = null;

    void (async () => {
      const [{ StatusBar, Style }, { App }] = await Promise.all([
        import("@capacitor/status-bar"),
        import("@capacitor/app"),
      ]);
      if (disposed) return;

      const applyBar = async () => {
        const meta = document.querySelector('meta[name="theme-color"]');
        const scheme = document.documentElement.style.colorScheme;
        const dark = scheme === "dark";
        const color = meta?.getAttribute("content") ?? (dark ? "#080d1a" : "#f3f5fb");
        try {
          await StatusBar.setBackgroundColor({ color });
          await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light });
        } catch {
          // Плагин недоступен на этой прошивке — тема всё равно применена в CSS.
        }
      };

      await applyBar();

      // Тема меняется атрибутом data-theme на <html>, мета-тег — следом за ней.
      const observer = new MutationObserver(() => {
        void applyBar();
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-theme", "style"],
      });
      observer.observe(document.head, {
        subtree: true,
        attributes: true,
        attributeFilter: ["content"],
      });
      disconnect = () => observer.disconnect();

      const backListener = await App.addListener("backButton", ({ canGoBack }) => {
        if (canGoBack) {
          window.history.back();
          return;
        }
        void App.exitApp();
      });

      if (disposed) {
        void backListener.remove();
        return;
      }
      const removeBack = () => void backListener.remove();
      const previous = disconnect;
      disconnect = () => {
        previous?.();
        removeBack();
      };
    })();

    return () => {
      disposed = true;
      disconnect?.();
    };
  }, []);

  return null;
}
