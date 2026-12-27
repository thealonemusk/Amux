import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { ViewProps } from '../lib/appTypes';
import {
  bucketTime,
  deltaRatio,
  dealsToCsv,
  downloadCsv,
  fmtCapital,
  fmtDate,
  fmtDealAmount,
  fmtInt,
  fmtPct,
  rankBy,
  rollupWeeks,
  sizeDistribution,
  weekRangeLabel,
} from '../lib/data';
import type { Granularity, StageGroup, TimeBucket } from '../lib/data';
import { ChartCard, SimpleTable } from '../components/ChartCard';
import { Donut, RankBars, Sparkline, TimeBars } from '../components/Charts';
import type { DonutDatum } from '../components/Charts';
import { DealTable } from '../components/DealTable';
import {
  IconArrowUpRight,
  IconBanknote,
  IconBars,
  IconBriefcase,
  IconCompanies,
  IconDownload,
  IconTag,
  IconTrendUp,
} from '../components/Icons';
import { DeltaBadge } from '../components/DeltaBadge';

type Tone = 'green' | 'blue' | 'pink' | 'amber' | 'violet' | 'teal';

function Kpi({
  tone,
  icon,
  label,
  value,
  delta,
  pill,
  note,
  spark,
  valueTitle,
}: {
  tone: Tone;
  icon: ReactNode;
  label: string;
  value: string;
  delta?: number | null;
  pill: string;
  note?: string;
  spark?: number[];
  valueTitle?: string;
}) {
  return (
    <div className="card kpi">
      <div className="kpi-top">
        <span className={`kpi-badge tone-${tone}`} aria-hidden="true">
          <span>{icon}</span>
        </span>
        <span className="kpi-label">{label}</span>
      </div>
      <div className="kpi-mid">
        <span className="kpi-value" title={valueTitle ?? value}>
          {value}
        </span>
        {delta != null && <DeltaBadge delta={delta} />}
        {spark && spark.length > 1 && (
          <span className="kpi-spark">
            <Sparkline values={spark} width={64} height={28} />
          </span>
        )}
      </div>
      <div className="kpi-foot">
        <span className="kpi-note">{note ?? ''}</span>
        <span className="kpi-pill">{pill}</span>
      </div>
    </div>
  );
}

const STAGE_SLICES: { key: string; label: string; stages: StageGroup[] }[] = [
  { key: 'early', label: 'Pre-seed & Seed', stages: ['Pre-Seed', 'Angel / Grant', 'Seed'] },
  { key: 'pre-a', label: 'Pre-Series A', stages: ['Pre-Series A'] },
  { key: 'a', label: 'Series A', stages: ['Series A'] },
  { key: 'b', label: 'Series B', stages: ['Series B'] },
  { key: 'cplus', label: 'Series C & later', stages: ['Series C', 'Series D+', 'Bridge / Growth'] },
  { key: 'debt', label: 'Debt & undisclosed', stages: ['Debt', 'Undisclosed'] },
];
const DONUT_COLORS = [
  'var(--series-1)',
  'var(--series-2)',
  'var(--series-3)',
  'var(--series-4)',
  'var(--series-5)',
  'var(--series-6)',
];

