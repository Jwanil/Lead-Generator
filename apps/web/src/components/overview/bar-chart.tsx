'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface BarDatum {
  name: string;
  value: number;
  colour?: string;
}

/**
 * A horizontal-category bar chart plus a visually hidden table with the same numbers, so a
 * screen reader gets the data without the SVG.
 */
export function BarChartWithTable({
  title,
  nameHeader,
  valueHeader,
  tableCaption,
  data,
}: {
  title: string;
  nameHeader: string;
  valueHeader: string;
  tableCaption: string;
  data: BarDatum[];
}) {
  return (
    <div>
      <div role="img" aria-label={title} className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} />
            <YAxis allowDecimals={false} width={32} />
            <Tooltip />
            <Bar dataKey="value" fill="#334155" isAnimationActive={false}>
              {data.map((d) => (
                <Cell key={d.name} fill={d.colour ?? '#334155'} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <table className="sr-only">
        <caption>{tableCaption}</caption>
        <thead>
          <tr>
            <th scope="col">{nameHeader}</th>
            <th scope="col">{valueHeader}</th>
          </tr>
        </thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.name}>
              <th scope="row">{d.name}</th>
              <td>{d.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
