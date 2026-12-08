import React from "react";

const reportLabels = [
  ["daily", "Daily"], ["monthToDate", "Month to date"], ["previousMonth", "Previous month"],
];
const formatter = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeZone: "UTC",
});
export const formatDate = (value) => formatter.format(new Date(value + "T00:00:00Z"));

export async function api(path, options = {}) {
  const { method = "GET", data, signal } = options;
  const response = await fetch("/api" + path, {
    method, signal, credentials: "same-origin",
    ...(method !== "GET" ? {
      headers: { "Content-Type": "application/json", "X-Sweety-Request": "1" },
      body: JSON.stringify(data ?? {}),
    } : {}),
  });
  if (response.status === 204) return null;
  const json = await response.json();
  if (!response.ok) {
    const err = new Error(json.error?.message ?? "The request failed.");
    Object.assign(err, { status: response.status, field: json.error?.field });
    throw err;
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
