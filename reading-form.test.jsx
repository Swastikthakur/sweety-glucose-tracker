// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { Dashboard, Journal } from "./src.jsx";

const today = "2024-03-05";
const user = { name: "Demo User" };
const valueInput = () => screen.getByLabelText("Glucose (mg/dL)");
const addButton = () => screen.getByRole("button", { name: "Add reading" });
const stored = { id: "demo-reading", date: today, slot: 1, value: 105 };
const dateRange = { start: today, end: today, count: 0 };
const json = (data, status = 200) => Response.json(data, { status });
vi.mock("./GlucoseTrend.jsx", () => ({ default: () => null }));

function mount({ readings = [], write = () => json({ reading: stored }, 201) } = {}) {
  const network = vi.fn(async (url, options) => {
    if (url.startsWith("/api/reports?")) {
      const selectedDate = new URL(url, "https://example.test").searchParams.get("date");
      const dailyRows = readings.filter((row) => row.date === selectedDate);
      return json({
        reports: { daily: { ...dateRange, readings: dailyRows, count: dailyRows.length, average: 105, lowest: 105, highest: 105 }, monthToDate: dateRange, previousMonth: dateRange },
        trend: [],
      });
    }
    if (url.startsWith("/api/readings") && options.method === "GET") {
      return json({ readings: [], page: 1, limit: 20, totalRecords: 0, totalPages: 0 });
    }
    if (url.startsWith("/api/readings") && ["POST", "PUT"].includes(options.method)) {
      return write(url, options);
    }
    throw new Error("Unexpected test request: " + options.method + " " + url);
  });
  vi.stubGlobal("fetch", network);
  render(<Dashboard user={user} today={today} onUser={vi.fn()}/>);
  return { driver: userEvent.setup(), writes: () => network.mock.calls.filter(([, opts]) => opts.method !== "GET") };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("sends the chosen slot and integer glucose value, then resets the form", async () => {
  const { driver, writes } = mount();
  await screen.findByRole("heading", { name: "Daily readings" });
  await driver.selectOptions(screen.getByLabelText("Time slot"), "2");
  await driver.type(valueInput(), "124");
  await driver.click(addButton());
  expect(await screen.findByText("Reading added.")).toBeVisible();
  expect(writes()).toHaveLength(1);
  const [[url, options]] = writes();
  expect(url).toBe("/api/readings");
  expect(options.method).toBe("POST");
  expect(JSON.parse(options.body)).toEqual({ date: today, slot: 2, value: 124 });
  expect(valueInput()).toHaveValue(null);
});

test("shows a slot conflict without losing the value or selected slot", async () => {
  const message = "That time slot already has a reading.";
  const { driver } = mount({ write: () => json({ error: { code: "SLOT_TAKEN", field: "slot", message } }, 409) });
  await screen.findByRole("heading", { name: "Daily readings" });
  await driver.selectOptions(screen.getByLabelText("Time slot"), "3");
  await driver.type(valueInput(), "115");
  await driver.click(addButton());
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(valueInput()).toHaveValue(115);
  expect(screen.getByLabelText("Time slot")).toHaveValue("3");
});

test("sends null for a blank value and displays the server validation error", async () => {
  const { driver, writes } = mount({
    write: () => json({ error: { code: "INVALID_INPUT", field: "value", message: "Please enter a glucose value." } }, 400),
  });
  await screen.findByRole("heading", { name: "Daily readings" });
  await driver.click(addButton());
  expect(await screen.findByRole("alert")).toHaveTextContent("Please enter a glucose value.");
  expect(JSON.parse(writes()[0][1].body).value).toBeNull();
  expect(valueInput()).toHaveAttribute("aria-invalid", "true");
});

test("prefills the selected reading and updates it without changing the slot", async () => {
  const { driver, writes } = mount({ readings: [stored] });
  await driver.click(await screen.findByRole("button", { name: "Edit Morning (fasting)" }));
  expect(valueInput()).toHaveValue(105);
  await driver.clear(valueInput());
  await driver.type(valueInput(), "108");
  await driver.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByText("Reading updated.")).toBeVisible();
  const [[url, options]] = writes();
  expect(url).toBe("/api/readings/" + stored.id);
  expect(options.method).toBe("PUT");
  expect(JSON.parse(options.body)).toEqual({ date: today, slot: 1, value: 108 });
});

