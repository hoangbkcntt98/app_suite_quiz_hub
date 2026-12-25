/* eslint-disable @typescript-eslint/no-require-imports */
const { mkdirSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { Pool } = require("pg");
const webpush = require("web-push");

const intervalMs = 30_000;
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY?.trim();
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY?.trim();
const vapidSubject = process.env.VAPID_SUBJECT?.trim() || "mailto:admin@example.com";
let pg;
let sqlite;

if (vapidPublicKey && vapidPrivateKey) {
  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
} else {
  console.warn("Quiz Hub study worker: VAPID keys are missing; reminders will be checked but no push is sent.");
}

function tables() {
  const source = process.env.DATABASE_URL?.trim();
  if (!source) return { topics: "topics", schedules: "study_schedules", subscriptions: "push_subscriptions", postgres: false };
  const url = new URL(source);
  const schema = url.searchParams.get("schema") || "public";
  if (!/^[a-zA-Z_][a-zA-Z0-9_-]{0,62}$/u.test(schema)) throw new Error("DATABASE_URL schema is invalid.");
  return {
    topics: `"${schema}".quiz_hub_topics`,
    schedules: `"${schema}".quiz_hub_study_schedules`,
    subscriptions: `"${schema}".quiz_hub_push_subscriptions`,
    postgres: true,
    connection: (() => { url.searchParams.delete("schema"); return url.toString(); })(),
  };
}

const store = tables();
if (store.postgres) pg = new Pool({ connectionString: store.connection, max: 2, connectionTimeoutMillis: 4000 });

function sqliteDb() {
  if (sqlite) return sqlite;
  const path = process.env.QUIZ_HUB_DB_PATH || join(process.cwd(), "data", "quiz-hub.sqlite");
  mkdirSync(dirname(path), { recursive: true });
  sqlite = new DatabaseSync(path);
  sqlite.exec("PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
  return sqlite;
}

async function rows(sql, values = []) {
  if (store.postgres) {
    let index = 0;
    return (await pg.query(sql.replace(/\?/gu, () => `$${++index}`), values)).rows;
  }
  return sqliteDb().prepare(sql).all(...values);
}

async function run(sql, values = []) {
  if (store.postgres) {
    let index = 0;
    return pg.query(sql.replace(/\?/gu, () => `$${++index}`), values);
  }
  return sqliteDb().prepare(sql).run(...values);
}

function localParts(region, now) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: region, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const part = (type) => parts.find((item) => item.type === type)?.value || "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(part("weekday"));
  return { date: `${part("year")}-${part("month")}-${part("day")}`, weekday, hour: Number(part("hour")), minute: Number(part("minute")) };
}

function due(schedule, now) {
  let local;
  try {
    local = localParts(schedule.region, now);
  } catch {
    console.warn(`Quiz Hub study worker: invalid region for schedule ${schedule.id}: ${schedule.region}`);
    return null;
  }
  if (local.hour !== Number(schedule.hour) || local.minute !== Number(schedule.minute)) return null;
  if (schedule.frequency === "weekdays" && (local.weekday === 0 || local.weekday === 6)) return null;
  if (schedule.frequency === "weekly" && local.weekday !== Number(schedule.weekday)) return null;
  return `${local.date}:${String(schedule.hour).padStart(2, "0")}:${String(schedule.minute).padStart(2, "0")}`;
}

async function notify(schedule) {
  const key = due(schedule, new Date());
  if (!key || schedule.last_notification_key === key) return;
  const subscriptions = await rows(`SELECT endpoint, subscription FROM ${store.subscriptions} WHERE owner = ? AND enabled = 1`, [schedule.owner]);
  const payload = JSON.stringify({
    title: `Time to study ${schedule.topic}`,
    body: `Your ${schedule.frequency === "weekly" ? "weekly" : "scheduled"} Quiz Hub session is ready.`,
    url: `${process.env.NEXT_PUBLIC_QUIZ_HUB_BASE_PATH || ""}/`,
  });
  if (vapidPublicKey && vapidPrivateKey) {
    for (const row of subscriptions) {
      try {
        await webpush.sendNotification(JSON.parse(row.subscription), payload);
      } catch (error) {
        const status = error && typeof error === "object" ? error.statusCode : undefined;
        if (status === 404 || status === 410) await run(`DELETE FROM ${store.subscriptions} WHERE endpoint = ?`, [row.endpoint]);
        else console.warn(`Quiz Hub study worker: push failed for schedule ${schedule.id}`, error);
      }
    }
  }
  // A time slot is sent once even if this browser has no active subscription left.
  await run(`UPDATE ${store.schedules} SET last_notification_key = ? WHERE id = ?`, [key, schedule.id]);
}

async function tick() {
  const schedules = await rows(`SELECT s.id, s.owner, s.frequency, s.weekday, s.hour, s.minute, s.region, s.last_notification_key,
      t.name AS topic FROM ${store.schedules} s JOIN ${store.topics} t
      ON t.id = s.topic_id WHERE s.enabled = 1 AND s.notifications_enabled = 1`);
  await Promise.all(schedules.map((schedule) => notify(schedule)));
}

async function start() {
  try {
    await tick();
    console.log("Quiz Hub study worker: running.");
  } catch (error) {
    console.error("Quiz Hub study worker: initial check failed.", error);
  }
  setInterval(() => void tick().catch((error) => console.error("Quiz Hub study worker: check failed.", error)), intervalMs);
}

void start();
