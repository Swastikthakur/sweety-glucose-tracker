import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { resolve } from "node:path";
import bcrypt from "bcryptjs";
import express from "express";
import { jwtVerify, SignJWT } from "jose";
import { AppError, SLOTS, credentials, localToday, readingInput, readingQuery, reportRanges, reportsFor } from "./domain.js";

const COOKIE = "sweety_session";
const TTL_MS = 12 * 60 * 60 * 1000;
const HASH_ROUNDS = 12;
const READING_COLUMNS = "id, reading_date::text AS date, slot, value_mg_dl AS value";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const badLogin = () => new AppError(401, "BAD_LOGIN", "Email or password is incorrect.");
const notFound = () => new AppError(404, "READING_NOT_FOUND", "Reading not found.");
const isUuid = (value) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

function sessionToken(req) {
  const token = req.headers.cookie
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(COOKIE + "="))
    ?.slice(COOKIE.length + 1);
  return token?.length <= 1024 && /^[\w.-]+$/.test(token) ? token : null;
}

const ATTEMPT_WINDOW_MS = 15 * 60_000;
const LIMITER_MAX_KEYS = 4096;

function authLimiter(now) {
  const buckets = new Map();
  let nextSweep = 0;

  return (limits, res) => {
    const time = now().getTime();
    if (time >= nextSweep) {
      for (const [key, bucket] of buckets) {
        if (bucket.expires <= time) buckets.delete(key);
      }
      nextSweep = time + 60_000;
    }
    const active = limits.map(([key, max]) => {
      const existing = buckets.get(key);
      if (existing?.expires <= time) buckets.delete(key);
      return { key, max, bucket: buckets.get(key) };
    });
    const blocked = active.filter(({ bucket, max }) => bucket?.count >= max);
    if (blocked.length) {
      const until = Math.max(...blocked.map(({ bucket }) => bucket.expires));
      res.set("Retry-After", String(Math.ceil((until - time) / 1000)));
      throw new AppError(429, "SLOW_DOWN", "Too many attempts. Try again in a few minutes.");
    }
    if (buckets.size + active.filter(({ bucket }) => !bucket).length > LIMITER_MAX_KEYS) {
      res.set("Retry-After", "60");
      throw new AppError(503, "TRY_LATER", "Please try again shortly.");
    }

    // Reserve before bcrypt so parallel failures cannot overrun the limit.
    const reserved = active.map(({ key, bucket = { count: 0, expires: time + ATTEMPT_WINDOW_MS } }) => {
      bucket.count += 1;
      buckets.set(key, bucket);
      return { key, bucket };
    });
    return () => {
      for (const { key, bucket } of reserved) {
        bucket.count -= 1;
        if (bucket.count === 0 && buckets.get(key) === bucket) buckets.delete(key);
      }
    };
  };
}

function proxyAddresses(value = "") {
  const proxies = value.split(",").map((item) => item.trim()).filter(Boolean);
  for (const proxy of proxies) {
    const [address, prefix, extra] = proxy.split("/");
    const version = isIP(address);
    if (!version || extra !== undefined || (prefix !== undefined &&
        (!/^\d+$/.test(prefix) || +prefix < 1 || +prefix > (version === 4 ? 32 : 128)))) {
      throw new Error("TRUSTED_PROXIES must contain explicit IP addresses or CIDR ranges.");
    }
  }
  return proxies;
}

const diagnosticMessages = {
  ECONNREFUSED: "Upstream service refused the connection.",
  ECONNRESET: "Upstream service reset the connection.",
  ETIMEDOUT: "Upstream service timed out.",
  "57014": "PostgreSQL cancelled the query.",
  "42P01": "A PostgreSQL table is missing. Check the migrations.",
  "42703": "A PostgreSQL column is missing. Check the migrations.",
  "28P01": "PostgreSQL authentication failed.",
  "53300": "PostgreSQL ran out of connections.",
  "23503": "A PostgreSQL foreign key constraint failed.",
  "23505": "An unexpected PostgreSQL uniqueness constraint failed.",
};

