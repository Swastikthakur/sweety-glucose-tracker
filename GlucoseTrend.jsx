import React, { useState } from "react";
import {
  CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

const DAY_MS = 86_400_000;
const dateAtMidnight = (date) => Date.parse(date + "T00:00:00Z");
const axisDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

export default function GlucoseTrend({ range, readings, slots }) {
  const [selection, setSelection] = useState(null);
  const rangeKey = range.start + ":" + range.end;
  const selectedDate = selection?.range === rangeKey ? selection.date : range.end;
  const selectDate = (date) => setSelection({ range: rangeKey, date });

  const start = dateAtMidnight(range.start);
  const end = dateAtMidnight(range.end);
  const days = Math.round((end - start) / DAY_MS) + 1;
  const step = Math.max(1, Math.ceil(days / 4));
  const ticks = Array.from({ length: Math.ceil(days / step) }, (_, i) => start + i * step * DAY_MS);
  const points = readings.map((reading) => ({
    ...reading,
    // Place the four named slots in order without assuming exact measurement times.
    position: dateAtMidnight(reading.date) + (reading.slot - 0.5) * DAY_MS / 4,
  }));

  const dates = Array.from({ length: days }, (_, i) => new Date(start + i * DAY_MS).toISOString().slice(0, 10));
  const selectedStart = dateAtMidnight(selectedDate);
  const readingsBySlot = new Map(readings.filter((row) => row.date === selectedDate).map((row) => [row.slot, row.value]));
  const selectedLabel = fullDate.format(selectedStart);

  function readingDot({ cx, cy, payload }, active = false) {
    const selected = payload.date === selectedDate;
    return <g key={payload.position} className="replay-dot" pointerEvents={active ? "none" : "auto"} onClick={() => selectDate(payload.date)}>
      <circle cx={cx} cy={cy} r={8} fill="transparent"/>
      <circle cx={cx} cy={cy}
        r={active ? 5 : selected ? 4.5 : points.length > 40 ? 1.5 : 3}
        fill={selected ? "#184a37" : "#fff"} stroke="#24694f" strokeWidth={1.5}/>
    </g>;
  }

  return <section className="card trend" aria-labelledby="trend-heading">
    <h3 id="trend-heading">Monthly glucose trend</h3>
    <p className="hint">{fullDate.format(start)} to {fullDate.format(end)} · mg/dL</p>
    {points.length > 0 && <p className="hint">Select a point to replay its day, or choose a date below.</p>}
    {points.length === 0 ? <p className="empty">No readings to plot for this period.</p>
      : <div className="trend-plot">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={points} margin={{ top: 10, right: 13, bottom: 5, left: 0 }}
            title="Month-to-date glucose readings in mg/dL">
            <CartesianGrid stroke="#dbe5db" vertical={false}/>
            <XAxis type="number" dataKey="position" domain={[start, end + DAY_MS]} ticks={ticks}
              tickFormatter={(value) => axisDate.format(value)} tick={{ fontSize: 11 }} minTickGap={12}/>
            <YAxis width={40} tick={{ fontSize: 11 }} domain={["auto", "auto"]}/>
            <ReferenceArea
              x1={selectedStart} x2={selectedStart + DAY_MS}
              fill="#dcefe3" fillOpacity={0.8} stroke="none" pointerEvents="none"/>
            <Tooltip isAnimationActive={false} content={({ active, payload }) => {
              const point = payload?.[0]?.payload;
              if (!active || !point) return null;
              return <div className="trend-tooltip">
                <strong>{point.value} mg/dL</strong>
                <p>{fullDate.format(dateAtMidnight(point.date))}, {slots[point.slot - 1]}</p>
              </div>;
            }}/>
            <Line dataKey="value" name="Glucose" stroke="#24694f" strokeWidth={2.5}
              dot={(point) => readingDot(point)} activeDot={(point) => readingDot(point, true)}
              isAnimationActive={false}/>
          </LineChart>
        </ResponsiveContainer>
      </div>}
    <section className="replay" aria-labelledby="replay-heading">
      <div className="replay-header">
        <div>
          <h3 id="replay-heading">Day Replay</h3>
          <p className="hint">{selectedLabel} · {readingsBySlot.size} of {slots.length} logged</p>
        </div>
        <label className="replay-date">Replay date
          <select value={selectedDate} onChange={(event) => selectDate(event.target.value)}>
            {dates.map((date) => <option key={date} value={date}>{fullDate.format(dateAtMidnight(date))}</option>)}
          </select>
        </label>
      </div>
      <p role="status" className="sr-only">{selectedLabel}: {slots.map((slot, i) => {
        const value = readingsBySlot.get(i + 1);
        return slot + ": " + (value === undefined ? "Not logged" : value + " mg/dL");
      }).join(". ")}</p>
      <dl key={selectedDate} className="replay-slots">
        {slots.map((slot, i) => {
          const value = readingsBySlot.get(i + 1);
          return <div key={slot} className={value === undefined ? "replay-slot replay-empty" : "replay-slot"}
            style={{ "--replay-index": i }}>
            <dt>{slot}</dt>
            <dd>{value === undefined ? "Not logged" : <><strong>{value}</strong> <span>mg/dL</span></>}</dd>
          </div>;
        })}
      </dl>
    </section>
  </section>;
}
