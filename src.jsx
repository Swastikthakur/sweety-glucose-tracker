import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import DoctorDesk from "./DoctorDesk.jsx";
import { api, DashboardHeading, formatDate, Loading, Message, ReportCards, Spinner } from "./ui.jsx";

const GlucoseTrend = lazy(() => import("./GlucoseTrend.jsx"));

const slots = ["Morning (fasting)", "After breakfast", "After lunch", "After dinner"];
const FULL_DAY = "You can add only 4 readings per day.";
const blank = (date) => ({ date, slot: "", value: "" });

function NotFound() {
  return <main className="dashboard">
    <section className="card not-found" aria-labelledby="not-found-heading">
      <p className="eyebrow">ERROR 404</p>
      <h1 id="not-found-heading">Page not found</h1>
      <p className="muted">This link does not lead to a page in Sweety.</p>
      <a className="home-link" href="/">Back to Sweety</a>
    </section>
  </main>;
}

function Auth({ onUser }) {
  const [signup, setSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const progress = signup ? "Creating your account…" : "Signing in…";

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(event.currentTarget));
    setError(null);
    setBusy(true);
    try {
      const { user } = await api("/auth/" + (signup ? "signup" : "login"), { method: "POST", data });
      onUser(user);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-layout">
    <section className="welcome">
      <div className="eyebrow">YOUR DAILY GLUCOSE LOG</div>
      <h1>A clearer view of your readings.</h1>
      <p>Log up to four readings a day and review your history in one place.</p>
      <div className="pulse" aria-hidden="true">
        <svg viewBox="0 0 260 75"><path d="M2 42h60l15-17 19 35 22-58 19 40h123" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/></svg>
      </div>
    </section>
    <section className="card auth-card">
      <h2>{signup ? "Create an account" : "Sign in"}</h2>
      <p className="muted">{signup ? "Start a private log." : "Open your personal glucose log."}</p>
      <form onSubmit={submit} key={String(signup)}>
        {signup && <label>Name<input name="name" autoComplete="name" required maxLength={80}/></label>}
        <label>Email<input type="email" name="email" autoComplete="email" required maxLength={254}/></label>
        <label>Password<input type="password" name="password" autoComplete={signup ? "new-password" : "current-password"}
          required minLength={signup ? 8 : undefined}/></label>
        {signup && <p className="hint">Use at least 8 characters.</p>}
        <Message error={error}/>
        <button className="pending-button" type="submit" disabled={busy}>
          {busy && <Spinner/>}{busy ? progress : signup ? "Create account" : "Sign in"}
        </button>
        <span className="sr-only" role="status">{busy ? progress : ""}</span>
      </form>
      <button type="button" className="slim" disabled={busy} onClick={() => { setSignup(!signup); setError(null); }}>
        {signup ? "Already have an account? Sign in" : "New here? Create an account"}
      </button>
    </section>
  </main>;
}

function ReadingHistory({ version, onSelectDate, onUser, pending }) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState(null);
  const key = `${page}:${version}:${retry}`;
  const current = state?.key === key ? state : null;

  useEffect(() => {
    const controller = new AbortController();
    api(`/readings?page=${page}&limit=20`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, result.totalPages);
        if (page > lastPage) setPage(lastPage);
        else setState({ key, result });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error.status === 401) onUser(null);
        else setState({ key, error });
      });
    return () => controller.abort();
  }, [page, key, onUser]);

  const result = current?.result;
  return <section className="card history" aria-labelledby="reading-history-heading">
    <h3 id="reading-history-heading">Reading history</h3>
    <p className="hint">Newest first. Select a date to open its daily log.</p>
    {current?.error ? <>
      <Message error={current.error}/>
      <button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>Retry history</button>
    </> : !result ? <Loading>Loading history…</Loading>
      : result.readings.length ? <table>
        <caption className="sr-only">Paginated glucose readings</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Time slot</th><th scope="col">mg/dL</th></tr></thead>
        <tbody>{result.readings.map((row) => <tr key={row.id}>
          <td><button type="button" className="slim" disabled={pending}
            onClick={() => onSelectDate(row.date)}>{formatDate(row.date)}</button></td>
          <td>{slots[row.slot - 1]}</td><td className="value">{row.value}</td>
        </tr>)}</tbody>
      </table> : <p className="empty">No readings in your history yet.</p>}
    {(!result || result.totalPages > 1) && <nav className="history-pages" aria-label="Reading history pages">
      <button type="button" className="secondary" disabled={pending || !result || page === 1}
        onClick={() => setPage((value) => value - 1)}>Previous</button>
      <span className="hint" role="status">{result ? `Page ${page} of ${result.totalPages}` : `Page ${page}`}</span>
      <button type="button" className="secondary" disabled={pending || !result || page >= result.totalPages}
        onClick={() => setPage((value) => value + 1)}>Next</button>
    </nav>}
  </section>;
}

