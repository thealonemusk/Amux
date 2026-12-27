import { useMemo, useState } from 'react';
import type { ViewProps } from '../lib/appTypes';
import {
  bucketTime,
  fmtCapital,
  fmtDate,
  fmtDealAmount,
  fmtInt,
  fmtPct,
  sectorQuarterMatrix,
  STAGE_BUCKETS,
  stageBucketColorVar,
} from '../lib/data';
import type { Deal, StageBucket } from '../lib/data';
import { ChartCard, SimpleTable } from '../components/ChartCard';
import { Heatmap, StackedColumns } from '../components/Charts';
import type { StackDatum } from '../components/Charts';
import { IconDown, IconSort, IconUp } from '../components/Icons';

interface SectorStat {
  sector: string;
  deals: number;
  capitalM: number;
  avgM: number | null;
  medianM: number | null;
  share: number;
  largest: Deal | null;
  latestDate: string;
}

type LbSortKey =
  | 'sector'
  | 'deals'
  | 'capitalM'
  | 'share'
  | 'avgM'
  | 'medianM'
  | 'largest'
  | 'latestDate';

const LB_COLS: { key: LbSortKey; label: string; num?: boolean }[] = [
  { key: 'sector', label: 'Sector' },
  { key: 'deals', label: 'Deals', num: true },
  { key: 'capitalM', label: 'Capital', num: true },
  { key: 'share', label: 'Share', num: true },
  { key: 'avgM', label: 'Avg ticket', num: true },
  { key: 'medianM', label: 'Median ticket', num: true },
  { key: 'largest', label: 'Largest round' },
  { key: 'latestDate', label: 'Latest deal' },
];

function cmpStat(a: SectorStat, b: SectorStat, key: LbSortKey): number {
  switch (key) {
    case 'sector':
      return a.sector.localeCompare(b.sector);
    case 'deals':
      return a.deals - b.deals;
    case 'capitalM':
      return a.capitalM - b.capitalM;
    case 'share':
      return a.share - b.share;
    case 'avgM':
      return (a.avgM ?? -1) - (b.avgM ?? -1);
    case 'medianM':
      return (a.medianM ?? -1) - (b.medianM ?? -1);
    case 'largest':
      return (a.largest?.amountM ?? -1) - (b.largest?.amountM ?? -1);
    case 'latestDate':
      return a.latestDate.localeCompare(b.latestDate);
  }
}

