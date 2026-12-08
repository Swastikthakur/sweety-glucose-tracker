import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import pg from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { createReportCache, logMissingReadings, previousLocalDay, startReminderJobs } from "./runtime.js";
import { createApp } from "./app.js";

const connectionString = process.env.TEST_DATABASE_URL;
if (!connectionString) throw new Error("Set TEST_DATABASE_URL to a dedicated PostgreSQL test database.");

const schema = "sweety_test_" + randomBytes(8).toString("hex");
const clock = new Date("2024-03-05T08:00:00Z");
const password = "synthetic-test-pass-52";
let time = clock;
let admin;
let db;
let schemaCreated = false;
let server;
let staticDir;
let base;
let owner;
let other;
const cachedReports = new Map();
let cacheHits = 0;
const reportCache = {
  async get(key) {
    if (cachedReports.has(key)) cacheHits++;
    return cachedReports.get(key);
  },
  async set(key, value) { cachedReports.set(key, value); },
};
const account = (label) => ({ name: label, email: label.toLowerCase() + "@example.test", password });
const reading = (slot, value = 100, date = "2024-03-05") => ({ date, slot, value });

async function request(path, { method = "GET", data, cookie, origin = base, forwarded } = {}) {
  const headers = cookie ? { Cookie: cookie } : {};
  if (forwarded) headers["X-Forwarded-For"] = forwarded;
  if (method !== "GET") Object.assign(headers, { "Content-Type": "application/json", "X-Sweety-Request": "1" });
  const res = await fetch(origin + "/api" + path, {
    method, headers, ...(method === "GET" ? {} : { body: JSON.stringify(data ?? {}) }),
  });
  const setCookie = res.headers.get("set-cookie");
  return {
    status: res.status, setCookie, cookie: setCookie?.split(";")[0], headers: res.headers,
    json: res.status === 204 ? null : await res.json(),
  };
}

function add(cookie, data) {
  return request("/readings", { method: "POST", cookie, data });
}

before(async () => {
  admin = new pg.Client({ connectionString, connectionTimeoutMillis: 5000 });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  schemaCreated = true;
  const testUrl = new URL(connectionString);
  // Discard caller-supplied connection options so all fixtures stay in this schema.
  testUrl.searchParams.set("options", "-c search_path=" + schema);
  db = new pg.Pool({ connectionString: testUrl.toString(), connectionTimeoutMillis: 5000 });
  await db.query(await readFile(new URL("./schema.sql", import.meta.url), "utf8"));
  staticDir = await mkdtemp(join(tmpdir(), "sweety-web-"));
  await writeFile(join(staticDir, "index.html"), "<!doctype html><title>Sweety</title>");
  const app = await createApp({ db, jwtSecret: randomBytes(32).toString("hex"), now: () => time, staticDir, reportCache });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "http://127.0.0.1:" + server.address().port;
  owner = await request("/auth/signup", { method: "POST", data: account("Owner") });
  other = await request("/auth/signup", { method: "POST", data: account("Other") });
  assert.equal(owner.status, 201);
  assert.equal(other.status, 201);
});

after(async () => {
  try {
    if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  } finally {
    try {
      await db?.end();
      if (schemaCreated) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await admin?.end();
      if (staticDir) await rm(staticDir, { recursive: true, force: true });
    }
  }
});

async function startIsolatedApp(t, options = {}) {
  const app = await createApp({ db, jwtSecret: randomBytes(32).toString("hex"), now: () => clock, ...options });
  const listener = app.listen(0, "127.0.0.1");
  await once(listener, "listening");
  t.after(() => new Promise((resolve, reject) => listener.close((err) => err ? reject(err) : resolve())));
  return "http://127.0.0.1:" + listener.address().port;
}

const loginAt = (origin, { label = "Owner", attempt = password, forwarded } = {}) => request("/auth/login", {
  method: "POST", data: { email: account(label).email, password: attempt }, origin, forwarded,
});