export default function Overview({
  filters,
  period,
  scopeDeals,
  scopeSummary,
  priorSummary,
  goTo,
  openWeek,
}: ViewProps) {
  const [gran, setGran] = useState<Granularity>('week');

  const s = scopeSummary;
  const p = priorSummary;
  const priorLabel = period.priorLabel;
  const periodPill = priorLabel
    ? `vs ${priorLabel}`
    : filters.periodId === 'all'
      ? 'All time'
      : period.label;

  const weekly = useMemo(() => bucketTime(scopeDeals, 'week', period.weekIds), [scopeDeals, period]);
  const timeData = useMemo(() => bucketTime(scopeDeals, gran, period.weekIds), [scopeDeals, gran, period]);
  const avgWindow = gran === 'week' ? 4 : gran === 'month' ? 3 : 2;
  const avgLabel = gran === 'week' ? '4-wk avg' : gran === 'month' ? '3-mo avg' : '2-qtr avg';
  const avgSeries = useMemo<(number | null)[]>(() => {
    if (timeData.length < avgWindow + 1) return timeData.map(() => null);
    return timeData.map((_, i) => {
      if (i < avgWindow - 1) return null;
      let sum = 0;
      for (let j = i - avgWindow + 1; j <= i; j++) sum += timeData[j].value;
      return sum / avgWindow;
    });
  }, [timeData, avgWindow]);

  const stageSlices = useMemo(
    () =>
      STAGE_SLICES.map((slice, i) => {
        let value = 0;
        let deals = 0;
        let priced = 0;
        for (const d of scopeDeals) {
          if (!slice.stages.includes(d.stage)) continue;
          deals++;
          if (d.amountM != null) {
            value += d.amountM;
            priced++;
          }
        }
        return {
          key: slice.key,
          label: slice.label,
          value,
          deals,
          avgM: priced ? value / priced : null,
          color: DONUT_COLORS[i],
        };
      }),
    [scopeDeals],
  );
  const donutData: DonutDatum[] = stageSlices.map((sl) => ({
    key: sl.key,
    label: sl.label,
    value: sl.value,
    deals: sl.deals,
    color: sl.color,
  }));
  const totalStage = stageSlices.reduce((a, r) => a + r.value, 0) || 1;

  const sectorRows = useMemo(
    () => rankBy(scopeDeals, (d) => d.sectorMacro, { topN: 7, foldLabel: 'Other sectors' }),
    [scopeDeals],
  );
  const cityRows = useMemo(
    () => rankBy(scopeDeals, (d) => d.cityGroup, { topN: 7, foldLabel: 'Other cities' }),
    [scopeDeals],
  );
  const sizeDist = useMemo(() => sizeDistribution(scopeDeals), [scopeDeals]);
  const pricedTotal = s.priced || 1;
  const sizeData: TimeBucket[] = sizeDist.map((b) => ({
    key: b.label,
    label: b.label,
    axisLabel: b.label,
    sub: `${fmtPct(b.deals / pricedTotal)} of priced Indian rounds`,
    value: b.capitalM,
    deals: b.deals,
    avgM: b.deals ? b.capitalM / b.deals : null,
  }));

  const rollups = useMemo(() => rollupWeeks(scopeDeals, period.weekIds), [scopeDeals, period]);
  const latest = rollups.length ? rollups[rollups.length - 1] : null;
  const prevWeek = rollups.length > 1 ? rollups[rollups.length - 2] : null;
  const latestDeals = useMemo(() => {
    if (!latest) return [];
    return scopeDeals
      .filter((d) => d.weekId === latest.week.id)
      .sort((a, b) => (b.amountM ?? -1) - (a.amountM ?? -1) || b.ts - a.ts)
      .slice(0, 5);
  }, [scopeDeals, latest]);
  const latestLargest = latest && latestDeals.length ? latestDeals[0].amountM : null;
  const wow = latest && prevWeek ? deltaRatio(latest.capitalM, prevWeek.capitalM) : null;

  const exportCsv = () => {
    const slug = filters.periodId.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    downloadCsv(`amux-india-deals-${slug}.csv`, dealsToCsv(scopeDeals));
  };

  const sparkCapital = weekly.slice(-12).map((b) => b.value);
  const sparkDeals = weekly.slice(-12).map((b) => b.deals);

  const totalSector = sectorRows.reduce((a, r) => a + r.value, 0) || 1;
  const totalCity = cityRows.reduce((a, r) => a + r.value, 0) || 1;

  return (
    <div className="view">
      <div className="page-head">
        <div>
          <h1>India Venture Funding Overview</h1>
          <p className="page-sub">
            Indian startup funding · {fmtDate(period.startDate)} – {fmtDate(period.endDate)}
            <span className="dot-sep">·</span>
            {fmtInt(s.count)} deals
            <span className="dot-sep">·</span>
            {fmtInt(s.companies)} companies
            <span className="dot-sep">·</span>
            {fmtCapital(s.totalM)} deployed
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-primary" onClick={exportCsv} disabled={!scopeDeals.length}>
            <IconDownload size={16} />
            Export CSV
          </button>
        </div>
      </div>

      {/* KPI row */}
      <div className="kpi-grid">
        <Kpi
          tone="green"
          icon={<IconBanknote size={17} />}
          label="Capital deployed"
          value={fmtCapital(s.totalM)}
          delta={p ? deltaRatio(s.totalM, p.totalM) : null}
          pill={periodPill}
          note="Across Indian startups"
          spark={sparkCapital}
        />
        <Kpi
          tone="blue"
          icon={<IconBriefcase size={17} />}
          label="Deals closed"
          value={fmtInt(s.count)}
          delta={p ? deltaRatio(s.count, p.count) : null}
          pill={periodPill}
          note={`${weekly.length} active weeks in India`}
          spark={sparkDeals}
        />
        <Kpi
          tone="pink"
          icon={<IconCompanies size={17} />}
          label="Active companies"
          value={fmtInt(s.companies)}
          delta={p ? deltaRatio(s.companies, p.companies) : null}
          pill={periodPill}
          note="Indian issuers tracked"
        />
        <Kpi
          tone="amber"
          icon={<IconTag size={17} />}
          label="Average ticket"
          value={fmtCapital(s.avgM)}
          delta={p ? deltaRatio(s.avgM, p.avgM) : null}
          pill={periodPill}
          note="Per priced Indian round"
        />
        <Kpi
          tone="violet"
          icon={<IconBars size={17} />}
          label="Median ticket"
          value={fmtCapital(s.medianM)}
          delta={p ? deltaRatio(s.medianM, p.medianM) : null}
          pill={periodPill}
          note="Typical Indian round"
        />
        <Kpi
          tone="teal"
          icon={<IconTrendUp size={17} />}
          label="Largest round"
          value={s.largest ? fmtDealAmount(s.largest.amountM) : '—'}
          pill={s.largest ? s.largest.week : 'No priced rounds'}
          note={s.largest ? `${s.largest.company} · India` : 'No priced rounds'}
          valueTitle={s.largest ? `${s.largest.company} — ${fmtDealAmount(s.largest.amountM)}` : undefined}
        />
      </div>

      {/* Main chart + latest week */}
      <div className="grid grid-main">
        <ChartCard
          title="Capital deployment"
          subtitle={
            gran === 'week'
              ? 'Weekly capital raised by Indian startups, $M'
              : gran === 'month'
                ? 'Monthly capital raised by Indian startups, $M'
                : 'Quarterly capital raised by Indian startups, $M'
          }
          headerRight={
            <div className="seg" role="group" aria-label="Chart granularity">
              {(['week', 'month', 'quarter'] as Granularity[]).map((g) => (
                <button
                  key={g}
                  type="button"
                  className={gran === g ? 'active' : ''}
                  aria-pressed={gran === g}
                  onClick={() => setGran(g)}
                >
                  {g === 'week' ? 'Weekly' : g === 'month' ? 'Monthly' : 'Quarterly'}
                </button>
              ))}
            </div>
          }
          tableView={
            <SimpleTable
              columns={['Period', 'Capital', 'Deals', 'Avg ticket', avgLabel]}
              align={['left', 'right', 'right', 'right', 'right']}
              rows={timeData.map((b, i) => [
                b.label,
                fmtCapital(b.value),
                fmtInt(b.deals),
                fmtCapital(b.avgM),
                avgSeries[i] != null ? fmtCapital(avgSeries[i]) : '—',
              ])}
            />
          }
        >
          <TimeBars data={timeData} avgWindow={avgWindow} avgLabel={avgLabel} />
        </ChartCard>

        <section className="card latest-card">
          <div className="card-head">
            <div className="card-head-text">
              <h2 className="card-title">Latest week in India</h2>
              {latest && (
                <p className="card-sub">
                  {latest.week.label}
                  <span className="dot-sep">·</span>
                  {weekRangeLabel(latest.week.startDate, latest.week.endDate)}
                </p>
              )}
            </div>
            {latest && (
              <a
                className="ext-btn"
                href={latest.week.notionUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open source report for this week"
                aria-label="Open source report for this week"
              >
                <IconArrowUpRight size={16} />
              </a>
            )}
          </div>
          {latest ? (
            <div className="card-body latest-body">
              <div className="latest-cap">
                <span className="latest-cap-val">{fmtCapital(latest.capitalM)}</span>
                {wow != null && prevWeek ? (
                  <span className="latest-wow">
                    <DeltaBadge delta={wow} />
                    <span className="kpi-sub">vs {prevWeek.week.label}</span>
                  </span>
                ) : (
                  <span className="kpi-sub">No prior week in range</span>
                )}
              </div>
              <div className="latest-stats">
                <div>
                  <span className="ls-val">{fmtInt(latest.deals)}</span>
                  <span className="ls-lab">Deals</span>
                </div>
                <div>
                  <span className="ls-val">{fmtCapital(latest.avgM)}</span>
                  <span className="ls-lab">Avg ticket</span>
                </div>
                <div>
                  <span className="ls-val">{fmtCapital(latestLargest)}</span>
                  <span className="ls-lab">Top round</span>
                </div>
              </div>
              <div className="latest-list">
                <div className="latest-list-head">
                  <span>Top Indian rounds this week</span>
                </div>
                {latestDeals.map((d, i) => (
                  <div className="latest-deal" key={d.id}>
                    <span className="ld-rank">{i + 1}</span>
                    <span className="ld-company" title={d.company}>
                      {d.company}
                    </span>
                    <span className="ld-stage" title={d.series || 'Undisclosed'}>
                      {d.series || 'Undisclosed'}
                    </span>
                    <span className="ld-amt tab-num">{fmtDealAmount(d.amountM)}</span>
                  </div>
                ))}
              </div>
              <button type="button" className="btn btn-block" onClick={() => openWeek(latest.week.id)}>
                Open weekly pulse
                <IconArrowUpRight size={14} />
              </button>
            </div>
          ) : (
            <div className="card-body">
              <div className="chart-empty">No Indian startup deals for the current selection.</div>
            </div>
          )}
        </section>
      </div>

      {/* Three breakdown cards */}
      <div className="grid grid-3">
        <ChartCard
          title="Funding stage mix"
          subtitle="Indian startup capital by funding stage, $M"
          tableView={
            <SimpleTable
              columns={['Stage', 'Deals', 'Capital', 'Share', 'Avg ticket']}
              align={['left', 'right', 'right', 'right', 'right']}
              rows={stageSlices.map((r) => [
                r.label,
                fmtInt(r.deals),
                fmtCapital(r.value),
                fmtPct(r.value / totalStage),
                fmtCapital(r.avgM),
              ])}
            />
          }
        >
          <Donut
            data={donutData}
            centerValue={fmtCapital(s.totalM)}
            centerLabel="deployed in India"
            ariaLabel="Capital deployed in Indian startups by funding stage"
          />
        </ChartCard>

        <ChartCard
          title="Top sectors"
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
            colorFor={(r) => (r.key === 'Other sectors' ? 'var(--series-other)' : '')}
          />
        </ChartCard>

        <ChartCard
          title="Capital by Indian hub"
          subtitle="Top Indian startup hubs by HQ city, $M"
          tableView={
            <SimpleTable
              columns={['Hub', 'Deals', 'Capital', 'Share', 'Avg ticket']}
              align={['left', 'right', 'right', 'right', 'right']}
              rows={cityRows.map((r) => [
                r.label,
                fmtInt(r.deals),
                fmtCapital(r.value),
                fmtPct(r.value / totalCity),
                fmtCapital(r.avgM),
              ])}
            />
          }
        >
          <RankBars
            rows={cityRows}
            colorFor={(r) => (r.key === 'Other cities' ? 'var(--series-other)' : '')}
          />
        </ChartCard>
      </div>

      {/* Size distribution + recent transactions */}
      <div className="grid grid-size-recent">
        <ChartCard
          title="Deal size distribution"
          subtitle="Indian priced rounds by ticket size"
          tableView={
            <SimpleTable
              columns={['Ticket size', 'Deals', 'Capital', 'Avg deal']}
              align={['left', 'right', 'right', 'right']}
              rows={sizeData.map((b) => [
                b.label,
                fmtInt(b.deals),
                fmtCapital(b.value),
                fmtCapital(b.avgM),
              ])}
            />
          }
        >
          <TimeBars data={sizeData} mode="count" height={264} />
        </ChartCard>

        <ChartCard
          title="Recent Indian transactions"
          subtitle="Latest Indian funding rounds in the current selection"
          headerRight={
            <button type="button" className="link-btn" onClick={() => goTo('deals')}>
              View deal book
              <IconArrowUpRight size={13} />
            </button>
          }
          bodyClassName="flush"
        >
          <DealTable
            deals={scopeDeals}
            columns={['date', 'company', 'amount', 'stage', 'sector']}
            paginated={false}
            pageSize={8}
            initialSort={{ key: 'date', dir: 'desc' }}
            dense
          />
        </ChartCard>
      </div>
    </div>
  );
}
