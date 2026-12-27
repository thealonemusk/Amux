import { useMemo } from 'react';
import type { ViewProps } from '../lib/appTypes';
import {
  deltaRatio,
  fmtCapital,
  fmtDealAmount,
  fmtInt,
  fmtPct,
  rankBy,
  rollupWeeks,
  STAGE_ORDER,
  weekRangeLabel,
} from '../lib/data';
import { ChartCard, SimpleTable } from '../components/ChartCard';
import { RankBars } from '../components/Charts';
import { DealTable } from '../components/DealTable';
import { DeltaBadge } from '../components/DeltaBadge';
import { IconNotion } from '../components/Icons';

interface WeeklyPulseProps extends ViewProps {
  selectedWeekId: string | null;
  onSelectWeek: (id: string) => void;
}

export default function WeeklyPulse({
  period,
  scopeDeals,
  selectedWeekId,
  onSelectWeek,
}: WeeklyPulseProps) {
  const rollups = useMemo(() => rollupWeeks(scopeDeals, period.weekIds), [scopeDeals, period]);
  const activeIdx = useMemo(() => {
    const i = rollups.findIndex((r) => r.week.id === selectedWeekId);
    return i >= 0 ? i : rollups.length - 1;
  }, [rollups, selectedWeekId]);
  const active = activeIdx >= 0 ? rollups[activeIdx] : null;
  const prev = activeIdx > 0 ? rollups[activeIdx - 1] : null;
  const wow = active && prev ? deltaRatio(active.capitalM, prev.capitalM) : null;
  const maxCap = Math.max(1, ...rollups.map((r) => r.capitalM));

  const activeDeals = useMemo(() => {
    if (!active) return [];
    return scopeDeals.filter((d) => d.weekId === active.week.id);
  }, [scopeDeals, active]);

  const stageRows = useMemo(
    () => rankBy(activeDeals, (d) => d.stage, { order: [...STAGE_ORDER] }),
    [activeDeals],
  );
  const sectorRows = useMemo(
    () => rankBy(activeDeals, (d) => d.sectorMacro, { topN: 5, foldLabel: 'Other sectors' }),
    [activeDeals],
  );
  const topDeal = useMemo(() => {
    let best = null as (typeof activeDeals)[number] | null;
    for (const d of activeDeals) {
      if (d.amountM != null && (!best || d.amountM > (best.amountM ?? 0))) best = d;
    }
    return best;
  }, [activeDeals]);

  const totalStage = stageRows.reduce((a, r) => a + r.value, 0) || 1;
  const totalSector = sectorRows.reduce((a, r) => a + r.value, 0) || 1;

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>India Weekly Pulse</h1>
          <p className="page-sub">
            Week-by-week Indian startup funding activity from the source database
            <span className="dot-sep">·</span>
            {fmtInt(rollups.length)} active weeks in range
          </p>
        </div>
      </div>

      <div className="grid weekly-grid">
        <section className="card week-list-card">
          <div className="card-head">
            <div className="card-head-text">
              <h2 className="card-title">Weekly updates</h2>
              <p className="card-sub">Select a week to inspect Indian deal flow</p>
            </div>
          </div>
          <div className="week-list" role="listbox" aria-label="Select a week">
            {[...rollups].reverse().map((r) => {
              const isActive = active?.week.id === r.week.id;
              return (
                <button
                  key={r.week.id}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  className={`week-item${isActive ? ' active' : ''}`}
                  onClick={() => onSelectWeek(r.week.id)}
                >
                  <div className="wi-top">
                    <span className="wi-label">{r.week.label}</span>
                    <span className="wi-cap tab-num">{fmtCapital(r.capitalM)}</span>
                  </div>
                  <div className="wi-meta">
                    <span>{weekRangeLabel(r.week.startDate, r.week.endDate)}</span>
                    <span className="dot-sep">·</span>
                    <span>{fmtInt(r.deals)} deals</span>
                  </div>
                  <div className="wi-bar" aria-hidden="true">
                    <div
                      className="wi-bar-fill"
                      style={{ width: `${Math.max(2, (r.capitalM / maxCap) * 100)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <div className="week-detail">
          {active ? (
            <>
              <section className="card week-hero">
                <div className="card-head">
                  <div className="card-head-text">
                    <div className="week-hero-title-row">
                      <h2 className="week-hero-title">{active.week.label}</h2>
                      <span className="tag">{active.week.quarter}</span>
                    </div>
                    <p className="card-sub">
                      {weekRangeLabel(active.week.startDate, active.week.endDate)}
                      <span className="dot-sep">·</span>
                      {active.week.fy}
                    </p>
                  </div>
                  <div className="card-tools">
                    {wow != null && prev && (
                      <span className="latest-wow">
                        <DeltaBadge delta={wow} />
                        <span className="kpi-sub">vs {prev.week.label}</span>
                      </span>
                    )}
                    <a
                      className="btn btn-sm"
                      href={active.week.notionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <IconNotion size={14} />
                      Open in Notion
                    </a>
                  </div>
                </div>
                <div className="card-body">
                  <div className="mini-kpi-grid">
                    <div className="mini-kpi">
                      <span className="mk-label">Capital raised</span>
                      <span className="mk-value">{fmtCapital(active.capitalM)}</span>
                    </div>
                    <div className="mini-kpi">
                      <span className="mk-label">Deals</span>
                      <span className="mk-value">{fmtInt(active.deals)}</span>
                    </div>
                    <div className="mini-kpi">
                      <span className="mk-label">Avg ticket</span>
                      <span className="mk-value">{fmtCapital(active.avgM)}</span>
                    </div>
                    <div className="mini-kpi">
                      <span className="mk-label">Largest round</span>
                      <span className="mk-value mk-small" title={topDeal?.company}>
                        {topDeal ? (
                          topDeal.companyUrl ? (
                            <a
                              className="mk-link"
                              href={topDeal.companyUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Open ${topDeal.company} website`}
                            >
                              {topDeal.company}
                            </a>
                          ) : (
                            topDeal.company
                          )
                        ) : (
                          '—'
                        )}
                      </span>
                      <span className="mk-sub">
                        {topDeal ? `${fmtDealAmount(topDeal.amountM)}${topDeal.series ? ` · ${topDeal.series}` : ''}` : ''}
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              <div className="grid grid-2">
                <ChartCard
                  title="Stage mix this week"
                  subtitle="Indian startup capital by funding stage, $M"
                  tableView={
                    <SimpleTable
                      columns={['Stage', 'Deals', 'Capital', 'Share', 'Avg ticket']}
                      align={['left', 'right', 'right', 'right', 'right']}
                      rows={stageRows.map((r) => [
                        r.label,
                        fmtInt(r.deals),
                        fmtCapital(r.value),
                        fmtPct(r.value / totalStage),
                        fmtCapital(r.avgM),
                      ])}
                    />
                  }
                >
                  <RankBars rows={stageRows} />
                </ChartCard>

                <ChartCard
                  title="Sector mix this week"
                  subtitle="Indian startups by macro sector, $M"
                  tableView={
                    <SimpleTable
                      columns={['Sector', 'Deals', 'Capital', 'Share', 'Avg ticket']}
                      align={['left', 'right', 'right', 'right', 'right']}
                      rows={sectorRows.map((r) => [
                        r.label,
                        fmtInt(r.deals),
                        fmtCapital(r.value),
                        fmtPct(r.value / totalSector),
                        fmtCapital(r.avgM),
                      ])}
                    />
                  }
                >
                  <RankBars
                    rows={sectorRows}
                    colorFor={(r) =>
                      r.key === 'Other sectors' ? 'var(--series-other)' : ''
                    }
                  />
                </ChartCard>
              </div>

              <section className="card">
                <div className="card-head">
                  <div className="card-head-text">
                    <h2 className="card-title">Deals in {active.week.label}</h2>
                    <p className="card-sub">
                      {fmtInt(activeDeals.length)} transactions
                      <span className="dot-sep">·</span>
                      {fmtCapital(active.capitalM)} disclosed capital
                    </p>
                  </div>
                </div>
                <div className="card-body flush">
                  <DealTable
                    deals={activeDeals}
                    columns={['date', 'company', 'amount', 'stage', 'sector', 'hq', 'source']}
                    paginated={false}
                    pageSize={50}
                    dense
                  />
                </div>
              </section>
            </>
          ) : (
            <section className="card">
              <div className="card-body">
                <div className="chart-empty">No Indian startup deals in the current selection.</div>
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
