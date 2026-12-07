#!/usr/bin/env node
/**
 * Перенос истории из старой Upstash-базы в Firebase Realtime Database.
 *
 *   node scripts/migrate-to-firebase.mjs           # показать, что будет перенесено
 *   node scripts/migrate-to-firebase.mjs --apply   # записать в Firebase
 *
 * Источник: KV_REST_API_URL / KV_REST_API_TOKEN из .env.local (ключи elec:ids,
 * elec:rec:<id>). Приёмник: FIREBASE_DB_URL / FIREBASE_API_KEY / FIREBASE_EMAIL /
 * FIREBASE_PASSWORD. Запись идёт через PATCH, то есть существующие записи
 * обновляются, чужие не затираются.
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

function readEnv() {
  const file = path.join(root, ".env.local");
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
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

const env = readEnv();
const apply = process.argv.includes("--apply");

const kvUrl = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
const kvToken = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
const dbUrl = (env.FIREBASE_DB_URL ?? env.NEXT_PUBLIC_FIREBASE_DB_URL ?? "").replace(/\/+$/, "");
const apiKey = env.FIREBASE_API_KEY ?? env.NEXT_PUBLIC_FIREBASE_API_KEY;
const email = env.FIREBASE_EMAIL;
const password = env.FIREBASE_PASSWORD;

for (const [name, value] of Object.entries({
  KV_REST_API_URL: kvUrl,
  KV_REST_API_TOKEN: kvToken,
  FIREBASE_DB_URL: dbUrl,
  FIREBASE_API_KEY: apiKey,
  FIREBASE_EMAIL: email,
  FIREBASE_PASSWORD: password,
})) {
  if (!value) {
    console.error(`не хватает ${name} в .env.local`);
    process.exit(1);
  }
}

async function kv(command) {
  const r = await fetch(kvUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${kvToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  const payload = await r.json();
  if (payload.error) throw new Error(`Upstash: ${payload.error}`);
  return payload.result;
}

async function signIn() {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const body = await r.json();
  if (!r.ok) throw new Error(`вход: ${body.error?.message ?? r.status}`);
  return body.idToken;
}

const ids = await kv(["SMEMBERS", "elec:ids"]);
const values = ids.length ? await kv(["MGET", ...ids.map((id) => `elec:rec:${id}`)]) : [];

const records = {};
let broken = 0;
for (const raw of values) {
  if (!raw) continue;
  try {
    const record = JSON.parse(raw);
    if (!record?.id) throw new Error("no id");
    records[record.id] = record;
  } catch {
    broken += 1;
  }
}

console.log(`Upstash: ${ids.length} id, разобрано записей: ${Object.keys(records).length}, битых: ${broken}`);

const token = await signIn();

const existing = await fetch(`${dbUrl}/records.json?auth=${encodeURIComponent(token)}`).then((r) => r.json());
const existingCount = existing ? Object.keys(existing).length : 0;
console.log(`Firebase: сейчас записей ${existingCount}`);

if (!apply) {
  console.log("пробный прогон. Записать: node scripts/migrate-to-firebase.mjs --apply");
  process.exit(0);
}

const r = await fetch(`${dbUrl}/records.json?auth=${encodeURIComponent(token)}`, {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(records),
});
if (!r.ok) {
  console.error("ошибка записи:", r.status, (await r.text()).slice(0, 300));
  process.exit(1);
}

const after = await fetch(`${dbUrl}/records.json?auth=${encodeURIComponent(token)}`).then((r) => r.json());
console.log(`готово. В Firebase теперь ${after ? Object.keys(after).length : 0} записей`);
