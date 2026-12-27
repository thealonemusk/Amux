import { useState } from 'react';
import type { ReactNode } from 'react';
import { IconChart, IconTable } from './Icons';

interface ChartCardProps {
  title: string;
  subtitle?: string;
  headerRight?: ReactNode;
  tableView?: ReactNode;
  footnote?: string;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

export function ChartCard({
  title,
  subtitle,
  headerRight,
  tableView,
  footnote,
  children,
  className = '',
  bodyClassName = '',
}: ChartCardProps) {
  const [view, setView] = useState<'chart' | 'table'>('chart');

  return (
    <section className={`card ${className}`}>
      <div className="card-head">
        <div className="card-head-text">
          <h2 className="card-title">{title}</h2>
          {subtitle && <p className="card-sub">{subtitle}</p>}
        </div>
        <div className="card-tools">
          {headerRight}
          {tableView && (
            <div className="seg seg-icons" role="group" aria-label={`${title} view`}>
              <button
                type="button"
                className={view === 'chart' ? 'active' : ''}
                aria-pressed={view === 'chart'}
                onClick={() => setView('chart')}
                title="Chart view"
              >
                <IconChart size={14} />
                <span className="sr-only">Chart view</span>
              </button>
              <button
                type="button"
                className={view === 'table' ? 'active' : ''}
                aria-pressed={view === 'table'}
                onClick={() => setView('table')}
                title="Table view"
              >
                <IconTable size={14} />
                <span className="sr-only">Table view</span>
              </button>
            </div>
          )}
        </div>
      </div>
      <div className={`card-body ${bodyClassName}`}>
        {view === 'chart' || !tableView ? (
          children
        ) : (
          <div className="chart-table">{tableView}</div>
        )}
      </div>
      {footnote && <p className="card-note">{footnote}</p>}
    </section>
  );
}

interface SimpleTableProps {
  columns: string[];
  rows: (string | number | ReactNode)[][];
  align?: ('left' | 'right')[];
  footerRow?: (string | number | ReactNode)[];
}

export function SimpleTable({ columns, rows, align, footerRow }: SimpleTableProps) {
  const isNum = (i: number) => align?.[i] === 'right';
  return (
    <table className="mini-table">
      <thead>
        <tr>
          {columns.map((c, i) => (
            <th key={c} className={isNum(i) ? 'num' : ''}>
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, ri) => (
          <tr key={ri}>
            {r.map((cell, ci) => (
              <td key={ci} className={isNum(ci) ? 'num' : ''}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
        {rows.length === 0 && (
          <tr>
            <td colSpan={columns.length} className="mini-empty">
              No data for the current selection.
            </td>
          </tr>
        )}
      </tbody>
      {footerRow && (
        <tfoot>
          <tr>
            {footerRow.map((cell, ci) => (
              <td key={ci} className={isNum(ci) ? 'num' : ''}>
                {cell}
              </td>
            ))}
          </tr>
        </tfoot>
      )}
    </table>
  );
}
