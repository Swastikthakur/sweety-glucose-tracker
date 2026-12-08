import assert from "node:assert/strict";
import test from "node:test";
import { localToday, readingInput, readingQuery, reportRanges, reportsFor } from "./domain.js";

const today = "2024-03-05";

test("uses the app time zone at the day boundary", () => {
  const instant = new Date("2024-02-29T19:00:00Z");
  assert.equal(localToday("Asia/Kolkata", instant), "2024-03-01");
  assert.equal(localToday("UTC", instant), "2024-02-29");
});

test("accepts both glucose bounds and rejects missing or noninteger values", () => {
  for (const value of [40, 600]) {
    assert.equal(readingInput({ date: today, slot: 1, value }, today).value, value);
  }
  for (const value of [39, 601, 100.5, "100"]) {
    assert.throws(() => readingInput({ date: today, slot: 1, value }, today), {
      field: "value", message: "Value must be between 40 and 600 mg/dl.",
    });
  }
  for (const value of ["", null]) {
    assert.throws(() => readingInput({ date: today, slot: 1, value }, today), {
      field: "value", message: "Please enter a glucose value.",
    });
  }
});

test("rejects impossible dates, future dates and invalid slots", () => {
  for (const date of ["2024-02-30", "2024-03-06"]) {
    assert.throws(() => readingInput({ date, slot: 1, value: 100 }, today), { field: "date" });
  }
  for (const slot of [0, 5, "2"]) {
    assert.throws(() => readingInput({ date: today, slot, value: 100 }, today), { field: "slot" });
  }
});

test("previous month is a calendar month across leap day and new year", () => {
  assert.deepEqual(reportRanges(today, today).previousMonth, { start: "2024-02-01", end: "2024-02-29" });
  assert.deepEqual(reportRanges("2024-01-02", today).previousMonth, { start: "2023-12-01", end: "2023-12-31" });
  assert.deepEqual(reportRanges(today, today).monthToDate, { start: "2024-03-01", end: today });
});

test("rounds report averages and keeps empty statistics null", () => {
  const report = reportsFor(reportRanges(today, today), [
    { date: "2024-02-01", value: 100 },
    { date: "2024-02-29", value: 102 },
    { date: "2024-02-29", value: 103 },
    { date: "2024-03-01", value: 140 },
  ]);
  assert.deepEqual(report.previousMonth, {
    start: "2024-02-01", end: "2024-02-29", average: 101.7, highest: 103, lowest: 100, count: 3,
  });
  assert.equal(report.monthToDate.count, 1);
  assert.equal(report.daily.average, null);
  assert.deepEqual(report.daily.readings, []);
});

test("validates pagination and applies predictable defaults", () => {
  assert.deepEqual(readingQuery({}, today), { page: 1, limit: 20, date: null });
  assert.deepEqual(readingQuery({ page: "2", limit: "100", date: today }, today), { page: 2, limit: 100, date: today });
  assert.throws(() => readingQuery({ page: "0" }, today), { field: "page" });
  assert.throws(() => readingQuery({ limit: "101" }, today), { field: "limit" });
  assert.throws(() => readingQuery({ page: ["1", "2"] }, today), { field: "page" });
});