test("suggests the freed slot after a reading is moved", async () => {
  const readings = [{ ...stored }];
  const { driver } = mount({ readings, write: (_url, options) => {
    Object.assign(readings[0], JSON.parse(options.body));
    return json({ reading: readings[0] });
  } });
  await driver.click(await screen.findByRole("button", { name: "Edit Morning (fasting)" }));
  await driver.selectOptions(screen.getByLabelText("Time slot"), "2");
  await driver.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByRole("button", { name: "Edit After breakfast" });
  expect(screen.getByLabelText("Time slot")).toHaveValue("1");
});

test("disables logged slots when adding without blocking the original slot during editing", async () => {
  const { driver } = mount({ readings: [stored, { ...stored, id: "lunch", slot: 3 }] });
  const edit = await screen.findByRole("button", { name: "Edit Morning (fasting)" });
  expect(screen.getByRole("option", { name: "Morning (fasting) (logged)" })).toBeDisabled();
  expect(screen.getByRole("option", { name: "After lunch (logged)" })).toBeDisabled();
  expect(screen.getByLabelText("Time slot")).toHaveValue("2");
  await driver.click(edit);
  expect(screen.getByRole("option", { name: "Morning (fasting)" })).toBeEnabled();
  expect(screen.getByRole("option", { name: "After lunch (logged)" })).toBeDisabled();
  expect(screen.getByLabelText("Time slot")).toHaveValue("1");
});

test("a full day blocks adding without blocking in-place edit or another date", async () => {
  const readings = [1, 2, 3, 4].map((slot) => ({ ...stored, id: "reading-" + slot, slot }));
  const { driver, writes } = mount({ readings });
  const note = await screen.findByText("You can add only 4 readings per day.");
  expect(note.closest('[role="status"]')).not.toBeNull();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Time slot")).toHaveDisplayValue("All slots are filled");
  expect(addButton()).toBeDisabled();
  await driver.click(addButton());
  expect(writes()).toHaveLength(0);

  await driver.click(screen.getByRole("button", { name: "Edit Morning (fasting)" }));
  expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  expect(screen.getByLabelText("Time slot")).toHaveValue("1");
  await driver.click(screen.getByRole("button", { name: "Cancel edit" }));
  fireEvent.change(screen.getByLabelText("Date", { exact: true }), { target: { value: "2024-03-04" } });
  await screen.findByText("No readings for this date. Add one using the form.");
  expect(screen.getByLabelText("View date")).toHaveValue("2024-03-04");
  expect(screen.getByLabelText("Time slot")).toHaveValue("1");
  expect(addButton()).toBeEnabled();
  expect(screen.queryByText("You can add only 4 readings per day.")).not.toBeInTheDocument();
});

test("refreshes the current day on focus without replacing a draft", async () => {
  const nextDay = "2024-03-06";
  let serverDate = today;
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    if (url === "/api/today") return json({ date: serverDate });
    if (url === "/api/auth/me") return json({ user: { name: "Demo User", role: "patient" } });
    if (url.startsWith("/api/reports?")) return json({
      reports: { daily: { ...dateRange, readings: [] }, monthToDate: dateRange, previousMonth: dateRange },
      trend: [],
    });
    if (url.startsWith("/api/readings?")) return json({ readings: [], totalPages: 0 });
    throw new Error("Unexpected request: " + url);
  }));
  render(<Journal/>);
  await screen.findByRole("heading", { name: "Glucose journal" });
  const date = screen.getByLabelText("Date", { exact: true });
  expect(date).toHaveAttribute("max", today);
  fireEvent.change(valueInput(), { target: { value: "113" } });

  serverDate = nextDay;
  fireEvent.focus(window);
  await vi.waitFor(() => expect(date).toHaveAttribute("max", nextDay));
  expect(date).toHaveValue(today);
  expect(valueInput()).toHaveValue(113);
});