export function Dashboard({ user, today, onUser, signedIn = false }) {
  const heading = useRef(null);
  const [date, setDate] = useState(today);
  const [form, setForm] = useState(() => blank(today));
  const [editing, setEditing] = useState(null);
  const [data, setData] = useState(null);
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState(null);
  const [fetchError, setFetchError] = useState(null);
  const [removal, setRemoval] = useState(null);
  const reportData = data?.date === date && data.version === version ? data.reports : null;
  const loadError = fetchError?.date === date && fetchError.version === version && fetchError.error;
  const rows = reportData?.daily.readings ?? [];
  const occupied = new Set(form.date === date ? rows.map((row) => row.slot) : []);
  const originalSlot = rows.find((row) => row.id === editing && row.date === form.date)?.slot;
  const nextSlot = slots.findIndex((_, index) => !occupied.has(index + 1)) + 1;
  const fullDay = !editing && occupied.size === slots.length;
  const waitingForSlots = !editing && form.date === date && !reportData && !loadError;
  const suggestedSlot = nextSlot ? String(nextSlot) : "";
  const formSlot = !editing && occupied.has(Number(form.slot)) ? "" : form.slot;
  const selectedSlot = fullDay || waitingForSlots ? "" : formSlot || suggestedSlot;

  useEffect(() => {
    if (signedIn) heading.current?.focus({ preventScroll: true });
  }, [signedIn]);

  useEffect(() => {
    const controller = new AbortController();
    api("/reports?date=" + encodeURIComponent(date), { signal: controller.signal })
      .then(({ reports, trend }) => {
        if (controller.signal.aborted) return;
        setData({ date, version, reports, trend });
        setFetchError(null);
      })
      .catch((err) => {
        if (err.name === "AbortError") return;
        if (err.status === 401) onUser(null);
        else setFetchError({ date, version, error: err });
      });
    return () => controller.abort();
  }, [date, version, onUser]);

  function selectDate(newDate) {
    if (!newDate) return;
    setDate(newDate); setForm(blank(newDate)); setEditing(null); setRemoval(null); setFormError(null); setNotice("");
  }

  function change(field, value) {
    if (field === "date") {
      if (!editing && value && value <= today) {
        setDate(value);
        setRemoval(null);
      }
      setForm((current) => ({ ...current, date: value, slot: editing ? current.slot : "" }));
    } else {
      setForm((current) => ({ ...current, [field]: value }));
    }
    setFormError(null);
    setNotice("");
  }

  function edit(row) {
    setForm({ date: row.date, slot: String(row.slot), value: String(row.value) });
    setEditing(row.id); setRemoval(null); setFormError(null); setNotice("");
    document.getElementById("reading-value")?.focus();
  }

  async function mutate(operation, path, payload, success) {
    setNotice(""); setFormError(null); setPending(true);
    try {
      await api(path, { method: operation, data: payload });
      const destination = payload?.date ?? date;
      setDate(destination); setForm(blank(destination)); setEditing(null);
      setRemoval(null); setVersion((number) => number + 1); setNotice(success);
    } catch (err) {
      if (err.status === 401) onUser(null);
      else setFormError(err);
    } finally {
      setPending(false);
    }
  }

  function save(event) {
    event.preventDefault();
    if (pending || fullDay || waitingForSlots) return;
    mutate(editing ? "PUT" : "POST", editing ? "/readings/" + editing : "/readings",
      { date: form.date, slot: Number(selectedSlot), value: form.value === "" ? null : Number(form.value) },
      editing ? "Reading updated." : "Reading added.");
  }

  async function logout() {
    setPending(true); setFormError(null);
    try { await api("/auth/logout", { method: "POST" }); onUser(null); }
    catch (err) {
      if (err.status === 401) onUser(null);
      else setFormError(err);
    }
    finally { setPending(false); }
  }

  return <main className={signedIn ? "dashboard dashboard-enter" : "dashboard"}>
    <DashboardHeading heading={heading} label="PERSONAL LOG" title="Glucose journal"
      subtitle={`Signed in as ${user.name}`} busy={pending} onSignOut={logout}/>
    <section className="toolbar" aria-label="Report date">
      <label>View date <input type="date" value={date} max={today}
        disabled={pending} onChange={(event) => selectDate(event.target.value)} /></label>
      <span className="hint">Values in mg/dL</span>
    </section>
    <div className="layout">
      <section className="card entry">
        <h2>{editing ? "Edit reading" : "Add reading"}</h2>
        <p className="muted">{editing ? "One reading per time slot." : "Changing the date also updates the reports."}</p>
        <form onSubmit={save} noValidate>
          <label>Date<input type="date" max={today} value={form.date} required
            onChange={(event) => change("date", event.target.value)}/></label>
          <label>Time slot<select value={selectedSlot} disabled={fullDay || waitingForSlots} onChange={(event) => change("slot", event.target.value)}>
            {waitingForSlots && <option value="">Checking available slots…</option>}
            {fullDay && <option value="">All slots are filled</option>}
            {slots.map((slot, i) => {
              const logged = occupied.has(i + 1) && originalSlot !== i + 1;
              return <option key={slot} value={i + 1} disabled={logged}>{slot}{logged ? " (logged)" : ""}</option>;
            })}
          </select></label>
          <label>Glucose (mg/dL)<input type="number" id="reading-value" min="40" max="600" step="1"
            inputMode="numeric" required value={form.value} placeholder="e.g. 105"
            disabled={fullDay} aria-invalid={formError?.field === "value" || undefined}
            onChange={(event) => change("value", event.target.value)}/></label>
          <div className="actions">
            <button className="pending-button" disabled={pending || fullDay || waitingForSlots} type="submit">
              {pending && <Spinner/>}{pending ? "Working…" : editing ? "Save changes" : "Add reading"}
            </button>
            {editing && <button className="secondary" disabled={pending} type="button"
              onClick={() => { setEditing(null); setForm(blank(date)); setFormError(null); }}>Cancel edit</button>}
          </div>
        </form>
        {fullDay ? <p className="hint" role="status"><span>{FULL_DAY}</span> You can edit a logged reading below.</p>
          : <Message error={formError}/>}
        <p className="success" role="status">{notice && <>
          <svg className="success-mark" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 8l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          {notice}
        </>}</p>
      </section>
      <section className="results" aria-label="Reports">
        <div className="section-head"><h2>Reports</h2><span className="hint">{formatDate(date)}</span></div>
        {loadError ? <><Message error={loadError}/><button className="secondary" onClick={() => setVersion(version + 1)}>Try again</button></>
          : !reportData ? <Loading>Loading readings…</Loading> : <>
            <ReportCards className="reports" reports={reportData}/>
            <Suspense fallback={<Loading>Loading chart…</Loading>}>
              <GlucoseTrend range={reportData.monthToDate} readings={data.trend} slots={slots}/>
            </Suspense>
            <div className="card details">
              <h3>Daily readings</h3>
              {rows.length ? <table>
                <caption className="sr-only">Readings on {formatDate(date)}</caption>
                <thead><tr><th scope="col">Time slot</th><th scope="col">mg/dL</th><th scope="col">Actions</th></tr></thead>
                <tbody>{rows.map((row) => <tr key={row.id}>
                  <td>{slots[row.slot - 1]}</td><td className="value">{row.value}</td>
                  <td><div className="row-actions">
                    <button type="button" className="slim" disabled={pending} onClick={() => edit(row)}
                      aria-label={"Edit " + slots[row.slot - 1]}>Edit</button>
                    <button type="button" className="slim danger" disabled={pending} onClick={() => setRemoval(row.id)}
                      aria-label={"Delete " + slots[row.slot - 1]}>Delete</button>
                  </div></td>
                </tr>)}</tbody>
              </table> : <p className="empty">No readings for this date. Add one using the form.</p>}
              {removal && <div className="confirm" role="group" aria-label="Confirm deletion">
                <span>Delete this reading?</span>
                <button className="delete" type="button" disabled={pending}
                  onClick={() => mutate("DELETE", "/readings/" + removal, null, "Reading deleted.")}>Delete reading</button>
                <button className="secondary" type="button" disabled={pending} onClick={() => setRemoval(null)}>Cancel</button>
              </div>}
            </div>
          </>}
        <ReadingHistory version={version} onSelectDate={selectDate} onUser={onUser} pending={pending}/>
      </section>
    </div>
  </main>;
}