test("login limits count failures instead of successes, ignore spoofed IPs and expire", async (t) => {
  let current = clock;
  const origin = await startIsolatedApp(t, { now: () => current });
  for (let i = 0; i < 9; i++) assert.equal((await loginAt(origin)).status, 200);
  const attempts = await Promise.all(Array.from({ length: 9 }, (_, index) => loginAt(origin, {
    attempt: "incorrect", forwarded: "203.0.113." + (index + 1),
  })));
  assert.equal(attempts.filter(({ status }) => status === 401).length, 8);
  const blocked = attempts.find(({ status }) => status === 429);
  assert.equal(blocked.headers.get("Retry-After"), "900");
  assert.equal((await loginAt(origin, { label: "Other" })).status, 200);
  current = new Date(clock.getTime() + 15 * 60_000);
  assert.equal((await loginAt(origin)).status, 200);
});

test("explicit proxy configuration separates clients without trusting spoofed leftmost addresses", async (t) => {
  const origin = await startIsolatedApp(t, { trustedProxies: "127.0.0.1/32" });
  for (let i = 0; i < 8; i++) {
    assert.equal((await loginAt(origin, {
      attempt: "incorrect", forwarded: "198.51.100." + (i + 1) + ", 203.0.113.11",
    })).status, 401);
  }
  assert.equal((await loginAt(origin, { forwarded: "198.51.100.99, 203.0.113.11" })).status, 429);
  assert.equal((await loginAt(origin, { forwarded: "203.0.113.12" })).status, 200);
  await assert.rejects(() => createApp({ db, jwtSecret: "x".repeat(32), trustedProxies: "0.0.0.0/0" }), /explicit IP addresses or CIDR/);
});

test("signup has a separate bounded quota and cannot lock an existing account out", async (t) => {
  const origin = await startIsolatedApp(t);
  for (let i = 0; i < 12; i++) {
    const attempt = await request("/auth/signup", { origin, method: "POST", data: {} });
    assert.equal(attempt.status, 400);
  }
  assert.equal((await request("/auth/signup", { origin, method: "POST", data: {} })).status, 429);
  assert.equal((await loginAt(origin)).status, 200);
});

test("unexpected request failures produce a correlated redacted diagnostic", async (t) => {
  const errors = [];
  const origin = await startIsolatedApp(t, {
    db: { async query() {
      throw Object.assign(new Error("postgres://secret:password@example.test; private-email@example.test"), { code: "ECONNREFUSED" });
    } },
    logError: (details) => errors.push(details),
  });
  const result = await request("/auth/login?trace=secret-token", { origin, method: "POST", data: {
    email: "private-email@example.test", password: "never-log-this-password",
  } });
  assert.equal(result.status, 500);
  assert.deepEqual(result.json, { error: { code: "INTERNAL", message: "Something went wrong. Please try again." } });
  assert.equal(errors.length, 1);
  const [details] = errors;
  assert.match(details.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(result.headers.get("X-Request-Id"), details.requestId);
  assert.equal(details.method, "POST");
  assert.equal(details.route, "/api/auth/login");
  assert.equal(details.code, "ECONNREFUSED");
  assert.equal(details.message, "Upstream service refused the connection.");
  assert.ok(details.stack.some((frame) => /^app\.js:\d+:\d+$/.test(frame)));
  assert.doesNotMatch(JSON.stringify(details), /secret|password|example\.test|trace=/);
});

test("returns a 404 document for an unknown page without catching missing APIs or assets", async () => {
  const headers = { Accept: "text/html" };
  assert.equal((await fetch(base + "/", { headers })).status, 200);
  const missingPage = await fetch(base + "/unknown/sweety", { headers });
  assert.equal(missingPage.status, 404);
  assert.match(await missingPage.text(), /<title>Sweety<\/title>/);
  const missingApi = await fetch(base + "/api/unknown", { headers });
  assert.equal(missingApi.status, 404);
  assert.equal((await missingApi.json()).error.code, "NOT_FOUND");
  const missingAsset = await fetch(base + "/assets/unknown.js", { headers: { Accept: "application/javascript" } });
  assert.equal(missingAsset.status, 404);
  assert.doesNotMatch(await missingAsset.text(), /<title>Sweety<\/title>/);
});

test("allows only one reading per slot even when two requests arrive together", async () => {
  const results = await Promise.all([add(owner.cookie, reading(1)), add(owner.cookie, reading(1, 101))]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
  assert.equal(results.find(({ status }) => status === 409).json.error.code, "SLOT_TAKEN");
  const list = await request("/readings?date=2024-03-05", { cookie: owner.cookie });
  assert.equal(list.json.totalRecords, 1);
});

test("updates a reading in place, rejects a move onto an occupied slot, and deletes", async () => {
  const created = await add(owner.cookie, reading(2, 110, "2024-03-04"));
  assert.equal(created.status, 201);
  const row = created.json.reading;
  const occupied = await add(owner.cookie, reading(3, 140, row.date));
  assert.equal(occupied.status, 201);
  const path = "/readings/" + row.id;
  const updated = await request(path, { method: "PUT", cookie: owner.cookie, data: reading(2, 112, row.date) });
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.json.reading, { ...row, value: 112 });
  const conflict = await request(path, { method: "PUT", cookie: owner.cookie, data: reading(3, 130, row.date) });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.json.error.message, "You already have an After lunch reading for this date.");
  const deleted = await request(path, { method: "DELETE", cookie: owner.cookie });
  assert.equal(deleted.status, 204);
  const list = await request("/readings?date=" + row.date, { cookie: owner.cookie });
  assert.deepEqual(list.json.readings, [occupied.json.reading]);
});

