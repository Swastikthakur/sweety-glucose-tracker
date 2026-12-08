import React, { useEffect, useRef, useState } from "react";
import { api, DashboardHeading, Loading, Message, ReportCards } from "./ui.jsx";

const RECHECK_MS = 15_000;
const CHECK_TIMEOUT_MS = 5_000;

export default function DoctorDesk({ user, today, onUser, signedIn }) {
  const [selectedId, setSelectedId] = useState("");
  const [date, setDate] = useState(today);
  const [view, setView] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(null);
  const heading = useRef(null);
  const requestKey = selectedId + ":" + date;

  useEffect(() => {
    if (signedIn) heading.current?.focus({ preventScroll: true });
  }, [signedIn]);

  useEffect(() => {
    let current;
    async function verify() {
      if (document.visibilityState === "hidden") return;
      if (current) return;
      const controller = new AbortController();
      current = controller;
      const deadline = AbortSignal.timeout(CHECK_TIMEOUT_MS);
      const signal = AbortSignal.any([controller.signal, deadline]);
      try {
        const { patients } = await api("/doctor/patients", { signal });
        signal.throwIfAborted();
        const active = patients.find(({ id }) => id === selectedId) ?? patients[0];
        setView((previous) => ({
          patients,
          activeId: active?.id ?? "",
          loaded: active && previous?.activeId === active.id ? previous.loaded : null,
        }));
        if (!active) return;
        const query = new URLSearchParams({ date });
        const { reports } = await api("/doctor/patients/" + encodeURIComponent(active.id) + "/reports?" + query, { signal });
        signal.throwIfAborted();
        setView({ patients, activeId: active.id, loaded: { requestKey, reports } });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error.status === 401) {
          onUser(null);
          return;
        }
        const message = error.status === 403 || error.status === 404
          ? "You no longer have access to this report."
          : "Could not confirm access. Refresh to try again.";
        setView({ error: { message } });
      } finally {
        if (current === controller) current = null;
      }
    }

    function clearView() {
      current?.abort();
      current = null;
      setView(null);
    }
    function onFocus() {
      clearView();
      void verify();
    }
    function onVisibility() {
      if (document.visibilityState === "hidden") clearView();
      else onFocus();
    }

    void verify();
    const timer = setInterval(verify, RECHECK_MS);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      current?.abort();
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [requestKey, selectedId, date, attempt, onUser]);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      await api("/auth/logout", { method: "POST" });
      onUser(null);
    } catch (error) {
      setSignOutError(error);
      setSigningOut(false);
    }
  }

  const loaded = view?.loaded?.requestKey === requestKey ? view.loaded.reports : null;
  const chosenId = view?.patients?.some(({ id }) => id === selectedId) ? selectedId : view?.activeId;
  return <main className={signedIn ? "dashboard dashboard-enter" : "dashboard"}>
    <DashboardHeading heading={heading} label="DOCTOR VIEW" title="Patient reports"
      subtitle={`Signed in as ${user.name}. Reports are read-only.`} busy={signingOut} onSignOut={signOut}/>
    <Message error={signOutError}/>
    {view?.error ? <section className="card doctor-feedback">
      <Message error={view.error}/>
      <button type="button" className="secondary" onClick={() => {
        setView(null);
        setAttempt((value) => value + 1);
      }}>Refresh reports</button>
    </section> : !view ? <Loading>Checking patient access…</Loading> :
      !view.patients.length ? <section className="card doctor-feedback"><p>No patients are assigned to this account.</p></section> :
      <>
        <section className="toolbar doctor-toolbar" aria-label="Report filters">
          <label>Patient<select value={chosenId} onChange={(event) => setSelectedId(event.target.value)}>
            {view.patients.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <label>View date<input type="date" value={date} max={today}
            onChange={(event) => { if (event.target.value) setDate(event.target.value); }}/></label>
        </section>
        {loaded && !signingOut ? <ReportCards className="doctor-reports" label="Selected patient reports" reports={loaded}/>
          : <Loading>{signingOut ? "Signing out…" : "Loading patient reports…"}</Loading>}
      </>}
  </main>;
}
