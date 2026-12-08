import { Queue, Worker } from "bullmq";
import Redis from "ioredis";
import { localToday } from "./domain.js";

const warn = (part, error) => console.warn(`${part}: ${error.code ?? error.name}`);
const queueName = "sweety-reminders";
const scheduleId = "daily-reading-check";

export function createReportCache(url) {
  const client = new Redis(url, {
    connectTimeout: 1000, commandTimeout: 150, enableOfflineQueue: false, maxRetriesPerRequest: 0,
  });
  client.on("error", () => {}); // Reports fall back to PostgreSQL if Redis is unavailable.
  return {
    async get(key) {
      if (client.status !== "ready") return null;
      try {
        const value = JSON.parse(await client.get(key));
        return value?.reports?.daily && value.reports.monthToDate && value.reports.previousMonth
          && Array.isArray(value.trend) ? value : null;
      } catch {
        return null;
      }
    },
    async set(key, value) {
      if (client.status !== "ready") return;
      try { await client.set(key, JSON.stringify(value), "EX", 120); } catch { /* Cache is optional. */ }
    },
    close() { client.disconnect(); },
  };
}

export async function logMissingReadings(db, readingDate) {
  const result = await db.query(
    `INSERT INTO reading_reminder(patient_id, reading_date, reading_count)
     SELECT p.id, $1::date, count(r.id)::smallint
     FROM app_user p LEFT JOIN reading r ON r.user_id=p.id AND r.reading_date=$1::date
     WHERE p.role='patient'
     GROUP BY p.id HAVING count(r.id) < 4
     ON CONFLICT (patient_id, reading_date) DO NOTHING`,
    [readingDate],
  );
  return result.rowCount;
}

export function previousLocalDay(timeZone, scheduledAt) {
  const today = localToday(timeZone, scheduledAt);
  const midnight = new Date(today + "T00:00:00Z");
  midnight.setUTCDate(midnight.getUTCDate() - 1);
  return midnight.toISOString().slice(0, 10);
}

export function startReminderJobs({ url, db, timeZone, pattern = "5 0 * * *" }) {
  const redis = new Redis(url, { connectTimeout: 2000, maxRetriesPerRequest: null });
  redis.on("error", () => {});
  const queue = new Queue(queueName, { connection: redis });
  const worker = new Worker(queueName, async (job) => {
    const scheduledAt = new Date(job.opts.prevMillis ?? job.timestamp);
    const day = previousLocalDay(timeZone, scheduledAt);
    return { date: day, logged: await logMissingReadings(db, day) };
  }, { connection: redis });
  queue.on("error", (error) => warn("Reminder scheduler", error));
  worker.on("error", (error) => warn("Reminder worker", error));
  worker.on("failed", (_job, error) => warn("Reminder job failed", error));
  let closed = false;
  let timer;
  let registration;
  function register() {
    registration = queue.upsertJobScheduler(scheduleId, { pattern, tz: timeZone }, {
      name: "log-incomplete-reading-days",
      opts: { attempts: 3, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: 20, removeOnFail: 50 },
    }).catch((error) => {
      if (closed) return;
      warn("Cannot register reminders", error);
      timer = setTimeout(register, 5000);
      timer.unref();
    });
  }
  register();
  return {
    get ready() { return registration; },
    async close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      await Promise.allSettled([worker.close(), queue.close()]);
      redis.disconnect();
    },
  };
}