test("reports a full day separately from a duplicate slot and still allows an in-place edit", async () => {
  const date = "2023-11-07";
  const rows = [];
  for (const slot of [1, 2, 3, 4]) {
    const created = await add(owner.cookie, reading(slot, 106, date));
    assert.equal(created.status, 201);
    rows.push(created.json.reading);
    if (slot === 1) {
      const duplicate = await add(owner.cookie, reading(slot, 107, date));
      assert.equal(duplicate.status, 409);
      assert.equal(duplicate.json.error.message, "You already have a Morning (fasting) reading for this date.");
    }
  }
  const full = await add(owner.cookie, reading(3, 115, date));
  assert.equal(full.status, 409);
  assert.deepEqual(full.json.error, { code: "DAY_FULL", field: "date", message: "You can add only 4 readings per day." });
  const updated = await request("/readings/" + rows[0].id, { method: "PUT", cookie: owner.cookie, data: reading(1, 118, date) });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.reading.value, 118);
  assert.equal((await add(other.cookie, reading(3, 113, date))).status, 201);
});

test("requires a session and limits each account to its own readings and reports", async () => {
  const date = "2024-02-10";
  const own = await add(owner.cookie, reading(1, 120, date));
  const theirs = await add(other.cookie, reading(1, 155, date));
  assert.equal(own.status, 201);
  assert.equal(theirs.status, 201);
  const path = "/readings/" + own.json.reading.id;
  assert.equal((await request("/readings")).status, 401);
  assert.equal((await request("/reports")).status, 401);
  assert.equal((await request(path, { cookie: other.cookie, method: "PUT", data: reading(1, 300, date) })).status, 404);
  assert.equal((await request(path, { cookie: other.cookie, method: "DELETE" })).status, 404);
  const report = await request("/reports?date=" + date, { cookie: other.cookie });
  assert.deepEqual(report.json.reports.daily.readings, [theirs.json.reading]);
  const list = await request("/readings?date=" + date, { cookie: owner.cookie });
  assert.deepEqual(list.json.readings, [own.json.reading]);
});

