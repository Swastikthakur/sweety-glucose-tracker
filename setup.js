import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import bcrypt from "bcryptjs";
import pg from "pg";
import { credentials, localToday, reportRanges } from "./domain.js";

const command = process.argv[2];
const withDoctor = process.argv.includes("--doctor-demo");
const demoPassword = process.env.DEMO_PASSWORD;
if (!["migrate", "seed"].includes(command) || !process.env.DATABASE_URL) {
  throw new Error("Use migrate or seed and set DATABASE_URL first.");
}
if (command === "seed" && !demoPassword) {
  throw new Error("Set DEMO_PASSWORD before seeding. Use a password for this local demo only.");
}

function daysBefore(date, days) {
  const day = new Date(date + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() - days);
  return day.toISOString().slice(0, 10);
}

function demoReadings(today, includeHistory) {
  const { previousMonth, monthToDate } = reportRanges(today, today);
  const rows = [[today, 1, 92], [today, 2, 124], [today, 4, 113],
    [previousMonth.end, 1, 104], [previousMonth.end, 3, 135]];
  if (includeHistory) {
    [4, 8, 12, 16, 20, 24].forEach((offset, i) => {
      const date = daysBefore(previousMonth.end, offset);
      rows.push([date, 1, 98 - i], [date, 3, 134 + i * 3]);
    });
    [1, 2, 4, 6].forEach((offset, i) => {
      const date = daysBefore(today, offset);
      if (date >= monthToDate.start) rows.push([date, 1, 96 + i * 2], [date, 2, 122 + i * 4]);
    });
  }
  return rows;
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
await db.connect();
try {
  if (command === "migrate") {
    await db.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
    console.log("Sweety schema is ready.");
  } else {
    const { name, email, password } = credentials({
      name: "Demo User", email: "demo@example.test", password: demoPassword,
    }, true);
    const now = localToday(process.env.APP_TIME_ZONE ?? "Asia/Kolkata");
    const readings = demoReadings(now, withDoctor);
    await db.query("BEGIN");
    try {
      const result = await db.query(
        "INSERT INTO app_user(id,name,email,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING id",
        [randomUUID(), name, email, await bcrypt.hash(password, 12)],
      );
      const patientId = result.rows[0]?.id;
      if (patientId) {
        for (const [date, slot, value] of readings) {
          await db.query("INSERT INTO reading(id,user_id,reading_date,slot,value_mg_dl) VALUES($1,$2,$3,$4,$5)",
            [randomUUID(), patientId, date, slot, value]);
        }
      }
      if (withDoctor) {
        if (!patientId) throw new Error("Use a fresh demo database for --doctor-demo.");
        const doctor = await db.query(
          "INSERT INTO app_user(id,name,email,password_hash,role) VALUES($1,$2,$3,$4,'doctor') RETURNING id",
          [randomUUID(), "Demo Doctor", "doctor@example.test", await bcrypt.hash(password, 12)],
        );
        await db.query("INSERT INTO doctor_patient(doctor_id,patient_id) VALUES($1,$2)",
          [doctor.rows[0].id, patientId]);
      }
      await db.query("COMMIT");
      console.log(patientId ? `Created the demo account and ${readings.length} synthetic readings.`
        : "Demo user already exists. Nothing was changed.");
    } catch (err) {
      await db.query("ROLLBACK");
      throw err;
    }
  }
} finally {
  await db.end();
}