export default function Sectors({ filters, setFilters, goTo, scopeDeals, scopeSummary }: ViewProps) {
  const [sort, setSort] = useState<{ key: LbSortKey; dir: 'asc' | 'desc' }>({
    key: 'capitalM',
    dir: 'desc',
  });

  const quarters = useMemo(() => bucketTime(scopeDeals, 'quarter', null), [scopeDeals]);
  const stackData: StackDatum[] = useMemo(
    () =>
      quarters.map((qb) => {
        const qDeals = scopeDeals.filter((d) => `${d.fyStartYear}|${d.quarterNum}` === qb.key);
        const parts = STAGE_BUCKETS.map((b) => {
          let value = 0;
          let deals = 0;
          for (const d of qDeals) {
            if (d.stageBucket !== b) continue;
            deals++;
            if (d.amountM != null) value += d.amountM;
          }
          return { key: b, value, deals };
        });
        return {
          key: qb.key,
          label: qb.label,
          axisLabel: qb.axisLabel,
          sub: qb.sub,
          total: qb.value,
          deals: qb.deals,
          parts,
        };
      }),
    [quarters, scopeDeals],
  );
  const activeBuckets = useMemo(
    () => STAGE_BUCKETS.filter((b) => stackData.some((d) => (d.parts.find((p) => p.key === b)?.value ?? 0) > 0)),
    [stackData],
  );

  const heatmap = useMemo(() => sectorQuarterMatrix(scopeDeals, 8), [scopeDeals]);

  const leaderboard = useMemo<SectorStat[]>(() => {
    const map = new Map<string, Deal[]>();
    for (const d of scopeDeals) {
      const arr = map.get(d.sectorMacro);
      if (arr) arr.push(d);
      else map.set(d.sectorMacro, [d]);
    }
    const total = scopeSummary.totalM || 1;
    const rows: SectorStat[] = [];
    for (const [sector, list] of map) {
      let capitalM = 0;
      const amounts: number[] = [];
      let largest: Deal | null = null;
      let latestDate = '';
      for (const d of list) {
        if (d.date > latestDate) latestDate = d.date;
        if (d.amountM != null) {
          capitalM += d.amountM;
          amounts.push(d.amountM);
          if (!largest || d.amountM > (largest.amountM ?? 0)) largest = d;
        }
      }
      amounts.sort((a, b) => a - b);
      const medianM = amounts.length
        ? amounts.length % 2
          ? amounts[(amounts.length - 1) / 2]
          : (amounts[amounts.length / 2 - 1] + amounts[amounts.length / 2]) / 2
        : null;
      rows.push({
        sector,
        deals: list.length,
        capitalM,
        avgM: amounts.length ? capitalM / amounts.length : null,
        medianM,
        share: capitalM / total,
        largest,
        latestDate,
      });
    }
    return rows;
  }, [scopeDeals, scopeSummary.totalM]);

  const sortedLeaderboard = useMemo(() => {
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...leaderboard].sort((a, b) => {
      const c = cmpStat(a, b, sort.key);
      if (c !== 0) return c * dir;
      return b.capitalM - a.capitalM;
    });
  }, [leaderboard, sort]);

  const maxShare = Math.max(0.0001, ...leaderboard.map((r) => r.share));

  const toggleSort = (key: LbSortKey) => {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: key === 'sector' ? 'asc' : 'desc' },
    );
  };

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>India Sector Intelligence</h1>
          <p className="page-sub">
            {fmtInt(scopeSummary.count)} Indian startup deals
            <span className="dot-sep">·</span>
            {fmtCapital(scopeSummary.totalM)} deployed
            <span className="dot-sep">·</span>
            {leaderboard.length} macro sectors
          </p>
        </div>
      </div>

      <div className="grid grid-1">
        <ChartCard
          title="Quarterly capital by stage"
          subtitle="Indian startup capital deployed per quarter, split by funding stage ($M)"
          tableView={
            <SimpleTable
              columns={['Quarter', ...activeBuckets, 'Total']}
              align={['left', ...activeBuckets.map(() => 'right' as const), 'right']}
              rows={stackData.map((d) => [
                d.label,
                ...activeBuckets.map((b) => fmtCapital(d.parts.find((p) => p.key === b)?.value ?? 0)),
                fmtCapital(d.total),
              ])}
            />
          }
        >
          <StackedColumns
            data={stackData}
            seriesOrder={STAGE_BUCKETS}
            colorFor={(b: StageBucket) => stageBucketColorVar(b)}
          />
        </ChartCard>
      </div>

      <div className="grid grid-1">
        <ChartCard
          title="Sector momentum"
          subtitle="Indian startup capital by macro sector and quarter, $M"
          tableView={
            <SimpleTable
              columns={['Sector', ...heatmap.cols]}
              align={['left', ...heatmap.cols.map(() => 'right' as const)]}
              rows={heatmap.rows.map((r, ri) => [
                r,
                ...heatmap.cols.map((_, ci) => fmtCapital(heatmap.cells[ri][ci].value)),
              ])}
            />
          }
        >
          <Heatmap data={heatmap} />
        </ChartCard>
      </div>

      <section className="card">
        <div className="card-head">
          <div className="card-head-text">
            <h2 className="card-title">Sector leaderboard</h2>
            <p className="card-sub">
              Indian startups by macro sector. Click a sector to explore it in the overview. Disclosed capital only.
            </p>
          </div>
        </div>
        <div className="card-body flush">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  {LB_COLS.map((col) => {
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
                {sortedLeaderboard.map((r) => (
                  <tr key={r.sector}>
                    <td className="sector-lb-cell">
                      <button
                        type="button"
                        className="sector-link"
                        onClick={() => {
                          setFilters({ ...filters, sector: r.sector });
                          goTo('overview');
                        }}
                        title={`Explore ${r.sector} in the overview`}
                      >
                        {r.sector}
                      </button>
                      <div className="lb-track" aria-hidden="true">
                        <div
                          className="lb-fill"
                          style={{ width: `${Math.max(1.5, (r.share / maxShare) * 100)}%` }}
                        />
                      </div>
                    </td>
                    <td className="num tab-num">{fmtInt(r.deals)}</td>
                    <td className="num tab-num amount-cell">{fmtCapital(r.capitalM)}</td>
                    <td className="num tab-num">{fmtPct(r.share)}</td>
                    <td className="num tab-num">{fmtCapital(r.avgM)}</td>
                    <td className="num tab-num">{fmtCapital(r.medianM)}</td>
                    <td className="nowrap">
                      {r.largest ? (
                        <>
                          {r.largest.companyUrl ? (
                            <a
                              className="lb-company"
                              href={r.largest.companyUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={`Open ${r.largest.company} website`}
                            >
                              {r.largest.company}
                            </a>
                          ) : (
                            <span className="lb-company">{r.largest.company}</span>
                          )}
                          <span className="lb-amount tab-num">{fmtDealAmount(r.largest.amountM)}</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="nowrap muted-2">{fmtDate(r.latestDate)}</td>
                  </tr>
                ))}
                {!sortedLeaderboard.length && (
                  <tr>
                    <td colSpan={LB_COLS.length} className="mini-empty">
                      No Indian startup deals match the current filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