function failureDetails(error, req, requestId) {
  const rawCode = error?.code;
  const code = typeof rawCode === "string" && Object.hasOwn(diagnosticMessages, rawCode) ? rawCode : "UNEXPECTED";
  // Keep only application file locations; exception text can contain user data or credentials.
  const stack = (typeof error?.stack === "string" ? error.stack.split("\n").slice(1) : [])
    .map((line) => line.match(/\/(app\.js|domain\.js|runtime\.js|main\.js):(\d+):(\d+)\)?$/))
    .filter(Boolean).slice(0, 8).map(([, file, line, column]) => `${file}:${line}:${column}`);
  const method = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(req.method)
    ? req.method : "OTHER";
  const path = req.route?.path;
  return { requestId, method, route: typeof path === "string" ? path : "(unmatched)", code,
    message: diagnosticMessages[code] ?? (error instanceof TypeError ? "Unexpected type error." : "Unexpected request failure."),
    stack };
}

export async function createApp({ db, jwtSecret, timeZone = "Asia/Kolkata", secureCookie = false,
  now = () => new Date(), staticDir, reportCache, trustedProxies, logError = (details) => console.error(details) }) {
  const secret = Buffer.from(jwtSecret ?? "", "utf8");
  if (secret.length < 32) throw new Error("JWT_SECRET must contain at least 32 UTF-8 bytes.");
  const app = express();
  const proxies = proxyAddresses(trustedProxies);
  if (proxies.length) app.set("trust proxy", proxies);
  // Fail startup for unsupported time zones, not during the first write.
  localToday(timeZone, now());
  const dummyHash = await bcrypt.hash(randomBytes(32).toString("hex"), HASH_ROUNDS);
  const today = () => localToday(timeZone, now());
  const cookieOpts = { httpOnly: true, secure: secureCookie, sameSite: "strict", path: "/" };
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    });
    next();
  });
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    // No CORS is configured. Other origins cannot set this header in a simple request.
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) &&
          (req.get("X-Sweety-Request") !== "1" || !req.is("application/json"))) {
      return next(new AppError(415, "REQUEST_FORMAT", "Send JSON from the Sweety app."));
    }
    return next();
  });
  app.use("/api", express.json({ limit: "8kb" }));

  async function verifySession(req) {
    const token = sessionToken(req);
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, secret, {
        algorithms: ["HS256"],
        issuer: "sweety",
        audience: "sweety-web",
        requiredClaims: ["exp", "iat", "sub", "jti"],
        currentDate: now(),
      });
      return typeof payload.sub === "string" &&
        isUuid(payload.sub) &&
        typeof payload.jti === "string" &&
        /^[0-9a-f]{64}$/.test(payload.jti)
        ? payload
        : null;
    } catch {
      return null;
    }
  }

  async function startSession(req, res, userId) {
    const nonce = randomBytes(32).toString("hex");
    const time = now();
    const previous = await verifySession(req);
    if (previous)
      await db.query(
        "DELETE FROM app_session WHERE token_hash=$1 AND user_id=$2",
        [sha256(previous.jti), previous.sub],
      );
    await db.query("DELETE FROM app_session WHERE expires_at <= $1", [time]);
    const expires = new Date(time.getTime() + TTL_MS);
    await db.query(
      "INSERT INTO app_session(token_hash, user_id, expires_at) VALUES($1,$2,$3)",
      [sha256(nonce), userId, expires],
    );
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer("sweety")
      .setAudience("sweety-web")
      .setSubject(userId)
      .setJti(nonce)
      .setIssuedAt(Math.floor(time.getTime() / 1000))
      .setExpirationTime(Math.floor(expires.getTime() / 1000))
      .sign(secret);
    res.cookie(COOKIE, token, { ...cookieOpts, maxAge: TTL_MS });
  }

  async function requireUser(req, _res, next) {
    const loginRequired = () =>
      new AppError(401, "SIGN_IN", "Sign in to continue.");
    const session = await verifySession(req);
    if (!session) throw loginRequired();
    const {
      rows: [user],
    } = await db.query(
      "SELECT u.id, u.name, u.email, u.role FROM app_session s JOIN app_user u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>$2 AND u.id=$3",
      [sha256(session.jti), now(), session.sub],
    );
    if (!user) throw loginRequired();
    req.user = user;
    return next();
  }

  const reserveAuth = authLimiter(now);
  app.get("/api/today", (_req, res) => res.json({ date: today() }));
  app.post("/api/auth/signup", async (req, res) => {
    reserveAuth([[`signup:${req.ip}`, 12]], res);
    const { email, name, password } = credentials(req.body, true);
    const hash = await bcrypt.hash(password, HASH_ROUNDS);
    const id = randomUUID();
    const result = await db.query(
      "INSERT INTO app_user(id,name,email,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT (email) DO NOTHING",
      [id, name, email, hash],
    );
    if (!result.rowCount) throw new AppError(409, "EMAIL_IN_USE", "There is already an account for this email.", "email");
    await startSession(req, res, id);
    res.status(201).json({ user: { id, name, email, role: "patient" } });
  });
  app.post("/api/auth/login", async (req, res) => {
    const { email, password } = credentials(req.body);
    const ip = req.ip;
    const release = reserveAuth([[`login:${ip}`, 60], [`login:${ip}:${sha256(email)}`, 8]], res);
    let match;
    let good;
    try {
      ({ rows: [match] } = await db.query(
        "SELECT id,name,email,password_hash,role FROM app_user WHERE email=$1", [email],
      ));
      good = await bcrypt.compare(password, match?.password_hash ?? dummyHash);
    } catch (error) {
      release();
      throw error;
    }
    if (!match || !good) throw badLogin();
    release();
    await startSession(req, res, match.id);
    res.json({ user: { id: match.id, name: match.name, email: match.email, role: match.role } });
  });
  app.post("/api/auth/logout", async (req, res) => {
    const session = await verifySession(req);
    if (session)
      await db.query(
        "DELETE FROM app_session WHERE token_hash=$1 AND user_id=$2",
        [sha256(session.jti), session.sub],
      );
    res.clearCookie(COOKIE, cookieOpts).status(204).end();
  });
  app.get("/api/auth/me", requireUser, (req, res) => res.json({ user: req.user }));

  async function writeReading(req, res, method) {
    const { date, slot, value } = readingInput(req.body, today());
    const id = method === "insert" ? randomUUID() : req.params.id;
    if (!isUuid(id)) throw notFound();
    const sql = method === "insert"
      ? `INSERT INTO reading(id,user_id,reading_date,slot,value_mg_dl) VALUES($1,$2,$3,$4,$5) RETURNING ${READING_COLUMNS}`
      : `UPDATE reading SET reading_date=$3,slot=$4,value_mg_dl=$5 WHERE id=$1 AND user_id=$2 RETURNING ${READING_COLUMNS}`;
    try {
      const { rows: [reading] } = await db.query(sql, [id, req.user.id, date, slot, value]);
      if (!reading) throw notFound();
      res.status(method === "insert" ? 201 : 200).json({ reading });
    } catch (error) {
      if (error.code === "23505" && error.constraint === "reading_one_per_slot") {
        if (method === "insert") {
          const { rows: [{ count }] } = await db.query(
            "SELECT count(*)::int AS count FROM reading WHERE user_id=$1 AND reading_date=$2",
            [req.user.id, date],
          );
          if (count >= SLOTS.length) {
            throw new AppError(409, "DAY_FULL", "You can add only 4 readings per day.", "date");
          }
        }
        const name = SLOTS[slot - 1];
        const article = /^[aeiou]/i.test(name) ? "an" : "a";
        throw new AppError(409, "SLOT_TAKEN", `You already have ${article} ${name} reading for this date.`, "slot");
      }
      throw error;
    }
  }

  app.get("/api/readings", requireUser, patientOnly, async (req, res) => {
    const { page, limit, date } = readingQuery(req.query, today());
    const { rows: [result] } = await db.query(
      `WITH matching AS NOT MATERIALIZED (
         SELECT id, reading_date, slot, value_mg_dl FROM reading
         WHERE user_id=$1 AND ($2::date IS NULL OR reading_date=$2::date)
       ), page_rows AS (
         SELECT ${READING_COLUMNS}
         FROM matching ORDER BY reading_date DESC, slot ASC
         LIMIT $3 OFFSET $4
       )
       SELECT (SELECT count(*)::int FROM matching) AS total,
              COALESCE((SELECT json_agg(page_rows ORDER BY date DESC, slot ASC) FROM page_rows), '[]') AS readings`,
      [req.user.id, date, limit, (page - 1) * limit],
    );
    res.json({
      readings: result.readings,
      page,
      limit,
      totalRecords: result.total,
      totalPages: Math.ceil(result.total / limit),
    });
  });
  app.post("/api/readings", requireUser, patientOnly, (req, res) => writeReading(req, res, "insert"));
  app.put("/api/readings/:id", requireUser, patientOnly, (req, res) => writeReading(req, res, "update"));
  app.delete("/api/readings/:id", requireUser, patientOnly, async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const result = await db.query("DELETE FROM reading WHERE id=$1 AND user_id=$2", [req.params.id, req.user.id]);
    if (!result.rowCount) throw notFound();
    res.status(204).end();
  });
  const forbid = () => new AppError(403, "ROLE_REQUIRED", "This action is not available for your account.");
  function patientOnly(req, _res, next) {
    if (req.user.role !== "patient") throw forbid();
    next();
  }
  function doctorOnly(req, _res, next) {
    if (req.user.role !== "doctor") throw forbid();
    next();
  }

  app.get("/api/doctor/patients", requireUser, doctorOnly, async (req, res) => {
    const { rows } = await db.query(
      `SELECT p.id, p.name FROM doctor_patient a JOIN app_user p ON p.id=a.patient_id
       WHERE a.doctor_id=$1 AND p.role='patient' ORDER BY p.name, p.id`,
      [req.user.id],
    );
    res.json({ patients: rows });
  });

  async function sendReports(req, res) {
    const day = today();
    const ranges = reportRanges(req.query.date ?? day, day);
    const patientId = req.params.patientId ?? req.user.id;
    const missing = () => new AppError(404, "PATIENT_NOT_FOUND", "Patient not found.");
    if (!isUuid(patientId)) throw missing();
    const access = `p.id=$1 AND p.role='patient' AND (
      p.id=$2 OR EXISTS (
        SELECT 1 FROM doctor_patient a JOIN app_user d ON d.id=a.doctor_id
        WHERE a.patient_id=p.id AND a.doctor_id=$2 AND d.role='doctor'
      )
    )`;
    const ids = [patientId, req.user.id];
    const key = (revision) => `sweety:report:v1:${patientId}:${ranges.daily.end}:${revision}`;
    if (reportCache) {
      const { rows: [target] } = await db.query(
        `SELECT p.report_revision FROM app_user p WHERE ${access}`, ids,
      );
      if (!target) throw missing();
      const cached = await reportCache.get(key(target.report_revision));
      if (cached) return res.json(cached);
    }

    // Read the revision and readings in the same snapshot. A concurrent write cannot poison a newer key.
    const { rows: [target] } = await db.query(
      `SELECT p.report_revision, COALESCE((
          SELECT json_agg(r ORDER BY r.date, r.slot) FROM (
            SELECT ${READING_COLUMNS} FROM reading
            WHERE user_id=p.id AND reading_date BETWEEN $3::date AND $4::date
          ) r
        ), '[]'::json) AS readings
       FROM app_user p WHERE ${access}`,
      [...ids, ranges.previousMonth.start, ranges.daily.end],
    );
    if (!target) throw missing();
    const trend = target.readings.filter(({ date }) => date >= ranges.monthToDate.start)
      .map(({ date, slot, value }) => ({ date, slot, value }));
    const result = { reports: reportsFor(ranges, target.readings), trend };
    if (reportCache) await reportCache.set(key(target.report_revision), result);
    return res.json(result);
  }
  app.get("/api/reports", requireUser, patientOnly, sendReports);
  app.get("/api/doctor/patients/:patientId/reports", requireUser, doctorOnly, sendReports);
  app.use("/api", (_req, _res, next) => next(new AppError(404, "NOT_FOUND", "Endpoint not found.")));
  if (staticDir) {
    const webRoot = resolve(staticDir);
    app.use(express.static(webRoot, { index: "index.html" }));
    app.use((req, res, next) => {
      // Serve the app's 404 screen for page visits, not missing API routes or assets.
      if (!["GET", "HEAD"].includes(req.method) || !req.get("Accept")?.includes("text/html") || !req.accepts("html")) {
        return next();
      }
      return res.status(404).sendFile("index.html", { root: webRoot });
    });
  }

  app.use((error, req, res, _next) => {
    if (res.headersSent) {
      logError(failureDetails(error, req, randomUUID()));
      return res.destroy();
    }
    const handled = error instanceof AppError ? error : error.type === "entity.too.large"
      ? new AppError(413, "PAYLOAD_LIMIT", "Request is too large.") : error.type === "entity.parse.failed"
        ? new AppError(400, "INVALID_JSON", "Request body is not valid JSON.") : null;
    if (!handled) {
      const requestId = randomUUID();
      logError(failureDetails(error, req, requestId));
      res.set("X-Request-Id", requestId);
      return res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong. Please try again." } });
    }
    return res.status(handled.status).json({
      error: { code: handled.code, message: handled.message, field: handled.field },
    });
  });
  return app;
}
