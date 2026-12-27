import { useEffect, useMemo, useState } from 'react';
import type { Deal } from '../lib/data';
import { dealUnits, fmtDate, fmtDealAmount, fmtInt, STAGE_ORDER } from '../lib/data';
import {
  IconArrowUpRight,
  IconChevronLeft,
  IconChevronRight,
  IconDown,
  IconSort,
  IconUp,
} from './Icons';

export type DealColumn = 'date' | 'week' | 'company' | 'amount' | 'stage' | 'sector' | 'hq' | 'source';

const COLUMN_DEFS: Record<DealColumn, { label: string; num?: boolean }> = {
  date: { label: 'Date' },
  week: { label: 'Week' },
  company: { label: 'Company' },
  amount: { label: 'Amount', num: true },
  stage: { label: 'Stage' },
  sector: { label: 'Sector' },
  hq: { label: 'HQ' },
  source: { label: 'Source' },
};

type SortDir = 'asc' | 'desc';

interface DealTableProps {
  deals: Deal[];
  columns?: DealColumn[];
  pageSize?: number;
  paginated?: boolean;
  initialSort?: { key: DealColumn; dir: SortDir };
  emptyText?: string;
  dense?: boolean;
}

function compareDeals(a: Deal, b: Deal, key: DealColumn): number {
  switch (key) {
    case 'date':
    case 'week':
      return (a.ts || 0) - (b.ts || 0);
    case 'company':
      return a.company.localeCompare(b.company);
    case 'amount':
      return (a.amountM ?? -1) - (b.amountM ?? -1);
    case 'stage': {
      const d = STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage);
      return d !== 0 ? d : a.series.localeCompare(b.series);
    }
    case 'sector':
      return a.sector.localeCompare(b.sector);
    case 'hq':
      return (a.city || '~').localeCompare(b.city || '~');
    case 'source':
      return a.sourceUrl.localeCompare(b.sourceUrl);
  }
}

export function DealTable({
  deals,
  columns,
  pageSize = 25,
  paginated = true,
  initialSort = { key: 'date', dir: 'desc' },
  emptyText = 'No deals match the current filters.',
  dense = false,
}: DealTableProps) {
  const cols = columns ?? (Object.keys(COLUMN_DEFS) as DealColumn[]);
  const [sort, setSort] = useState<{ key: DealColumn; dir: SortDir }>(initialSort);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(pageSize);

  useEffect(() => {
    setPage(1);
  }, [deals, sort, size]);

  const sorted = useMemo(() => {
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...deals].sort((a, b) => {
      const c = compareDeals(a, b, sort.key);
      if (c !== 0) return c * dir;
      return (b.ts || 0) - (a.ts || 0) || (b.amountM ?? 0) - (a.amountM ?? 0);
    });
  }, [deals, sort]);

  const total = sorted.length;
  const unitsTotal = useMemo(() => deals.reduce((s, d) => s + dealUnits(d), 0), [deals]);
  const pageCount = Math.max(1, Math.ceil(total / size));
  const safePage = Math.min(page, pageCount);
  const start = paginated ? (safePage - 1) * size : 0;
  const visible = sorted.slice(start, start + size);

  const toggleSort = (key: DealColumn) => {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'amount' || key === 'date' || key === 'week' ? 'desc' : 'asc' },
    );
  };

  if (!total) {
    return <div className="table-empty">{emptyText}</div>;
  }

  return (
    <div className="deal-table">
      <div className="table-wrap">
        <table className={`data-table${dense ? ' dense' : ''}`}>
          <thead>
            <tr>
              {cols.map((col) => {
                const def = COLUMN_DEFS[col];
                const active = sort.key === col;
                return (
                  <th
                    key={col}
                    className={def.num ? 'num' : ''}
                    aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  >
                    {col === 'source' ? (
                      <span className="th-plain">{def.label}</span>
                    ) : (
                      <button
                        type="button"
                        className={`sort-btn${active ? ' active' : ''}`}
                        onClick={() => toggleSort(col)}
                        title={`Sort by ${def.label.toLowerCase()}`}
                      >
                        {def.label}
                        {active ? (
                          sort.dir === 'asc' ? (
                            <IconUp size={11} />
                          ) : (
                            <IconDown size={11} />
                          )
                        ) : (
                          <IconSort size={11} className="sort-idle" />
                        )}
                      </button>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.map((d) => (
              <tr key={d.id}>
                {cols.map((col) => {
                  switch (col) {
                    case 'date':
                      return (
                        <td key={col} className="nowrap tab-num muted-2">
                          {fmtDate(d.date)}
                        </td>
                      );
                    case 'week':
                      return (
                        <td key={col} className="nowrap">
                          <span className="week-chip">{d.week}</span>
                        </td>
                      );
                    case 'company':
                      return (
                        <td key={col} className="co-cell">
                          <span className="co-name">{d.company}</span>
                          {d.unnamedDeals != null && (
                            <span className="unnamed-note">
                              {d.unnamedDeals > 0
                                ? `${fmtInt(d.unnamedDeals)} unnamed round${d.unnamedDeals === 1 ? '' : 's'}`
                                : 'undisclosed amounts'}
                            </span>
                          )}
                        </td>
                      );
                    case 'amount':
                      return (
                        <td key={col} className={`num tab-num amount-cell${d.amountM == null ? ' undisclosed' : ''}`}>
                          {fmtDealAmount(d.amountM)}
                        </td>
                      );
                    case 'stage':
                      return (
                        <td key={col} className="nowrap">
                          <span className="tag">{d.series || 'Undisclosed'}</span>
                        </td>
                      );
                    case 'sector':
                      return (
                        <td key={col} className="sector-cell">
                          <span className="sector-text" title={`${d.sector || 'Unclassified'} · ${d.sectorMacro}`}>
                            {d.sector || d.sectorMacro}
                          </span>
                        </td>
                      );
                    case 'hq':
                      return (
                        <td key={col} className="nowrap muted-2">
                          {d.city || '—'}
                        </td>
                      );
                    case 'source':
                      return (
                        <td key={col} className="nowrap">
                          {d.sourceUrl ? (
                            <a
                              className="ext-btn"
                              href={d.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Source for ${d.company}`}
                              title="Open source article"
                            >
                              <IconArrowUpRight size={15} />
                            </a>
                          ) : (
                            <span className="muted-3">—</span>
                          )}
                        </td>
                      );
                  }
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {paginated && (
        <div className="table-foot">
          <span className="table-count">
            Showing <strong>{fmtInt(start + 1)}</strong>–<strong>{fmtInt(Math.min(start + size, total))}</strong>{' '}
            of <strong>{fmtInt(total)}</strong> rows
            {unitsTotal !== total ? (
              <>
                {' '}
                · <strong>{fmtInt(unitsTotal)}</strong> deals incl. unnamed rounds
              </>
            ) : null}
          </span>
          <div className="table-pager">
            <label className="pager-size">
              <span className="sr-only">Rows per page</span>
              <select value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Rows per page">
                {[25, 50, 100].map((n) => (
                  <option key={n} value={n}>
                    {n} / page
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="pager-btn"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              aria-label="Previous page"
            >
              <IconChevronLeft size={15} />
            </button>
            <span className="pager-label">
              Page {fmtInt(safePage)} of {fmtInt(pageCount)}
            </span>
            <button
              type="button"
              className="pager-btn"
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              disabled={safePage >= pageCount}
              aria-label="Next page"
            >
              <IconChevronRight size={15} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
