// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import DoctorDesk from "./DoctorDesk.jsx";

const today = "2024-03-05";
const alice = { id: "alice", name: "Alice" };
const bob = { id: "bob", name: "Bob" };
const json = (data, status = 200) => Response.json(data, { status });
function report(average) {
  const range = { start: today, end: today, count: 0 };
  return json({ reports: {
    daily: { ...range, count: 1, average, lowest: average, highest: average },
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
    return state.load(path.split("/")[4]);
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
  expect(network.mock.calls.filter(([path]) => path.includes("/reports?"))).toHaveLength(1);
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
  expect(screen.queryByText("91.0")).not.toBeInTheDocument();
  expect(await screen.findByRole("alert")).toHaveTextContent("no longer have access");
});

test("an expired session returns to sign-in without showing old data", async () => {
  const { state, onUser } = mount();
  expect(await screen.findByText("91.0")).toBeVisible();
  state.load = () => json({ error: {} }, 401);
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
