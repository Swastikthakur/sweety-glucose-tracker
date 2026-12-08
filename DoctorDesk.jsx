import React, { useEffect, useRef, useState } from "react";
import { SLOTS } from "./domain.js";
import { api, DashboardHeading, Loading, Message, ReportCards } from "./ui.jsx";

const RECHECK_MS = 15_000;
const CHECK_TIMEOUT_MS = 5_000;
const UNCONFIRMED = "Could not confirm access. Refresh to try again.";
const ACCESS_REMOVED = "You no longer have access to this report.";

function DailySlots({ readings }) {
  return <section className="card details" aria-labelledby="doctor-daily-slots">
    <h2 id="doctor-daily-slots">Daily slot readings</h2>
    <table>
      <thead><tr><th scope="col">Time slot</th><th scope="col">Glucose</th></tr></thead>
      <tbody>
        {SLOTS.map((slot, index) => {
          const reading = readings.find((entry) => entry.slot === index + 1);
          return <tr key={slot}>
            <th scope="row">{slot}</th>
            <td>{reading ? `${reading.value} mg/dL` : "Not logged"}</td>
          </tr>;
        })}
      </tbody>
    </table>
  </section>;
}

export default function DoctorDesk({ user, today, onUser, signedIn }) {
  const [selectedId, setSelectedId] = useState("");
  const [date, setDate] = useState(today);
  const [view, setView] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(null);
  const heading = useRef(null);
  const roster = useRef(null);
  const confirmedAt = useRef(0);
  const requestKey = selectedId + ":" + date;
  const snapshot = view?.loaded;

  useEffect(() => {
    if (signedIn) heading.current?.focus({ preventScroll: true });
  }, [signedIn]);

  useEffect(() => {
    if (signingOut) return;
    let current;
    let sessionExpired = false;

    function stopCheck() {
      if (!current) return;
      const request = current;
      current = null;
      clearTimeout(request.timeout);
      request.controller.abort();
    }

    function clearView() {
      stopCheck();
      roster.current = null;
      confirmedAt.current = 0;
      setView(null);
    }

    async function verify(source) {
      if (sessionExpired || document.visibilityState === "hidden") return;
      // Visibility events and focus can arrive together. Only restart a poll
      // that was already in flight before the user returned.
      if (current) {
        if (source !== "focus" || current.source !== "poll") return;
        stopCheck();
      }
      if (confirmedAt.current && Date.now() - confirmedAt.current > RECHECK_MS + CHECK_TIMEOUT_MS) {
        setView((previous) => previous ? { ...previous, loaded: null } : previous);
      }

      const controller = new AbortController();
      const request = { controller, source };
      current = request;
      const options = { signal: controller.signal };
      const assertCurrent = () => {
        controller.signal.throwIfAborted();
      };
      function reject(error) {
        confirmedAt.current = 0;
        roster.current = null;
        if (error?.status === 401) {
          sessionExpired = true;
          setView(null);
          onUser(null);
        } else {
          setView({ error: { message: error?.status === 403 || error?.status === 404
            ? ACCESS_REMOVED
            : UNCONFIRMED } });
        }
      }

      request.timeout = setTimeout(() => {
        if (current !== request) return;
        stopCheck();
        reject();
      }, CHECK_TIMEOUT_MS);

      try {
        const getPatients = async () => {
          const { patients } = await api("/doctor/patients", options);
          assertCurrent();
          if (!Array.isArray(patients) || patients.some((entry) =>
            typeof entry?.id !== "string" || typeof entry?.name !== "string")) {
            throw new Error("Unexpected patient list.");
          }
          roster.current = patients;
          return patients;
        };
        const patients = roster.current?.length ? roster.current : await getPatients();
        const active = patients.find(({ id }) => id === selectedId) ?? patients[0];
        if (!active) {
          setView({ patients, activeId: "", loaded: null });
          return;
        }
        setView((previous) => ({
          patients,
          activeId: active.id,
          loaded: previous?.activeId === active.id && previous.loaded?.requestKey === requestKey
            ? previous.loaded : null,
        }));
        const query = new URLSearchParams({ date });
        const path = "/doctor/patients/" + encodeURIComponent(active.id) + "/reports?" + query;
        let reports;
        try {
          ({ reports } = await api(path, options));
          assertCurrent();
        } catch (error) {
          assertCurrent();
          if (error.status !== 404) throw error;
          // The report endpoint checks the assignment. Hide the report before
          // refreshing the picker so a removed patient's details cannot linger.
          reject(error);
          const remaining = await getPatients();
          if (!remaining.length) setView({ patients: remaining, activeId: "", loaded: null });
          return;
        }
        if (!Array.isArray(reports?.daily?.readings) || !reports.monthToDate || !reports.previousMonth) {
          throw new Error("Unexpected patient report.");
        }
        confirmedAt.current = Date.now();
        setView({ patients, activeId: active.id, loaded: { requestKey, reports, confirmedAt: confirmedAt.current } });
      } catch (error) {
        if (!controller.signal.aborted) reject(error);
      } finally {
        clearTimeout(request.timeout);
        if (current === request) current = null;
      }
    }

    const onFocus = () => { void verify("focus"); };
    function onVisibility() {
      if (document.visibilityState === "hidden") clearView();
      else void verify("visible");
    }

    void verify("initial");
    const timer = setInterval(() => { void verify("poll"); }, RECHECK_MS);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopCheck();
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [requestKey, selectedId, date, attempt, onUser, signingOut]);

  useEffect(() => {
    if (!snapshot) return;
    const remaining = Math.max(0, RECHECK_MS + CHECK_TIMEOUT_MS - (Date.now() - snapshot.confirmedAt));
    const timer = setTimeout(() => {
      setView((previous) => previous?.loaded === snapshot ? { ...previous, loaded: null } : previous);
    }, remaining);
    return () => clearTimeout(timer);
  }, [snapshot]);

  async function signOut() {
    roster.current = null;
    confirmedAt.current = 0;
    setView(null);
    setSigningOut(true);
    setSignOutError(null);
    try {
      await api("/auth/logout", { method: "POST" });
      onUser(null);
    } catch (error) {
      if (error.status === 401) onUser(null);
      else {
        setSignOutError(error);
        setSigningOut(false);
      }
    }
  }

  const loaded = view?.loaded?.requestKey === requestKey ? view.loaded.reports : null;
  return <main className={signedIn ? "dashboard dashboard-enter" : "dashboard"}>
    <DashboardHeading heading={heading} label="DOCTOR VIEW" title="Patient reports"
      subtitle={`Signed in as ${user.name}. Reports are read-only.`} busy={signingOut} onSignOut={signOut}/>
    <Message error={signOutError}/>
    {signingOut ? <Loading>Signing out…</Loading> : view?.error ? <section className="card doctor-feedback">
      <Message error={view.error}/>
      <button type="button" className="secondary" onClick={() => {
        roster.current = null;
        setView(null);
        setAttempt((value) => value + 1);
      }}>Refresh reports</button>
    </section> : !view ? <Loading>Checking patient access…</Loading> :
      !view.patients.length ? <section className="card doctor-feedback"><p>No patients are assigned to this account.</p></section> :
      <>
        <section className="toolbar doctor-toolbar" aria-label="Report filters">
          <label>Patient<select value={view.patients.some(({ id }) => id === selectedId)
            ? selectedId : view.activeId} onChange={(event) => setSelectedId(event.target.value)}>
            {view.patients.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <label>View date<input type="date" value={date} max={today}
            onChange={(event) => { if (event.target.value) setDate(event.target.value); }}/></label>
        </section>
        {loaded ? <>
          <ReportCards className="doctor-reports" label="Selected patient reports" reports={loaded}/>
          <DailySlots readings={loaded.daily.readings}/>
        </> : <Loading>Loading patient reports…</Loading>}
      </>}
  </main>;
}
