import { useEffect, useMemo, useState } from 'react';
import type { ViewProps } from '../lib/appTypes';
import {
  companyRollup,
  fmtCapital,
  fmtDate,
  fmtInt,
  fmtPct,
  monthsBetween,
} from '../lib/data';
import type { CompanyRow } from '../lib/data';
import { IconChevronLeft, IconChevronRight, IconDown, IconSort, IconUp } from '../components/Icons';

type CoSortKey = 'company' | 'rounds' | 'totalM' | 'avgM' | 'firstDate' | 'lastDate' | 'latestStage' | 'sectors' | 'city';

const CO_COLS: { key: CoSortKey; label: string; num?: boolean }[] = [
  { key: 'company', label: 'Company' },
  { key: 'rounds', label: 'Rounds', num: true },
  { key: 'totalM', label: 'Total raised', num: true },
  { key: 'avgM', label: 'Avg round', num: true },
  { key: 'firstDate', label: 'First round' },
  { key: 'lastDate', label: 'Latest round' },
  { key: 'latestStage', label: 'Latest stage' },
  { key: 'sectors', label: 'Focus' },
  { key: 'city', label: 'Hub' },
];

function cmpCo(a: CompanyRow, b: CompanyRow, key: CoSortKey): number {
  switch (key) {
    case 'company':
      return a.company.localeCompare(b.company);
    case 'rounds':
      return a.rounds - b.rounds;
    case 'totalM':
      return a.totalM - b.totalM;
    case 'avgM':
      return (a.avgM ?? -1) - (b.avgM ?? -1);
    case 'firstDate':
      return a.firstDate.localeCompare(b.firstDate);
    case 'lastDate':
      return a.lastDate.localeCompare(b.lastDate);
    case 'latestStage':
      return a.latestStage.localeCompare(b.latestStage);
    case 'sectors':
      return a.sectors.localeCompare(b.sectors);
    case 'city':
      return (a.city || '~').localeCompare(b.city || '~');
  }
}

