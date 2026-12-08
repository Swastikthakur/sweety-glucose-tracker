import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import bcrypt from "bcryptjs";
import pg from "pg";
import { credentials, localToday, reportRanges } from "./domain.js";

const command = process.argv[2];
if (!["migrate", "seed"].includes(command) || !process.env.DATABASE_URL) {
  throw new Error("Use migrate or seed and set DATABASE_URL first.");
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
await db.connect();
try {
  if (command === "migrate") {
    await db.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
    console.log("Sweety schema is ready.");
  } else {
    const { name, email, password } = credentials({
      name: "Demo User", email: "demo@example.test", password: process.env.DEMO_PASSWORD,
    }, true);
    const now = localToday(process.env.APP_TIME_ZONE ?? "Asia/Kolkata");
    const prior = reportRanges(now, now).previousMonth.end;
    await db.query("BEGIN");
    try {
      const result = await db.query(
        "INSERT INTO app_user(id,name,email,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING RETURNING id",
        [randomUUID(), name, email, await bcrypt.hash(password, 12)],
      );
      const patientId = result.rows[0]?.id;
      if (patientId) {
        for (const [date, slot, value] of [[now,1,92], [now,2,124], [now,4,113], [prior,1,104], [prior,3,135]]) {
          await db.query("INSERT INTO reading(id,user_id,reading_date,slot,value_mg_dl) VALUES($1,$2,$3,$4,$5)",
            [randomUUID(), patientId, date, slot, value]);
        }
      }
      if (process.argv.includes("--doctor-demo")) {
        if (!patientId) throw new Error("Use a fresh demo database for --doctor-demo.");
        const doctor = await db.query(
          "INSERT INTO app_user(id,name,email,password_hash,role) VALUES($1,$2,$3,$4,'doctor') RETURNING id",
          [randomUUID(), "Demo Doctor", "doctor@example.test", await bcrypt.hash(password, 12)],
        );
        await db.query("INSERT INTO doctor_patient(doctor_id,patient_id) VALUES($1,$2)",
          [doctor.rows[0].id, patientId]);
      }
      await db.query("COMMIT");
      console.log(patientId ? "Created the demo account and five synthetic readings."
        : "Demo user already exists. Nothing was changed.");
    } catch (err) {
      await db.query("ROLLBACK");
      throw err;
    }
  }
} finally {
  await db.end();
}