test("paginates in date and slot order and rejects invalid inputs", async () => {
  const date = "2024-03-03";
  assert.equal((await add(owner.cookie, reading(1, 115, date))).status, 201);
  const created = await add(owner.cookie, reading(4, 117, date));
  assert.equal(created.status, 201);
  const query = "/readings?date=" + date + "&limit=1&page=";
  const first = await request(query + "1", { cookie: owner.cookie });
  const second = await request(query + "2", { cookie: owner.cookie });
  assert.equal(first.json.totalPages, 2);
  assert.equal(first.json.readings[0].slot, 1);
  assert.deepEqual(second.json.readings, [created.json.reading]);
  assert.deepEqual((await request(query + "3", { cookie: owner.cookie })).json.readings, []);
  assert.equal((await request(query + "0", { cookie: owner.cookie })).status, 400);
  for (const data of [reading(5), reading(1, 100.25), reading(1, 100, "2024-03-06")]) {
    assert.equal((await add(owner.cookie, data)).status, 400);
  }
});

test("reports previous calendar month separately from month-to-date and trend", async () => {
  const newAccount = await request("/auth/signup", { method: "POST", data: account("Reporter") });
  assert.equal(newAccount.status, 201);
  const { cookie } = newAccount;
  for (const item of [
    reading(1, 165, "2024-01-31"), reading(1, 100, "2024-02-01"), reading(4, 120, "2024-02-29"),
    reading(1, 130, "2024-03-01"), reading(1, 110, "2024-03-05"),
  ]) assert.equal((await add(cookie, item)).status, 201);
  const { json: { reports, trend } } = await request("/reports?date=2024-03-05", { cookie });
  assert.deepEqual(reports.previousMonth, {
    start: "2024-02-01", end: "2024-02-29", highest: 120, lowest: 100, average: 110, count: 2,
  });
  assert.equal(reports.monthToDate.average, 120);
  assert.equal(reports.daily.average, 110);
  assert.deepEqual(trend, [reading(1, 130, "2024-03-01"), reading(1, 110)]);
});

test("rotates login sessions, revokes logout and expires sessions after 12 hours", async () => {
  const data = account("Owner");
  const login = (cookie) => request("/auth/login", { method: "POST", data, cookie });
  const me = (cookie) => request("/auth/me", { cookie });
  const first = await login();
  const rotated = await login(first.cookie);
  assert.equal(first.status, 200);
  assert.equal(rotated.status, 200);
  assert.match(rotated.setCookie, /HttpOnly/i);
  assert.match(rotated.setCookie, /SameSite=Strict/i);
  assert.equal((await me(first.cookie)).status, 401);
  assert.equal((await me(rotated.cookie)).status, 200);
  assert.equal((await request("/auth/logout", { method: "POST", cookie: rotated.cookie })).status, 204);
  assert.equal((await me(rotated.cookie)).status, 401);
  assert.equal((await me(owner.cookie)).status, 200);
  try {
    time = new Date(clock.getTime() + 12 * 60 * 60_000 - 1000);
    assert.equal((await me(other.cookie)).status, 200);
    time = new Date(clock.getTime() + 12 * 60 * 60_000);
    assert.equal((await me(other.cookie)).status, 401);
  } finally {
    time = clock;
  }
});

test("only a doctor can view assigned patient reports and revocation applies to cached reports", async () => {
  const d = await request("/auth/signup", {
    method: "POST", data: { ...account("Doctor"), role: "doctor" },
  });
  assert.equal(d.json.user.role, "patient");
  const id = d.json.user.id;
  const target = other.json.user.id;
  const route = "/doctor/patients/" + target + "/reports";
  const auth = { cookie: d.cookie };
  assert.equal((await request(route, auth)).status, 403);
  await db.query("UPDATE app_user SET role='doctor' WHERE id=$1", [id]);
  assert.equal((await request("/auth/me", auth)).json.user.role, "doctor");
  assert.deepEqual((await request("/doctor/patients", auth)).json.patients, []);
  assert.equal((await request(route, auth)).status, 404);
  assert.equal((await add(d.cookie, reading(1))).status, 403);
  assert.equal((await request("/reports", auth)).status, 403);
  assert.equal((await request("/readings", auth)).status, 403);

  await db.query("INSERT INTO doctor_patient(doctor_id,patient_id) VALUES($1,$2)", [id, target]);
  assert.deepEqual((await request("/doctor/patients", auth)).json.patients, [{ id: target, name: "Other" }]);
  assert.equal((await request("/doctor/patients/" + owner.json.user.id + "/reports", auth)).status, 404);
  assert.equal((await request(route, auth)).status, 200);
  const hits = cacheHits;
  assert.equal((await request(route, auth)).status, 200);
  assert.equal(cacheHits, hits + 1);
  await db.query("DELETE FROM doctor_patient WHERE doctor_id=$1 AND patient_id=$2", [id, target]);
  assert.equal((await request(route, auth)).status, 404);
  assert.equal(cacheHits, hits + 1);
});