export default function Companies({ scopeDeals, scopeSummary }: ViewProps) {
  const [mode, setMode] = useState<'repeat' | 'all'>('repeat');
  const [sort, setSort] = useState<{ key: CoSortKey; dir: 'asc' | 'desc' }>({
    key: 'totalM',
    dir: 'desc',
  });
  const [page, setPage] = useState(1);
  const SIZE = 25;

  const all = useMemo(() => companyRollup(scopeDeals), [scopeDeals]);
  const repeat = useMemo(() => all.filter((r) => r.rounds > 1), [all]);
  const rows = mode === 'repeat' ? repeat : all;

  const repeatCapital = useMemo(() => repeat.reduce((s, r) => s + r.totalM, 0), [repeat]);
  const repeatShare = scopeSummary.totalM ? repeatCapital / scopeSummary.totalM : 0;
  const followOnRounds = useMemo(
    () => repeat.reduce((s, r) => s + (Math.max(0, r.rounds - 1)), 0),
    [repeat],
  );

  const sorted = useMemo(() => {
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const c = cmpCo(a, b, sort.key);
      if (c !== 0) return c * dir;
      return b.totalM - a.totalM || a.company.localeCompare(b.company);
    });
  }, [rows, sort]);

  useEffect(() => {
    setPage(1);
  }, [mode, sort, scopeDeals]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / SIZE));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * SIZE;
  const visible = sorted.slice(start, start + SIZE);

  const toggleSort = (key: CoSortKey) => {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'company' || key === 'city' || key === 'sectors' || key === 'latestStage' ? 'asc' : 'desc' },
    );
  };

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>India Company Tracker</h1>
          <p className="page-sub">
            Follow-on activity and repeat raisers among Indian startups in the current selection
          </p>
        </div>
        <div className="page-actions">
          <div className="seg" role="group" aria-label="Company set">
            <button
              type="button"
              className={mode === 'repeat' ? 'active' : ''}
              aria-pressed={mode === 'repeat'}
              onClick={() => setMode('repeat')}
            >
              Repeat raisers
            </button>
            <button
              type="button"
              className={mode === 'all' ? 'active' : ''}
              aria-pressed={mode === 'all'}
              onClick={() => setMode('all')}
            >
              All companies
            </button>
          </div>
        </div>
      </div>

      <div className="stat-strip card">
        <div className="mini-kpi">
          <span className="mk-label">Indian companies tracked</span>
          <span className="mk-value">{fmtInt(all.length)}</span>
        </div>
        <div className="mini-kpi">
          <span className="mk-label">Repeat raisers</span>
          <span className="mk-value">{fmtInt(repeat.length)}</span>
          <span className="mk-sub">
            {all.length ? fmtPct(repeat.length / all.length, 0) : '0%'} of Indian companies
          </span>
        </div>
        <div className="mini-kpi">
          <span className="mk-label">Multi-round capital</span>
          <span className="mk-value">{fmtCapital(repeatCapital)}</span>
          <span className="mk-sub">{fmtPct(repeatShare)} of deployed capital</span>
        </div>
        <div className="mini-kpi">
          <span className="mk-label">Follow-on rounds</span>
          <span className="mk-value">{fmtInt(followOnRounds)}</span>
          <span className="mk-sub">Follow-on rounds by Indian startups</span>
        </div>
      </div>

      <section className="card">
        <div className="card-head">
          <div className="card-head-text">
            <h2 className="card-title">
              {mode === 'repeat' ? 'Repeat raisers' : 'All companies'}
            </h2>
            <p className="card-sub">
              {fmtInt(sorted.length)} companies
              <span className="dot-sep">·</span>
              sorted by {CO_COLS.find((c) => c.key === sort.key)?.label.toLowerCase()}
            </p>
          </div>
        </div>
        <div className="card-body flush">
          {sorted.length === 0 ? (
            <div className="table-empty">
              {mode === 'repeat'
                ? 'No Indian companies raised more than once in this selection.'
                : 'No Indian companies match the current filters.'}
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      {CO_COLS.map((col) => {
                        const active = sort.key === col.key;
                        return (
                          <th
                            key={col.key}
                            className={col.num ? 'num' : ''}
                            aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                          >
                            <button
                              type="button"
                              className={`sort-btn${active ? ' active' : ''}`}
                              onClick={() => toggleSort(col.key)}
                            >
                              {col.label}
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
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr key={r.key}>
                        <td className="co-cell">
                          {r.companyUrl ? (
                            <a
                              className="co-link"
                              href={r.companyUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Open ${r.company} website`}
                            >
                              {r.company}
                            </a>
                          ) : (
                            <span className="co-name">{r.company}</span>
                          )}
                        </td>
                        <td className="num tab-num">
                          <span className={r.rounds > 1 ? 'rounds-chip' : 'rounds-chip single'}>
                            {r.rounds}
                          </span>
                        </td>
                        <td className="num tab-num amount-cell">{fmtCapital(r.totalM)}</td>
                        <td className="num tab-num">{fmtCapital(r.avgM)}</td>
                        <td className="nowrap">
                          <span className="tab-num">{fmtDate(r.firstDate)}</span>
                          {r.rounds > 1 && (
                            <span className="span-note">
                              {monthsBetween(r.firstDate, r.lastDate)} mo span
                            </span>
                          )}
                        </td>
                        <td className="nowrap tab-num">{fmtDate(r.lastDate)}</td>
                        <td className="nowrap">
                          <span className="tag">{r.latestStage}</span>
                        </td>
                        <td className="sector-cell">
                          <span className="sector-text" title={r.sectors}>
                            {r.sectors}
                          </span>
                        </td>
                        <td className="nowrap muted-2">{r.city || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="table-foot">
                <span className="table-count">
                  Showing <strong>{fmtInt(start + 1)}</strong>–<strong>{fmtInt(Math.min(start + SIZE, sorted.length))}</strong>{' '}
                  of <strong>{fmtInt(sorted.length)}</strong> companies
                </span>
                <div className="table-pager">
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
            </>
          )}
        </div>
      </section>
    </div>
  );
}
