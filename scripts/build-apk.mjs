#!/usr/bin/env node
/**
 * Сборка веб-части APK: статический экспорт Next.js + перенос в android/.
 *
 * Почему не просто `next build`: серверные /api/* не существуют в статическом
 * экспорте, Next падает на `dynamic = "force-dynamic"`. Поэтому на время сборки
 * папка app/api временно убирается из дерева роутов и возвращается обратно
 * (в finally — даже если сборка упала).
 *
 * Облако: адрес Firebase-базы, apiKey и аккаунт берутся из .env.local и
 * вшиваются в бандл как NEXT_PUBLIC_FIREBASE_* — APK ходит в базу напрямую по
 * REST, без серверных роутов и без SDK. Пароля в бандле нет: это PIN, его
 * вводит человек. Конфигурацию можно не вшивать (APK_CLOUD=off) — тогда те же
 * три поля вводятся на устройстве в Настройках.
 *
 * Дальше APK собирается Gradle: android/gradlew assembleRelease.
 */
import { spawnSync } from "node:child_process";
import { existsSync, copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const apiDir = path.join(root, "app", "api");
const stashDir = path.join(root, ".apk-build", "api");

/** Пары KEY=VALUE из .env.local — только для вшивания облака в APK. */
function readLocalEnv() {
  const file = path.join(root, ".env.local");
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const i = line.indexOf("=");
        return [
          line.slice(0, i).trim(),
          line.slice(i + 1).trim().replace(/^["']|["']$/g, ""),
        ];
      }),
  );
}

function run(command, args, env) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, ...env },
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} завершился с кодом ${result.status}`);
  }
}

const localEnv = readLocalEnv();
const embedCloud = localEnv.APK_CLOUD !== "off";
const cloud = {
  NEXT_PUBLIC_FIREBASE_API_KEY: embedCloud ? (localEnv.FIREBASE_API_KEY ?? "") : "",
  NEXT_PUBLIC_FIREBASE_DB_URL: embedCloud ? (localEnv.FIREBASE_DB_URL ?? "") : "",
  NEXT_PUBLIC_FIREBASE_EMAIL: embedCloud ? (localEnv.FIREBASE_EMAIL ?? "") : "",
};

if (!cloud.NEXT_PUBLIC_FIREBASE_DB_URL || !cloud.NEXT_PUBLIC_FIREBASE_API_KEY || !cloud.NEXT_PUBLIC_FIREBASE_EMAIL) {
  console.log(
    "[apk] облако не вшито — APK соберётся локальным," +
      " адрес базы, ключ и аккаунт можно будет ввести в Настройках",
  );
} else {
  console.log(
    `[apk] облако вшито: ${cloud.NEXT_PUBLIC_FIREBASE_DB_URL} (${cloud.NEXT_PUBLIC_FIREBASE_EMAIL}).` +
      " Это публичные значения; без них в сборке — APK_CLOUD=off в .env.local",
  );
}

const env = {
  BUILD_TARGET: "apk",
  NEXT_PUBLIC_APP_TARGET: "apk",
  ...cloud,
  NODE_ENV: "production",
};

let stashed = false;

try {
  // Свежий кэш: .next/dev/types ссылается на роуты app/api, которых в этой сборке нет.
  rmSync(path.join(root, ".next"), { recursive: true, force: true });
  if (existsSync(apiDir)) {
    mkdirSync(path.dirname(stashDir), { recursive: true });
    rmSync(stashDir, { recursive: true, force: true });
    renameSync(apiDir, stashDir);
    stashed = true;
  }

  console.log("[apk] next build (static export)…");
  run("npx", ["next", "build"], env);
} finally {
  if (stashed) {
    renameSync(stashDir, apiDir);
    console.log("[apk] app/api восстановлен");
  }
}

if (!existsSync(path.join(root, "out", "index.html"))) {
  throw new Error("Статический экспорт не создал out/index.html");
}

/**
 * Next с `trailingSlash` складывает payload вложенного сегмента в каталог
 * (gas/__next.gas/__PAGE__.txt), а клиент запрашивает плоское имя
 * (gas/__next.gas.__PAGE__.txt). На статическом хостинге это 404, и каждый
 * переход превращается в полную перезагрузку. Дублируем файлы под именем,
 * которое ждёт клиент — переходы остаются мгновенными.
 */
function flattenRscPayloads(dir) {
  let copied = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    const page = path.join(full, "__PAGE__.txt");
    if (entry.name.startsWith("__next.") && existsSync(page)) {
      copyFileSync(page, path.join(dir, `${entry.name}.__PAGE__.txt`));
      copied += 1;
    }
    copied += flattenRscPayloads(full);
  }
  return copied;
}

const flattened = flattenRscPayloads(path.join(root, "out"));
console.log(`[apk] payload-файлов продублировано: ${flattened}`);

if (!existsSync(path.join(root, "android", "app"))) {
  console.log("[apk] android/ ещё не создан — выполните `npx cap add android` один раз");
} else {
  console.log("[apk] cap sync android…");
  run("npx", ["cap", "sync", "android"], env);
}

// Android нужен путь к SDK, если его нет в переменных окружения.
const localProperties = path.join(root, "android", "local.properties");
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
if (sdk && existsSync(path.join(root, "android")) && !existsSync(localProperties)) {
  writeFileSync(localProperties, `sdk.dir=${sdk.replace(/\\/g, "/")}\n`, "utf8");
  console.log(`[apk] android/local.properties → ${sdk}`);
}

console.log("[apk] готово: out/ обновлён, android/ синхронизирован");

if (process.argv.includes("--assemble")) {
  const gradle = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
  console.log("[apk] gradle assembleRelease…");
  spawnSync(gradle, ["assembleRelease"], {
    cwd: path.join(root, "android"),
    stdio: "inherit",
    shell: process.platform === "win32",
    env: process.env,
  });
  const apk = path.join(root, "android", "app", "build", "outputs", "apk", "release");
  console.log(`[apk] APK: ${apk}`);
}