test("insert, edit and delete each invalidate cached patient reports", async () => {
  const auth = { cookie: other.cookie };
  const route = "/reports?date=2024-02-17";
  const read = async () => (await request(route, auth)).json.reports.daily;
  assert.equal((await read()).count, 0);
  const { status, json } = await add(other.cookie, reading(1, 145, "2024-02-17"));
  assert.equal(status, 201);
  assert.equal((await read()).average, 145);
  const path = "/readings/" + json.reading.id;
  assert.equal((await request(path, { ...auth, method: "PUT", data: reading(1, 146, "2024-02-17") })).status, 200);
  assert.equal((await read()).average, 146);
  assert.equal((await request(path, { ...auth, method: "DELETE" })).status, 204);
  assert.equal((await read()).count, 0);
});

test("reminder logs skip doctors and complete days and do not duplicate on retry", async () => {
  assert.equal(previousLocalDay("Asia/Kolkata", new Date("2024-02-29T18:35:00Z")), "2024-02-29");
  const date = "2024-02-19";
  for (let slot = 1; slot <= 4; slot++) assert.equal((await add(other.cookie, reading(slot, 110, date))).status, 201);
  assert.equal((await add(owner.cookie, reading(1, 110, date))).status, 201);
  const results = await Promise.all([logMissingReadings(db, date), logMissingReadings(db, date)]);
  assert.equal(results.reduce((a, b) => a + b), 2);
  const { rows } = await db.query(
    `SELECT name, reading_count FROM reading_reminder r JOIN app_user u ON u.id=r.patient_id
     WHERE reading_date=$1 ORDER BY name`, [date],
  );
  assert.deepEqual(rows, [{ name: "Owner", reading_count: 1 }, { name: "Reporter", reading_count: 0 }]);
});

test("Redis report cache and scheduled BullMQ worker", { skip: !process.env.TEST_REDIS_URL, timeout: 20000 }, async () => {
  const url = process.env.TEST_REDIS_URL;
  const redisCache = createReportCache(url);
  const key = "sweety:test:" + randomBytes(8).toString("hex");
  const sample = { reports: { daily: {}, monthToDate: {}, previousMonth: {} }, trend: [] };
  try {
    for (let i = 0; i < 40; i++) {
      await redisCache.set(key, sample);
      if (await redisCache.get(key)) break;
      await delay(100);
    }
    assert.deepEqual(await redisCache.get(key), sample);
  } finally {
    redisCache.close();
  }
  const jobs = startReminderJobs({ url, db, timeZone: "Asia/Kolkata", pattern: "*/2 * * * * *" });
  try {
    await jobs.ready;
    const date = previousLocalDay("Asia/Kolkata", new Date());
    let rowCount = 0;
    for (let i = 0; i < 40; i++) {
      ({ rowCount } = await db.query("SELECT 1 FROM reading_reminder WHERE reading_date=$1", [date]));
      if (rowCount) break;
      await delay(150);
    }
    assert.equal(rowCount, 3);
    await delay(2300);
    assert.equal((await db.query("SELECT 1 FROM reading_reminder WHERE reading_date=$1", [date])).rowCount, 3);
  } finally {
    await jobs.close();
  }
});
