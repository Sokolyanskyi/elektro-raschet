import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Оболочка APK. Содержимое — статический экспорт Next.js из ./out
 * (собирается командой `npm run build:apk`).
 *
 * appId/appName попадают в android/app/build.gradle и res/values/strings.xml;
 * после `npx cap sync` их можно править прямо там.
 */
const config: CapacitorConfig = {
  appId: "com.elektro.raschet",
  appName: "Электроэнергия",
  webDir: "out",
  android: {
    // Тёмный фон окна: без белой вспышки между запуском и первым кадром.
    backgroundColor: "#080d1a",
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      backgroundColor: "#080d1a",
      style: "DARK",
    },
  },
};

export default config;