export function Journal() {
  const [signedIn, setSignedIn] = useState(false);
  const [user, setUser] = useState(undefined);
  const [today, setToday] = useState(null);
  const [initialError, setInitialError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    Promise.all([
      api("/today", options),
      api("/auth/me", options).catch((error) => { if (error.status === 401) return { user: null }; throw error; }),
    ]).then(([calendar, auth]) => { setToday(calendar.date); setUser(auth.user); })
      .catch((err) => { if (err.name !== "AbortError") setInitialError(err); });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    let pending = false;

    async function refreshDate() {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
        const calendar = await api("/today", { signal });
        if (!signal.aborted) setToday(calendar.date);
      } catch {
        // Keep the last known date if the connection drops.
      } finally {
        pending = false;
      }
    }

    const timer = setInterval(refreshDate, 60_000);
    window.addEventListener("focus", refreshDate);
    document.addEventListener("visibilitychange", refreshDate);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", refreshDate);
      document.removeEventListener("visibilitychange", refreshDate);
    };
  }, [user]);

  function onSignIn(account) {
    setSignedIn(true);
    setUser(account);
  }

  if (initialError) return <main className="dashboard">
    <Message error={initialError}/>
    <button onClick={() => { setInitialError(null); setAttempt(attempt + 1); }}>Try again</button>
  </main>;

  if (user === undefined) return <main className="dashboard">
    <section className="card startup"><Loading>Opening Sweety…</Loading></section>
  </main>;

  if (!user) return <Auth onUser={onSignIn}/>;
  const Screen = user.role === "doctor" ? DoctorDesk : Dashboard;
  return <Screen user={user} today={today} onUser={setUser} signedIn={signedIn}/>;
}

function App() {
  const knownPage = ["/", "/index.html"].includes(window.location.pathname);
  return <>
    <header className="top"><div><span className="brand-icon" aria-hidden="true">S</span> Sweety</div><span className="top-note">GLUCOSE LOG</span></header>
    {knownPage ? <Journal/> : <NotFound/>}
    <footer>Personal tracking demo. Not medical advice.</footer>
  </>;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App/>);
