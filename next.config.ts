import type { NextConfig } from "next";

/**
 * BUILD_TARGET=apk — сборка статического бандла для Android-приложения (Capacitor).
 * В этом режиме API-роуты не собираются, приложение работает полностью на localStorage,
 * а результат `next build` складывается в ./out и упаковывается в APK.
 */
const isApkBuild = process.env.BUILD_TARGET === "apk";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Next 16 создаёт AGENTS.md для ИИ-агентов — в этом проекте он не нужен.
  agentRules: false,
  ...(isApkBuild
    ? {
        output: "export" as const,
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {}),
  // Статический экспорт не умеет отдавать заголовки — они остаются только у серверной сборки.
  ...(isApkBuild
    ? {}
    : {
        async headers() {
          return [
            {
              source: "/(.*)",
              headers: [
                { key: "X-Content-Type-Options", value: "nosniff" },
                { key: "X-Frame-Options", value: "DENY" },
                { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
                {
                  key: "Permissions-Policy",
                  value: "camera=(), microphone=(), geolocation=()",
                },
              ],
            },
          ];
        },
      }),
};

export default nextConfig;
