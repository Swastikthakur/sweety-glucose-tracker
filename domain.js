export const SLOTS = Object.freeze([
  "Morning (fasting)", "After breakfast", "After lunch", "After dinner",
]);

export class AppError extends Error {
  constructor(status, code, message, field) {
    super(message);
    Object.assign(this, { status, code, field });
  }
}

const invalid = (field, message) => new AppError(400, "INVALID_INPUT", message, field);
const str = (value) => typeof value === "string" ? value : "";
const isoDate = (date) => date.toISOString().slice(0, 10);

export function localToday(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type).value;
  return [get("year"), get("month"), get("day")].join("-");
}

export function validatedDate(input, today) {
  const date = str(input);
  if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(date)) {
    throw invalid("date", "Enter a valid date.");
  }
  const parsed = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(parsed.getTime()) || isoDate(parsed) !== date) {
    throw invalid("date", "Enter a valid date.");
  }
  if (date > today) throw invalid("date", "Date cannot be in the future.");
  return date;
}

export function credentials(body, signup = false) {
  const email = str(body?.email).trim().toLowerCase();
  const password = str(body?.password);
  const name = str(body?.name).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw invalid("email", "Enter a valid email address.");
  }
  // Bcrypt truncates beyond 72 bytes, not 72 characters.
  if (Buffer.byteLength(password, "utf8") > 72 || (signup ? password.length < 8 : !password)) {
    throw invalid("password", signup ? "Use at least 8 characters and at most 72 UTF-8 bytes." : "Enter a valid password.");
  }
  if (signup && (!name || name.length > 80)) throw invalid("name", "Enter a name of 1 to 80 characters.");
  return { email, password, name };
}

export function readingInput(body, today) {
  const raw = body?.value;
  if (raw == null || (typeof raw === "string" && !raw.trim())) {
    throw invalid("value", "Please enter a glucose value.");
  }
  if (!Number.isInteger(raw) || raw < 40 || raw > 600) {
    throw invalid("value", "Enter a whole number between 40 and 600 mg/dL.");
  }
  if (!Number.isInteger(body.slot) || body.slot < 1 || body.slot > SLOTS.length) {
    throw invalid("slot", "Select one of the four time slots.");
  }
  return { date: validatedDate(body.date, today), slot: body.slot, value: raw };
}

export function reportRanges(date, today) {
  const end = validatedDate(date, today);
  const monthStart = end.slice(0, 7) + "-01";
  const [year, month] = monthStart.split("-").map(Number);
  return {
    daily: { start: end, end },
    monthToDate: { start: monthStart, end },
    previousMonth: {
      start: isoDate(new Date(Date.UTC(year, month - 2, 1))),
      end: isoDate(new Date(Date.UTC(year, month - 1, 0))),
    },
  };
}

export function reportsFor(ranges, readings) {
  return Object.fromEntries(Object.entries(ranges).map(([name, range]) => {
    const rows = readings.filter(({ date }) => date >= range.start && date <= range.end);
    const count = rows.length;
    const values = rows.map(({ value }) => value);
    const stats = count ? {
      highest: Math.max(...values), lowest: Math.min(...values),
      average: Math.round(values.reduce((acc, value) => acc + value, 0) * 10 / count) / 10,
      count,
    } : { highest: null, lowest: null, average: null, count: 0 };
    return [name, { ...range, ...stats, ...(name === "daily" ? { readings: rows } : {}) }];
  }));
}

export function readingQuery(query, today) {
  function positive(key, fallback, max) {
    if (query[key] === undefined) return fallback;
    const value = str(query[key]);
    if (!/^[1-9]\d{0,5}$/.test(value) || Number(value) > max) {
      throw invalid(key, `Enter a ${key} from 1 to ${max}.`);
    }
    return Number(value);
  }
  return {
    page: positive("page", 1, 10000),
    limit: positive("limit", 20, 100),
    date: query.date === undefined ? null : validatedDate(query.date, today),
  };
}
