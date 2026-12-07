import React from "react";
import {
  CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

const DAY_MS = 86_400_000;
const dateAtMidnight = (date) => Date.parse(date + "T00:00:00Z");
const axisDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

export default function GlucoseTrend({ range, readings, slots }) {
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

  return <section className="card trend" aria-labelledby="trend-heading">
    <h3 id="trend-heading">Monthly glucose trend</h3>
    <p className="hint">{fullDate.format(start)} to {fullDate.format(end)} · mg/dL</p>
    {points.length === 0 ? <p className="empty">No readings to plot for this period.</p>
      : <div className="trend-plot">
        <ResponsiveContainer width="100%" height={220} minWidth={0}>
          <LineChart data={points} margin={{ top: 10, right: 13, bottom: 5, left: 0 }}
            title="Month-to-date glucose readings in mg/dL">
            <CartesianGrid stroke="#dbe5db" vertical={false}/>
            <XAxis type="number" dataKey="position" domain={[start, end + DAY_MS]} ticks={ticks}
              tickFormatter={(value) => axisDate.format(value)} tick={{ fontSize: 11 }} minTickGap={12}/>
            <YAxis width={40} tick={{ fontSize: 11 }} domain={["auto", "auto"]}/>
            <Tooltip isAnimationActive={false} content={({ active, payload }) => {
              const point = payload?.[0]?.payload;
              if (!active || !point) return null;
              return <div className="trend-tooltip">
                <strong>{point.value} mg/dL</strong>
                <p>{fullDate.format(dateAtMidnight(point.date))}, {slots[point.slot - 1]}</p>
              </div>;
            }}/>
            <Line dataKey="value" name="Glucose" stroke="#24694f" strokeWidth={2.5}
              dot={{ r: points.length > 40 ? 1.5 : 3 }} activeDot={{ r: 5 }} isAnimationActive={false}/>
          </LineChart>
        </ResponsiveContainer>
      </div>}
  </section>;
}
