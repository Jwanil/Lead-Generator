'use client';

import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface ScorePoint {
  label: string;
  conversion: number | null;
  fit: number | null;
}

export function ScoreChart({
  points,
  ariaLabel,
  conversionLabel,
  fitLabel,
}: {
  points: ScorePoint[];
  ariaLabel: string;
  conversionLabel: string;
  fitLabel: string;
}) {
  return (
    <div role="img" aria-label={ariaLabel} className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
          <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} width={32} />
          <Tooltip />
          <Legend />
          <Line
            type="monotone"
            dataKey="conversion"
            name={conversionLabel}
            stroke="#1d4ed8"
            strokeWidth={2}
            dot
            connectNulls
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="fit"
            name={fitLabel}
            stroke="#b45309"
            strokeWidth={2}
            strokeDasharray="5 3"
            dot
            connectNulls
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
