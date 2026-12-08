// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import DoctorDesk from "./DoctorDesk.jsx";
import { api } from "./ui.jsx";

const today = "2024-03-05";
const alice = { id: "alice", name: "Alice" };
const bob = { id: "bob", name: "Bob" };
const json = (data, status = 200) => Response.json(data, { status });
function report(average) {
  const range = { start: today, end: today, count: 0 };
  return json({ reports: {
    daily: { ...range, count: 1, average, lowest: average, highest: average,
      readings: [{ slot: 1, value: average }] },
    monthToDate: range,
    previousMonth: range,
  } });
}

function mount() {
  const state = { patients: [alice, bob], load: (id) => report(id === alice.id ? 91 : 123) };
  const onUser = vi.fn();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const network = vi.fn(async (path) => {
    if (path === "/api/doctor/patients") return json({ patients: state.patients });
    const id = path.split("/")[4];
    return state.patients.some((patient) => patient.id === id)
      ? state.load(id)
      : json({ error: {} }, 404);
  });
  vi.stubGlobal("fetch", network);
  render(<DoctorDesk user={{ name: "Demo Doctor" }} today={today} onUser={onUser}/>);
  return { state, visibility, network, onUser };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("clears the report after the next scheduled assignment check", async () => {
  vi.useFakeTimers();
  const { state, network } = mount();
  await act(async () => {});
  expect(screen.getByText("91.0")).toBeVisible();
  state.patients = [];
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(screen.queryByText("91.0")).not.toBeInTheDocument();
  expect(screen.getByText("No patients are assigned to this account.")).toBeVisible();
  expect(network.mock.calls.filter(([path]) => path.includes("/reports?"))).toHaveLength(2);
});

test("hides the report while the tab is hidden and rechecks on return", async () => {
  const { state, visibility } = mount();
  expect(await screen.findByText("91.0")).toBeVisible();
  visibility.mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  expect(screen.queryByText("91.0")).not.toBeInTheDocument();
  state.patients = [bob];
  visibility.mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  expect(await screen.findByText("123.0")).toBeVisible();
  expect(screen.getByRole("combobox")).toHaveValue("bob");
});

test("a report from an earlier patient cannot replace the current selection", async () => {
  const { state } = mount();
  expect(await screen.findByText("91.0")).toBeVisible();
  let finish;
  state.load = (id) => id === "bob" ? new Promise((resolve) => { finish = resolve; }) : report(91);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "bob" } });
  expect(screen.queryByText("91.0")).not.toBeInTheDocument();
  await act(async () => {});
  expect(finish).toBeTypeOf("function");
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "alice" } });
  expect(await screen.findByText("91.0")).toBeVisible();
  await act(async () => { finish(report(123)); });
  expect(screen.queryByText("123.0")).not.toBeInTheDocument();
});

test("removes report data when a focus check cannot confirm access", async () => {
  const { state } = mount();
  expect(await screen.findByText("91.0")).toBeVisible();
  state.load = () => json({ error: {} }, 404);
  fireEvent.focus(window);
  expect(await screen.findByRole("alert")).toHaveTextContent("no longer have access");
  expect(screen.queryByText("91.0")).not.toBeInTheDocument();
});

test("an expired session returns to sign-in without showing old data", async () => {
  const { state, onUser } = mount();
  expect(await screen.findByText("91.0")).toBeVisible();
  state.load = () => new Response("<html>Proxy sign-in required</html>", { status: 401 });
  fireEvent.focus(window);
  await act(async () => {});
  expect(onUser).toHaveBeenCalledWith(null);
  expect(screen.queryByText("91.0")).not.toBeInTheDocument();
});

test("a network failure hides the last report even on a background check", async () => {
  vi.useFakeTimers();
  const { state } = mount();
  await act(async () => {});
  expect(screen.getByText("91.0")).toBeVisible();
  state.load = () => { throw new TypeError("Network unavailable"); };
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(screen.queryByText("91.0")).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not confirm access");
});

test("a focus check replaces an in-flight refresh instead of trusting its result", async () => {
  vi.useFakeTimers();
  const { state } = mount();
  await act(async () => {});
  expect(screen.getByText("91.0")).toBeVisible();

  let finish;
  state.load = () => new Promise((resolve) => { finish = resolve; });
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  expect(finish).toBeTypeOf("function");

  state.patients = [];
  fireEvent.focus(window);
  await act(async () => {});
  expect(screen.getByText("No patients are assigned to this account.")).toBeVisible();
  await act(async () => { finish(report(91)); });
  expect(screen.queryByText("91.0")).not.toBeInTheDocument();
});

test("renders four read-only daily slots and rechecks focus without a blank frame", async () => {
  const { state, network } = mount();
  expect(await screen.findByText("91 mg/dL")).toBeVisible();
  expect(screen.getAllByText("Not logged")).toHaveLength(3);
  expect(screen.queryByRole("button", { name: /edit|delete/i })).not.toBeInTheDocument();

  let finish;
  state.load = () => new Promise((resolve) => { finish = resolve; });
  fireEvent.focus(window);
  expect(screen.getByText("91 mg/dL")).toBeVisible();
  expect(network.mock.calls.filter(([path]) => path === "/api/doctor/patients")).toHaveLength(1);
  await act(async () => { finish(report(95)); });
  expect(screen.getByText("95 mg/dL")).toBeVisible();
});

test("hides protected data at the refresh timeout even if a response is late", async () => {
  vi.useFakeTimers();
  const { state } = mount();
  await act(async () => {});
  expect(screen.getByText("91 mg/dL")).toBeVisible();
  let finish;
  state.load = () => new Promise((resolve) => { finish = resolve; });
  fireEvent.focus(window);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(screen.queryByText("91 mg/dL")).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not confirm access");
  await act(async () => { finish(report(95)); });
  expect(screen.queryByText("95 mg/dL")).not.toBeInTheDocument();
});

test("the shared client maps transport, non-JSON server failures, and malformed success responses", async () => {
  const fetch = vi.fn()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockResolvedValueOnce(new Response("<html>Bad gateway</html>", { status: 502 }))
    .mockResolvedValueOnce(new Response("[broken json", {
      headers: { "Content-Type": "application/json" },
    }))
    .mockResolvedValueOnce(json({ error: { message: "Select a slot.", field: "slot" } }, 400));
  vi.stubGlobal("fetch", fetch);
  await expect(api("/reports")).rejects.toThrow("Could not reach Sweety");
  await expect(api("/reports")).rejects.toMatchObject({ status: 502, message: expect.stringContaining("temporarily unavailable") });
  await expect(api("/reports")).rejects.toThrow("unexpected response");
  await expect(api("/readings")).rejects.toMatchObject({ status: 400, field: "slot", message: "Select a slot." });
});
