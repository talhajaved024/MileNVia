import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { expectNoAxeViolations } from '@/test/axe';
import { BarList, ColumnChart, LineChart } from './charts';

const points = [
  { label: 'Mon', value: 6 },
  { label: 'Tue', value: 4 },
  { label: 'Wed', value: 1 },
];

describe('LineChart', () => {
  it('has a legend for two series, a keyboard crosshair tooltip and a data table', async () => {
    const { container } = render(
      <LineChart title="Burndown" xLabel="Day" format={(v) => `${v}h`} series={[{ name: 'Remaining', tone: 'accent', points }, { name: 'Ideal', tone: 'muted', dashed: true, points: points.map((p) => ({ ...p, value: p.value + 1 })) }]} />,
    );
    expect(screen.getAllByText('Remaining').length).toBeGreaterThanOrEqual(2); // legend + table header
    const chart = screen.getByRole('img', { name: /Burndown/ });
    fireEvent.keyDown(chart, { key: 'ArrowRight' });
    const tip = screen.getByRole('status');
    expect(within(tip).getByText('Mon')).toBeInTheDocument();
    expect(within(tip).getByText('6h')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Burndown' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    await expectNoAxeViolations(container);
  });
});

describe('ColumnChart', () => {
  it('labels every column for assistive technology', async () => {
    const { container } = render(<ColumnChart title="Throughput" xLabel="Day" yLabel="completed" format={String} points={points} />);
    expect(screen.getByRole('img', { name: 'Tue: 4 completed' })).toBeInTheDocument();
    await expectNoAxeViolations(container);
  });
});

describe('BarList', () => {
  it('shows each value as text next to its bar', () => {
    render(<BarList title="Workload" format={(v) => `${v} open`} rows={[{ key: 'a', label: 'Ada', value: 3 }, { key: 'b', label: 'Bo', value: 0 }]} />);
    expect(screen.getByRole('list', { name: 'Workload' })).toBeInTheDocument();
    expect(screen.getByText('3 open')).toBeInTheDocument();
    expect(screen.getByText('0 open')).toBeInTheDocument();
  });
});
