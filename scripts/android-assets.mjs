#!/usr/bin/env node
/**
 * Иконки и заставка Android из public/icon.svg — один источник правды с PWA.
 *
 * Генерирует в android/app/src/main/res:
 *   mipmap-<density>/ic_launcher.png            обычная иконка (48…192 px)
 *   mipmap-<density>/ic_launcher_round.png      круглая иконка
 *   mipmap-<density>/ic_launcher_foreground.png слой адаптивной иконки (молния на прозрачном)
 *   drawable.../splash.png                      тёмная заставка с иконкой
 *
 * Запуск: node scripts/android-assets.mjs (после `npx cap add android`).
 */
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const root = path.resolve(import.meta.dirname, "..");
const res = path.join(root, "android", "app", "src", "main", "res");
const iconSvg = readFileSync(path.join(root, "public", "icon.svg"), "utf8");

const defs = /<defs>([\s\S]*?)<\/defs>/.exec(iconSvg)?.[1];
const boltPath = /<path\s+d="([^"]+)"\s+fill="url\(#bolt\)"/.exec(iconSvg)?.[1];
const bgRect = /<rect width="512" height="512" rx="112"/.test(iconSvg);
if (!defs || !boltPath || !bgRect) {
  throw new Error("public/icon.svg изменился: не найдены defs, молния или фон");
}

const wrap = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><defs>${defs}</defs>${body}</svg>`;

// Круглый вариант: тот же градиент, но фон — окружность.
const squareSvg = wrap(
  `<rect width="512" height="512" fill="url(#bg)"/><path d="${boltPath}" fill="url(#bolt)"/>`,
);
const roundSvg = wrap(
  `<circle cx="256" cy="256" r="256" fill="url(#bg)"/><path d="${boltPath}" fill="url(#bolt)"/>`,
);
// Адаптивная иконка: только молния по центру безопасной зоны.
const foregroundSvg = wrap(
  `<g transform="translate(256 256) scale(0.52) translate(-256 -256)"><path d="${boltPath}" fill="url(#bolt)"/></g>`,
);

const png = (svg, size) =>
  sharp(Buffer.from(svg)).resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();

const MIPMAPS = [
  ["mdpi", 48, 108],
  ["hdpi", 72, 162],
  ["xhdpi", 96, 216],
  ["xxhdpi", 144, 324],
  ["xxxhdpi", 192, 432],
];

let written = 0;
for (const [density, iconSize, fgSize] of MIPMAPS) {
  const dir = path.join(res, `mipmap-${density}`);
  if (!existsSync(dir)) continue;
  writeFileSync(path.join(dir, "ic_launcher.png"), await png(squareSvg, iconSize));
  writeFileSync(path.join(dir, "ic_launcher_round.png"), await png(roundSvg, iconSize));
  writeFileSync(path.join(dir, "ic_launcher_foreground.png"), await png(foregroundSvg, fgSize));
  written += 3;
}

// Заставка: цвет фона приложения + иконка в центре, размеры как в шаблоне Capacitor.
const SPLASH_BG = "#080d1a";
for (const file of [
  "drawable/splash.png",
  "drawable-land-mdpi/splash.png",
  "drawable-land-hdpi/splash.png",
  "drawable-land-xhdpi/splash.png",
  "drawable-land-xxhdpi/splash.png",
  "drawable-land-xxxhdpi/splash.png",
  "drawable-port-mdpi/splash.png",
  "drawable-port-hdpi/splash.png",
  "drawable-port-xhdpi/splash.png",
  "drawable-port-xxhdpi/splash.png",
  "drawable-port-xxxhdpi/splash.png",
]) {
  const target = path.join(res, file);
  if (!existsSync(target)) continue;
  const meta = await sharp(target).metadata();
  const width = meta.width ?? 480;
  const height = meta.height ?? 320;
  const size = Math.round(Math.min(width, height) * 0.28);
  const radius = Math.round(size * 0.22);
  const masked = await sharp(Buffer.from(squareSvg))
    .resize(size, size)
    .composite([
      {
        input: Buffer.from(
          `<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" fill="#fff"/></svg>`,
        ),
        blend: "dest-in",
      },
    ])
    .png()
    .toBuffer();

  writeFileSync(
    target,
    await sharp({ create: { width, height, channels: 4, background: SPLASH_BG } })
      .composite([{ input: masked, gravity: "center" }])
      .png()
      .toBuffer(),
  );
  written += 1;
}

// Фон адаптивной иконки — тот же градиент, что в PWA-иконке.
writeFileSync(
  path.join(res, "drawable", "ic_launcher_background.xml"),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient android:type="linear" android:angle="315" android:startColor="#1E1B4B" android:endColor="#4F46E5" />
</shape>
`,
);
for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
  const file = path.join(res, "mipmap-anydpi-v26", name);
  if (!existsSync(file)) continue;
  writeFileSync(
    file,
    `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`,
  );
}
// Векторный foreground из шаблона больше не используется.
rmSync(path.join(res, "drawable-v24", "ic_launcher_foreground.xml"), { force: true });
rmSync(path.join(res, "values", "ic_launcher_background.xml"), { force: true });

console.log(`[assets] обновлено файлов: ${written}`);
