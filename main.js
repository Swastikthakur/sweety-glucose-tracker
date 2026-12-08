import { fileURLToPath } from "node:url";
import pg from "pg";
import { createApp } from "./app.js";
import { createReportCache, startReminderJobs } from "./runtime.js";
import { localToday } from "./domain.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Copy .env.example to .env and set DATABASE_URL.");
const jwtSecret = process.env.JWT_SECRET;
if (Buffer.byteLength(jwtSecret ?? "", "utf8") < 32) {
  throw new Error("Set JWT_SECRET to a random secret of at least 32 bytes.");
}
const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT.");
const timeZone = process.env.APP_TIME_ZONE ?? "Asia/Kolkata";
localToday(timeZone);
const db = new pg.Pool({ connectionString: url, max: 8, connectionTimeoutMillis: 5000, statement_timeout: 5000 });
db.on("error", (error) => console.error("Idle PostgreSQL connection failed", error.code ?? error.name));
const redisUrl = process.env.REDIS_URL;
let cache;
let reminders;
let shuttingDown = false;
async function closeServices() {
  if (shuttingDown) return;
  shuttingDown = true;
  cache?.close();
  if (reminders) {
    const timeout = setTimeout(() => process.exit(1), 8000);
    timeout.unref();
    try { await reminders.close(); } finally { clearTimeout(timeout); }
  }
  await db.end();
}
try {
  await db.query("SELECT 1 FROM app_user LIMIT 1");
  if (redisUrl) cache = createReportCache(redisUrl);
  const app = await createApp({ db, jwtSecret, timeZone, reportCache: cache,
    secureCookie: process.env.COOKIE_SECURE === "true",
    trustedProxies: process.env.TRUSTED_PROXIES,
    staticDir: fileURLToPath(new URL("./dist", import.meta.url)),
  });
  const host = process.env.HOST ?? "127.0.0.1";
  const server = app.listen(port, host, () => {
    console.log(`Sweety listening on ${host}:${port}`);
    if (redisUrl && process.env.ENABLE_REMINDERS === "true") {
      reminders = startReminderJobs({ url: redisUrl, db, timeZone });
    }
  });
  server.once("error", async (error) => {
    console.error("Cannot bind HTTP listener", error.code ?? error.name);
    await closeServices();
    process.exitCode = 1;
  });
  const close = () => server.close(() => { void closeServices(); });
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
} catch (err) {
  console.error("Sweety failed to start. Check DATABASE_URL and run npm run db:migrate.", err.code ?? err.name);
  await closeServices();
  process.exitCode = 1;
}
