import React from "react";

const reportLabels = [
  ["daily", "Daily"], ["monthToDate", "Month to date"], ["previousMonth", "Previous month"],
];
const formatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeZone: "UTC",
});
export const formatDate = (value) => formatter.format(new Date(value + "T00:00:00Z"));

function requestError(message, status, field) {
  return Object.assign(new Error(message), { status, field });
}

export async function api(path, options = {}) {
  const { method = "GET", data, signal } = options;
  let response;
  try {
    response = await fetch("/api" + path, {
      method, signal, credentials: "same-origin",
      ...(method !== "GET" ? {
        headers: { "Content-Type": "application/json", "X-Sweety-Request": "1" },
        body: JSON.stringify(data ?? {}),
      } : {}),
    });
  } catch {
    signal?.throwIfAborted();
    throw requestError("Could not reach Sweety. Check your connection and try again.");
  }
  if (response.status === 204 && (method === "DELETE" || path === "/auth/logout")) return null;
  let json;
  try {
    if (/^application\/(?:[\w.-]+\+)?json(?:\s*(?:;|$))/i.test(response.headers.get("Content-Type") ?? "")) {
      json = await response.json();
    }
  } catch {
    signal?.throwIfAborted();
  }
  signal?.throwIfAborted();
  if (!response.ok) {
    const error = json?.error;
    const fallback = response.status === 401
      ? "Sign in to continue."
      : response.status >= 500
        ? "Sweety is temporarily unavailable. Please try again."
        : "The request failed. Please try again.";
    throw requestError(
      response.status >= 500 || typeof error?.message !== "string" || !error.message.trim()
        ? fallback
        : error.message,
      response.status,
      error?.field,
    );
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    throw requestError("Sweety returned an unexpected response. Please try again.", response.status);
  }
  return json;
}

export function Message({ error }) {
  if (!error) return null;
  return <p className="error" role="alert">{error.message}</p>;
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true"/>;
}

export function Loading({ children }) {
  return <p className="loading" role="status"><Spinner/>{children}</p>;
}

function ReportCard({ title, report }) {
  return <article className="card report">
    <h3>{title}</h3>
    <p className="hint">{formatDate(report.start)}{report.end !== report.start ? " to " + formatDate(report.end) : ""}</p>
    {report.count ? <dl className="numbers">
      <div><dt>Average</dt><dd>{report.average.toFixed(1)}</dd></div>
      <div><dt>Lowest</dt><dd>{report.lowest}</dd></div>
      <div><dt>Highest</dt><dd>{report.highest}</dd></div>
      <div><dt>Count</dt><dd>{report.count}</dd></div>
    </dl> : <p className="empty">No readings for this period.</p>}
  </article>;
}

export function DashboardHeading({ heading, label, title, subtitle, busy, onSignOut }) {
  return <section className="intro">
    <div>
      <div className="eyebrow">{label}</div>
      <h1 tabIndex={-1} ref={heading}>{title}</h1>
      <p className="muted">{subtitle}</p>
    </div>
    <button type="button" className="secondary" disabled={busy} onClick={onSignOut}>Sign out</button>
  </section>;
}

export function ReportCards({ className, reports, label }) {
  return <div className={className} aria-label={label}>
    {reportLabels.map(([key, title]) => <ReportCard key={key} title={title} report={reports[key]}/>)}
  </div>;
}
